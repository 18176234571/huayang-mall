'use strict';
/**
 * 运营扩展模块
 * 覆盖：消息通知、真实支付与退款、支付对账、首营资质、经营范围、售后退货、
 *       电子发票、常购复购、到货通知、等级自动重算、批量发券、盘点调拨、
 *       拜访与提成结算、毛利月报、运行监控。
 * 由 server.js 在静态资源之前 require 安装，共享同一个内存 db 与 route 注册表。
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const tz = require('./server-tz');

module.exports = function install(ctx) {
  const {
    db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS,
    round, tierOf, promo, addPoints, addFund, afterOrderPaid,
    recalcSpecStock, recalcProductStock, restoreBatches, batchRow, findBatchById,
    METRICS, trackError, logLine, DATA_DIR, saveStats
  } = ctx;

  const uid = pre => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const today = () => tz.today();
  const nowStr = () => new Date().toISOString();
  const ymd = d => tz.ymd(d);
  const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
  const toFen = n => Math.round(Number(n || 0) * 100);
  const num = n => (Number.isFinite(Number(n)) ? Number(n) : 0);

  /* ================================================================
     0. 数据迁移：新表与字段
     ================================================================ */
  let dirty = false;
  const arr = k => { if (!Array.isArray(db[k])) { db[k] = []; dirty = true; } };
  ['messages', 'smsOutbox', 'returns', 'invoices', 'reconBills', 'refunds', 'stocktakes',
    'transfers', 'subscriptions', 'commSettlements', 'salesTargets', 'qualDocs'].forEach(arr);

  db.settings = db.settings || {};
  /* 整件让利与起订件数：老库没有这两个键，补上默认值（2% / 1 件） */
  if (!Number.isFinite(Number(db.settings.packDiscount))) { db.settings.packDiscount = 0.02; dirty = true; }
  if (!Number.isFinite(Number(db.settings.packMinOrder))) { db.settings.packMinOrder = 1; dirty = true; }
  /* 药品没有「七天无理由」，老数据里的服务承诺改成质量包退换 */
  if (Array.isArray(db.settings.services) && db.settings.services.includes('七天无理由')) {
    db.settings.services = db.settings.services.map(s => (s === '七天无理由' ? '质量问题包退换' : s));
    dirty = true;
  }
  if (!db.settings.compliance || typeof db.settings.compliance !== 'object') {
    db.settings.compliance = {
      requireQual: false,      // 未通过首营审核是否禁止下单（默认关，避免存量客户被拦）
      enforceScope: false,     // 是否按经营范围过滤商品
      returnDays: 7,           // 签收后多少天内可申请退货
      qualWarnDays: 60         // 资质到期提前提醒天数
    };
    dirty = true;
  }
  if (!db.settings.sms || typeof db.settings.sms !== 'object') {
    db.settings.sms = { enabled: false, provider: 'mock', webhook: '', sign: '华阳药业' };
    dirty = true;
  }
  if (!db.settings.wechatTpl || typeof db.settings.wechatTpl !== 'object') {
    db.settings.wechatTpl = { enabled: false, webhook: '' };
    dirty = true;
  }
  /* 线下收款：没有商户号也能真收钱，转账与货到付款各一个开关 */
  if (!db.settings.offlinePay || typeof db.settings.offlinePay !== 'object') {
    db.settings.offlinePay = {
      enabled: true,
      transfer: true,
      cod: true,
      accountName: '广东华阳药业有限公司',
      bank: '中国农业银行湛江赤坎支行',
      account: '',
      qrImg: '',
      note: '转账后请点「我已转账」，财务确认到账后当日出库；货到付款由司机现场收款并开收据。'
    };
    dirty = true;
  }

  /* 商品经营范围：按分类推断默认值，后台可逐条改 */
  const CAT_SCOPE = { c1: 'drug', c2: 'food', c3: 'device', c4: 'food', c5: 'cosmetic', c6: 'food' };
  db.products.forEach(p => {
    if (!p.scope) { p.scope = CAT_SCOPE[p.catId] || 'food'; dirty = true; }
    if (p.coldChain === undefined) { p.coldChain = false; dirty = true; }
    if (p.traceRequired === undefined) { p.traceRequired = false; dirty = true; }
  });

  /* 客户资质：存量客户视同已建档（只迁移一次），新注册默认待审 */
  db.meta = db.meta || {};
  db.users.forEach(u => {
    if (u.role !== 'user') return;
    if (!Array.isArray(u.scopes)) { u.scopes = ['drug', 'device', 'food', 'cosmetic']; dirty = true; }
    if (db.meta.qualMigrated) return;
    if (u.qualStatus === undefined) { u.qualStatus = 'approved'; u.qualLegacy = true; dirty = true; }
  });
  if (!db.meta.qualMigrated) { db.meta.qualMigrated = true; dirty = true; }

  /* 客户坐标：业务雷达用。无坐标时按区域粗定位，geoSrc='region' 标注为估算，业务员到店可校准 */
  const REGION_GEO = [
    ['赤坎', 21.2707, 110.3656], ['霞山', 21.1917, 110.4025], ['坡头', 21.2450, 110.4700],
    ['麻章', 21.2640, 110.3230], ['开发区', 21.2200, 110.4100], ['遂溪', 21.3770, 110.2500],
    ['雷州', 20.9140, 110.0960], ['廉江', 21.6090, 110.2860], ['吴川', 20.7790, 110.7780],
    ['徐闻', 20.3260, 110.1760], ['湛江', 21.2707, 110.3590]
  ];
  db.users.forEach(u => {
    if (u.role !== 'user') return;
    const la = Number(u.lat), ln = Number(u.lng);
    if (Number.isFinite(la) && Number.isFinite(ln) && u.lat !== null && u.lng !== null) return;
    const addr = String(u.region || '') + ' ' + String(u.detail || '');
    const hit = REGION_GEO.find(([k]) => addr.includes(k));
    if (!hit) return;
    u.lat = hit[1]; u.lng = hit[2]; u.geoSrc = 'region';
    u.geoAt = nowStr(); u.geoLabel = hit[0] + '中心（区级估算）';
    dirty = true;
  });

  /* 商品图缺省：没有上传主图的品种统一用占位图，避免前台出现裂图；
     导入商品曾被默认指向演示图 p1.jpg，这里把非演示商品纠正回占位图 */
  const DEMO_IMG = /^\/images\/p\d+\.jpg$/;
  db.products.forEach(p => {
    const isDemo = DEMO_IMG.test(p.img) && String(p.id) === 'p' + DEMO_IMG.exec(p.img)[0].replace(/\D/g, '');
    if (!p.img || (DEMO_IMG.test(p.img) && !isDemo)) { p.img = '/images/noimg.svg'; dirty = true; }
  });

  /* 分类归位：ERP 把抽纸、大米、风扇这类日用品也挂在「药品」范围，
     入口处按关键词把它们挪到「其他」，避免药店目录里混进日用品 */
  if (db.settings.dailyMoved !== true) {
    const other = db.categories.find(c => /其他|其它/.test(c.name));
    const DAILY = /(抽纸|卷纸|纸巾|卫生纸|纸尿裤|洗衣液|洗洁精|拖鞋|毛巾|牙膏|牙刷|蚊香|风扇|落地扇|大米|猫牙米|香米|食用油|医生服|护士服)/;
    if (other) {
      db.products.forEach(p => {
        if (p.catId !== other.id && DAILY.test(p.name)) { p.catId = other.id; dirty = true; }
      });
    }
    db.settings.dailyMoved = true; dirty = true;
  }

  /* 分类排序：在售商品多的分类在前，空分类沉底。真实品种表导入后按销量结构自动排位 */
  {
    const onSale = db.products.filter(p => p.status === 'on');
    const cnt = c => onSale.filter(p => p.catId === c.id).length;
    const filled = db.categories.filter(c => cnt(c) > 0).sort((a, b) => cnt(b) - cnt(a) || (a.sort || 0) - (b.sort || 0));
    const empty = db.categories.filter(c => cnt(c) === 0);
    const ordered = filled.concat(empty);
    if (ordered.some((c, i) => (c.sort || 0) !== i + 1)) {
      ordered.forEach((c, i) => { c.sort = i + 1; });
      dirty = true;
    }
  }

  /* 分类归位：ERP 把抽纸、大米、风扇这类日用品也挂在「药品」范围，
     入口处按关键词把它们挪到「其他」，避免药店目录里混进日用品 */
  if (db.settings.dailyMoved !== true) {
    const other = db.categories.find(c => /其他|其它/.test(c.name));
    const DAILY = /(抽纸|卷纸|纸巾|卫生纸|纸尿裤|洗衣液|洗洁精|拖鞋|毛巾|牙膏|牙刷|蚊香|风扇|落地扇|大米|猫牙米|香米|食用油|医生服|护士服)/;
    if (other) {
      db.products.forEach(p => {
        if (p.catId !== other.id && DAILY.test(p.name)) { p.catId = other.id; dirty = true; }
      });
    }
    db.settings.dailyMoved = true; dirty = true;
  }

  if (dirty) save();

  const customers = () => db.users.filter(u => u.role === 'user');
  const userOf = id => db.users.find(u => u.id === id) || null;
  const productOf = id => db.products.find(p => p.id === id) || null;

  /* ================================================================
     1. 消息中心 / 短信 / 微信模板消息
     ================================================================ */
  function pushMessage(userId, type, title, content, link) {
    const msg = { id: uid('m'), userId, type, title, content: content || '', link: link || '', read: false, createdAt: nowStr() };
    db.messages.unshift(msg);
    if (db.messages.length > 5000) db.messages.length = 5000;
    return msg;
  }
  function notify(userId, type, title, content, link) {
    pushMessage(userId, type, title, content, link);
    const u = userOf(userId);
    if (u && u.phone) sendSms(u.phone, `【${db.settings.sms.sign}】${title}${content ? '：' + content : ''}`);
  }
  /** 短信：默认只入队不真发；配置 webhook 后异步投递 */
  function sendSms(phone, text) {
    if (!db.settings.sms.enabled) return null;
    const rec = { id: uid('sms'), phone, text, status: 'queued', createdAt: nowStr() };
    db.smsOutbox.unshift(rec);
    if (db.smsOutbox.length > 1000) db.smsOutbox.length = 1000;
    const hook = String(db.settings.sms.webhook || '').trim();
    if (hook && typeof fetch === 'function') {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 5000);
      fetch(hook, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, text }), signal: ctl.signal
      }).then(r => { rec.status = r.ok ? 'sent' : 'failed'; rec.sentAt = nowStr(); })
        .catch(e => { rec.status = 'failed'; rec.error = e.message; })
        .finally(() => clearTimeout(timer));
    }
    save();
    return rec;
  }

  route('GET', '/api/me/messages', (req, res, p, query) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    let list = db.messages.filter(m => m.userId === u.id);
    const unread = list.filter(m => !m.read).length;
    if (query.unread === '1') list = list.filter(m => !m.read);
    ok(res, { list: list.slice(0, 50), unread });
  });
  route('POST', '/api/me/messages/read', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req).catch(() => ({}));
    db.messages.forEach(m => {
      if (m.userId !== u.id) return;
      if (!b.id || m.id === b.id) m.read = true;
    });
    save(); ok(res, { unread: db.messages.filter(m => m.userId === u.id && !m.read).length });
  });

  /* ================================================================
     2. 客户侧：常用收货、常购清单、一键复购
     ================================================================ */
  route('GET', '/api/me/frequent', (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const stat = {};
    db.orders.filter(o => o.userId === u.id && o.status !== 'cancelled').forEach(o => {
      o.items.forEach(it => {
        const key = it.productId + '|' + it.spec;
        if (!stat[key]) stat[key] = { productId: it.productId, name: it.name, spec: it.spec, qty: 0, times: 0, lastAt: o.createdAt };
        stat[key].qty += it.qty;
        stat[key].times += 1;
        if (o.createdAt > stat[key].lastAt) stat[key].lastAt = o.createdAt;
      });
    });
    const list = Object.values(stat)
      .sort((a, b) => b.times - a.times || b.qty - a.qty)
      .slice(0, 12)
      .map(x => {
        const p = productOf(x.productId);
        const sp = p && p.specs.find(s => s.name === x.spec);
        return {
          ...x, img: p ? p.img : '', price: sp ? sp.price : 0,
          stock: sp ? sp.stock : 0, available: Boolean(p && p.status === 'on' && sp && sp.stock > 0)
        };
      });
    ok(res, { list });
  });

  /* 一键复购：把历史订单（默认最近一单）的明细写回购物车，价格取当前价 */
  route('POST', '/api/me/reorder', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req).catch(() => ({}));
    const orders = db.orders.filter(o => o.userId === u.id && o.status !== 'cancelled')
      .sort((a, c) => new Date(c.createdAt) - new Date(a.createdAt));
    const order = b.orderId ? orders.find(o => o.id === Number(b.orderId)) : orders[0];
    if (!order) return fail(res, '没有可复购的历史订单', 404);
    const cart = db.carts[u.id] = Array.isArray(db.carts[u.id]) ? db.carts[u.id] : [];
    const added = [], skipped = [];
    order.items.forEach(it => {
      const p = productOf(it.productId);
      const sp = p && p.specs.find(s => s.name === it.spec);
      if (!p || p.status !== 'on' || !sp || sp.stock <= 0) { skipped.push(it.name); return; }
      const exist = cart.find(c => c.productId === it.productId && c.spec === it.spec);
      const qty = Math.min(it.qty, sp.stock);
      if (exist) exist.qty = Math.min(sp.stock, exist.qty + qty);
      else cart.push({ productId: it.productId, spec: it.spec, qty, checked: true });
      added.push({ productId: it.productId, name: p.name, spec: it.spec, qty });
    });
    save();
    ok(res, { added, skipped, cartCount: cart.length, fromOrder: order.orderNo });
  });

  /* 月度固定用量：诊所/药店固定品种（如输液）每月用量，不依赖历史单量也能提醒补货 */
  function planOf(u) { if (!Array.isArray(u.monthlyPlan)) u.monthlyPlan = []; return u.monthlyPlan; }
  function planDay(v) { const n = Math.round(num(v)); return Math.max(1, Math.min(28, n || 1)); }
  /** 该提醒日在本月还没过就取本月，过了取下月，返回 YYYY-MM-DD（北京） */
  function nextPlanYmd(day) {
    const t = planDay(day);
    const now = today();
    const y = Number(now.slice(0, 4)), m = Number(now.slice(5, 7)), d = Number(now.slice(8, 10));
    const pad = n => String(n).padStart(2, '0');
    if (d <= t) return y + '-' + pad(m) + '-' + pad(t);
    const nm = m === 12 ? [y + 1, 1] : [y, m + 1];
    return nm[0] + '-' + pad(nm[1]) + '-' + pad(t);
  }
  function planRow(u, pl, horizon) {
    if (pl.active === false) return null;
    const p = db.products.find(x => x.id === pl.productId);
    const sp = p && (p.specs || []).find(s => s.name === pl.spec);
    const dueYmd = nextPlanYmd(pl.day);
    const daysLeft = daysBetween(today(), dueYmd);
    if (daysLeft > horizon) return null;
    return {
      productId: pl.productId, spec: pl.spec, name: p ? p.name : (pl.name || pl.productId),
      img: p ? p.img : '', price: sp ? sp.price : 0, stock: sp ? sp.stock : 0,
      available: Boolean(p && p.status === 'on' && sp && sp.stock > 0),
      cycle: 0, lastAt: '', dueAt: dueYmd, daysLeft,
      qty: Math.max(1, Math.round(num(pl.qty) || 1)),
      source: 'monthly', planId: pl.id, planDay: planDay(pl.day)
    };
  }
  function planView(u) {
    return planOf(u).map(pl => {
      const p = db.products.find(x => x.id === pl.productId);
      const sp = p && (p.specs || []).find(s => s.name === pl.spec);
      const dueYmd = nextPlanYmd(pl.day);
      return {
        id: pl.id, productId: pl.productId, spec: pl.spec,
        name: p ? p.name : (pl.name || pl.productId), img: p ? p.img : '',
        price: sp ? sp.price : 0, stock: sp ? sp.stock : 0,
        available: Boolean(p && p.status === 'on' && sp && sp.stock > 0),
        qty: Math.max(1, Math.round(num(pl.qty) || 1)), day: planDay(pl.day),
        note: pl.note || '', active: pl.active !== false,
        dueAt: dueYmd, daysLeft: daysBetween(today(), dueYmd)
      };
    }).sort((a, b) => a.day - b.day);
  }
  function savePlan(u, body, planId) {
    const b = body || {};
    const p = db.products.find(x => x.id === String(b.productId || ''));
    if (!p) return { err: '商品不存在' };
    const spec = String(b.spec || '').trim();
    const sp = (p.specs || []).find(s => s.name === spec);
    if (!sp) return { err: '规格不存在' };
    const list = planOf(u);
    const hit = planId ? list.find(x => x.id === planId) : list.find(x => x.productId === p.id && x.spec === spec);
    const data = {
      productId: p.id, spec, name: p.name,
      qty: Math.max(1, Math.round(num(b.qty) || 1)),
      day: planDay(b.day), note: String(b.note || '').trim().slice(0, 60),
      active: b.active !== false, updatedAt: nowStr()
    };
    if (hit) { Object.assign(hit, data); return { plan: hit }; }
    const pl = Object.assign({ id: 'mp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), createdAt: nowStr() }, data);
    list.push(pl);
    return { plan: pl };
  }

  /* 补货提醒：按同一商品的历史购买间隔推算“该补货了”，到点前 N 天放进提醒 */
  function purchaseSeries(userId) {
    const map = {};
    db.orders.filter(o => o.userId === userId && o.status !== 'cancelled')
      .forEach(o => (o.items || []).forEach(it => {
        const k = it.productId + '|' + it.spec;
        const day = tz.ymd(o.createdAt);   // 同一天拆单合并成一次采购
        const arr = (map[k] = map[k] || []);
        const hit = arr.find(x => x.day === day);
        if (hit) hit.qty += Number(it.qty) || 0;
        else arr.push({ day, at: o.createdAt, qty: Number(it.qty) || 0 });
      }));
    return map;
  }
  function replenishList(user, horizon) {
    const map = purchaseSeries(user.id);
    const out = [];
    const now = Date.now();
    Object.keys(map).forEach(k => {
      const rows = map[k].sort((a, b) => new Date(a.at) - new Date(b.at));
      if (rows.length < 2) return;                     // 只买过一次，算不出周期
      const gaps = [];
      for (let i = 1; i < rows.length; i++) gaps.push((new Date(rows[i].at) - new Date(rows[i - 1].at)) / 86400000);
      const avg = gaps.reduce((s, x) => s + x, 0) / gaps.length;
      if (!(avg > 0)) return;
      const cycle = Math.max(3, Math.min(180, Math.round(avg)));
      const lastAt = new Date(rows[rows.length - 1].at);
      const due = new Date(lastAt.getTime() + cycle * 86400000);
      const daysLeft = Math.ceil((due.getTime() - now) / 86400000);
      if (daysLeft > horizon) return;
      const [pid, spec] = k.split('|');
      const p = db.products.find(x => x.id === pid);
      const sp = p && p.specs.find(s => s.name === spec);
      const avgQty = rows.reduce((s, r) => s + r.qty, 0) / rows.length;
      out.push({
        productId: pid, spec, name: p ? p.name : pid, img: p ? p.img : '',
        price: sp ? sp.price : 0, stock: sp ? sp.stock : 0,
        available: Boolean(p && p.status === 'on' && sp && sp.stock > 0),
        cycle, lastAt: lastAt.toISOString(), dueAt: due.toISOString(), daysLeft,
        qty: Math.max(1, Math.round(avgQty)), source: 'history'
      });
    });
    /* 合入月度固定用量：同品种取更早的那个提醒日 */
    planOf(user).forEach(pl => {
      const row = planRow(user, pl, horizon);
      if (!row) return;
      const i = out.findIndex(x => x.productId === row.productId && x.spec === row.spec);
      if (i < 0) out.push(row);
      else if (row.daysLeft < out[i].daysLeft) out[i] = row;
    });
    return out.sort((a, b) => a.daysLeft - b.daysLeft);
  }
  function horizonOf(q) {
    const h = Math.round(Number((q || {}).horizon));
    return Number.isFinite(h) ? Math.max(0, Math.min(30, h)) : 7;
  }

  route('GET', '/api/me/replenish', (req, res, p, query) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const horizon = horizonOf(query);
    const list = replenishList(u, horizon);
    ok(res, { horizon, count: list.length, list });
  });

  function replenishBoard(q) {
    const horizon = horizonOf(q);
    const customers = db.users.filter(u => u.role === 'user' && u.active !== false);
    const list = [];
    customers.forEach(u => {
      const items = replenishList(u, horizon);
      if (!items.length) return;
      list.push({
        userId: u.id, name: u.name, phone: u.phone,
        salesName: (db.users.find(s => s.id === u.salesId) || {}).name || '',
        count: items.length, amount: round(items.reduce((s, x) => s + x.price * x.qty, 0)), items: items.slice(0, 6)
      });
    });
    list.sort((a, b) => b.count - a.count || b.amount - a.amount);
    return { horizon, count: list.length, list: list.slice(0, 50) };
  }

  route('GET', '/api/admin/replenish', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    ok(res, replenishBoard(query));
  });

  /* 业务员只看自己名下的客户 */
  route('GET', '/api/sales/replenish', (req, res, p, query) => {
    const me = currentUser(req); if (!me) return fail(res, '请先登录', 401);
    if (me.role !== 'sales' && me.role !== 'admin') return fail(res, '无权限', 403);
    const board = replenishBoard(query);
    if (me.role === 'admin') return ok(res, board);
    const mine = db.users.filter(u => u.role === 'user' && u.salesId === me.id).map(u => u.id);
    const list = board.list.filter(x => mine.includes(x.userId));
    ok(res, { horizon: board.horizon, count: list.length, list });
  });

  /* 后台：客户的月度固定用量（到点自动进补货提醒，不依赖历史单量） */
  function planOwner(req, res, id) {
    if (!adminGuard(req, res)) return null;
    const u = db.users.find(x => x.id === id && x.role === 'user');
    if (!u) { fail(res, '客户不存在', 404); return null; }
    return u;
  }
  route('GET', '/api/admin/customers/:id/monthly-plan', (req, res, p) => {
    const u = planOwner(req, res, p.id); if (!u) return;
    ok(res, { user: { id: u.id, name: u.name, phone: u.phone }, list: planView(u) });
  });
  route('POST', '/api/admin/customers/:id/monthly-plan', async (req, res, p) => {
    const u = planOwner(req, res, p.id); if (!u) return;
    const b = await readBody(req);
    const r = savePlan(u, b, b.id || '');
    if (r.err) return fail(res, r.err);
    audit(req, 'customer.monthlyPlan', `${u.name} 月度用量 ${r.plan.name} ${r.plan.qty}件/月 每月${r.plan.day}号`);
    const view = planView(u).find(x => x.id === r.plan.id) || r.plan;
    save(); ok(res, { plan: view, list: planView(u) });
  });
  route('DELETE', '/api/admin/customers/:id/monthly-plan/:planId', (req, res, p) => {
    const u = planOwner(req, res, p.id); if (!u) return;
    const list = planOf(u);
    const i = list.findIndex(x => x.id === p.planId);
    if (i < 0) return fail(res, '该用量不存在', 404);
    const name = list[i].name;
    list.splice(i, 1);
    audit(req, 'customer.monthlyPlan.del', `${u.name} 删除月度用量 ${name}`);
    save(); ok(res, { list: planView(u) });
  });
  /* 一键按历史购买生成：把买过的品种按月均用量填好，提醒日取最近一次下单的日 */
  route('POST', '/api/admin/customers/:id/monthly-plan/import', (req, res, p) => {
    const u = planOwner(req, res, p.id); if (!u) return;
    const map = purchaseSeries(u.id);
    let added = 0;
    Object.keys(map).forEach(k => {
      const rows = map[k];
      const [pid, spec] = k.split('|');
      const p2 = db.products.find(x => x.id === pid);
      if (!p2 || !(p2.specs || []).some(s => s.name === spec)) return;
      if (planOf(u).some(pl => pl.productId === pid && pl.spec === spec)) return;
      const last = rows[rows.length - 1];
      const lastDay = Number(tz.ymd(last.at).slice(8, 10));
      const avgQty = rows.reduce((s, r) => s + r.qty, 0) / rows.length;
      const r2 = savePlan(u, { productId: pid, spec, qty: Math.max(1, Math.round(avgQty)), day: lastDay, note: '按历史自动生成' });
      if (!r2.err) added += 1;
    });
    audit(req, 'customer.monthlyPlan.import', `${u.name} 按历史生成月度用量 ${added} 项`);
    save(); ok(res, { added, list: planView(u) });
  });

  /* ================================================================
     3. 首营资质与经营范围
     ================================================================ */
  const QUAL_TYPES = {
    license: '药品经营许可证', business: '营业执照', gsp: 'GSP 证书',
    device: '医疗器械经营备案', contract: '质量保证协议', auth: '法人授权委托书'
  };
  const SCOPE_TEXT = { drug: '药品', device: '医疗器械', food: '食品保健', cosmetic: '化妆品' };

  function qualApproved(u) {
    if (!u || u.role !== 'user') return true;
    return u.qualStatus === 'approved';
  }
  function qualExpiring(u) {
    return (u.qualifications || []).filter(q => q.expireDate && q.status === 'approved' &&
      daysBetween(today(), q.expireDate) <= num(db.settings.compliance.qualWarnDays));
  }
  HOOKS.complianceGate = user => {
    if (user.role !== 'user') return '';
    if (qualApproved(user)) return '';
    /* 新注册待审 / 被驳回：一律不许下单（存量客户在迁移时已置为 approved，不受影响） */
    return user.qualStatus === 'rejected'
      ? '首营资料未通过审核：' + (user.qualNote || '请重新提交资料')
      : '请先提交首营资质，待审核通过后即可下单';
  };
  HOOKS.visibleProducts = (user, list) => {
    if (!db.settings.compliance.enforceScope) return list;
    if (!user || user.role !== 'user') return list;
    const allow = new Set(user.scopes || []);
    return list.filter(p => allow.has(p.scope || 'food'));
  };
  HOOKS.scopeCheckItems = (user, items) => {
    if (!db.settings.compliance.enforceScope) return '';
    if (!user || user.role !== 'user') return '';
    const allow = new Set(user.scopes || []);
    for (const it of items) {
      const p = productOf(it.productId);
      if (p && !allow.has(p.scope || 'food')) {
        return `「${p.name}」超出你的经营range（${SCOPE_TEXT[p.scope] || p.scope}），请先补充相应资质`;
      }
    }
    return '';
  };

  route('GET', '/api/me/qualifications', (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    ok(res, {
      status: u.qualStatus || 'approved', note: u.qualNote || '',
      docs: u.qualifications || [], scopes: u.scopes || [],
      types: QUAL_TYPES, scopeText: SCOPE_TEXT,
      requireQual: db.settings.compliance.requireQual, enforceScope: db.settings.compliance.enforceScope
    });
  });

  route('POST', '/api/me/qualifications', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req, 9e6);
    const type = String(b.type || '');
    if (!QUAL_TYPES[type]) return fail(res, '资料类型不正确');
    const url = String(b.url || '').trim();
    if (!url) return fail(res, '请先上传证照图片');
    const expireDate = String(b.expireDate || '').trim();
    if (expireDate && !/^\d{4}-\d{2}-\d{2}$/.test(expireDate)) return fail(res, '到期日格式应为 YYYY-MM-DD');
    u.qualifications = Array.isArray(u.qualifications) ? u.qualifications : [];
    const doc = {
      id: uid('q'), type, name: QUAL_TYPES[type], url, expireDate,
      status: 'pending', createdAt: nowStr(), note: ''
    };
    u.qualifications.unshift(doc);
    if (u.qualStatus !== 'approved') u.qualStatus = 'pending';
    save(); ok(res, { doc, status: u.qualStatus });
  });

  /* 后台：资质审核列表 */
  route('GET', '/api/admin/qualifications', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    let list = customers().map(u => ({
      id: u.id, name: u.name, company: u.company || '', phone: u.phone,
      status: u.qualStatus || 'approved', note: u.qualNote || '',
      scopes: u.scopes || [], docs: u.qualifications || [],
      expiring: qualExpiring(u).length, createdAt: u.createdAt
    }));
    if (query.status && query.status !== 'all') list = list.filter(x => x.status === query.status);
    if (query.keyword) {
      const k = String(query.keyword).trim();
      list = list.filter(x => (x.company + x.name + x.phone).includes(k));
    }
    ok(res, { list, types: QUAL_TYPES, scopeText: SCOPE_TEXT, pending: list.filter(x => x.status === 'pending').length });
  });

  route('POST', '/api/admin/qualifications/:userId/audit', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const u = userOf(p.userId);
    if (!u || u.role !== 'user') return fail(res, '客户不存在', 404);
    const b = await readBody(req);
    const pass = b.pass !== false;
    u.qualStatus = pass ? 'approved' : 'rejected';
    u.qualNote = String(b.note || (pass ? '' : '资料不齐或已过期'));
    (u.qualifications || []).forEach(q => { q.status = pass ? 'approved' : 'rejected'; q.auditedAt = nowStr(); q.auditedBy = admin.name; });
    /* 通过时按证照类型开对应经营范围 */
    if (pass) {
      const scopes = new Set(u.scopes || []);
      (u.qualifications || []).forEach(q => {
        if (q.type === 'license' || q.type === 'gsp') scopes.add('drug');
        if (q.type === 'device') scopes.add('device');
        if (q.type === 'business') { scopes.add('food'); scopes.add('cosmetic'); }
      });
      u.scopes = Array.from(scopes);
    }
    notify(u.id, 'qual', pass ? '首营资料审核通过' : '首营资料被驳回', pass ? '现在可以正常下单了' : u.qualNote);
    audit(req, 'qualification.audit', `${u.name} ${pass ? '通过' : '驳回'}`);
    save(); ok(res, { status: u.qualStatus });
  });

  /* 后台：改客户经营范围 */
  route('PUT', '/api/admin/qualifications/:userId/scopes', async (req, res, p) => {
    if (!adminGuard(req, res)) return;
    const u = userOf(p.userId); if (!u) return fail(res, '客户不存在', 404);
    const b = await readBody(req);
    const list = Array.isArray(b.scopes) ? b.scopes.filter(s => SCOPE_TEXT[s]) : [];
    u.scopes = list; save(); ok(res, { scopes: u.scopes });
  });

  /* ================================================================
     4. 售后退货
     ================================================================ */
  /* 已退数量（含在途，rejected 不计）：部分退货要按累计口径管控，避免重复申请超额退款 */
  function returnedQty(orderId, productId, spec) {
    return (db.returns || [])
      .filter(r => r.orderId === orderId && r.status !== 'rejected')
      .reduce((s, r) => s + (r.items || [])
        .filter(i => i.productId === productId && i.spec === spec)
        .reduce((a, i) => a + (Number(i.qty) || 0), 0), 0);
  }
  /* 在途退货金额：已提交未完成的退款单 */
  function pendingReturnAmount(orderId) {
    return round((db.returns || [])
      .filter(r => r.orderId === orderId && r.kind !== 'exchange' && (r.status === 'pending' || r.status === 'approved'))
      .reduce((s, r) => s + (Number(r.amount) || 0), 0));
  }
  /* 部分退货：按退货数量从原批次分配里顺序截取，绝不能整行复制（否则库存按整行回滚会虚增） */
  function sliceAllocs(allocs, qty) {
    let left = Number(qty) || 0;
    const out = [];
    for (const a of (allocs || [])) {
      if (left <= 0) break;
      const take = Math.min(Math.round(Number(a.qty) || 0), left);
      if (take <= 0) continue;
      out.push({ ...a, qty: take });
      left -= take;
    }
    if (left > 0) out.push({ batchNo: '退货', expireDate: null, qty: left });
    return out;
  }

  function orderReturnable(order) {
    if (!order || order.status === 'cancelled' || order.status === 'pending') return '订单未生效';
    if (Number(order.returnedAmount || 0) >= Number(order.pay || 0)) return '该订单已全额退货';
    const days = num(db.settings.compliance.returnDays) || 7;
    const base = order.signedAt || order.paidAt || order.createdAt;
    if (daysBetween(base, nowStr()) > days) return `已超过 ${days} 天退货期`;
    return '';
  }

  route('GET', '/api/returns/mine', (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    ok(res, { list: db.returns.filter(r => r.userId === u.id).slice(0, 30) });
  });

  route('POST', '/api/returns', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req, 9e6);
    const order = db.orders.find(o => o.id === Number(b.orderId) && o.userId === u.id);
    if (!order) return fail(res, '订单不存在', 404);
    const why = orderReturnable(order);
    if (why) return fail(res, why, 400);
    const reason = String(b.reason || '').trim();
    if (!reason) return fail(res, '请填写退货原因');
    const reqItems = Array.isArray(b.items) ? b.items : order.items.map(i => ({ productId: i.productId, spec: i.spec, qty: i.qty }));
    const items = [];
    for (const r of reqItems) {
      const line = order.items.find(i => i.productId === r.productId && i.spec === r.spec);
      if (!line) return fail(res, '退货商品不在该订单中', 400);
      const qty = Math.round(Number(r.qty));
      if (!Number.isFinite(qty) || qty <= 0) return fail(res, '退货数量不正确', 400);
      if (qty > line.qty) return fail(res, `退货数量超过购买数量：${line.name}`, 400);
      const already = returnedQty(order.id, line.productId, line.spec);
      if (already + qty > line.qty) {
        return fail(res, `退货数量超过可退数量：${line.name}（已退 ${already} 件，最多还能退 ${line.qty - already} 件）`, 400);
      }
      items.push({ productId: line.productId, name: line.name, spec: line.spec, price: line.price, qty, amount: round(line.price * qty), allocs: sliceAllocs(line.allocs, qty) });
    }
    if (!items.length) return fail(res, '请选择退货商品');
    const amount = round(items.reduce((s, i) => s + i.amount, 0));
    /* 累计退款不得超过实付（已退 + 在途 + 本次） */
    const cap = round(Number(order.pay || 0) - Number(order.returnedAmount || 0) - pendingReturnAmount(order.id));
    if (amount > cap + 0.005) return fail(res, `退货金额超出可退余额（最多可退 ${Math.max(0, cap).toFixed(2)} 元）`, 400);
    const rec = {
      id: uid('r'), no: 'TH' + Date.now().toString().slice(-10), orderId: order.id, orderNo: order.orderNo,
      userId: u.id, userName: u.name, company: u.company || '', items, amount, reason,
      kind: b.kind === 'exchange' ? 'exchange' : 'refund',
      photos: Array.isArray(b.photos) ? b.photos.slice(0, 6) : [],
      status: 'pending', note: '', refundStatus: '', createdAt: nowStr()
    };
    db.returns.unshift(rec);
    order.timeline = order.timeline || [];
    order.timeline.push({ time: rec.createdAt, text: rec.kind === 'exchange' ? `提交换货申请 ${rec.no}，等待审核` : `提交退货申请 ${rec.no}（${amount.toFixed(2)} 元），等待审核` });
    notify(u.id, 'return', '退货申请已提交', `${rec.no} 金额 ${amount.toFixed(2)} 元，商家审核后会通知你`, '#/me');
    save(); ok(res, { ret: rec });
  });

  route('GET', '/api/admin/returns', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    let list = db.returns.slice();
    if (query.status && query.status !== 'all') list = list.filter(r => r.status === query.status);
    if (query.keyword) {
      const k = String(query.keyword).trim();
      list = list.filter(r => (r.no + r.orderNo + r.userName + r.company).includes(k));
    }
    const sum = s => round(list.filter(r => r.status === s).reduce((a, r) => a + r.amount, 0));
    ok(res, {
      list: list.slice(0, 100),
      stat: { pending: list.filter(r => r.status === 'pending').length, approved: list.filter(r => r.status === 'approved').length, amount: sum('approved') }
    });
  });

  /** 退款：原路退（通道已配置且留有流水号）否则记为线下退款，由财务处理 */
  async function refundOrder(order, amount, reason, operator) {
    const rec = {
      id: uid('rf'), orderId: order.id, orderNo: order.orderNo, amount: round(amount), reason,
      channel: order.payChannel || 'offline', status: 'pending', operator: operator || '系统', createdAt: nowStr()
    };
    if (order.payChannel === 'wechat' && wechatReady() && order.payTradeNo) {
      try { await wechatRefund(order, amount, reason); rec.status = 'refunded'; }
      catch (e) { rec.status = 'failed'; rec.error = e.message; }
    } else if (order.payChannel === 'alipay' && alipayReady() && order.payTradeNo) {
      try { await alipayRefund(order, amount, reason); rec.status = 'refunded'; }
      catch (e) { rec.status = 'failed'; rec.error = e.message; }
    } else {
      rec.status = 'offline';
    }
    db.refunds.unshift(rec);
    order.refundedAmount = round(num(order.refundedAmount) + num(amount));
    order.refundStatus = rec.status === 'refunded' ? 'refunded' : 'offline';
    order.timeline = order.timeline || [];
    order.timeline.push({ time: rec.createdAt, text: `退款 ${round(amount).toFixed(2)} 元（${rec.status === 'offline' ? '线下退款，待财务确认' : '原路退回'}）：${reason}` });
    return rec;
  }

  route('POST', '/api/admin/returns/:id/approve', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const rec = db.returns.find(r => r.id === p.id); if (!rec) return fail(res, '退货单不存在', 404);
    if (rec.status !== 'pending') return fail(res, '该退货单已处理');
    const b = await readBody(req).catch(() => ({}));
    rec.status = 'approved'; rec.approvedAt = nowStr(); rec.operator = admin.name;
    rec.note = String(b.note || '审核通过，请寄回商品');
    notify(rec.userId, 'return', '退货申请已通过', rec.note, '#/me');
    audit(req, 'return.approve', rec.no);
    save(); ok(res, { ret: rec });
  });

  route('POST', '/api/admin/returns/:id/reject', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const rec = db.returns.find(r => r.id === p.id); if (!rec) return fail(res, '退货单不存在', 404);
    if (rec.status !== 'pending') return fail(res, '该退货单已处理');
    const b = await readBody(req).catch(() => ({}));
    rec.status = 'rejected'; rec.note = String(b.note || '不符合退货条件'); rec.operator = admin.name; rec.closedAt = nowStr();
    notify(rec.userId, 'return', '退货申请被驳回', rec.note, '#/me');
    audit(req, 'return.reject', rec.no);
    save(); ok(res, { ret: rec });
  });

  /* 收货入库：恢复批次 → 退款 */
  route('POST', '/api/admin/returns/:id/receive', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const rec = db.returns.find(r => r.id === p.id); if (!rec) return fail(res, '退货单不存在', 404);
    if (rec.status !== 'approved') return fail(res, '请先审核通过再收货');
    const order = db.orders.find(o => o.id === rec.orderId);
    for (const it of rec.items) {
      const prod = productOf(it.productId);
      const sp = prod && prod.specs.find(s => s.name === it.spec);
      if (!prod || !sp) continue;
      restoreBatches(prod, sp, (it.allocs && it.allocs.length ? it.allocs : [{ batchNo: '退货', qty: it.qty, expireDate: null }]).map(a => ({ ...a, qty: a.qty })));
      prod.sales = Math.max(0, num(prod.sales) - it.qty);
    }
    let refund = null;
    if (rec.kind === 'exchange' && HOOKS.exchangeAfterReceive) {
      const ex = HOOKS.exchangeAfterReceive(rec, order, admin.name);
      if (ex && ex.error) return fail(res, ex.error, 400);
      if (order) order.timeline.push({ time: nowStr(), text: `换货 ${rec.no} 已收货入库，补发单 ${rec.exchangeOrderNo}` });
      rec.status = 'done'; rec.doneAt = nowStr(); rec.operator = admin.name;
      notify(rec.userId, 'return', '换货已受理', `退回商品已入库，补发单 ${rec.exchangeOrderNo} 已生成`, '#/orders');
      audit(req, 'return.exchange_receive', rec.no);
      return save(), ok(res, { ret: rec, exchange: ex && ex.order });
    }
    if (order) {
      refund = await refundOrder(order, rec.amount, `退货 ${rec.no} 入库`, admin.name);
      order.returnedAmount = round(Number(order.returnedAmount || 0) + Number(rec.amount || 0));
      order.timeline.push({ time: nowStr(), text: `退货 ${rec.no} 已收货入库，退款 ${rec.amount.toFixed(2)} 元` });
    }
    rec.status = 'done'; rec.refundStatus = refund ? refund.status : ''; rec.doneAt = nowStr(); rec.operator = admin.name;
    notify(rec.userId, 'return', '退货已完成', `退款 ${rec.amount.toFixed(2)} 元${refund && refund.status === 'offline' ? '（线下处理）' : ' 已原路退回'}`, '#/me');
    audit(req, 'return.receive', rec.no);
    save(); ok(res, { ret: rec, refund });
  });

  /* ================================================================
     5. 电子发票
     ================================================================ */
  route('GET', '/api/me/invoices', (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    ok(res, { list: db.invoices.filter(i => i.userId === u.id).slice(0, 30) });
  });

  route('POST', '/api/me/invoices', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req);
    const ids = Array.isArray(b.orderIds) ? b.orderIds.map(Number).filter(Boolean) : [];
    if (!ids.length) return fail(res, '请选择要开票的订单');
    const orders = db.orders.filter(o => ids.includes(o.id) && o.userId === u.id && o.status !== 'cancelled' && o.status !== 'pending');
    if (!orders.length) return fail(res, '所选订单不可开票');
    if (orders.some(o => db.invoices.some(i => i.orderIds.includes(o.id) && i.status !== 'rejected'))) {
      return fail(res, '所选订单中有已申请过发票的');
    }
    const title = String(b.title || u.company || u.name || '').trim();
    const taxNo = String(b.taxNo || '').trim().toUpperCase();
    if (!title) return fail(res, '请填写发票抬头');
    if (!/^[A-Z0-9]{15,20}$/.test(taxNo)) return fail(res, '请填写正确的纳税人识别号');
    const amount = round(orders.reduce((s, o) => s + o.pay, 0));
    const rec = {
      id: uid('inv'), userId: u.id, userName: u.name, company: u.company || '',
      orderIds: orders.map(o => o.id), orderNos: orders.map(o => o.orderNo),
      title, taxNo, email: String(b.email || '').trim(), type: b.type === 'special' ? 'special' : 'normal',
      content: String(b.content || '药品*药品').slice(0, 40),
      amount, status: 'pending', invoiceNo: '', createdAt: nowStr()
    };
    db.invoices.unshift(rec);
    notify(u.id, 'invoice', '开票申请已提交', `${amount.toFixed(2)} 元，开好后可在个人中心下载`, '#/me');
    save(); ok(res, { invoice: rec });
  });

  route('GET', '/api/admin/invoices', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    let list = db.invoices.slice();
    if (query.status && query.status !== 'all') list = list.filter(i => i.status === query.status);
    if (query.keyword) {
      const k = String(query.keyword).trim();
      list = list.filter(i => (i.title + i.taxNo + i.orderNos.join(' ') + i.userName).includes(k));
    }
    ok(res, {
      list: list.slice(0, 200),
      stat: { pending: list.filter(i => i.status === 'pending').length, issued: list.filter(i => i.status === 'issued').length, amount: round(list.filter(i => i.status === 'pending').reduce((s, i) => s + i.amount, 0)) }
    });
  });

  route('POST', '/api/admin/invoices/:id/issue', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const rec = db.invoices.find(i => i.id === p.id); if (!rec) return fail(res, '开票申请不存在', 404);
    if (rec.status === 'issued') return fail(res, '该申请已开票');
    const b = await readBody(req);
    const no = String(b.invoiceNo || '').trim();
    if (!no) return fail(res, '请填写发票号码');
    rec.invoiceNo = no; rec.status = 'issued'; rec.issuedAt = nowStr(); rec.operator = admin.name;
    rec.invoiceUrl = String(b.invoiceUrl || '');
    notify(rec.userId, 'invoice', '发票已开具', `发票号 ${no}，金额 ${rec.amount.toFixed(2)} 元`, '#/me');
    audit(req, 'invoice.issue', `${rec.title} ${no}`);
    save(); ok(res, { invoice: rec });
  });

  /* ================================================================
     6. 真实支付：微信支付 v3 / 支付宝当面付
     ================================================================ */
  const wxCfg = () => db.payConfig.wechat || {};
  const aliCfg = () => db.payConfig.alipay || {};
  function wechatReady() {
    const c = wxCfg();
    return Boolean(c.appId && c.mchId && c.apiV3Key && c.serialNo && c.privateKey);
  }
  function alipayReady() {
    const c = aliCfg();
    return Boolean(c.appId && c.privateKey && c.publicKey);
  }
  function pem(key) { return String(key || '').replace(/\\n/g, '\n').trim(); }
  function rsaSign(text, key) {
    return crypto.sign('sha256', Buffer.from(text, 'utf8'), { key: pem(key), padding: crypto.constants.RSA_PKCS1_PADDING }).toString('base64');
  }
  function rsaVerify(text, sign, key) {
    return crypto.verify('sha256', Buffer.from(text, 'utf8'), { key: pem(key), padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(sign, 'base64'));
  }
  const baseUrlOf = req => {
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
    const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0];
    return `${proto}://${host}`;
  };

  async function wxCall(method, urlPath, payload) {
    const c = wxCfg();
    const body = payload ? JSON.stringify(payload) : '';
    const ts = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(16).toString('hex');
    const msg = `${method}\n${urlPath}\n${ts}\n${nonce}\n${body}\n`;
    const sig = rsaSign(msg, c.privateKey);
    const auth = `WECHATPAY2-SHA256-RSA2048 mchid="${c.mchId}",nonce_str="${nonce}",signature="${sig}",timestamp="${ts}",serial_no="${c.serialNo}"`;
    const resp = await fetch('https://api.mch.weixin.qq.com' + urlPath, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: auth },
      body: body || undefined
    });
    const text = await resp.text();
    let data = {};
    try { data = JSON.parse(text); } catch (e) { /* 非 JSON */ }
    if (!resp.ok) throw new Error(data.message || `微信接口 ${resp.status}`);
    return data;
  }

  async function wechatNative(order, notifyUrl) {
    const c = wxCfg();
    const data = await wxCall('POST', '/v3/pay/transactions/native', {
      appid: c.appId, mchid: c.mchId, description: `华阳自营商城-${order.orderNo}`,
      out_trade_no: order.orderNo, notify_url: notifyUrl,
      amount: { total: toFen(order.pay), currency: 'CNY' }
    });
    return { codeUrl: data.code_url, prepayId: data.prepay_id };
  }
  async function wechatRefund(order, amount, reason) {
    return wxCall('POST', '/v3/refund/domestic/refunds', {
      out_trade_no: order.orderNo, out_refund_no: 'RF' + order.orderNo,
      reason: String(reason || '').slice(0, 80),
      amount: { refund: toFen(amount), total: toFen(order.pay), currency: 'CNY' }
    });
  }
  function wxDecrypt(resource) {
    const key = Buffer.from(String(wxCfg().apiV3Key || ''), 'utf8');
    const buf = Buffer.from(resource.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(resource.nonce, 'utf8'));
    decipher.setAuthTag(buf.subarray(buf.length - 16));
    decipher.setAAD(Buffer.from(resource.associated_data || '', 'utf8'));
    const out = Buffer.concat([decipher.update(buf.subarray(0, buf.length - 16)), decipher.final()]);
    return JSON.parse(out.toString('utf8'));
  }

  function alipayParams(method, biz, extra) {
    const c = aliCfg();
    const p = {
      app_id: c.appId, method, format: 'JSON', charset: 'utf-8', sign_type: 'RSA2',
      timestamp: new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19),
      version: '1.0', biz_content: JSON.stringify(biz), ...(extra || {})
    };
    const raw = Object.keys(p).filter(k => p[k] !== '' && p[k] != null).sort().map(k => `${k}=${p[k]}`).join('&');
    p.sign = rsaSign(raw, c.privateKey);
    return p;
  }
  async function aliCall(method, biz, extra) {
    const params = alipayParams(method, biz, extra);
    const body = Object.entries(params).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
    const resp = await fetch('https://openapi.alipay.com/gateway.do?charset=utf-8', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' }, body
    });
    const data = await resp.json();
    const node = data[method.replace(/\./g, '_') + '_response'] || {};
    if (node.code !== '10000') throw new Error(node.sub_msg || node.msg || '支付宝接口返回失败');
    return node;
  }
  async function alipayPrecreate(order, notifyUrl) {
    const node = await aliCall('alipay.trade.precreate', {
      out_trade_no: order.orderNo, total_amount: Number(order.pay).toFixed(2),
      subject: `华阳自营商城-${order.orderNo}`
    }, { notify_url: notifyUrl });
    return { codeUrl: node.qr_code };
  }
  async function alipayRefund(order, amount, reason) {
    return aliCall('alipay.trade.refund', {
      out_trade_no: order.orderNo, refund_amount: Number(amount).toFixed(2), refund_reason: String(reason || '').slice(0, 60)
    });
  }
  function aliVerifyNotify(params) {
    const sign = params.sign || '';
    const raw = Object.keys(params).filter(k => k !== 'sign' && k !== 'sign_type' && params[k] !== '')
      .sort().map(k => `${k}=${params[k]}`).join('&');
    return rsaVerify(raw, sign, aliCfg().publicKey);
  }

  /** 支付成功落账：幂等 */
  function markOrderPaid(orderNo, channel, tradeNo) {
    const order = db.orders.find(o => o.orderNo === orderNo);
    if (!order) return null;
    if (order.status !== 'pending') return order;
    order.status = 'paid';
    order.paymentStatus = 'paid';
    order.paidAt = nowStr();
    order.payChannel = channel || order.payChannel || 'mock';
    order.payChannelText = { wechat: '微信支付', alipay: '支付宝', mock: '在线支付' }[order.payChannel] || '在线支付';
    order.payTradeNo = tradeNo || '';
    order.timeline = order.timeline || [];
    order.timeline.push({ time: order.paidAt, text: `支付成功（${order.payChannelText}${tradeNo ? ' 流水 ' + tradeNo : ''}）` });
    if (!order.pointsAwarded) {
      const earn = Math.max(0, Number((promo().points || {}).earn == null ? 0.1 : (promo().points || {}).earn));
      addPoints(order.userId, Math.floor(order.pay * earn), 'earn', `订单积分（${order.orderNo}）`, order.id);
      order.pointsAwarded = true;
    }
    afterOrderPaid(order);
    return order;
  }

  /* 下单取支付二维码 */
  route('POST', '/api/pay/unified', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req);
    const order = db.orders.find(o => o.id === Number(b.orderId) && o.userId === u.id);
    if (!order) return fail(res, '订单不存在', 404);
    if (order.status !== 'pending') return fail(res, '当前订单状态不支持支付');
    const channel = String(b.channel || order.payChannel || '');
    const notifyBase = String(db.payConfig.notifyBase || '').trim() || baseUrlOf(req);
    if (channel === 'wechat') {
      if (!wechatReady()) return fail(res, '微信支付未配置完整（需 AppID、商户号、APIv3 密钥、证书序列号、私钥）', 400);
      try {
        const r = await wechatNative(order, `${notifyBase}/api/pay/notify/wechat`);
        order.payQr = r.codeUrl; order.payQrAt = nowStr(); order.paymentStatus = 'paying';
        save(); return ok(res, { channel, codeUrl: r.codeUrl, amount: order.pay });
      } catch (e) { trackError('pay.wechat', e.message, order.orderNo); return fail(res, '微信下单失败：' + e.message, 502); }
    }
    if (channel === 'alipay') {
      if (!alipayReady()) return fail(res, '支付宝未配置完整（需 AppID、应用私钥、支付宝公钥）', 400);
      try {
        const r = await alipayPrecreate(order, `${notifyBase}/api/pay/notify/alipay`);
        order.payQr = r.codeUrl; order.payQrAt = nowStr(); order.paymentStatus = 'paying';
        save(); return ok(res, { channel, codeUrl: r.codeUrl, amount: order.pay });
      } catch (e) { trackError('pay.alipay', e.message, order.orderNo); return fail(res, '支付宝下单失败：' + e.message, 502); }
    }
    return fail(res, '当前渠道无需扫码，可直接使用模拟通道或月结', 400);
  });

  route('GET', '/api/pay/status', (req, res, p, query) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const order = db.orders.find(o => o.orderNo === String(query.orderNo || '') && o.userId === u.id);
    if (!order) return fail(res, '订单不存在', 404);
    ok(res, { status: order.status, paymentStatus: order.paymentStatus, paid: order.status !== 'pending' });
  });

  /* 微信回调：先解密，再按 out_trade_no 落账；返回 200 让微信停止重试 */
  route('POST', '/api/pay/notify/wechat', async (req, res) => {
    try {
      const body = await readBody(req);
      const resource = body.resource || {};
      let info = null;
      if (resource.ciphertext) info = wxDecrypt(resource);
      else info = body;
      const orderNo = info.out_trade_no;
      if (info.trade_state === 'SUCCESS' || info.trade_state === undefined) {
        const order = markOrderPaid(orderNo, 'wechat', info.transaction_id || '');
        if (order) { notify(order.userId, 'order', '支付成功', `订单 ${orderNo} 已付款 ${Number(order.pay).toFixed(2)} 元`, '#/orders'); save(); }
      }
      ok(res, { code: 'SUCCESS', message: '成功' });
    } catch (e) {
      trackError('pay.notify.wechat', e.message);
      /* 微信要求 4xx 才会重试，5xx 也重试；这里返回 500 便于排查 */
      fail(res, '回调处理失败：' + e.message, 500);
    }
  });

  /* 支付宝回调：form-urlencoded，验签后落账 */
  route('POST', '/api/pay/notify/alipay', async (req, res) => {
    try {
      const raw = await new Promise((resolve, reject) => {
        let s = ''; req.on('data', c => { s += c; if (s.length > 2e6) req.destroy(); });
        req.on('end', () => resolve(s)); req.on('error', reject);
      });
      const params = Object.fromEntries(new URLSearchParams(raw).entries());
      if (alipayReady() && params.sign && !aliVerifyNotify(params)) return res.end('failure');
      if (['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(params.trade_status)) {
        const order = markOrderPaid(params.out_trade_no, 'alipay', params.trade_no || '');
        if (order) { notify(order.userId, 'order', '支付成功', `订单 ${order.orderNo} 已付款 ${Number(order.pay).toFixed(2)} 元`, '#/orders'); save(); }
      }
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('success');
    } catch (e) {
      trackError('pay.notify.alipay', e.message);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('failure');
    }
  });

  /* 支付通道自检：只验证配置完整性与密钥可用性，不发起真实交易 */
  route('GET', '/api/admin/pay/check', (req, res) => {
    if (!adminGuard(req, res)) return;
    const check = (name, ready, key) => {
      let signOk = false, err = '';
      if (ready && key) {
        try { signOk = rsaSign('health-check', key).length > 40; } catch (e) { err = e.message; }
      }
      return { channel: name, configured: ready, signOk, error: err };
    };
    ok(res, {
      list: [
        check('wechat', wechatReady(), wxCfg().privateKey),
        check('alipay', alipayReady(), aliCfg().privateKey)
      ],
      mode: db.payConfig.mode
    });
  });

  /* ================================================================
     7. 支付对账
     ================================================================ */
  route('POST', '/api/admin/reconcile/import', async (req, res) => {
    if (!adminGuard(req, res)) return;
    const b = await readBody(req, 9e6);
    const channel = String(b.channel || 'wechat');
    const text = String(b.text || '');
    if (!text.trim()) return fail(res, '请粘贴或上传账单内容');
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    const rows = [];
    for (const line of lines) {
      const m = /(HY\d{10,})/.exec(line);
      if (!m) continue;
      const orderNo = m[1];
      const rest = line.replace(orderNo, '');
      const amt = rest.match(/-?\d+\.\d{2}/);
      const tradeNo = (line.match(/\b\d{12,}\b/) || [''])[0];
      rows.push({ orderNo, amount: amt ? Number(amt[0]) : null, tradeNo });
    }
    if (!rows.length) return fail(res, '没有识别到订单号（需包含 HY 开头的商城单号）');
    const detail = [];
    let matched = 0, amountDiff = 0;
    const missingInMall = [], unpaidInBill = [];
    rows.forEach(r => {
      const order = db.orders.find(o => o.orderNo === r.orderNo);
      if (!order) { missingInMall.push(r.orderNo); detail.push({ orderNo: r.orderNo, result: '商城无此单', bill: r.amount, mall: null }); return; }
      if (order.status === 'pending') { unpaidInBill.push(r.orderNo); detail.push({ orderNo: r.orderNo, result: '商城未收款', bill: r.amount, mall: order.pay }); return; }
      const diff = r.amount == null ? 0 : round(Number(r.amount) - Number(order.pay));
      if (Math.abs(diff) > 0.01) { amountDiff += 1; detail.push({ orderNo: r.orderNo, result: '金额不一致', bill: r.amount, mall: order.pay, diff }); }
      else { matched += 1; detail.push({ orderNo: r.orderNo, result: '一致', bill: r.amount, mall: order.pay }); }
      if (!order.reconAt) { order.reconAt = nowStr(); order.reconChannel = channel; }
    });
    const summary = {
      id: uid('rc'), channel, total: rows.length, matched,
      amountDiff, missingInMall: missingInMall.length, unpaidInBill: unpaidInBill.length,
      detail: detail.slice(0, 300), createdAt: nowStr(), operator: (currentUser(req) || {}).name || ''
    };
    db.reconBills.unshift(summary);
    if (db.reconBills.length > 50) db.reconBills.length = 50;
    audit(req, 'reconcile.import', `${channel} ${rows.length} 行，一致 ${matched}`);
    save(); ok(res, { summary });
  });

  route('GET', '/api/admin/reconcile', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, { list: db.reconBills.slice(0, 20) });
  });

  /* ================================================================
     8. 批量发券 / 等级自动重算
     ================================================================ */
  route('POST', '/api/admin/coupons/grant', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req);
    const coupon = db.coupons.find(c => c.id === String(b.couponId || ''));
    if (!coupon) return fail(res, '优惠券不存在', 404);
    let targets = [];
    if (b.target === 'level') {
      targets = customers().filter(u => tierOf(u).level === String(b.level || 'A'));
    } else if (b.target === 'users') {
      const ids = Array.isArray(b.userIds) ? b.userIds : [];
      targets = customers().filter(u => ids.includes(u.id));
    } else if (b.target === 'inactive') {
      const days = num(b.days) || 30;
      targets = customers().filter(u => {
        const last = db.orders.filter(o => o.userId === u.id).map(o => o.createdAt).sort().slice(-1)[0];
        return !last || daysBetween(last, nowStr()) >= days;
      });
    } else {
      targets = customers();
    }
    if (!targets.length) return fail(res, '没有符合条件的客户');
    let granted = 0;
    targets.forEach(u => {
      db.userCoupons[u.id] = Array.isArray(db.userCoupons[u.id]) ? db.userCoupons[u.id] : [];
      if (db.userCoupons[u.id].some(x => x.couponId === coupon.id && x.status === 'unused')) return;
      db.userCoupons[u.id].push({ couponId: coupon.id, status: 'unused', grantedAt: nowStr(), source: 'grant' });
      granted += 1;
      pushMessage(u.id, 'coupon', '收到一张优惠券', `${coupon.name}（满 ${coupon.min} 减 ${coupon.amount}）`, '#/coupons');
    });
    coupon.issued = num(coupon.issued) + granted;
    audit(req, 'coupon.grant', `${coupon.name} × ${granted}`);
    save(); ok(res, { granted, total: targets.length });
  });

  function recalcTiers(dryRun) {
    const tiers = (db.settings.tiers || []).slice().sort((a, b) => b.minAmount - a.minAmount);
    const changes = [];
    customers().forEach(u => {
      const amount = round(db.orders.filter(o => o.userId === u.id && o.status !== 'cancelled' && o.status !== 'pending')
        .reduce((s, o) => s + o.pay, 0));
      const hit = tiers.find(t => amount >= Number(t.minAmount)) || tiers[tiers.length - 1];
      const before = tierOf(u).level;
      if (hit && before !== hit.level) {
        changes.push({ userId: u.id, name: u.name, company: u.company || '', from: before, to: hit.level, amount });
        if (!dryRun) {
          u.tierLevel = hit.level;
          pushMessage(u.id, 'tier', `客户等级调整为 ${hit.level} 级`, `累计采购 ${amount.toFixed(2)} 元，享受 ${hit.name} 价格`, '#/me');
        }
      }
    });
    if (!dryRun && changes.length) save();
    return changes;
  }
  route('POST', '/api/admin/members/recalc-tiers', async (req, res) => {
    if (!adminGuard(req, res)) return;
    const b = await readBody(req).catch(() => ({}));
    const changes = recalcTiers(b.dryRun === true);
    audit(req, 'tier.recalc', `调整 ${changes.length} 户`);
    ok(res, { changes, dryRun: b.dryRun === true });
  });

  /* ================================================================
     9. 到货通知订阅
     ================================================================ */
  route('POST', '/api/notify/subscribe', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req);
    const product = productOf(String(b.productId || ''));
    if (!product) return fail(res, '商品不存在', 404);
    const spec = String(b.spec || (product.specs[0] || {}).name || '');
    if (db.subscriptions.some(s => s.userId === u.id && s.productId === product.id && s.spec === spec && s.status === 'waiting')) {
      return ok(res, { already: true });
    }
    db.subscriptions.push({ id: uid('sub'), userId: u.id, productId: product.id, productName: product.name, spec, status: 'waiting', createdAt: nowStr() });
    save(); ok(res, { subscribed: true });
  });

  function flushArrivalNotices() {
    let sent = 0;
    db.subscriptions.filter(s => s.status === 'waiting').forEach(s => {
      const p = productOf(s.productId);
      const sp = p && p.specs.find(x => x.name === s.spec);
      if (!p || p.status !== 'on' || !sp || sp.stock <= 0) return;
      s.status = 'notified'; s.notifiedAt = nowStr();
      notify(s.userId, 'arrival', '你关注的商品到货了', `${p.name} ${s.spec} 现有库存 ${sp.stock}`, '#/product/' + p.id);
      sent += 1;
    });
    if (sent) save();
    return sent;
  }

  /* ================================================================
     10. 库存盘点 / 调拨
     ================================================================ */
  route('GET', '/api/admin/stocktakes', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, { list: db.stocktakes.slice(0, 30) });
  });

  route('POST', '/api/admin/stocktakes', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req).catch(() => ({}));
    const ids = Array.isArray(b.productIds) && b.productIds.length ? b.productIds : db.products.map(p => p.id);
    const items = [];
    ids.forEach(id => {
      const p = productOf(id);
      if (!p) return;
      p.specs.forEach(sp => (sp.batches || []).filter(x => x.qty > 0).forEach(bt => {
        items.push({
          key: bt.id, productId: p.id, productName: p.name, spec: sp.name,
          batchId: bt.id, batchNo: bt.batchNo, expireDate: bt.expireDate,
          systemQty: bt.qty, actualQty: bt.qty, diff: 0
        });
      }));
    });
    const rec = {
      id: uid('st'), no: 'PD' + Date.now().toString().slice(-8),
      status: 'draft', items, createdAt: nowStr(), operator: admin.name, note: String(b.note || '')
    };
    db.stocktakes.unshift(rec);
    audit(req, 'stocktake.create', rec.no);
    save(); ok(res, { stocktake: rec });
  });

  route('POST', '/api/admin/stocktakes/:id/save', async (req, res, p) => {
    if (!adminGuard(req, res)) return;
    const rec = db.stocktakes.find(s => s.id === p.id); if (!rec) return fail(res, '盘点单不存在', 404);
    if (rec.status !== 'draft') return fail(res, '盘点单已提交，不能修改');
    const b = await readBody(req);
    const rows = Array.isArray(b.items) ? b.items : [];
    rows.forEach(r => {
      const it = rec.items.find(x => x.key === r.key);
      if (!it) return;
      const q = Math.round(Number(r.actualQty));
      if (!Number.isFinite(q) || q < 0) return;
      it.actualQty = q; it.diff = q - it.systemQty;
    });
    save(); ok(res, { stocktake: rec });
  });

  route('POST', '/api/admin/stocktakes/:id/submit', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const rec = db.stocktakes.find(s => s.id === p.id); if (!rec) return fail(res, '盘点单不存在', 404);
    if (rec.status !== 'draft') return fail(res, '盘点单已提交');
    let plus = 0, minus = 0, costDelta = 0;
    rec.items.forEach(it => {
      if (!it.diff) return;
      const found = findBatchById(it.batchId);
      if (!found) return;
      const { product, spec, batch } = found;
      if (it.diff > 0) plus += it.diff;
      else minus += -it.diff;
      if (it.diff < 0) {
        db.losses.unshift({
          id: uid('l'), batchId: batch.id, batchNo: batch.batchNo, productId: product.id,
          productName: product.name, spec: spec.name, expireDate: batch.expireDate,
          qty: -it.diff, reason: `盘亏（${rec.no}）`, createdAt: nowStr()
        });
      }
      batch.qty = it.actualQty;
      costDelta += round((it.diff) * Number(product.cost || 0));
      recalcSpecStock(spec); recalcProductStock(product);
    });
    rec.status = 'done'; rec.doneAt = nowStr(); rec.operator = admin.name;
    rec.summary = { plus, minus, costDelta: round(costDelta) };
    audit(req, 'stocktake.submit', `${rec.no} 盘盈 ${plus} 盘亏 ${minus}`);
    flushArrivalNotices();
    save(); ok(res, { stocktake: rec });
  });

  route('GET', '/api/admin/transfers', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, { list: db.transfers.slice(0, 50) });
  });

  /* 调拨：把某一批次的部分数量从当前仓挪到目标仓（按 warehouse 字段拆分批次） */
  route('POST', '/api/admin/transfers', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req);
    const found = findBatchById(String(b.batchId || ''));
    if (!found) return fail(res, '批次不存在', 404);
    const { product, spec, batch } = found;
    const qty = Math.round(Number(b.qty));
    if (!Number.isFinite(qty) || qty <= 0) return fail(res, '调拨数量必须大于 0', 400);
    if (qty > batch.qty) return fail(res, '调拨数量超过该批次库存', 400);
    const to = String(b.toWarehouse || '').trim();
    if (!to) return fail(res, '请填写目标仓库');
    const from = batch.warehouse || '主仓';
    if (to === from) return fail(res, '目标仓库与当前仓库相同');
    batch.warehouse = batch.warehouse || from;
    batch.qty -= qty;
    let target = (spec.batches || []).find(x => x.id !== batch.id && x.batchNo === batch.batchNo && (x.warehouse || '主仓') === to);
    if (!target) {
      target = { ...batch, id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), qty, warehouse: to, source: 'transfer' };
      spec.batches.push(target);
    } else target.qty += qty;
    recalcSpecStock(spec); recalcProductStock(product);
    const rec = { id: uid('tf'), productId: product.id, productName: product.name, spec: spec.name, batchNo: batch.batchNo, qty, from, to, createdAt: nowStr(), operator: admin.name };
    db.transfers.unshift(rec);
    audit(req, 'stock.transfer', `${product.name} ${qty} ${from}→${to}`);
    save(); ok(res, { transfer: rec });
  });

  /* ================================================================
     11. 业务员：目标 / 提成结算
     拜访（含到店定位校准）由 server.js 的 /api/sales/visits 实现，此处不再重复注册
     ================================================================ */
  route('GET', '/api/admin/visits', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    let list = db.visits.slice(0, 200).map(v => {
      const s = db.users.find(u => u.id === v.salesId) || {};
      const c = db.users.find(u => u.id === v.customerId) || {};
      return { ...v, salesName: s.name || '', customerName: c.name || '', company: c.company || '' };
    });
    if (query.salesId) list = list.filter(v => v.salesId === query.salesId);
    ok(res, { list });
  });

  route('GET', '/api/admin/targets', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const month = String(query.month || tz.monthNow());
    const rows = db.users.filter(u => u.role === 'sales').map(s => {
      const t = db.salesTargets.find(x => x.salesId === s.id && x.month === month);
      const actual = round(db.orders.filter(o => (o.salesId === s.id || orderSales(o) === s.id)
        && o.status !== 'cancelled' && o.status !== 'pending' && tz.monthOf(o.createdAt) === month)
        .reduce((a, o) => a + o.pay, 0));
      const target = t ? Number(t.target) : 0;
      return { salesId: s.id, name: s.name, month, target, actual, rate: target ? round(actual / target * 100) : null };
    });
    ok(res, { list: rows, month });
  });
  function orderSales(o) {
    if (o.salesId) return o.salesId;
    const c = db.users.find(u => u.id === o.userId);
    return (c && c.salesId) || '';
  }

  route('PUT', '/api/admin/targets/:salesId', async (req, res, p) => {
    if (!adminGuard(req, res)) return;
    const b = await readBody(req);
    const month = String(b.month || tz.monthNow());
    const target = Number(b.target);
    if (!Number.isFinite(target) || target < 0) return fail(res, '目标金额不正确');
    let rec = db.salesTargets.find(x => x.salesId === p.salesId && x.month === month);
    if (!rec) { rec = { id: uid('tg'), salesId: p.salesId, month, target }; db.salesTargets.push(rec); }
    else rec.target = target;
    save(); ok(res, { target: rec });
  });

  /* 提成率：库里存 3 表示 3%，也兼容 0.03 的写法 */
  function commRate(s) {
    const raw = Number(s && (s.commissionRate != null ? s.commissionRate : (s.rate != null ? s.rate : 3)));
    if (!Number.isFinite(raw) || raw < 0) return 0;
    return raw > 1 ? raw / 100 : raw;
  }

  route('GET', '/api/admin/commissions', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const month = String(query.month || tz.monthNow());
    const list = db.users.filter(u => u.role === 'sales').map(s => {
      const base = round(db.orders.filter(o => orderSales(o) === s.id && o.status !== 'cancelled' && o.status !== 'pending'
        && tz.monthOf(o.createdAt) === month).reduce((a, o) => a + o.pay, 0));
      const rate = commRate(s);
      const settled = db.commSettlements.find(c => c.month === month && c.items.some(i => i.salesId === s.id));
      return { salesId: s.id, name: s.name, salesCode: s.salesCode || '', base, rate, amount: round(base * rate), settled: Boolean(settled) };
    });
    ok(res, { list, month, total: round(list.reduce((a, x) => a + x.amount, 0)) });
  });

  route('POST', '/api/admin/commissions/settle', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req).catch(() => ({}));
    const month = String(b.month || tz.monthNow());
    if (db.commSettlements.some(c => c.month === month)) return fail(res, '该月提成已结算，不能重复结算');
    const items = db.users.filter(u => u.role === 'sales').map(s => {
      const base = round(db.orders.filter(o => orderSales(o) === s.id && o.status !== 'cancelled' && o.status !== 'pending'
        && tz.monthOf(o.createdAt) === month).reduce((a, o) => a + o.pay, 0));
      const rate = commRate(s);
      return { salesId: s.id, name: s.name, base, rate, amount: round(base * rate) };
    }).filter(x => x.amount > 0);
    if (!items.length) return fail(res, '该月没有可结算的提成');
    const rec = { id: uid('cs'), month, items, total: round(items.reduce((a, x) => a + x.amount, 0)), createdAt: nowStr(), operator: admin.name };
    db.commSettlements.unshift(rec);
    audit(req, 'commission.settle', `${month} 共 ${rec.total} 元`);
    save(); ok(res, { settlement: rec });
  });

  /* ================================================================
     12. 毛利月报
     ================================================================ */
  route('GET', '/api/admin/profit', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const month = String(query.month || tz.monthNow());
    const calc = m => {
      const list = db.orders.filter(o => o.status !== 'cancelled' && o.status !== 'pending' && tz.monthOf(o.createdAt) === m);
      let sales = 0, cost = 0, qty = 0;
      const byCat = {}, byProduct = {};
      list.forEach(o => o.items.forEach(it => {
        const p = productOf(it.productId);
        const amount = num(it.price) * num(it.qty);
        const c = num(it.cost != null ? it.cost : (p ? p.cost : 0)) * num(it.qty);
        sales += amount; cost += c; qty += num(it.qty);
        const catId = p ? p.catId : 'other';
        if (!byCat[catId]) byCat[catId] = { catId, amount: 0, cost: 0, qty: 0 };
        byCat[catId].amount += amount; byCat[catId].cost += c; byCat[catId].qty += num(it.qty);
        if (!byProduct[it.productId]) byProduct[it.productId] = { productId: it.productId, name: it.name, amount: 0, cost: 0, qty: 0 };
        byProduct[it.productId].amount += amount; byProduct[it.productId].cost += c; byProduct[it.productId].qty += num(it.qty);
      }));
      const catName = id => (db.categories.find(c => c.id === id) || {}).name || '其他';
      return {
        month: m, orders: list.length, qty,
        sales: round(sales), cost: round(cost), gross: round(sales - cost),
        grossRate: sales ? round((sales - cost) / sales * 100) : 0,
        byCat: Object.values(byCat).map(x => ({ ...x, name: catName(x.catId), amount: round(x.amount), cost: round(x.cost), gross: round(x.amount - x.cost), rate: x.amount ? round((x.amount - x.cost) / x.amount * 100) : 0 })).sort((a, b) => b.amount - a.amount),
        top: Object.values(byProduct).map(x => ({ ...x, amount: round(x.amount), cost: round(x.cost), gross: round(x.amount - x.cost), rate: x.amount ? round((x.amount - x.cost) / x.amount * 100) : 0 })).sort((a, b) => b.gross - a.gross).slice(0, 10)
      };
    };
    const [y, m] = month.split('-').map(Number);
    const prevDate = new Date(y, m - 2, 1);
    const prev = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    const cur = calc(month), before = calc(prev);
    ok(res, {
      current: cur, previous: before,
      delta: {
        sales: round(cur.sales - before.sales), gross: round(cur.gross - before.gross),
        grossRate: round(cur.grossRate - before.grossRate)
      }
    });
  });

  /* ================================================================
     12.5 短信发件箱与补发
     ================================================================ */
  route('GET', '/api/admin/sms/outbox', (req, res) => {
    if (!adminGuard(req, res)) return;
    const list = db.smsOutbox.slice(0, 100);
    ok(res, {
      settings: db.settings.sms,
      stat: {
        total: db.smsOutbox.length,
        queued: db.smsOutbox.filter(x => x.status === 'queued').length,
        sent: db.smsOutbox.filter(x => x.status === 'sent').length,
        failed: db.smsOutbox.filter(x => x.status === 'failed').length
      },
      list
    });
  });

  /* 手工补发：把 queued / failed 的短信重新投递给 webhook */
  route('POST', '/api/admin/sms/flush', async (req, res) => {
    if (!adminGuard(req, res)) return;
    const hook = String(db.settings.sms.webhook || '').trim();
    if (!hook) return fail(res, '未配置短信网关 Webhook', 400);
    const pending = db.smsOutbox.filter(x => x.status !== 'sent').slice(0, 50);
    let done = 0;
    for (const rec of pending) {
      try {
        const r = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: rec.phone, text: rec.text }) });
        rec.status = r.ok ? 'sent' : 'failed';
        rec.sentAt = nowStr();
        if (r.ok) done++;
      } catch (e) { rec.status = 'failed'; rec.error = e.message; }
    }
    audit(req, 'sms.flush', `补发 ${done}/${pending.length}`);
    save(); ok(res, { done, total: pending.length });
  });

  /* ================================================================
     13. 运行监控
     ================================================================ */
  route('GET', '/api/admin/monitor', (req, res) => {
    if (!adminGuard(req, res)) return;
    const st = typeof saveStats === 'function' ? saveStats() : {};
    let dbSize = 0, snapshots = 0, lastSnapshot = null;
    try { dbSize = fs.statSync(ctx.DB_FILE).size; } catch (e) { /* 忽略 */ }
    try {
      const dir = path.join(DATA_DIR, 'snapshots');
      if (fs.existsSync(dir)) {
        const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
        snapshots = files.length;
        if (files.length) lastSnapshot = files[files.length - 1];
      }
    } catch (e) { /* 忽略 */ }
    const orders = db.orders.length;
    /* 上传图片占用：卷空间有限，图片是增长最快的一块，必须可见 */
    let upBytes = 0, upFiles = 0;
    try {
      const upd = ctx.UPLOAD_DIR || path.join(DATA_DIR, 'uploads');
      const walk = p => {
        for (const f of fs.readdirSync(p, { withFileTypes: true })) {
          const fp = path.join(p, f.name);
          if (f.isDirectory()) walk(fp);
          else { upFiles += 1; try { upBytes += fs.statSync(fp).size; } catch (e) { /* 忽略 */ } }
        }
      };
      if (fs.existsSync(upd)) walk(upd);
    } catch (e) { /* 忽略 */ }
    const pendingQual = customers().filter(u => u.qualStatus === 'pending').length;
    const pendingReturn = db.returns.filter(r => r.status === 'pending').length;
    const pendingInvoice = db.invoices.filter(i => i.status === 'pending').length;
    const expiringQual = customers().filter(u => qualExpiring(u).length).length;
    ok(res, {
      server: {
        startedAt: METRICS.startedAt, uptimeHours: round((Date.now() - new Date(METRICS.startedAt)) / 3600000),
        requests: METRICS.requests, err4xx: METRICS.err4xx, err5xx: METRICS.err5xx,
        slow: METRICS.slow.slice(0, 10), lastErrorAt: METRICS.lastErrorAt
      },
      storage: { dbSize, orders, snapshots, lastSnapshot, uploads: { bytes: upBytes, files: upFiles }, ...st },
      errors: METRICS.errors.slice(0, 20),
      backup: { lastAt: (db.meta && db.meta.lastBackupAt) || null },
      todo: { pendingQual, pendingReturn, pendingInvoice, expiringQual },
      pay: { mode: db.payConfig.mode, wechatReady: wechatReady(), alipayReady: alipayReady() }
    });
  });

  /* ================================================================
     14. 定时任务：到货通知、资质到期提醒、等级重算
     ================================================================ */
  let lastDaily = '';
  function dailyJob() {
    const key = today();
    if (lastDaily === key) return;
    lastDaily = key;
    try {
      flushArrivalNotices();
      /* 批次效期看守：过期的批次自动停售并提醒后台（报损审批仍在 ERP 由质管部处理） */
      if (typeof HOOKS.expiryWatch === 'function') { try { HOOKS.expiryWatch(); } catch (e) { trackError('cron.expiryWatch', e.message); } }
      const warn = Number(db.settings.compliance.qualWarnDays) || 60;
      customers().forEach(u => (u.qualifications || []).forEach(q => {
        if (!q.expireDate || q.status !== 'approved') return;
        const d = daysBetween(today(), q.expireDate);
        if (d >= 0 && d <= warn && !q.warned) {
          q.warned = true;
          pushMessage(u.id, 'qual', `${q.name}即将到期`, `到期日 ${q.expireDate}，请及时换证`, '#/me');
        }
      }));
      /* 月结到期提醒 */
      db.orders.filter(o => o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.settlementDueAt)
        .forEach(o => {
          const d = daysBetween(today(), ymd(o.settlementDueAt));
          if (d >= 0 && d <= 3 && !o.dueWarned) {
            o.dueWarned = true;
            pushMessage(o.userId, 'bill', '月结账单即将到期', `订单 ${o.orderNo} 应在 ${ymd(o.settlementDueAt)} 前结清`, '#/me');
          }
        });
      recalcTiers(false);
      save();
    } catch (e) { trackError('cron.daily', e.message); }
  }
  setTimeout(dailyJob, 8000);
  setInterval(() => { try { flushArrivalNotices(); } catch (e) { /* 忽略 */ } }, 5 * 60 * 1000);
  setInterval(dailyJob, 60 * 60 * 1000);

  /* ================================================================
     15. 业务雷达：拜访时就近拓客
     ================================================================ */
  if (!db.settings.radar || typeof db.settings.radar !== 'object') {
    db.settings.radar = { showOthers: true, hideOthersAmount: true, defaultRadius: 3000 };
    save();
  }
  /* 仓库/发货起点：线路规划与司机路线图的默认起点 */
  if (!db.settings.depot || typeof db.settings.depot !== 'object') {
    db.settings.depot = { name: '华阳药业仓库', address: '湛江市赤坎区', lat: 21.2707, lng: 110.3590 };
    save();
  }

  const RADIUS_MAX = 50000;
  const validCoord = (la, ln) => Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180;
  function distanceM(lat1, lng1, lat2, lng2) {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
  }
  function bearingDeg(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const dLng = (lng2 - lng1) * rad;
    const y = Math.sin(dLng) * Math.cos(lat2 * rad);
    const x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad) - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos(dLng);
    return Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360);
  }
  const geoOf = u => {
    const la = Number(u.lat), ln = Number(u.lng);
    return validCoord(la, ln) ? { lat: la, lng: ln } : null;
  };
  const maskPhone = p => String(p || '').replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2');
  function lastVisitOf(customerId) {
    const vs = db.visits.filter(v => v.customerId === customerId);
    if (!vs.length) return { at: null, days: null, count: 0 };
    const at = vs.map(v => v.createdAt).sort().slice(-1)[0];
    return { at, days: daysBetween(ymd(at), today()), count: vs.length };
  }
  const geoPrecisionOf = u => (u.geoSrc === 'gps' ? 'gps' : (u.geoSrc === 'region' ? 'region' : 'manual'));
  /* 线路规划复用：文本地址按区县中心粗定位 */
  function regionGeoOf(text) {
    const s = String(text || '');
    const hit = REGION_GEO.find(([k]) => s.includes(k));
    return hit ? { lat: hit[1], lng: hit[2], label: hit[0] } : null;
  }

  route('GET', '/api/sales/radar', (req, res, p, query) => {
    const u = currentUser(req); if (!u || u.role !== 'sales') return fail(res, '无业务员权限', 401);
    const lat = Number(query.lat), lng = Number(query.lng);
    if (!validCoord(lat, lng)) return fail(res, '缺少有效定位，请允许浏览器获取位置后重试', 400);
    const cfg = db.settings.radar;
    const radius = Math.min(RADIUS_MAX, Math.max(200, Number(query.radius) || Number(cfg.defaultRadius) || 3000));
    let scope = String(query.scope || 'all') === 'mine' ? 'mine' : 'all';
    if (scope === 'all' && cfg.showOthers === false) scope = 'mine';
    let list = [];
    let unlocatedMine = 0, unlocatedAll = 0;
    customers().forEach(c => {
      const mine = c.salesId === u.id;
      const g = geoOf(c);
      if (!g) {
        if (mine) unlocatedMine++;
        unlocatedAll++;
        return;
      }
      if (scope === 'mine' && !mine) return;
      const d = distanceM(lat, lng, g.lat, g.lng);
      if (d > radius) return;
      const os = db.orders.filter(o => o.userId === c.id && o.status !== 'cancelled');
      const lv = lastVisitOf(c.id);
      const owner = mine ? null : db.users.find(x => x.id === c.salesId);
      const hideAmount = !mine && cfg.hideOthersAmount !== false;
      list.push({
        id: c.id, name: c.name, company: c.company || '', region: c.region || '', detail: c.detail || '',
        mine, salesId: c.salesId || '', salesName: mine ? (u.name || '') : ((owner && owner.name) || '未分配'),
        phone: mine ? c.phone : maskPhone(c.phone),
        distance: d, bearing: bearingDeg(lat, lng, g.lat, g.lng), precision: geoPrecisionOf(c), geoLabel: c.geoLabel || '',
        lat: Number(g.lat.toFixed(4)), lng: Number(g.lng.toFixed(4)),
        orderCount: os.length, amount: hideAmount ? null : round(os.reduce((s, o) => s + Number(o.pay || 0), 0)),
        lastOrderAt: os.length ? os.map(o => o.createdAt).sort().slice(-1)[0] : null,
        lastVisitAt: lv.at, visitDays: lv.days, visitCount: lv.count
      });
    });
    list.sort((a, b) => a.distance - b.distance);
    /* 顺路推荐：他人客户优先，按「距离 + 久未拜访」综合评分，估算点降权 */
    const score = r => r.distance + Math.min(180, r.visitDays == null ? 180 : r.visitDays) * 60 + (r.precision === 'region' ? 400 : 0);
    const suggest = list.filter(r => !r.mine).slice().sort((a, b) => score(a) - score(b)).slice(0, 3).map(r => ({
      id: r.id, name: r.name, company: r.company, distance: r.distance, visitDays: r.visitDays,
      reason: [r.distance < 1000 ? '不到 1 公里' : `约 ${(r.distance / 1000).toFixed(1)} 公里`,
        r.visitDays == null ? '从未拜访' : (r.visitDays >= 30 ? `${r.visitDays} 天未拜访` : ''),
        r.salesName && r.salesName !== '未分配' ? `负责人 ${r.salesName}` : '未分配业务员'].filter(Boolean).join(' · ')
    }));
    ok(res, {
      origin: { lat, lng }, radius, scope,
      stats: {
        count: list.length,
        mine: list.filter(r => r.mine).length,
        other: list.filter(r => !r.mine).length,
        unlocatedMine, unlocatedAll,
        nearest: list.length ? list[0].distance : null
      },
      list, suggest,
      config: { showOthers: cfg.showOthers !== false, hideOthersAmount: cfg.hideOthersAmount !== false, defaultRadius: Number(cfg.defaultRadius) || 3000 }
    });
  });

  route('PUT', '/api/sales/customers/:id/geo', async (req, res, p) => {
    const u = currentUser(req); if (!u || u.role !== 'sales') return fail(res, '无业务员权限', 401);
    const c = userOf(p.id);
    if (!c || c.role !== 'user' || c.salesId !== u.id) return fail(res, '只能给本人负责的客户定位', 403);
    const b = await readBody(req).catch(() => ({}));
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!validCoord(lat, lng)) return fail(res, '坐标无效', 400);
    c.lat = Number(lat.toFixed(6)); c.lng = Number(lng.toFixed(6));
    c.geoSrc = b.src === 'manual' ? 'manual' : 'gps';
    c.geoAccuracy = Number(b.accuracy) || null;
    c.geoAt = nowStr(); c.geoLabel = ''; c.geoUpdatedBy = u.name || '';
    save(); ok(res, { geo: { lat: c.lat, lng: c.lng, src: c.geoSrc, precision: geoPrecisionOf(c) } });
  });

  route('PUT', '/api/admin/customers/:id/geo', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const c = userOf(p.id);
    if (!c || c.role !== 'user') return fail(res, '客户不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!validCoord(lat, lng)) return fail(res, '坐标无效', 400);
    c.lat = Number(lat.toFixed(6)); c.lng = Number(lng.toFixed(6));
    c.geoSrc = b.src === 'manual' ? 'manual' : 'gps';
    c.geoAt = nowStr(); c.geoLabel = ''; c.geoUpdatedBy = admin.name || '管理员';
    audit(req, 'customer.geo', `${c.name} 坐标更新为 ${c.lat},${c.lng}`);
    save(); ok(res, { geo: { lat: c.lat, lng: c.lng, src: c.geoSrc } });
  });

  route('GET', '/api/admin/radar/coverage', (req, res) => {
    if (!adminGuard(req, res)) return;
    const all = customers();
    const bySrc = { gps: [], manual: [], region: [], none: [] };
    all.forEach(c => {
      const g = geoOf(c);
      const k = !g ? 'none' : (c.geoSrc === 'gps' ? 'gps' : (c.geoSrc === 'region' ? 'region' : 'manual'));
      bySrc[k].push({ id: c.id, name: c.name, company: c.company || '', region: c.region || '', salesName: (db.users.find(x => x.id === c.salesId) || {}).name || '未分配' });
    });
    const rate = all.length ? Math.round((all.length - bySrc.none.length) / all.length * 1000) / 10 : 0;
    ok(res, {
      total: all.length, rate,
      gps: bySrc.gps.length, manual: bySrc.manual.length, region: bySrc.region.length, none: bySrc.none.length,
      pending: bySrc.none.concat(bySrc.region).slice(0, 20)
    });
  });

  /* 对外暴露给 server.js 使用 */
  HOOKS.geo = { distanceM, bearingDeg, regionGeoOf };
  HOOKS.flushArrivalNotices = flushArrivalNotices;
  HOOKS.refundOrder = refundOrder;
  HOOKS.markOrderPaid = markOrderPaid;
  HOOKS.wechatReady = wechatReady;
  HOOKS.alipayReady = alipayReady;
  HOOKS.pushMessage = pushMessage;
  HOOKS.notify = notify;
  return HOOKS;
};