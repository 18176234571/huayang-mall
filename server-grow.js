'use strict';
/**
 * 增长与履约模块
 * 1. 缺货预售：商品允许预订，缺货也能下单；到货后自动配货转待发货
 * 2. 业务员拍照开单：订单关联现场照片（开单留档）
 * 3. 效期催销任务：按批次剩余效期生成任务，指派业务员并跟进处理
 * 4. 门店自提：自提点管理、取货码核销、按门店汇总备货（集单）
 */

module.exports = function install(ctx) {
  const {
    db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS,
    round, deductBatches
  } = ctx;

  const ensure = k => { if (!Array.isArray(db[k])) db[k] = []; };
  ['expiryTasks'].forEach(ensure);
  if (!Array.isArray(db.settings.pickupStores)) db.settings.pickupStores = [];
  if (!db.settings.pickupCfg) db.settings.pickupCfg = { enabled: true, note: '下单后我们会短信通知备货完成，凭取货码到店提货。' };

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

  /* ============================================================ 三、门店自提 */
  route('GET', '/api/pickup/stores', (req, res) => {
    const list = (db.settings.pickupStores || []).filter(s => s.enabled !== false)
      .map(s => ({ id: s.id, name: s.name, address: s.address, phone: s.phone || '', hours: s.hours || '08:30–18:00' }));
    ok(res, { list, enabled: db.settings.pickupCfg.enabled !== false, note: db.settings.pickupCfg.note || '' });
  });

  route('GET', '/api/admin/pickup/stores', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, { list: db.settings.pickupStores, cfg: db.settings.pickupCfg });
  });

  route('PUT', '/api/admin/pickup/stores', async (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    const b = await readBody(req).catch(() => ({}));
    if (b.cfg) {
      db.settings.pickupCfg = {
        enabled: b.cfg.enabled !== false,
        note: String(b.cfg.note || '').slice(0, 120)
      };
    }
    if (Array.isArray(b.list)) {
      const seen = new Set();
      const list = [];
      for (const s of b.list) {
        const name = String(s.name || '').trim();
        const address = String(s.address || '').trim();
        if (!name || !address) continue;
        if (seen.has(name)) continue;
        seen.add(name);
        list.push({
          id: s.id || uid('ps'), name, address,
          phone: String(s.phone || '').trim(), hours: String(s.hours || '').trim() || '08:30–18:00',
          enabled: s.enabled !== false
        });
      }
      db.settings.pickupStores = list;
    }
    audit(req, 'pickup.save', `自提点 ${db.settings.pickupStores.length} 个`, me);
    save(); ok(res, { list: db.settings.pickupStores, cfg: db.settings.pickupCfg });
  });

  const pickupOrders = () => (db.orders || []).filter(o => o.fulfillment === 'pickup' && o.status !== 'cancelled');

  route('GET', '/api/admin/pickup/orders', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    let list = pickupOrders();
    if (query.storeId) list = list.filter(o => o.pickup && o.pickup.storeId === query.storeId);
    if (query.status && query.status !== 'all') list = list.filter(o => o.pickup && o.pickup.status === query.status);
    const rows = list.map(o => {
      const u = userOf(o.userId) || {};
      return {
        id: o.id, orderNo: o.orderNo, status: o.status, pay: o.pay, createdAt: o.createdAt,
        customer: u.company || u.name || '', phone: (o.address && o.address.phone) || u.phone || '',
        pickup: o.pickup, items: (o.items || []).map(i => ({ name: i.name, spec: i.spec, qty: i.qty }))
      };
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    ok(res, { list: rows, total: rows.length });
  });

  /* 集单：按门店汇总待备货数量，打印拣货用 */
  route('GET', '/api/admin/pickup/summary', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const groups = {};
    pickupOrders().filter(o => o.pickup && ['waiting', 'ready'].includes(o.pickup.status)).forEach(o => {
      const key = o.pickup.storeId;
      const g = groups[key] || (groups[key] = { storeId: key, store: o.pickup.name, orders: 0, skus: {} });
      g.orders++;
      (o.items || []).forEach(i => {
        const k = i.productId + '|' + i.spec;
        g.skus[k] = g.skus[k] || { name: i.name, spec: i.spec, qty: 0 };
        g.skus[k].qty += Number(i.qty || 0);
      });
    });
    const list = Object.values(groups).map(g => ({ storeId: g.storeId, store: g.store, orders: g.orders, items: Object.values(g.skus).sort((a, b) => b.qty - a.qty) }));
    ok(res, { list, totalOrders: list.reduce((s, g) => s + g.orders, 0) });
  });

  route('POST', '/api/admin/orders/:id/pickup-ready', (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const o = (db.orders || []).find(x => x.id === Number(p.id));
    if (!o) return fail(res, '订单不存在', 404);
    if (o.fulfillment !== 'pickup') return fail(res, '该订单不是自提订单', 400);
    if (o.paymentStatus !== 'paid' && o.paymentMethod !== 'monthly') return fail(res, '订单尚未收款，暂不能备货', 400);
    o.pickup = o.pickup || {};
    o.pickup.status = 'ready';
    o.pickup.readyAt = nowISO();
    o.timeline = o.timeline || [];
    o.timeline.push({ time: nowISO(), text: `自提备货完成，请凭取货码 ${o.pickup.code} 到 ${o.pickup.name} 提货` });
    save(); ok(res, { order: o });
  });

  route('POST', '/api/admin/orders/:id/pickup-done', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const o = (db.orders || []).find(x => x.id === Number(p.id));
    if (!o) return fail(res, '订单不存在', 404);
    if (o.fulfillment !== 'pickup') return fail(res, '该订单不是自提订单', 400);
    if (!o.pickup || o.pickup.status !== 'ready') return fail(res, '请先点「备货完成」再核销取货码', 400);
    const b = await readBody(req).catch(() => ({}));
    if (String(b.code || '').trim() !== String(o.pickup.code)) return fail(res, '取货码不正确', 400);
    o.pickup.status = 'picked';
    o.pickup.pickedAt = nowISO();
    o.status = 'completed';
    o.completedAt = nowISO();
    o.timeline = o.timeline || [];
    o.timeline.push({ time: nowISO(), text: `已到店提货（取货码核销，操作人 ${me.name}）` });
    save(); ok(res, { order: o });
  });

  /* 客户自助确认已提货（忘记核销时兜底） */
  route('POST', '/api/orders/:id/pickup-confirm', (req, res, p) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const o = (db.orders || []).find(x => x.id === Number(p.id) && x.userId === u.id);
    if (!o) return fail(res, '订单不存在', 404);
    if (o.fulfillment !== 'pickup' || !o.pickup) return fail(res, '该订单不是自提订单', 400);
    if (o.pickup.status !== 'ready') return fail(res, '门店还没备好货', 400);
    o.pickup.status = 'picked';
    o.pickup.pickedAt = nowISO();
    o.status = 'completed';
    o.timeline.push({ time: nowISO(), text: '客户自助确认已提货' });
    save(); ok(res, { order: o });
  });
};