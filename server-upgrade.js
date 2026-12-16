'use strict';
/**
 * 运营升级模块（v5）
 * 1) 常购清单一键下单、业务员按常购带出
 * 2) 账期风控：额度看板、到期分布、逾期榜、催收记录、批量提醒
 * 3) 资质到期：临期/过期看板、三级提醒、过期拦截下单
 * 4) 智能补货采购单：动销测算 → 生成采购单 → 入库回写库存成本
 * 5) 竞品价库：业务员登记、后台对比、图片上传
 * 由 server.js 在 server-ext 之后 require 安装，共享同一份 db 与 route 表。
 */
const crypto = require('crypto');
const tz = require('./server-tz');

module.exports = function install(ctx) {
  const { db, route, ok, fail, save, readBody, currentUser, adminGuard, audit,
    round, DATA_DIR, saveImageBuffer } = ctx;

  const uid = pre => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const nowStr = () => new Date().toISOString();
  const today = () => tz.today();
  const ymd = d => tz.ymd(d);
  const daysFromNow = d => Math.round((new Date(ymd(d) + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 86400000);
  const num = n => (Number.isFinite(Number(n)) ? Number(n) : 0);

  const users = () => (db.users || []);
  const userOf = id => users().find(u => u.id === id) || null;
  const customers = () => users().filter(u => u.role === 'user' && u.active !== false);
  const productOf = id => (db.products || []).find(p => p.id === id) || null;
  const orders = () => (db.orders || []);

  let dirty = false;
  const arr = k => { if (!Array.isArray(db[k])) { db[k] = []; dirty = true; } };
  ['dunningLogs', 'purchaseOrders', 'competitorPrices', 'creditReminders'].forEach(arr);
  db.settings = db.settings || {};
  const comp = db.settings.compliance = db.settings.compliance || {};
  if (comp.blockExpired === undefined) { comp.blockExpired = true; dirty = true; }
  if (comp.blockOverdueOrder === undefined) { comp.blockOverdueOrder = true; dirty = true; }
  if (comp.hidePriceForUnqualified === undefined) { comp.hidePriceForUnqualified = true; dirty = true; }
  if (comp.qualWarnDays == null) { comp.qualWarnDays = 60; dirty = true; }
  if (dirty) save();

  /* ---------------------------------------------------------------- 公共 */
  function pushMsg(userId, type, title, content, link, key) {
    db.messages = Array.isArray(db.messages) ? db.messages : [];
    if (key && db.messages.some(m => m.key === key)) return null;
    const msg = { id: uid('m'), userId, type, title, content: content || '', link: link || '', read: false, createdAt: nowStr() };
    if (key) msg.key = key;
    db.messages.unshift(msg);
    if (db.messages.length > 5000) db.messages.length = 5000;
    return msg;
  }
  const isUnsettledMonthly = o => Boolean(o && o.status !== 'cancelled' && o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled');
  function monthlyOutstanding(userId) {
    return round(orders().filter(o => o.userId === userId && isUnsettledMonthly(o)).reduce((s, o) => s + num(o.pay), 0));
  }
  function creditOf(user) {
    const limit = round(Math.max(0, num(user.creditLimit)));
    const days = Math.max(0, Math.min(180, Math.round(num(user.creditDays == null ? 30 : user.creditDays))));
    const used = monthlyOutstanding(user.id);
    const available = round(Math.max(0, limit - used));
    const ratio = limit > 0 ? Math.round(used / limit * 1000) / 10 : 0;
    return { limit, days, used, available, ratio, warn: limit > 0 && ratio >= 80, over: limit > 0 && used >= limit };
  }

  /* ================================================================
     1. 常购清单：勾选后一键加购
     ================================================================ */
  route('POST', '/api/me/replenish/order', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req).catch(() => ({}));
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) return fail(res, '请先勾选要补货的商品');
    const cart = db.carts[u.id] = Array.isArray(db.carts[u.id]) ? db.carts[u.id] : [];
    const added = [], skipped = [];
    items.forEach(it => {
      const p = productOf(it.productId);
      const sp = p && p.specs.find(s => s.name === it.spec);
      const qty = Math.max(1, Math.round(num(it.qty) || 1));
      if (!p || p.status !== 'on' || !sp || sp.stock <= 0) { skipped.push((p && p.name) || it.productId); return; }
      const want = Math.min(qty, sp.stock);
      const exist = cart.find(c => c.productId === it.productId && c.spec === it.spec);
      if (exist) exist.qty = Math.min(sp.stock, exist.qty + want);
      else cart.push({ productId: it.productId, spec: it.spec, qty: want, checked: true });
      added.push({ productId: it.productId, name: p.name, spec: it.spec, qty: want });
    });
    save();
    ok(res, { added, skipped, cartCount: cart.length, amount: round(cart.reduce((s, c) => { const p = productOf(c.productId); const sp = p && p.specs.find(x => x.name === c.spec); return s + (sp ? sp.price : 0) * c.qty; }, 0)) });
  });

  /* 业务员/后台：查看某客户的常购清单，用于代客下单快速带出 */
  route('GET', '/api/sales/customers/:id/frequent', (req, res, p) => {
    const me = currentUser(req);
    if (!me || (me.role !== 'sales' && me.role !== 'admin')) return fail(res, '无权限', 401);
    const u = userOf(p.id);
    if (!u || u.role !== 'user') return fail(res, '客户不存在', 404);
    if (me.role === 'sales' && u.salesId !== me.id) return fail(res, '只能查看自己名下的客户', 403);
    const stat = {};
    orders().filter(o => o.userId === u.id && o.status !== 'cancelled').forEach(o => {
      (o.items || []).forEach(it => {
        const k = it.productId + '|' + it.spec;
        if (!stat[k]) stat[k] = { productId: it.productId, spec: it.spec, qty: 0, times: 0, lastAt: o.createdAt };
        stat[k].qty += num(it.qty);
        stat[k].times += 1;
        if (o.createdAt > stat[k].lastAt) stat[k].lastAt = o.createdAt;
      });
    });
    const list = Object.values(stat).sort((a, b) => b.times - a.times || b.qty - a.qty).slice(0, 20).map(x => {
      const pr = productOf(x.productId);
      const sp = pr && pr.specs.find(s => s.name === x.spec);
      const avgQty = Math.max(1, Math.round(x.qty / Math.max(1, x.times)));
      return {
        ...x, name: pr ? pr.name : x.productId, img: pr ? pr.img : '',
        price: sp ? sp.price : 0, stock: sp ? sp.stock : 0,
        suggestQty: Math.min(avgQty, sp ? sp.stock : avgQty),
        available: Boolean(pr && pr.status === 'on' && sp && sp.stock > 0)
      };
    });
    ok(res, { customer: { id: u.id, name: u.name, company: u.company || '' }, list });
  });

  /* ================================================================
     2. 账期风控
     ================================================================ */
  function creditBoard() {
    const rows = [];
    customers().forEach(u => {
      const c = creditOf(u);
      const mine = orders().filter(o => o.userId === u.id && isUnsettledMonthly(o));
      const due = mine.map(o => ({
        id: o.id, orderNo: o.orderNo, pay: round(num(o.pay)),
        dueAt: o.settlementDueAt || o.createdAt,
        overdueDays: o.settlementDueAt ? Math.max(0, daysFromNow(o.settlementDueAt) * -1) : 0
      })).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
      const overdue = due.filter(d => d.overdueDays > 0);
      const dueSoon = due.filter(d => d.overdueDays <= 0 && daysFromNow(d.dueAt) <= 7);
      if (!c.limit && !due.length) return;
      rows.push({
        id: u.id, name: u.name, company: u.company || '', phone: u.phone,
        salesId: u.salesId || '', salesName: (userOf(u.salesId) || {}).name || '未分配',
        monthlyEnabled: u.monthlyEnabled === true,
        ...c,
        orders: due.length,
        overdueCount: overdue.length,
        overdueAmount: round(overdue.reduce((s, d) => s + d.pay, 0)),
        dueSoonCount: dueSoon.length,
        dueSoonAmount: round(dueSoon.reduce((s, d) => s + d.pay, 0)),
        nearestDue: due.length ? due[0].dueAt : null,
        nearestOverdueDays: due.length ? due[0].overdueDays : 0,
        lastDunningAt: (db.dunningLogs.filter(d => d.userId === u.id).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || {}).createdAt || null,
        bills: due.slice(0, 8)
      });
    });
    rows.sort((a, b) => b.overdueAmount - a.overdueAmount || b.used - a.used);
    const summary = {
      customers: rows.length,
      used: round(rows.reduce((s, r) => s + r.used, 0)),
      limit: round(rows.reduce((s, r) => s + r.limit, 0)),
      warn: rows.filter(r => r.warn && !r.over).length,
      over: rows.filter(r => r.over).length,
      overdueCustomers: rows.filter(r => r.overdueAmount > 0).length,
      overdueAmount: round(rows.reduce((s, r) => s + r.overdueAmount, 0)),
      dueSoonAmount: round(rows.reduce((s, r) => s + r.dueSoonAmount, 0))
    };
    summary.ratio = summary.limit ? Math.round(summary.used / summary.limit * 1000) / 10 : 0;
    return { summary, list: rows };
  }

  route('GET', '/api/admin/credit/board', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, creditBoard());
  });

  route('POST', '/api/admin/credit/:userId/dunning', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const u = userOf(p.userId);
    if (!u || u.role !== 'user') return fail(res, '客户不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const channel = ['phone', 'wechat', 'visit', 'sms'].includes(b.channel) ? b.channel : 'phone';
    const note = String(b.note || '').trim();
    const c = creditOf(u);
    const log = {
      id: uid('dun'), userId: u.id, userName: u.name, channel, note,
      amount: c.used, overdueDays: 0, by: admin.name, createdAt: nowStr()
    };
    const mine = orders().filter(o => o.userId === u.id && isUnsettledMonthly(o));
    const overdue = mine.filter(o => o.settlementDueAt && daysFromNow(o.settlementDueAt) < 0);
    log.overdueDays = overdue.length ? Math.max(...overdue.map(o => -daysFromNow(o.settlementDueAt))) : 0;
    db.dunningLogs.unshift(log);
    const chText = { phone: '电话', wechat: '微信', visit: '上门', sms: '短信' }[channel];
    pushMsg(u.id, 'credit', '账期回款提醒',
      `你有 ${money2(c.used)} 月结货款待结清${log.overdueDays > 0 ? `，其中已逾期 ${log.overdueDays} 天` : ''}。${note || '请尽快安排回款，谢谢配合。'}`,
      '/#/mine?tab=frequent');
    if (u.salesId) pushMsg(u.salesId, 'credit', '客户催收待跟进', `${u.name}${u.company ? ' · ' + u.company : ''} 已由 ${admin.name} 发起${chText}催收，欠款 ${money2(c.used)}`, '/sales');
    audit(req, 'credit.dunning', `${u.name} ${chText} 催收 ${c.used} 元`);
    save();
    ok(res, { log, credit: c });
  });

  function money2(n) { return '¥' + Number(n || 0).toFixed(2); }

  /* 批量生成到期提醒：到期前 7/3/1 天、逾期当日，每单每档只发一次 */
  route('POST', '/api/admin/credit/remind', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, scanCreditReminders(true));
  });

  function scanCreditReminders(force) {
    let created = 0;
    const touched = [];
    orders().filter(isUnsettledMonthly).forEach(o => {
      if (!o.settlementDueAt) return;
      const left = daysFromNow(o.settlementDueAt);
      const u = userOf(o.userId); if (!u) return;
      let stage = null;
      if (left < 0) stage = 'overdue';
      else if (left <= 1) stage = 'd1';
      else if (left <= 3) stage = 'd3';
      else if (left <= 7) stage = 'd7';
      if (!stage) return;
      const key = `credit:${o.id}:${stage}`;
      if (!force && db.messages.some(m => m.key === key)) return;
      const text = stage === 'overdue'
        ? `月结订单 ${o.orderNo} 已逾期 ${-left} 天，金额 ${money2(o.pay)}，请尽快回款`
        : `月结订单 ${o.orderNo} 将在 ${left} 天后（${ymd(o.settlementDueAt)}）到期，金额 ${money2(o.pay)}`;
      if (pushMsg(u.id, 'credit', stage === 'overdue' ? '月结货款已逾期' : '月结货款即将到期', text, '/#/orders', key)) created += 1;
      if (u.salesId && pushMsg(u.salesId, 'credit', '客户账期提醒', `${u.name}：${text}`, '/sales', key + ':' + u.salesId)) created += 1;
      touched.push(o.orderNo);
    });
    if (created) save();
    return { created, orders: touched.length };
  }

  /* 客户侧：我的账期 */
  route('GET', '/api/me/credit', (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const c = creditOf(u);
    const bills = orders().filter(o => o.userId === u.id && isUnsettledMonthly(o))
      .map(o => ({ orderNo: o.orderNo, pay: round(num(o.pay)), dueAt: o.settlementDueAt || o.createdAt, overdueDays: o.settlementDueAt ? Math.max(0, -daysFromNow(o.settlementDueAt)) : 0 }))
      .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
    ok(res, { monthlyEnabled: u.monthlyEnabled === true, ...c, bills });
  });

  /* ================================================================
     3. 资质到期
     ================================================================ */
  function qualDocsOf(u) {
    return (u.qualifications || []).filter(q => q.status !== 'rejected');
  }
  function qualState(u) {
    const docs = qualDocsOf(u);
    const withExp = docs.filter(d => d.expireDate);
    const expired = withExp.filter(d => daysFromNow(d.expireDate) < 0);
    const expiring = withExp.filter(d => { const l = daysFromNow(d.expireDate); return l >= 0 && l <= num(comp.qualWarnDays || 60); });
    return { docs, expired, expiring, allExpired: withExp.length > 0 && expired.length === withExp.length };
  }

  route('GET', '/api/admin/qualifications/expiry', (req, res) => {
    if (!adminGuard(req, res)) return;
    const rows = [];
    customers().forEach(u => {
      const st = qualState(u);
      if (!st.expired.length && !st.expiring.length) return;
      rows.push({
        id: u.id, name: u.name, company: u.company || '', phone: u.phone,
        status: u.qualStatus || 'approved',
        salesName: (userOf(u.salesId) || {}).name || '',
        expired: st.expired.map(d => ({ id: d.id, name: d.name, expireDate: d.expireDate, days: daysFromNow(d.expireDate) })),
        expiring: st.expiring.map(d => ({ id: d.id, name: d.name, expireDate: d.expireDate, days: daysFromNow(d.expireDate) })),
        blocked: Boolean(comp.blockExpired && st.allExpired)
      });
    });
    rows.sort((a, b) => (b.expired.length - a.expired.length) || (a.expiring[0] && b.expiring[0] ? a.expiring[0].days - b.expiring[0].days : 0));
    ok(res, { list: rows, blockExpired: comp.blockExpired !== false, warnDays: num(comp.qualWarnDays || 60) });
  });

  route('POST', '/api/admin/qualifications/remind', (req, res) => {
    if (!adminGuard(req, res)) return;
    let created = 0;
    customers().forEach(u => {
      const st = qualState(u);
      st.docs.forEach(d => {
        if (!d.expireDate) return;
        const left = daysFromNow(d.expireDate);
        let stage = null;
        if (left < 0) stage = 'expired';
        else if (left <= 7) stage = 'd7';
        else if (left <= 30) stage = 'd30';
        else if (left <= num(comp.qualWarnDays || 60)) stage = 'd60';
        if (!stage) return;
        const key = `qual:${u.id}:${d.id}:${stage}`;
        const text = left < 0
          ? `${d.name} 已于 ${d.expireDate} 到期，请尽快上传新证照，否则将无法下单`
          : `${d.name} 将于 ${d.expireDate} 到期（还剩 ${left} 天），请提前换证`;
        if (pushMsg(u.id, 'qual', left < 0 ? '证照已过期' : '证照即将到期', text, '/#/mine?tab=qual', key)) created += 1;
        if (u.salesId && pushMsg(u.salesId, 'qual', '客户证照提醒', `${u.name}${u.company ? ' · ' + u.company : ''}：${text}`, '/sales', key + ':' + u.salesId)) created += 1;
      });
    });
    if (created) save();
    ok(res, { created });
  });

  /* 后台改某份证照的到期日（录错时修正） */
  route('PUT', '/api/admin/qualifications/:userId/expire', async (req, res, p) => {
    if (!adminGuard(req, res)) return;
    const u = userOf(p.userId); if (!u) return fail(res, '客户不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const doc = (u.qualifications || []).find(q => q.id === b.docId);
    if (!doc) return fail(res, '证照不存在', 404);
    const d = String(b.expireDate || '').trim();
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) return fail(res, '到期日格式应为 YYYY-MM-DD');
    doc.expireDate = d;
    save(); ok(res, { doc });
  });

  /* 过期拦截：挂到合规网关后面，不影响原有首营校验 */
  const prevGate = ctx.HOOKS && typeof ctx.HOOKS.complianceGate === 'function' ? ctx.HOOKS.complianceGate : null;
  if (ctx.HOOKS) {
    ctx.HOOKS.complianceGate = user => {
      const base = prevGate ? prevGate(user) : '';
      if (base) return base;
      if (!user || user.role !== 'user') return '';
      if (comp.blockExpired === false) return '';
      const st = qualState(user);
      if (st.allExpired) return '证照已过期（' + st.expired.map(d => `${d.name} ${d.expireDate}`).join('、') + '），请上传新证照后再下单';
      /* 月结货款逾期：结清前不允许再下单 */
      if (comp.blockOverdueOrder !== false) {
        const nowT = Date.now();
        const od = orders().filter(o => o.userId === user.id && o.status !== 'cancelled'
          && (o.paymentMethod === 'monthly' || o.payMethod === 'monthly')
          && o.paymentStatus !== 'settled' && o.settlementDueAt
          && new Date(o.settlementDueAt).getTime() < nowT);
        if (od.length) {
          const money = od.reduce((s, o) => s + num(o.pay), 0);
          const days = Math.max(...od.map(o => Math.ceil((nowT - new Date(o.settlementDueAt).getTime()) / 86400000)));
          return `你有 ${od.length} 笔月结货款共 ${money2(money)} 已逾期 ${days} 天，请结清后再下单`;
        }
      }
      return '';
    };
  }

  /* ================================================================
     4. 智能补货采购单
     ================================================================ */
  function salesWindow(days) {
    const from = Date.now() - days * 86400000;
    const stat = {};
    orders().filter(o => o.status !== 'cancelled' && new Date(o.paidAt || o.createdAt).getTime() >= from).forEach(o => {
      (o.items || []).forEach(it => {
        const k = it.productId + '|' + it.spec;
        stat[k] = (stat[k] || 0) + num(it.qty);
      });
    });
    return stat;
  }

  route('GET', '/api/admin/purchase/suggest', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const cover = Math.max(7, Math.min(120, Math.round(num((query || {}).cover) || 30)));
    const showAll = String((query || {}).all || '') === '1';
    const s30 = salesWindow(30), s60 = salesWindow(60);
    const rows = [];
    (db.products || []).forEach(pr => {
      if (pr.status !== 'on') return;
      pr.specs.forEach(sp => {
        const k = pr.id + '|' + sp.name;
        const d30 = num(s30[k]) / 30;
        const d60 = num(s60[k]) / 60;
        const daily = Math.round(((d30 * 0.6 + d60 * 0.4) + Number.EPSILON) * 100) / 100;
        const stock = num(sp.stock);
        const coverDays = daily > 0 ? Math.round(stock / daily * 10) / 10 : 999;
        const target = Math.ceil(daily * cover);
        const need = Math.max(0, target - stock);
        if (!need && coverDays >= cover && !showAll) return;
        rows.push({
          productId: pr.id, name: pr.name, spec: sp.name, img: pr.img,
          stock, daily, coverDays: coverDays === 999 ? null : coverDays,
          sales30: num(s30[k]), sales60: num(s60[k]),
          suggestQty: need, cost: round(num(sp.cost || pr.cost || 0)), price: round(num(sp.price)),
          amount: round(need * num(sp.cost || pr.cost || 0))
        });
      });
    });
    rows.sort((a, b) => (a.coverDays == null ? 999 : a.coverDays) - (b.coverDays == null ? 999 : b.coverDays));
    ok(res, {
      cover, count: rows.length,
      amount: round(rows.reduce((s, r) => s + r.amount, 0)),
      rows,
      history: db.purchaseOrders.slice(0, 20)
    });
  });

  route('POST', '/api/admin/purchase/orders', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req).catch(() => ({}));
    const items = (Array.isArray(b.items) ? b.items : []).filter(it => num(it.qty) > 0).map(it => {
      const pr = productOf(it.productId);
      const sp = pr && pr.specs.find(s => s.name === it.spec);
      return {
        productId: it.productId, name: pr ? pr.name : '', spec: it.spec,
        qty: Math.round(num(it.qty)), cost: round(num(it.cost || (sp && sp.cost))),
        amount: round(Math.round(num(it.qty)) * num(it.cost || (sp && sp.cost)))
      };
    });
    if (!items.length) return fail(res, '请至少勾选一个商品');
    const seq = (db.seq.purchase = num(db.seq.purchase) + 1);
    const order = {
      id: uid('po'), no: 'CG' + today().replace(/-/g, '') + String(seq).padStart(4, '0'),
      supplier: String(b.supplier || '').trim(), remark: String(b.remark || '').trim(),
      items, amount: round(items.reduce((s, x) => s + x.amount, 0)),
      status: 'draft', by: admin.name, createdAt: nowStr()
    };
    db.purchaseOrders.unshift(order);
    audit(req, 'purchase.create', `${order.no} ${items.length} 项 ${order.amount} 元`);
    save(); ok(res, { order });
  });

  route('POST', '/api/admin/purchase/orders/:id/status', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const order = db.purchaseOrders.find(o => o.id === p.id);
    if (!order) return fail(res, '采购单不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const status = String(b.status || '');
    if (!['draft', 'ordered', 'received', 'cancelled'].includes(status)) return fail(res, '状态不正确');
    if (status === 'received' && order.status !== 'received') {
      order.items.forEach(it => {
        const pr = productOf(it.productId); if (!pr) return;
        const sp = pr.specs.find(s => s.name === it.spec); if (!sp) return;
        sp.stock = num(sp.stock) + num(it.qty);
        if (it.cost > 0) sp.cost = it.cost;
      });
      db.products.forEach(pr => {
        if (order.items.some(it => it.productId === pr.id)) {
          pr.stock = pr.specs.reduce((s, sp) => s + num(sp.stock), 0);
        }
      });
      order.receivedAt = nowStr();
      order.receivedBy = admin.name;
      if (ctx.HOOKS && ctx.HOOKS.presaleAllocate) { try { ctx.HOOKS.presaleAllocate(); } catch (e) { } }
    }
    order.status = status;
    order.updatedAt = nowStr();
    audit(req, 'purchase.status', `${order.no} → ${status}`);
    save(); ok(res, { order });
  });

  /* ================================================================
     5. 竞品价库
     ================================================================ */
  function saveDataUrl(data) {
    const m = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
    if (!m) return null;
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > 5 * 1024 * 1024) return null;
    const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' }[m[1]];
    return saveImageBuffer(buf, ext, 'c');
  }

  route('POST', '/api/sales/upload', async (req, res) => {
    const me = currentUser(req);
    if (!me || (me.role !== 'sales' && me.role !== 'admin')) return fail(res, '无权限', 401);
    const b = await readBody(req, 9e6);
    const saved = saveDataUrl(b.data);
    if (!saved) return fail(res, '只支持 5MB 以内的 JPG / PNG / WebP / GIF 图片');
    save();
    ok(res, { url: saved.url, size: saved.size });
  });

  route('GET', '/api/sales/competitor-prices', (req, res, p, query) => {
    const me = currentUser(req);
    if (!me || (me.role !== 'sales' && me.role !== 'admin')) return fail(res, '无权限', 401);
    const kw = String((query || {}).keyword || '').trim();
    let list = db.competitorPrices.slice();
    if (me.role === 'sales') list = list.filter(x => x.salesId === me.id);
    if (kw) list = list.filter(x => (x.productName + x.shopName + x.note).includes(kw));
    ok(res, { list: list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 100) });
  });

  route('POST', '/api/sales/competitor-prices', async (req, res) => {
    const me = currentUser(req);
    if (!me || (me.role !== 'sales' && me.role !== 'admin')) return fail(res, '无权限', 401);
    const b = await readBody(req).catch(() => ({}));
    const productName = String(b.productName || '').trim();
    const price = round(num(b.price));
    if (!productName) return fail(res, '请填写竞品品名');
    if (!(price > 0)) return fail(res, '请填写有效价格');
    const rec = {
      id: uid('cp'), productName, spec: String(b.spec || '').trim(), price,
      shopName: String(b.shopName || '').trim(), customerId: String(b.customerId || ''),
      ourProductId: String(b.ourProductId || ''), note: String(b.note || '').trim(),
      photo: String(b.photo || ''), salesId: me.id, salesName: me.name, createdAt: nowStr()
    };
    db.competitorPrices.unshift(rec);
    save(); ok(res, { record: rec });
  });

  route('GET', '/api/admin/competitor-prices', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const kw = String((query || {}).keyword || '').trim();
    let list = db.competitorPrices.slice();
    if (kw) list = list.filter(x => (x.productName + x.shopName + x.note + x.salesName).includes(kw));
    /* 与我方最近价对比 */
    list = list.map(x => {
      const pr = x.ourProductId ? productOf(x.ourProductId) : (db.products || []).find(p => p.name.includes(x.productName) || x.productName.includes(p.name));
      const sp = pr && pr.specs[0];
      const ours = sp ? round(num(sp.price)) : null;
      return { ...x, ourProductId: pr ? pr.id : '', ourName: pr ? pr.name : '', ourPrice: ours, diff: ours == null ? null : round(x.price - ours), diffRate: ours ? Math.round((x.price - ours) / ours * 1000) / 10 : null };
    });
    ok(res, { list: list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 200), count: list.length });
  });

  route('DELETE', '/api/admin/competitor-prices/:id', (req, res, p) => {
    if (!adminGuard(req, res)) return;
    const i = db.competitorPrices.findIndex(x => x.id === p.id);
    if (i < 0) return fail(res, '记录不存在', 404);
    db.competitorPrices.splice(i, 1);
    save(); ok(res, {});
  });

  /* ================================================================
     定时扫描：账期到期 + 资质临期（启动后 5 秒跑一次，之后每 6 小时）
     ================================================================ */
  function runScan() {
    try {
      const r1 = scanCreditReminders(false);
      let created = 0;
      customers().forEach(u => {
        const st = qualState(u);
        st.docs.forEach(d => {
          if (!d.expireDate) return;
          const left = daysFromNow(d.expireDate);
          let stage = null;
          if (left < 0) stage = 'expired';
          else if (left <= 7) stage = 'd7';
          else if (left <= 30) stage = 'd30';
          else if (left <= num(comp.qualWarnDays || 60)) stage = 'd60';
          if (!stage) return;
          const key = `qual:${u.id}:${d.id}:${stage}`;
          const text = left < 0 ? `${d.name} 已于 ${d.expireDate} 到期，请尽快上传新证照` : `${d.name} 将于 ${d.expireDate} 到期（还剩 ${left} 天），请提前换证`;
          if (pushMsg(u.id, 'qual', left < 0 ? '证照已过期' : '证照即将到期', text, '/#/mine?tab=qual', key)) created += 1;
        });
      });
      if (created) save();
      if (created || r1.created) console.log(`[upgrade] 自动提醒：账期 ${r1.created} 条，资质 ${created} 条`);
    } catch (e) {
      console.error('[upgrade] 扫描失败', e.message);
    }
  }
  const t = setTimeout(runScan, 5000);
  if (t.unref) t.unref();
  const it = setInterval(runScan, 6 * 3600 * 1000);
  if (it.unref) it.unref();

  console.log('[upgrade] 已加载：常购复购 / 账期风控 / 资质到期 / 采购补货 / 竞品价库');
};