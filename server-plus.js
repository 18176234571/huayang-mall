'use strict';
/**
 * 体验与作业增强（v6）
 * （品种资质档案已在 server-biz 实现，本模块不重复）
 * 2) 客服工单：客户提咨询 / 售后 / 质量，后台回复闭环，全程留痕
 * 3) 司机实时位置：司机上报，客户看「货到哪儿了 + 还有多久」
 * 4) 找药增强：搜索建议、替代品推荐、别名与条码维护
 * 5) 阶梯量价：买多更便宜（spec.tiers），下单按命中的最低档计价
 * 6) 库存可视化：可售 / 在途 / 整件拆零 / 批号效期
 * 7) 后台群发消息（按客户等级或指定客户）
 * 由 server.js 在 server-notify 之后 require 安装，共享同一份 db 与 route 表。
 */
const tz = require('./server-tz');

module.exports = function install(ctx) {
  const { db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, round } = ctx;

  const uid = pre => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const nowStr = () => new Date().toISOString();
  const str = v => String(v == null ? '' : v).trim();
  const num = n => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const users = () => (db.users || []);
  const products = () => (db.products || []);
  const orders = () => (db.orders || []);

  db.tickets = Array.isArray(db.tickets) ? db.tickets : [];
    db.driverLocs = db.driverLocs && typeof db.driverLocs === 'object' ? db.driverLocs : {};
  db.settings = db.settings || {};
  if (db.settings.showBatchToCustomer === undefined) db.settings.showBatchToCustomer = true;
  save();

  function pushMsg(userId, type, title, content, link) {
    if (!Array.isArray(db.messages)) db.messages = [];
    const msg = { id: uid('m'), userId, type, title, content: content || '', link: link || '', read: false, createdAt: nowStr() };
    db.messages.unshift(msg);
    if (db.messages.length > 8000) db.messages.length = 8000;
    return msg;
  }
  const customerList = () => users().filter(u => u.role === 'user' && u.active !== false);
  const productOf = id => products().find(p => p.id === id) || null;
  const specOf = (p, name) => (p && Array.isArray(p.specs) ? (p.specs.find(s => s.name === name) || null) : null);
  const orderOf = id => orders().find(o => o.id === Number(id) || o.orderNo === String(id)) || null;

  function isQualified(u) {
    if (!u) return false;
    if (u.role !== 'user') return true;
    if (u.qualStatus && u.qualStatus !== 'approved') return false;
    if (u.qualAllExpired) return false;
    return true;
  }

  /* ================================================================
     2. 客服工单
     ================================================================ */
  const TICKET_TYPES = ['咨询', '售后', '质量', '对账', '其他'];
  const TICKET_STATUS = { open: '待处理', replied: '已回复', closed: '已关闭' };

  function ticketNo() {
    const seq = num(db.seq && db.seq.ticket) + 1;
    db.seq = db.seq || {};
    db.seq.ticket = seq;
    return 'TK' + tz.today().replace(/-/g, '') + String(seq).padStart(3, '0');
  }

  function ticketView(t, full) {
    const u = users().find(x => x.id === t.userId);
    const last = t.messages && t.messages.length ? t.messages[t.messages.length - 1] : null;
    const base = {
      id: t.id, no: t.no, type: t.type, title: t.title, status: t.status,
      statusText: TICKET_STATUS[t.status] || t.status,
      customerId: t.userId, customerName: u ? (u.name || '') : '', customerPhone: u ? (u.phone || '') : '',
      orderNo: t.orderNo || '', createdAt: t.createdAt, updatedAt: t.updatedAt,
      replyCount: (t.messages || []).filter(m => m.by === 'admin').length,
      lastText: last ? String(last.content).slice(0, 60) : '',
      lastAt: last ? last.at : t.createdAt
    };
    if (full) {
      base.content = t.content;
      base.images = Array.isArray(t.images) ? t.images : [];
      base.messages = t.messages || [];
    }
    return base;
  }

  route('POST', '/api/me/tickets', async (req, res) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req).catch(() => ({}));
    const type = str(b.type);
    if (!TICKET_TYPES.includes(type)) return fail(res, '请选择问题类型', 400);
    const title = str(b.title).slice(0, 60);
    if (title.length < 3) return fail(res, '标题至少 3 个字', 400);
    const content = str(b.content).slice(0, 2000);
    if (content.length < 5) return fail(res, '请把问题描述清楚一些（至少 5 个字）', 400);
    const images = (Array.isArray(b.images) ? b.images : []).filter(x => /^(https?:\/\/|\/uploads\/)/.test(str(x))).slice(0, 3).map(x => str(x));
    let orderNo = '';
    if (b.orderId) {
      const od = orderOf(b.orderId);
      if (od && (od.userId === u.id || u.role === 'admin')) orderNo = od.orderNo;
    }
    const t = {
      id: uid('tk'), no: ticketNo(), userId: u.id, type, title, content, images, orderNo,
      status: 'open', createdAt: nowStr(), updatedAt: nowStr(),
      messages: [{ by: 'user', name: u.name || '', content, images, at: nowStr() }]
    };
    db.tickets.unshift(t);
    /* 通知所有后台账号有新工单 */
    users().filter(x => x.role === 'admin' && x.active !== false).forEach(a => {
      pushMsg(a.id, 'ticket', '新工单待处理', `${t.no} ${u.name || u.phone}：${title}`, '#tickets');
    });
    audit(req, 'ticket.create', `${t.no} ${type} ${title}`, u);
    save();
    ok(res, { ticket: ticketView(t, true) });
  });

  route('GET', '/api/me/tickets', (req, res, p, query) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    let list = db.tickets.filter(t => t.userId === u.id);
    if (query.status) list = list.filter(t => t.status === str(query.status));
    ok(res, { list: list.slice(0, 100).map(t => ticketView(t, false)), types: TICKET_TYPES, statusMap: TICKET_STATUS });
  });

  route('GET', '/api/me/tickets/:id', (req, res, p) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const t = db.tickets.find(x => x.id === p.id && (x.userId === u.id || u.role === 'admin'));
    if (!t) return fail(res, '工单不存在', 404);
    ok(res, { ticket: ticketView(t, true) });
  });

  route('POST', '/api/me/tickets/:id/reply', async (req, res, p) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const t = db.tickets.find(x => x.id === p.id && x.userId === u.id);
    if (!t) return fail(res, '工单不存在', 404);
    if (t.status === 'closed') return fail(res, '工单已关闭，请新建工单', 400);
    const b = await readBody(req).catch(() => ({}));
    const content = str(b.content).slice(0, 2000);
    if (content.length < 2) return fail(res, '回复内容太短', 400);
    t.messages.push({ by: 'user', name: u.name || '', content, at: nowStr() });
    t.status = 'open';
    t.updatedAt = nowStr();
    users().filter(x => x.role === 'admin' && x.active !== false).forEach(a => {
      pushMsg(a.id, 'ticket', '客户回复工单', `${t.no} ${u.name || u.phone}：${content.slice(0, 40)}`, '#tickets');
    });
    save();
    ok(res, { ticket: ticketView(t, true) });
  });

  route('GET', '/api/admin/tickets', (req, res, p, query) => {
    const a = adminGuard(req, res); if (!a) return;
    const kw = str(query.kw);
    const status = str(query.status) || 'all';
    let list = db.tickets.slice();
    if (status !== 'all') list = list.filter(t => t.status === status);
    if (kw) {
      list = list.filter(t => {
        const u = users().find(x => x.id === t.userId);
        return t.no.includes(kw) || t.title.includes(kw) || t.type.includes(kw)
          || (u && ((u.name || '').includes(kw) || (u.phone || '').includes(kw)));
      });
    }
    ok(res, {
      list: list.slice(0, 100).map(t => ticketView(t, false)),
      stats: {
        total: db.tickets.length,
        open: db.tickets.filter(t => t.status === 'open').length,
        replied: db.tickets.filter(t => t.status === 'replied').length,
        closed: db.tickets.filter(t => t.status === 'closed').length
      },
      types: TICKET_TYPES,
      statusMap: TICKET_STATUS
    });
  });

  route('GET', '/api/admin/tickets/count', (req, res) => {
    const a = adminGuard(req, res); if (!a) return;
    ok(res, { open: db.tickets.filter(t => t.status === 'open').length });
  });

  route('GET', '/api/admin/tickets/:id', (req, res, p) => {
    const a = adminGuard(req, res); if (!a) return;
    const t = db.tickets.find(x => x.id === p.id);
    if (!t) return fail(res, '工单不存在', 404);
    ok(res, { ticket: ticketView(t, true) });
  });

  route('POST', '/api/admin/tickets/:id/reply', async (req, res, p) => {
    const a = adminGuard(req, res); if (!a) return;
    const t = db.tickets.find(x => x.id === p.id);
    if (!t) return fail(res, '工单不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const content = str(b.content).slice(0, 2000);
    if (content.length < 2) return fail(res, '回复内容太短', 400);
    t.messages.push({ by: 'admin', name: a.name || '客服', content, at: nowStr() });
    t.status = 'replied';
    t.updatedAt = nowStr();
    pushMsg(t.userId, 'ticket', '客服回复了你的工单', `${t.no}：${content.slice(0, 40)}`, '#tickets');
    audit(req, 'ticket.reply', `${t.no} ${content.slice(0, 30)}`);
    save();
    ok(res, { ticket: ticketView(t, true) });
  });

  route('POST', '/api/admin/tickets/:id/close', async (req, res, p) => {
    const a = adminGuard(req, res); if (!a) return;
    const t = db.tickets.find(x => x.id === p.id);
    if (!t) return fail(res, '工单不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    t.status = 'closed';
    t.updatedAt = nowStr();
    t.messages.push({ by: 'admin', name: a.name || '客服', content: str(b.content) || '该问题已处理完毕，工单关闭。', at: nowStr() });
    pushMsg(t.userId, 'ticket', '工单已关闭', `${t.no} ${t.title}`, '#tickets');
    audit(req, 'ticket.close', t.no);
    save();
    ok(res, { ticket: ticketView(t, true) });
  });

  /* ================================================================
     3. 司机实时位置 + 客户跟踪
     ================================================================ */
  function driverOf(user) {
    if (!user || user.role !== 'driver') return null;
    if (user.active === false) return null;
    return user;
  }

  function distanceKm(a, b) {
    if (!a || !b) return null;
    const R = 6371;
    const toRad = d => d * Math.PI / 180;
    const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 100) / 100;
  }

  route('POST', '/api/driver/location', async (req, res) => {
    const d = driverOf(currentUser(req)); if (!d) return fail(res, '无司机权限', 401);
    const b = await readBody(req).catch(() => ({}));
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return fail(res, '坐标无效', 400);
    const rec = {
      lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)),
      speed: Number.isFinite(Number(b.speed)) ? Math.round(Number(b.speed)) : null,
      address: str(b.address).slice(0, 60), at: nowStr()
    };
    db.driverLocs[d.id] = rec;
    /* 顺手记到正在配送的订单轨迹上，客户侧能看到最后位置 */
    if (b.orderId) {
      const od = orders().find(o => o.id === Number(b.orderId));
      if (od && od.delivery && od.delivery.driverId === d.id) {
        od.delivery.track = Array.isArray(od.delivery.track) ? od.delivery.track : [];
        od.delivery.track.push(rec);
        if (od.delivery.track.length > 30) od.delivery.track.shift();
      }
    }
    save();
    ok(res, { loc: rec });
  });

  route('GET', '/api/me/orders/:id/track', (req, res, p) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const od = orderOf(p.id);
    if (!od) return fail(res, '订单不存在', 404);
    if (od.userId !== u.id && u.role !== 'admin') return fail(res, '无权查看该订单', 403);
    const dv = od.delivery || {};
    const drv = users().find(x => x.id === dv.driverId) || null;
    const loc = drv ? db.driverLocs[drv.id] : null;
    const target = od.geo && Number.isFinite(Number(od.geo.lat)) ? { lat: Number(od.geo.lat), lng: Number(od.geo.lng) } : null;
    const km = loc && target ? distanceKm(loc, target) : null;
    const ageSec = loc ? Math.max(0, Math.round((Date.now() - new Date(loc.at).getTime()) / 1000)) : null;
    const remaining = drv ? orders().filter(o => o.delivery && o.delivery.driverId === drv.id && o.status !== 'cancelled'
      && !['signed'].includes(o.delivery.status || 'assigned')).length : 0;
    let etaMin = null;
    if (km != null) etaMin = Math.max(3, Math.round(km * 1.35 / 25 * 60) + 2);
    else if (remaining > 0) etaMin = remaining * 12;   /* 没有收货坐标时按每站 12 分钟估 */
    ok(res, {
      orderNo: od.orderNo,
      status: dv.status || 'assigned',
      statusText: { unassigned: '待派单', assigned: '待装车', loading: '装车中', delivering: '配送中', signed: '已签收', exception: '异常' }[dv.status || 'assigned'] || '配送中',
      signedAt: dv.signedAt || '',
      driver: drv ? { name: drv.name || '', phone: drv.phone || '', vehicle: drv.vehicle || '' } : null,
      loc: loc ? { lat: loc.lat, lng: loc.lng, address: loc.address || '', at: loc.at, ageSec } : null,
      target,
      distanceKm: km,
      etaMin: dv.status === 'signed' ? 0 : etaMin,
      remainingStops: remaining,
      timeline: (od.timeline || []).slice(-8)
    });
  });

  route('GET', '/api/admin/drivers/locations', (req, res) => {
    const a = adminGuard(req, res); if (!a) return;
    const list = users().filter(u => u.role === 'driver' && u.active !== false).map(d => {
      const loc = db.driverLocs[d.id] || null;
      const todayYmd = tz.today();
      const my = orders().filter(o => o.delivery && o.delivery.driverId === d.id);
      const doneToday = my.filter(o => o.delivery.status === 'signed' && String(o.delivery.signedAt || '').slice(0, 10) === todayYmd).length;
      const doing = my.filter(o => ['assigned', 'loading', 'delivering'].includes(o.delivery.status || 'assigned')).length;
      return {
        id: d.id, name: d.name, phone: d.phone, vehicle: d.vehicle || '', driverCode: d.driverCode || '',
        loc, ageSec: loc ? Math.max(0, Math.round((Date.now() - new Date(loc.at).getTime()) / 1000)) : null,
        doneToday, doing
      };
    });
    ok(res, { list });
  });

  /* ================================================================
     4. 找药增强：搜索建议 + 替代品 + 别名条码维护
     ================================================================ */
  function matchText(p, k) {
    const hay = [p.name, p.manufacturer, p.approvalNo, p.barcode, p.alias, p.pinyin, p.catName]
      .filter(Boolean).join(' ').toLowerCase();
    if (hay.includes(k)) return true;
    return (p.specs || []).some(s => String(s.name || '').toLowerCase().includes(k));
  }

  route('GET', '/api/search/suggest', (req, res, p, query) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const q = str(query.q).toLowerCase();
    if (!q) return ok(res, { list: [], total: 0 });
    const words = q.split(/\s+/).filter(Boolean).slice(0, 3);
    let list = products().filter(x => x.status === 'on' && words.every(w => matchText(x, w)));
    list = list.sort((a, b) => num(b.sales) - num(a.sales) || a.name.localeCompare(b.name, 'zh'));
    const total = list.length;
    const out = list.slice(0, 8).map(x => {
      const s = (x.specs || [])[0] || {};
      return {
        id: x.id, name: x.name, catId: x.catId, img: x.img || '', manufacturer: x.manufacturer || '',
        approvalNo: x.approvalNo || '', spec: s.name || '', price: num(s.price), stock: num(s.stock)
      };
    });
    ok(res, { list: out, total });
  });

  function nameTokens(name) {
    const stop = ['片', '粒', '胶囊', '注射液', '口服液', '颗粒', '软膏', '乳膏', '滴眼液', '喷雾剂', '合剂', '散', '丸', '糖浆', '凝胶', '贴', '栓', '膜', '溶液'];
    let s = String(name || '');
    stop.forEach(w => { s = s.split(w).join('|'); });
    return s.split(/[|\s（）()【】\[\]、，,·/]+/).map(x => x.trim()).filter(x => x.length >= 2);
  }

  route('GET', '/api/products/:id/alternatives', (req, res, p) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const base = productOf(p.id);
    if (!base) return fail(res, '商品不存在', 404);
    const bt = nameTokens(base.name);
    const bSpec = (base.specs || [])[0] || {};
    const bPrice = num(bSpec.price);
    const cand = products().filter(x => x.status === 'on' && x.id !== base.id
      && (x.catId === base.catId || (bt.length && bt.some(t => String(x.name).includes(t))))
      && (x.specs || []).some(s => num(s.stock) > 0));
    const scored = cand.map(x => {
      let score = 0;
      if (x.catId === base.catId) score += 2;
      const xt = nameTokens(x.name);
      const shared = bt.filter(t => xt.some(y => y.includes(t) || t.includes(y))).length;
      score += shared * 3;
      if (base.manufacturer && x.manufacturer === base.manufacturer) score += 1;
      const xs = (x.specs || [])[0] || {};
      if (bPrice > 0 && num(xs.price) > 0) {
        const gap = Math.abs(num(xs.price) - bPrice) / bPrice;
        if (gap <= 0.3) score += 2; else if (gap <= 0.6) score += 1;
      }
      return { x, score, xs };
    }).filter(o => o.score >= 3).sort((a, b) => b.score - a.score || num(b.x.sales) - num(a.x.sales)).slice(0, 6);
    ok(res, {
      list: scored.map(o => ({
        id: o.x.id, name: o.x.name, img: o.x.img || '', manufacturer: o.x.manufacturer || '',
        spec: o.xs.name || '', price: num(o.xs.price), stock: num(o.xs.stock)
      }))
    });
  });

  route('PUT', '/api/admin/products/:id/meta', async (req, res, p) => {
    const a = adminGuard(req, res); if (!a) return;
    const product = productOf(p.id);
    if (!product) return fail(res, '商品不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const map = { alias: 40, barcode: 40, manufacturer: 60, approvalNo: 60, pinyin: 40 };
    Object.keys(map).forEach(k => {
      if (b[k] !== undefined) product[k] = str(b[k]).slice(0, map[k]);
    });
    audit(req, 'product.meta', `${product.name} 别名/条码维护`);
    save();
    ok(res, { product });
  });

  /* ================================================================
     5. 阶梯量价
     ================================================================ */
  function cleanTiers(raw, basePrice) {
    const list = (Array.isArray(raw) ? raw : []).map(t => ({ qty: Math.round(num(t.qty)), price: round(num(t.price)) }))
      .filter(t => t.qty > 1 && t.price > 0);
    list.sort((a, b) => a.qty - b.qty);
    const seen = new Set();
    const out = [];
    for (const t of list) {
      if (seen.has(t.qty)) continue;
      if (basePrice > 0 && t.price >= basePrice) continue; /* 阶梯价必须低于基准价才有意义 */
      seen.add(t.qty);
      out.push(t);
    }
    return out.slice(0, 5);
  }

  route('GET', '/api/admin/products/:id/tiers', (req, res, p) => {
    const a = adminGuard(req, res); if (!a) return;
    const product = productOf(p.id);
    if (!product) return fail(res, '商品不存在', 404);
    ok(res, {
      productId: product.id, name: product.name,
      specs: (product.specs || []).map(s => ({ spec: s.name, price: num(s.price), packQty: num(s.packQty) || 1, tiers: Array.isArray(s.tiers) ? s.tiers : [] }))
    });
  });

  route('PUT', '/api/admin/products/:id/tiers', async (req, res, p) => {
    const a = adminGuard(req, res); if (!a) return;
    const product = productOf(p.id);
    if (!product) return fail(res, '商品不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const spec = specOf(product, str(b.spec));
    if (!spec) return fail(res, '规格不存在', 404);
    const tiers = cleanTiers(b.tiers, num(spec.price));
    if (!tiers.length && Array.isArray(b.tiers) && b.tiers.length) {
      return fail(res, '阶梯价必须低于当前售价，且数量大于 1', 400);
    }
    spec.tiers = tiers;
    audit(req, 'tiers.save', `${product.name} ${spec.name} ${tiers.map(t => `${t.qty}件${t.price}元`).join(' / ') || '清空'}`);
    save();
    ok(res, { spec: spec.name, tiers });
  });

  /* ================================================================
     6. 库存可视化
     ================================================================ */
  function incomingOf(productId) {
    if (!Array.isArray(db.purchaseOrders)) return 0;
    return db.purchaseOrders
      .filter(po => ['ordered', 'pending', 'submitted', 'confirmed'].includes(String(po.status || 'ordered')))
      .reduce((s, po) => s + (po.items || []).filter(it => it.productId === productId).reduce((x, it) => x + num(it.qty), 0), 0);
  }

  function stockView(product, specName, qualified) {
    const specs = product.specs || [];
    const spec = specName ? (specs.find(s => s.name === specName) || specs[0]) : specs[0];
    if (!spec) return null;
    const packQty = Math.max(1, num(spec.packQty) || 1);
    const total = num(spec.stock);
    const batches = (spec.batches || [])
      .filter(b => num(b.qty) > 0)
      .map(b => ({
        batchNo: b.batchNo || '', expireAt: b.expireAt || '', qty: num(b.qty), warehouse: b.warehouse || '主仓',
        daysLeft: b.expireAt ? Math.round((new Date(String(b.expireAt).slice(0, 10) + 'T00:00:00') - new Date(tz.today() + 'T00:00:00')) / 86400000) : null
      }))
      .sort((a, b) => String(a.expireAt).localeCompare(String(b.expireAt)));
    const out = {
      productId: product.id, spec: spec.name, packQty,
      total, available: total, presale: total <= 0 && !!product.allowPresell,
      incoming: incomingOf(product.id),
      boxes: packQty > 1 ? Math.floor(total / packQty) : 0,
      loose: packQty > 1 ? total % packQty : total,
      tiers: Array.isArray(spec.tiers) ? spec.tiers : []
    };
    if (qualified && db.settings.showBatchToCustomer !== false) {
      out.batches = batches.slice(0, 6);
      out.batchCount = batches.length;
    }
    return out;
  }

  route('GET', '/api/products/:id/stock', (req, res, p, query) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const product = productOf(p.id);
    if (!product) return fail(res, '商品不存在', 404);
    const v = stockView(product, str(query.spec), isQualified(u));
    if (!v) return fail(res, '该商品暂无规格', 404);
    ok(res, v);
  });

  route('GET', '/api/stock/board', (req, res, p, query) => {
    const u = currentUser(req); if (!u) return fail(res, '请先登录', 401);
    const ids = str(query.ids).split(',').filter(Boolean).slice(0, 60);
    const qualified = isQualified(u);
    const map = {};
    ids.forEach(id => {
      const product = productOf(id);
      if (!product) return;
      const v = stockView(product, '', qualified);
      if (v) map[id] = { total: v.total, incoming: v.incoming, boxes: v.boxes, loose: v.loose, presale: v.presale };
    });
    ok(res, { map });
  });

  /* ================================================================
     7. 后台群发消息
     ================================================================ */
  route('POST', '/api/admin/inbox/broadcast', async (req, res) => {
    const a = adminGuard(req, res); if (!a) return;
    const b = await readBody(req).catch(() => ({}));
    const title = str(b.title).slice(0, 40);
    const content = str(b.content).slice(0, 500);
    if (title.length < 2) return fail(res, '请填写标题', 400);
    if (content.length < 2) return fail(res, '请填写内容', 400);
    const target = str(b.target) || 'all';
    let list = customerList();
    if (target === 'tier') {
      const tier = str(b.tier);
      if (!tier) return fail(res, '请选择客户等级', 400);
      list = list.filter(u => u.tier === tier);
    } else if (target === 'ids') {
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String);
      if (!ids.length) return fail(res, '请选择客户', 400);
      list = list.filter(u => ids.includes(u.id));
    }
    if (!list.length) return fail(res, '没有符合条件的客户', 400);
    list.forEach(u => pushMsg(u.id, 'notice', title, content, str(b.link) || ''));
    audit(req, 'inbox.broadcast', `${title} → ${list.length} 人`);
    save();
    ok(res, { count: list.length });
  });

  route('GET', '/api/admin/inbox/stats', (req, res) => {
    const a = adminGuard(req, res); if (!a) return;
    const week = Date.now() - 7 * 86400000;
    const recent = (db.messages || []).filter(m => new Date(m.createdAt || 0).getTime() >= week);
    ok(res, {
      total: (db.messages || []).length,
      recent: recent.length,
      unread: (db.messages || []).filter(m => !m.read).length,
      customers: customerList().length
    });
  });
};
