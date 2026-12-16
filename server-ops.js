'use strict';
/**
 * 运营中心（v7）
 * 定位：只做「让客户多下单、让业务员好开单」，不重复 ERP 的采购/验收/应付/GSP 记录。
 * 1) 客户分层：按最近下单、频次、金额自动打标（大客户・活跃・沉睡・流失风险・已流失・未开单）
 * 2) 流失预警：超 N 天未下单自动进唤醒名单，可一键发站内消息，留发送记录
 * 3) 动销看板：近 N 天零动销、滞销库存金额、周转天数、毛利榜、高销低毛
 * 4) 运营日报：GMV・客单价・活跃客户・新客・复购率・TOP 品种，含昨日与上周同日对比
 * 5) 今日动作清单：把上面几张表收成「今天该打的电话、该清的货、该追的单」
 * 由 server.js 在 server-plus 之后 require 安装，共享同一份 db 与 route 表。
 */
const tz = require('./server-tz');

module.exports = function install(ctx) {
  const { db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, round } = ctx;

  const DAY = 86400e3;
  const num = n => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const str = v => String(v == null ? '' : v).trim();
  const uid = pre => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const users = () => (db.users || []);
  const products = () => (db.products || []);
  const orders = () => (db.orders || []);
  const today = () => tz.today();

  db.settings = db.settings || {};
  db.opsWakeLog = Array.isArray(db.opsWakeLog) ? db.opsWakeLog : [];
  save();

  const SEG_TEXT = { vip: '大客户', active: '活跃', sleep: '沉睡', risk: '流失风险', lost: '已流失', new0: '新客未开单', never: '从未下单' };
  const SEG_ORDER = ['vip', 'active', 'sleep', 'risk', 'lost', 'new0', 'never'];
  /* 大客户门槛：累计采购额达到该值且近期有单，按经验药店一年量级取 5000，可在设置里改 */
  const bigAmount = () => Math.max(1, num((db.settings.ops || {}).bigAmount) || 5000);

  const dayOf = ts => (ts ? tz.ymd(ts) : '');
  const gapDays = day => (day ? Math.round((Date.parse(today() + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / DAY) : null);
  const isBiz = o => ['paid', 'shipped', 'completed'].includes(o.status);
  const cname = u => str(u.company) || str(u.name) || '客户';
  const salesNameOf = id => {
    const s = users().find(x => x.id === id);
    return s ? (str(s.name) || str(s.phone)) : '';
  };
  const orderCost = o => round(((o.items) || []).reduce((s, i) => {
    const c = i.cost != null ? num(i.cost) : num(((products().find(p => p.id === i.productId)) || {}).cost);
    return s + c * num(i.qty);
  }, 0));

  function pushMsg(userId, type, title, content, link) {
    if (!Array.isArray(db.messages)) db.messages = [];
    const msg = { id: uid('m'), userId, type, title, content: content || '', link: link || '', read: false, createdAt: new Date().toISOString() };
    db.messages.unshift(msg);
    if (db.messages.length > 8000) db.messages.length = 8000;
    return msg;
  }

  /* ---------------- 客户指标（一次算完，各接口共用口径） ---------------- */
  function creditOf(u) {
    const list = orders().filter(o => o.userId === u.id && o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status !== 'cancelled' && o.status !== 'pending');
    const used = round(list.reduce((s, o) => s + num(o.pay), 0));
    const limit = num(u.creditLimit);
    const overdue = list.filter(o => o.settlementDueAt && gapDays(dayOf(o.settlementDueAt)) > 0);
    return { limit, used, available: round(Math.max(0, limit - used)), ratio: limit ? Math.round(used / limit * 1000) / 10 : 0, overdueCount: overdue.length, overdueAmount: round(overdue.reduce((s, o) => s + num(o.pay), 0)) };
  }

  function segOf(r) {
    const gap = r.lastAt ? gapDays(dayOf(r.lastAt)) : null;
    if (!r.orders) {
      const d = gapDays(dayOf(r.u.createdAt));
      return (d != null && d <= 3) ? 'new0' : 'never';
    }
    if (gap <= 30) return r.amount >= bigAmount() ? 'vip' : 'active';
    if (gap <= 60) return 'sleep';
    if (gap <= 90) return 'risk';
    return 'lost';
  }

  let statCache = null;
  function customerStats(force) {
    if (statCache && !force) return statCache;
    const rows = users().filter(u => u.role === 'user' && u.active !== false).map(u => ({
      u, orders: 0, amount: 0, gross: 0, lastAt: null, amt30: 0, amt90: 0, ord90: 0
    }));
    const idx = new Map(rows.map(r => [r.u.id, r]));
    orders().filter(isBiz).forEach(o => {
      const r = idx.get(o.userId);
      if (!r) return;
      const pay = num(o.pay);
      r.orders += 1; r.amount += pay; r.gross += pay - orderCost(o);
      const t = Date.parse(o.createdAt) || 0;
      if (!r.lastAt || t > r.lastAt) r.lastAt = t;
      const g = gapDays(dayOf(o.createdAt));
      if (g != null && g <= 30) r.amt30 += pay;
      if (g != null && g <= 90) { r.amt90 += pay; r.ord90 += 1; }
    });
    statCache = rows.map(r => {
      const gap = r.lastAt ? gapDays(dayOf(r.lastAt)) : null;
      const seg = segOf(r);
      const cr = creditOf(r.u);
      const licenseGap = r.u.licenseExpiry ? gapDays(String(r.u.licenseExpiry).slice(0, 10)) : null;
      return {
        userId: r.u.id, name: str(r.u.name), company: str(r.u.company), display: cname(r.u), phone: str(r.u.phone),
        tier: str(r.u.tier), qualStatus: str(r.u.qualStatus), salesId: str(r.u.salesId), salesName: salesNameOf(r.u.salesId),
        orders: r.orders, amount: round(r.amount), gross: round(r.gross),
        amt30: round(r.amt30), amt90: round(r.amt90), ord90: r.ord90,
        lastAt: r.lastAt ? new Date(r.lastAt).toISOString() : null,
        lastGap: gap, seg, segText: SEG_TEXT[seg],
        creditLimit: cr.limit, creditUsed: cr.used, creditRatio: cr.ratio,
        overdueCount: cr.overdueCount, overdueAmount: cr.overdueAmount,
        licenseGap
      };
    });
    return statCache;
  }
  const clearStat = () => { statCache = null; };

  /* ---------------- 1) 客户分层 ---------------- */
  route('GET', '/api/admin/ops/segments', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const all = customerStats(true);
    let list = all;
    if (str(query.seg)) list = list.filter(x => x.seg === str(query.seg));
    if (str(query.salesId)) list = list.filter(x => x.salesId === str(query.salesId));
    if (str(query.kw)) {
      const k = str(query.kw).toLowerCase();
      list = list.filter(x => [x.name, x.company, x.phone].join(' ').toLowerCase().includes(k));
    }
    /* 段卡片始终按全量算，切筛选时数字不跳动 */
    const segs = SEG_ORDER.map(k => {
      const rows = all.filter(x => x.seg === k);
      return { key: k, name: SEG_TEXT[k], count: rows.length, amount: round(rows.reduce((s, x) => s + x.amount, 0)), amt90: round(rows.reduce((s, x) => s + x.amt90, 0)) };
    });
    const sorted = list.slice().sort((a, b) => b.amount - a.amount);
    ok(res, {
      bigAmount: bigAmount(),
      total: all.length,
      segments: segs,
      activeCount: all.filter(x => x.seg === 'vip' || x.seg === 'active').length,
      activeRate: all.length ? Math.round(all.filter(x => x.seg === 'vip' || x.seg === 'active').length / all.length * 1000) / 10 : 0,
      list: sorted.slice(0, num(query.limit) || 200)
    });
  });

  /* ---------------- 2) 流失预警 + 一键唤醒 ---------------- */
  route('GET', '/api/admin/ops/churn', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const days = Math.min(365, Math.max(7, num(query.days) || 45));
    const rows = customerStats(true).filter(x => {
      if (!x.orders) return (x.lastGap === null) && gapDays(dayOf(x.u.createdAt)) >= 7;
      return x.lastGap >= days;
    });
    rows.sort((a, b) => b.amount - a.amount);
    ok(res, {
      days,
      count: rows.length,
      amount: round(rows.reduce((s, x) => s + x.amount, 0)),
      amt90: round(rows.reduce((s, x) => s + x.amt90, 0)),
      list: rows.slice(0, 200).map(x => ({
        userId: x.userId, display: x.display, phone: x.phone, salesName: x.salesName,
        seg: x.seg, segText: x.segText, orders: x.orders, amount: x.amount,
        lastAt: x.lastAt, lastGap: x.lastGap,
        reason: x.orders ? `已 ${x.lastGap} 天未下单` : '注册后一直没开单'
      })),
      recentWakes: (db.opsWakeLog || []).slice(0, 10)
    });
  });

  route('POST', '/api/admin/ops/wake', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req).catch(() => ({}));
    const ids = Array.isArray(b.userIds) ? b.userIds.map(String).slice(0, 200) : [];
    const seg = str(b.seg);
    const title = str(b.title) || '专属补货提醒';
    const text = str(b.text) || '最近有一批常用品种到货，价格有优势，需要我按你上月用量配一单吗？';
    let targets = customerStats(true);
    if (ids.length) targets = targets.filter(x => ids.includes(x.userId));
    else if (seg) targets = targets.filter(x => x.seg === seg);
    else return fail(res, '请选择要唤醒的客户');
    if (!targets.length) return fail(res, '没有符合条件的客户', 404);
    let sent = 0;
    targets.forEach(t => {
      pushMsg(t.userId, 'marketing', title, text, '/#/products');
      sent += 1;
    });
    const log = { id: uid('wake'), title, text, count: sent, seg: seg || 'ids', by: str(admin.name) || '管理员', at: new Date().toISOString(), userIds: targets.map(t => t.userId).slice(0, 200) };
    db.opsWakeLog.unshift(log);
    if (db.opsWakeLog.length > 200) db.opsWakeLog.length = 200;
    audit(req, 'ops.wake', `唤醒 ${sent} 位客户：${title}`);
    save();
    ok(res, { sent, log: { ...log, userIds: undefined } });
  });

  /* ---------------- 3) 动销看板 ---------------- */
  function soldMap(fromDay) {
    const map = new Map();
    orders().filter(isBiz).forEach(o => {
      if (dayOf(o.createdAt) < fromDay) return;
      (o.items || []).forEach(i => {
        if (i.isGift) return;
        const cur = map.get(i.productId) || { qty: 0, amount: 0, gross: 0, orders: 0, lastAt: null };
        const c = i.cost != null ? num(i.cost) : num(((products().find(p => p.id === i.productId)) || {}).cost);
        cur.qty += num(i.qty);
        cur.amount += num(i.price) * num(i.qty);
        cur.gross += (num(i.price) - c) * num(i.qty);
        cur.orders += 1;
        const t = Date.parse(o.createdAt) || 0;
        if (!cur.lastAt || t > cur.lastAt) cur.lastAt = t;
        map.set(i.productId, cur);
      });
    });
    return map;
  }

  function slowBoard(days) {
    const from = tz.addDaysYmd(today(), -(days - 1));
    const from90 = tz.addDaysYmd(today(), -89);
    const sold = soldMap(from);
    const sold90 = soldMap(from90);
    const onSale = products().filter(p => p.status === 'on');
    const dull = [];
    let dullValue = 0;
    let allStockValue = 0;
    onSale.forEach(p => {
      const stock = num(p.stock);
      const value = round(stock * num(p.cost));
      allStockValue += value;
      if (stock > 0 && !sold.has(p.id)) {
        dullValue += value;
        const s90 = num((sold90.get(p.id) || {}).qty);
        dull.push({
          id: p.id, name: p.name, spec: str(((p.specs || [])[0] || {}).name) || str(p.spec),
          stock, cost: num(p.cost), price: num(p.price), value,
          day90: s90 ? Math.round(s90 / 90 * 100) / 100 : 0,
          turnDays: s90 ? Math.round(stock / (s90 / 90)) : null,
          catId: str(p.catId)
        });
      }
    });
    dull.sort((a, b) => b.value - a.value);
    const soldList = [...sold.entries()].map(([id, v]) => {
      const p = products().find(x => x.id === id) || {};
      return {
        id, name: p.name || '（已下架品种）', qty: v.qty, amount: round(v.amount), gross: round(v.gross),
        rate: v.amount > 0 ? Math.round(v.gross / v.amount * 1000) / 10 : 0,
        lastAt: v.lastAt ? new Date(v.lastAt).toISOString() : null
      };
    });
    const byAmount = soldList.slice().sort((a, b) => b.amount - a.amount);
    const byGross = soldList.slice().sort((a, b) => b.gross - a.gross);
    /* 周转：在售且有库存，按近 90 天日均算，取最慢的前 20 个（不含零动销，零动销在上面单列） */
    const turning = onSale.filter(p => num(p.stock) > 0 && sold90.has(p.id)).map(p => {
      const d = num((sold90.get(p.id) || {}).qty) / 90;
      return { id: p.id, name: p.name, stock: num(p.stock), day90: Math.round(d * 100) / 100, turnDays: d > 0 ? Math.round(num(p.stock) / d) : null };
    }).sort((a, b) => (b.turnDays || 0) - (a.turnDays || 0)).slice(0, 20);

    const hotLowMargin = byAmount.slice(0, 30).filter(x => x.rate < 10).slice(0, 10);
    return {
      days,
      range: { from, to: today() },
      summary: {
        onSaleCount: onSale.length,
        soldCount: soldList.length,
        moveRate: onSale.length ? Math.round(soldList.length / onSale.length * 1000) / 10 : 0,
        dullCount: dull.length,
        dullValue: round(dullValue),
        stockValue: round(allStockValue),
        dullShare: allStockValue > 0 ? Math.round(dullValue / allStockValue * 1000) / 10 : 0
      },
      dull: dull.slice(0, 40),
      top: byAmount.slice(0, 12),
      topGross: byGross.slice(0, 10),
      slowTurn: turning,
      hotLowMargin
    };
  }

  route('GET', '/api/admin/ops/slow', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const days = Math.min(180, Math.max(7, num(query.days) || 30));
    ok(res, slowBoard(days));
  });

  /* ---------------- 4) 运营日报 ---------------- */
  function dayStat(day) {
    const os = orders().filter(o => isBiz(o) && dayOf(o.createdAt) === day);
    const gmv = round(os.reduce((s, o) => s + num(o.pay), 0));
    const cost = round(os.reduce((s, o) => s + orderCost(o), 0));
    const byUser = {};
    os.forEach(o => { byUser[o.userId] = (byUser[o.userId] || 0) + 1; });
    const custIds = Object.keys(byUser);
    const repeatOrders = Object.values(byUser).reduce((s, n) => s + (n > 1 ? n - 1 : 0), 0);
    const newCustomers = users().filter(u => u.role === 'user' && dayOf(u.createdAt) === day).length;
    const prodMap = new Map();
    os.forEach(o => (o.items || []).forEach(i => {
      if (i.isGift) return;
      const cur = prodMap.get(i.productId) || { id: i.productId, name: i.name, qty: 0, amount: 0 };
      cur.qty += num(i.qty); cur.amount += num(i.price) * num(i.qty);
      prodMap.set(i.productId, cur);
    }));
    const salesMap = new Map();
    os.forEach(o => {
      const sid = str(o.salesId) || str(((users().find(u => u.id === o.userId)) || {}).salesId) || 'none';
      const name = str(o.salesName) || salesNameOf(sid) || '平台直营';
      const cur = salesMap.get(sid) || { id: sid, name, orders: 0, amount: 0 };
      cur.orders += 1; cur.amount += num(o.pay);
      salesMap.set(sid, cur);
    });
    return {
      day, gmv, cost, gross: round(gmv - cost),
      grossRate: gmv > 0 ? Math.round((gmv - cost) / gmv * 1000) / 10 : 0,
      orders: os.length,
      aov: os.length ? round(gmv / os.length) : 0,
      customers: custIds.length,
      newCustomers,
      repeatOrders,
      repeatRate: os.length ? Math.round(repeatOrders / os.length * 1000) / 10 : 0,
      topProducts: [...prodMap.values()].map(x => ({ ...x, amount: round(x.amount) })).sort((a, b) => b.amount - a.amount).slice(0, 5),
      topSales: [...salesMap.values()].map(x => ({ ...x, amount: round(x.amount) })).sort((a, b) => b.amount - a.amount).slice(0, 3)
    };
  }

  function abnormal() {
    const now = Date.now();
    const overShip = orders().filter(o => o.status === 'paid' && (now - (Date.parse(o.createdAt) || now)) > 24 * 3600e3);
    const monthly = orders().filter(o => o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status !== 'cancelled' && o.status !== 'pending' && o.settlementDueAt && gapDays(dayOf(o.settlementDueAt)) > 0);
    const openTickets = (db.tickets || []).filter(t => t.status === 'open');
    const todayStr = today();
    const refunds = (db.refunds || []).filter(r => dayOf(r.createdAt) === todayStr);
    const returns = (db.returns || []).filter(r => dayOf(r.createdAt) === todayStr);
    return {
      overShip: overShip.length,
      overShipAmount: round(overShip.reduce((s, o) => s + num(o.pay), 0)),
      overShipList: overShip.slice(0, 10).map(o => ({ orderNo: o.orderNo, pay: num(o.pay), hours: Math.round((now - (Date.parse(o.createdAt) || now)) / 3600e3) })),
      monthlyOverdue: monthly.length,
      monthlyOverdueAmount: round(monthly.reduce((s, o) => s + num(o.pay), 0)),
      openTickets: openTickets.length,
      refunds: refunds.length,
      returns: returns.length
    };
  }

  route('GET', '/api/admin/ops/daily', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(str(query.date)) ? str(query.date) : today();
    const yest = tz.addDaysYmd(day, -1);
    const lastWeek = tz.addDaysYmd(day, -7);
    const cur = dayStat(day);
    const y = dayStat(yest);
    const lw = dayStat(lastWeek);
    /* 基数为 0 时不给百分比，避免「↑0.0%」「↑100%」这种看着奇怪的数 */
    const mom = (a, b) => (b > 0 ? Math.round((a - b) / b * 1000) / 10 : null);
    const monthStart = day.slice(0, 7) + '-01';
    const monthOrders = orders().filter(o => isBiz(o) && dayOf(o.createdAt) >= monthStart && dayOf(o.createdAt) <= day);
    const monthGmv = round(monthOrders.reduce((s, o) => s + num(o.pay), 0));
    const md = new Date(monthStart + 'T00:00:00Z');
    const prevMonthStart = new Date(Date.UTC(md.getUTCFullYear(), md.getUTCMonth() - 1, 1)).toISOString().slice(0, 7) + '-01';
    const prevMonthSameDay = tz.addDaysYmd(prevMonthStart, Number(day.slice(8, 10)) - 1);
    const prevOrders = orders().filter(o => isBiz(o) && dayOf(o.createdAt) >= prevMonthStart && dayOf(o.createdAt) <= prevMonthSameDay);
    const prevGmv = round(prevOrders.reduce((s, o) => s + num(o.pay), 0));
    ok(res, {
      date: day,
      today: cur,
      compare: {
        yesterday: { day: yest, gmv: y.gmv, orders: y.orders, gmvMom: mom(cur.gmv, y.gmv), ordersMom: mom(cur.orders, y.orders) },
        lastWeek: { day: lastWeek, gmv: lw.gmv, orders: lw.orders, gmvMom: mom(cur.gmv, lw.gmv), ordersMom: mom(cur.orders, lw.orders) }
      },
      month: { start: monthStart, gmv: monthGmv, orders: monthOrders.length, prevGmv, yoy: mom(monthGmv, prevGmv), avgDaily: round(monthGmv / Math.max(1, Number(day.slice(8, 10)))) },
      abnormal: abnormal()
    });
  });

  /* ---------------- 5) 今日动作清单 ---------------- */
  route('GET', '/api/admin/ops/actions', (req, res) => {
    if (!adminGuard(req, res)) return;
    const rows = customerStats(true);
    const calls = [];
    rows.forEach(x => {
      if (x.seg === 'vip' && x.lastGap != null && x.lastGap >= 25) {
        calls.push({ userId: x.userId, display: x.display, phone: x.phone, salesName: x.salesName, type: '大客户回访', score: 100 + x.amount / 1000, reason: `大客户已 ${x.lastGap} 天没下单，累计采购 ¥${x.amount.toFixed(0)}`, action: '电话 + 按上月用量配一单' });
      }
      if (x.creditRatio >= 80 || x.overdueCount > 0) {
        calls.push({ userId: x.userId, display: x.display, phone: x.phone, salesName: x.salesName, type: '账期', score: 95 + (x.overdueCount > 0 ? 30 : 0), reason: x.overdueCount > 0 ? `月结逾期 ${x.overdueCount} 单 ¥${x.overdueAmount.toFixed(0)}` : `授信已用 ${x.creditRatio}%（¥${x.creditUsed}/${x.creditLimit}）`, action: '催回款，再给下一单' });
      }
      if (x.licenseGap != null && x.licenseGap >= 0 && x.licenseGap <= 30) {
        calls.push({ userId: x.userId, display: x.display, phone: x.phone, salesName: x.salesName, type: '资质到期', score: 90 + (30 - x.licenseGap), reason: `资质 ${x.licenseGap} 天后到期`, action: '提醒换证，过期会下不了单' });
      }
      if ((x.seg === 'risk' || x.seg === 'lost') && x.amount >= 3000) {
        calls.push({ userId: x.userId, display: x.display, phone: x.phone, salesName: x.salesName, type: '流失挽回', score: 70 + x.amount / 2000, reason: `${x.segText}，已 ${x.lastGap} 天未下单，累计 ¥${x.amount.toFixed(0)}`, action: '电话问原因，给一次专属价' });
      }
    });
    calls.sort((a, b) => b.score - a.score);
    const seen = new Set();
    const callList = [];
    calls.forEach(c => { if (!seen.has(c.userId)) { seen.add(c.userId); callList.push(c); } });

    const slow = slowBoard(30);
    const ab = abnormal();
    const monthOrders = orders().filter(o => isBiz(o) && dayOf(o.createdAt) >= today().slice(0, 7) + '-01');
    ok(res, {
      date: today(),
      calls: callList.slice(0, 10),
      callsMore: Math.max(0, callList.length - 10),
      clear: slow.dull.slice(0, 8),
      clearValue: slow.summary.dullValue,
      chase: {
        overShip: ab.overShipList,
        overShipCount: ab.overShip,
        monthlyOverdue: ab.monthlyOverdue,
        openTickets: ab.openTickets
      },
      month: { gmv: round(monthOrders.reduce((s, o) => s + num(o.pay), 0)), orders: monthOrders.length },
      todayStat: dayStat(today()),
      newWake: (db.opsWakeLog || []).slice(0, 3)
    });
  });

  /* 设置：大客户门槛 */
  route('GET', '/api/admin/ops/config', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, { bigAmount: bigAmount() });
  });
  route('PUT', '/api/admin/ops/config', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req).catch(() => ({}));
    db.settings.ops = db.settings.ops || {};
    if (b.bigAmount != null) db.settings.ops.bigAmount = Math.max(1, num(b.bigAmount));
    audit(req, 'ops.config', `大客户门槛 ${db.settings.ops.bigAmount}`);
    clearStat();
    save();
    ok(res, { bigAmount: bigAmount() });
  });

  /* 客户指标有微缓存：各接口都按分钟自愈，避免下单后长时间看到旧数 */
  const timer = setInterval(() => { statCache = null; }, 60e3);
  if (timer.unref) timer.unref();
};
