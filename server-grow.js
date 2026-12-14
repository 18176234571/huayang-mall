'use strict';
/**
 * 增长与履约模块
 * 1. 缺货预售：商品允许预订，缺货也能下单；到货后自动配货转待发货
 * 2. 业务员拍照开单：订单关联现场照片（开单留档）
 * 3. 效期催销任务：按批次剩余效期生成任务，指派业务员并跟进处理
 * 4. 门店自提：已停用（本商城只做快递配送）
 */

module.exports = function install(ctx) {
  const {
    db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS,
    round, deductBatches
  } = ctx;

  const ensure = k => { if (!Array.isArray(db[k])) db[k] = []; };
  ['expiryTasks'].forEach(ensure);
  /* 自提已停用：清空历史自提点配置，避免前台误显示 */
  db.settings.pickupStores = [];
  db.settings.pickupCfg = { enabled: false, note: '本商城不提供到店自提，统一快递配送。' };

  const nowISO = () => new Date().toISOString();
  const today = () => new Date().toISOString().slice(0, 10);
  const uid = pre => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const productOf = id => (db.products || []).find(p => p.id === id) || null;
  const userOf = id => (db.users || []).find(u => u.id === id) || null;
  const daysOf = d => Math.floor((new Date(d + 'T00:00:00').getTime() - new Date(today() + 'T00:00:00').getTime()) / 86400000);

  /* ============================================================ 一、缺货预售 */
  route('POST', '/api/admin/products/:id/presell', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const pr = productOf(p.id);
    if (!pr) return fail(res, '商品不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    pr.allowPresell = b.allow === true;
    audit(req, 'product.presell', `${pr.name} 预售${pr.allowPresell ? '开' : '关'}`, me);
    save(); ok(res, { product: { id: pr.id, allowPresell: pr.allowPresell } });
  });

  const presaleLines = o => (o.items || []).filter(i => i.presale);

  route('GET', '/api/admin/presales', (req, res) => {
    if (!adminGuard(req, res)) return;
    const list = (db.orders || []).filter(o => o.presale && o.status !== 'cancelled').map(o => {
      const u = userOf(o.userId) || {};
      return {
        id: o.id, orderNo: o.orderNo, createdAt: o.createdAt, pay: o.pay,
        status: o.status, paymentStatus: o.paymentStatus,
        customer: u.company || u.name || '', phone: u.phone || '',
        lines: presaleLines(o).map(i => {
          const pr = productOf(i.productId);
          const sp = pr ? (pr.specs || []).find(s => s.name === i.spec) : null;
          return { name: i.name, spec: i.spec, qty: i.qty, stock: sp ? sp.stock : 0, ready: !!(sp && sp.stock >= i.qty) };
        })
      };
    });
    ok(res, { list, total: list.length });
  });

  /* 到货后配货：能扣库存的行立即出库，全部行就绪则取消预订标记 */
  function allocateOne(order) {
    const lines = presaleLines(order);
    const done = [];
    for (const it of lines) {
      const pr = productOf(it.productId);
      if (!pr) continue;
      const sp = (pr.specs || []).find(s => s.name === it.spec);
      if (!sp || sp.stock < it.qty) continue;
      let allocs = deductBatches ? deductBatches(pr, sp, it.qty) : null;
      if (!allocs) {
        /* 无批次台账的品种：直接扣规格库存，按整件出库 */
        sp.stock = Number(sp.stock) - it.qty;
        pr.stock = (pr.specs || []).reduce((s, x) => s + Number(x.stock || 0), 0);
        allocs = [];
      }
      it.presale = false;
      it.allocs = allocs;
      it.presaleDoneAt = nowISO();
      pr.sales = Number(pr.sales || 0) + it.qty;
      done.push(`${it.name}×${it.qty}`);
    }
    if (!done.length) return null;
    const left = presaleLines(order).length;
    order.timeline = order.timeline || [];
    order.timeline.push({ time: nowISO(), text: `预订商品到货配货：${done.join('、')}` });
    if (!left) {
      order.presale = false;
      order.presaleDoneAt = nowISO();
      order.timeline.push({ time: nowISO(), text: '预订商品已全部配齐，订单转待发货' });
    }
    return { done, left };
  }

  route('POST', '/api/admin/presales/allocate', (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    let n = 0, cleared = 0;
    (db.orders || []).filter(o => o.presale && o.status !== 'cancelled').forEach(o => {
      const r = allocateOne(o);
      if (!r) return;
      n += r.done.length;
      if (!o.presale) cleared++;
    });
    if (n) { audit(req, 'presale.allocate', `配货 ${n} 行，完成 ${cleared} 单`, me); save(); }
    ok(res, { allocated: n, cleared });
  });

  /* 入库/盘点等库存增加后自动尝试配货 */
  HOOKS.presaleAllocate = () => {
    let changed = 0;
    (db.orders || []).filter(o => o.presale && o.status !== 'cancelled').forEach(o => {
      if (allocateOne(o)) changed++;
    });
    if (changed) save();
    return changed;
  };

  /* ============================================================ 二、效期催销任务 */
  const EXPIRY_CFG = () => Object.assign({ days: 90, urgent: 30, warn: 60 }, db.settings.expiryTaskCfg || {});

  function scanTasks(req, operator) {
    const cfg = EXPIRY_CFG();
    let created = 0;
    (db.products || []).forEach(pr => {
      (pr.specs || []).forEach(sp => {
        (sp.batches || []).forEach(b => {
          if (!b.expireDate || Number(b.qty) <= 0) return;
          const days = daysOf(b.expireDate);
          if (days > cfg.days) return;
          const dup = db.expiryTasks.find(t => t.batchId === b.id && t.productId === pr.id && t.status !== 'done');
          if (dup) { dup.qty = Number(b.qty); dup.days = days; dup.level = days < 0 ? 'expired' : (days <= cfg.urgent ? 'urgent' : (days <= cfg.warn ? 'warn' : 'watch')); return; }
          const level = days < 0 ? 'expired' : (days <= cfg.urgent ? 'urgent' : (days <= cfg.warn ? 'warn' : 'watch'));
          db.expiryTasks.unshift({
            id: uid('et'), productId: pr.id, productName: pr.name, spec: sp.name,
            batchId: b.id, batchNo: b.batchNo || '', expireDate: b.expireDate, days,
            qty: Number(b.qty), cost: Number(pr.cost || 0), price: Number(sp.price || 0),
            value: round(Number(b.qty) * Number(sp.price || 0)),
            level, status: 'open', salesId: '', salesName: '', action: '', note: '',
            createdAt: nowISO(), source: 'scan'
          });
          created++;
        });
      });
    });
    if (created && operator) audit({ headers: {} }, 'expiry.scan', `生成效期催销任务 ${created} 条`, operator);
    save();
    return created;
  }

  route('POST', '/api/admin/expiry-tasks/scan', (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    const n = scanTasks(req, me);
    ok(res, { created: n, total: db.expiryTasks.filter(t => t.status !== 'done').length });
  });

  route('GET', '/api/admin/expiry-tasks', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    if (query.scan === '1') scanTasks(req);
    let list = db.expiryTasks.slice();
    if (query.status && query.status !== 'all') list = list.filter(t => t.status === query.status);
    if (query.level) list = list.filter(t => t.level === query.level);
    list.sort((a, b) => Number(a.days) - Number(b.days));
    const open = db.expiryTasks.filter(t => t.status === 'open');
    ok(res, {
      list, total: list.length,
      stat: {
        open: open.length,
        expired: open.filter(t => t.level === 'expired').length,
        urgent: open.filter(t => t.level === 'urgent').length,
        value: round(open.reduce((s, t) => s + Number(t.value || 0), 0)),
        done: db.expiryTasks.filter(t => t.status === 'done').length
      },
      cfg: EXPIRY_CFG()
    });
  });

  route('POST', '/api/admin/expiry-tasks/:id/assign', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const t = db.expiryTasks.find(x => x.id === p.id);
    if (!t) return fail(res, '任务不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const s = (db.users || []).find(u => u.id === b.salesId && u.role === 'sales');
    if (!s) return fail(res, '业务员不存在', 400);
    t.salesId = s.id; t.salesName = s.name;
    audit(req, 'expiry.assign', `${t.productName} → ${s.name}`, me);
    save(); ok(res, { task: t });
  });

  const ACTIONS = ['促销', '退货', '报损', '已售完', '其他'];
  route('POST', '/api/admin/expiry-tasks/:id/handle', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const t = db.expiryTasks.find(x => x.id === p.id);
    if (!t) return fail(res, '任务不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const action = String(b.action || '').trim();
    if (!ACTIONS.includes(action)) return fail(res, '请选择处理方式：' + ACTIONS.join('/'), 400);
    t.status = 'done'; t.action = action; t.note = String(b.note || '').slice(0, 120);
    t.handledAt = nowISO(); t.handledBy = me.name;
    audit(req, 'expiry.handle', `${t.productName} ${t.batchNo} → ${action}`, me);
    save(); ok(res, { task: t });
  });

  /* ============================================================ 三、门店自提（已停用） */
  /* 本商城只做快递配送，不提供到店自提：相关接口一律返回不可用，前台/后台入口已移除。 */
  const PICKUP_OFF = '本商城不提供到店自提，请选择快递配送';
  route('GET', '/api/pickup/stores', (req, res) => ok(res, { list: [], enabled: false, note: PICKUP_OFF }));
  route('GET', '/api/admin/pickup/stores', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, { list: [], cfg: { enabled: false, note: PICKUP_OFF } });
  });
  route('PUT', '/api/admin/pickup/stores', (req, res) => fail(res, PICKUP_OFF, 403));
  route('GET', '/api/admin/pickup/orders', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, { list: [], total: 0, disabled: true, note: PICKUP_OFF });
  });
  route('GET', '/api/admin/pickup/summary', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, { list: [], totalOrders: 0, disabled: true, note: PICKUP_OFF });
  });
  route('POST', '/api/admin/orders/:id/pickup-ready', (req, res) => fail(res, PICKUP_OFF, 403));
  route('POST', '/api/admin/orders/:id/pickup-done', (req, res) => fail(res, PICKUP_OFF, 403));
  route('POST', '/api/orders/:id/pickup-confirm', (req, res) => fail(res, PICKUP_OFF, 403));
};