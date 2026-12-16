'use strict';
/**
 * 运营加速包（v9）
 * 定位：与 v7/v8 一致，只在「让客户下单、让业务员开单」这条线上加东西，不碰 ERP。
 * 1) 限时秒杀：按时段挂秒杀价，活动库存卖完自动结束，首页专区倒计时
 * 2) 会员日 / 品类日：每周固定日的折扣，只影响结算价，默认关闭，后台一键开
 * 3) 价格带分析：按价格区间看 SKU、库存占用、销量、毛利率，找空白价格带
 * 4) 流失客户推给业务员：把「该打的电话」按归属业务员拆开推送
 * 由 server.js 在 server-grow2 之后 require 安装。
 */
const tz = require('./server-tz');

module.exports = function install(ctx) {
  const { db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, round, HOOKS } = ctx;

  const num = n => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const str = v => String(v == null ? '' : v).trim();
  const uid = pre => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const users = () => (db.users || []);
  const products = () => (db.products || []);
  const orders = () => (db.orders || []);
  const isBiz = o => ['paid', 'shipped', 'completed'].includes(o.status);
  const NOW = () => Date.now();
  const DAY = 86400e3;

  db.flashSales = Array.isArray(db.flashSales) ? db.flashSales : [];
  db.settings = db.settings || {};
  save();

  function pushMsg(userId, type, title, content, link) {
    if (!Array.isArray(db.messages)) db.messages = [];
    const msg = { id: uid('m'), userId, type, title, content: content || '', link: link || '', read: false, createdAt: new Date().toISOString() };
    db.messages.unshift(msg);
    if (db.messages.length > 8000) db.messages.length = 8000;
    return msg;
  }
  const productOf = id => products().find(p => p.id === id) || null;
  const firstSpec = p => String((((p || {}).specs || [])[0] || {}).name || (p || {}).spec || '');

  /* 后台输入的都是北京时间 "YYYY-MM-DD HH:mm"，落库存 ISO */
  function parseCn(v) {
    const s = str(v).replace('T', ' ');
    if (!s) return null;
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ ](\d{2}):(\d{2}))?/);
    if (!m) return null;
    const t = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4] || '00'}:${m[5] || '00'}:00+08:00`).getTime();
    return Number.isFinite(t) ? t : null;
  }
  function cnText(iso) {
    if (!iso) return '';
    const d = tz.cnDate(iso);
    return d.toISOString().replace('T', ' ').slice(0, 16);
  }

  /* ================= 1) 限时秒杀 ================= */
  function flashState(f) {
    const now = NOW();
    const start = f.startAt ? new Date(f.startAt).getTime() : 0;
    const end = f.endAt ? new Date(f.endAt).getTime() : 0;
    if (f.enabled === false) return 'off';
    if (end && now > end) return 'ended';
    if (start && now < start) return 'upcoming';
    if (f.quota && num(f.sold) >= num(f.quota)) return 'soldout';
    return 'running';
  }
  const flashLabel = s => ({ running: '进行中', upcoming: '未开始', ended: '已结束', soldout: '已售完', off: '已停用' }[s] || s);

  /* 结算价用：只认「进行中」且商品在售 */
  function activeFlash(productId) {
    const now = NOW();
    return db.flashSales.find(f => {
      if (f.productId !== productId) return false;
      if (flashState(f) !== 'running') return false;
      const p = productOf(productId);
      return !!p && p.status !== 'off';
    }) || null;
  }

  route('GET', '/api/flash', (req, res) => {
    const user = currentUser(req);
    const locked = (() => {
      if (!user) return true;
      if (typeof HOOKS.complianceGate === 'function') {
        try {
          const g = HOOKS.complianceGate(user);
          if (g && typeof g.priceLocked === 'boolean') return g.priceLocked;
        } catch (e) { /* 兜底走下面 */ }
      }
      return user.qualStatus !== 'approved';
    })();
    const rows = db.flashSales.map(f => {
      const p = productOf(f.productId);
      if (!p || p.status === 'off') return null;
      const st = flashState(f);
      if (!['running', 'upcoming', 'soldout'].includes(st)) return null;
      const spec = firstSpec(p);
      const listPrice = num(p.price);
      return {
        id: f.id, productId: f.productId, name: p.name, spec, img: p.img || '',
        price: locked ? null : round(num(f.price)),
        original: locked ? null : round(listPrice),
        save: locked ? null : round(Math.max(0, listPrice - num(f.price))),
        priceVisible: !locked,
        status: st, statusText: flashLabel(st),
        startAt: f.startAt, endAt: f.endAt,
        startText: cnText(f.startAt), endText: cnText(f.endAt),
        quota: num(f.quota), sold: num(f.sold),
        stock: num(p.stock),
        remainMs: st === 'upcoming' ? Math.max(0, new Date(f.startAt).getTime() - NOW())
          : (st === 'running' && f.endAt ? Math.max(0, new Date(f.endAt).getTime() - NOW()) : 0)
      };
    }).filter(Boolean).sort((a, b) => (a.status === 'running' ? -1 : 1) - (b.status === 'running' ? -1 : 1));
    ok(res, { list: rows, running: rows.filter(x => x.status === 'running').length });
  });

  route('GET', '/api/admin/flash', (req, res) => {
    if (!adminGuard(req, res)) return;
    const list = db.flashSales.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).map(f => {
      const p = productOf(f.productId);
      const st = flashState(f);
      return {
        id: f.id, productId: f.productId,
        product: p ? p.name : '（商品已删除）', spec: p ? firstSpec(p) : '',
        listPrice: p ? num(p.price) : 0, price: round(num(f.price)),
        stock: p ? num(p.stock) : 0,
        quota: num(f.quota), sold: num(f.sold),
        startText: cnText(f.startAt), endText: cnText(f.endAt),
        startAt: f.startAt || '', endAt: f.endAt || '',
        enabled: f.enabled !== false, status: st, statusText: flashLabel(st),
        note: f.note || ''
      };
    });
    ok(res, { list, running: list.filter(x => x.status === 'running').length, count: list.length });
  });

  route('POST', '/api/admin/flash', async (req, res) => {
    if (!adminGuard(req, res)) return;
    const b = await readBody(req);
    const p = productOf(str(b.productId));
    if (!p) return fail(res, '商品不存在');
    if (p.status === 'off') return fail(res, '该商品已下架，先上架再挂秒杀');
    const price = round(num(b.price));
    if (!(price > 0)) return fail(res, '秒杀价要大于 0');
    if (price >= num(p.price)) return fail(res, `秒杀价要低于挂牌价 ¥${num(p.price).toFixed(2)}`);
    if (num(p.cost) > 0 && price < num(p.cost)) return fail(res, `秒杀价低于成本 ¥${num(p.cost).toFixed(2)}，会亏本`);
    let startAt = parseCn(b.startAt);
    let endAt = parseCn(b.endAt);
    if (!startAt) startAt = NOW();
    if (!endAt) return fail(res, '请填写结束时间');
    if (endAt <= startAt) return fail(res, '结束时间要晚于开始时间');
    if (endAt - startAt > 30 * DAY) return fail(res, '单个活动最长 30 天');
    const quota = Math.max(0, Math.round(num(b.quota)));
    const old = b.id ? db.flashSales.find(f => f.id === str(b.id)) : null;
    const rec = {
      id: old ? old.id : uid('fs'),
      productId: p.id, price,
      startAt: new Date(startAt).toISOString(), endAt: new Date(endAt).toISOString(),
      quota, sold: old ? num(old.sold) : 0,
      enabled: b.enabled === false ? false : true,
      note: str(b.note).slice(0, 60),
      createdAt: old ? old.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    if (old) Object.assign(old, rec); else db.flashSales.unshift(rec);
    audit(req, old ? 'flash.update' : 'flash.create', `${old ? '修改' : '新增'}秒杀 ${p.name} ¥${price}`);
    save();
    ok(res, { id: rec.id });
  });

  route('POST', '/api/admin/flash/:id/toggle', (req, res, p) => {
    if (!adminGuard(req, res)) return;
    const f = db.flashSales.find(x => x.id === p.id);
    if (!f) return fail(res, '活动不存在', 404);
    f.enabled = f.enabled === false;
    audit(req, 'flash.toggle', `${f.enabled ? '启用' : '停用'}秒杀 ${f.id}`);
    save();
    ok(res, { enabled: f.enabled });
  });

  route('DELETE', '/api/admin/flash/:id', (req, res, p) => {
    if (!adminGuard(req, res)) return;
    const i = db.flashSales.findIndex(x => x.id === p.id);
    if (i < 0) return fail(res, '活动不存在', 404);
    db.flashSales.splice(i, 1);
    audit(req, 'flash.delete', `删除秒杀 ${p.id}`);
    save();
    ok(res, { ok: true });
  });

  /* 支付成功后累加活动销量：只累加仍在活动窗口内（含结束后 2 小时补单）的记录 */
  function bumpFlashSold(order) {
    if (!order || !Array.isArray(order.items)) return;
    const now = NOW();
    order.items.forEach(it => {
      const f = db.flashSales.find(x => x.productId === it.productId &&
        x.startAt && x.endAt &&
        new Date(x.startAt).getTime() <= now && new Date(x.endAt).getTime() + 2 * 3600e3 >= now);
      if (f) f.sold = num(f.sold) + num(it.qty);
    });
  }

  /* ================= 2) 会员日 / 品类日 ================= */
  function promo() {
    const c = db.settings.promoDays || {};
    return {
      on: c.on === true,
      memberWeekday: Number.isInteger(c.memberWeekday) ? c.memberWeekday : 3,
      memberRate: Math.min(1, Math.max(0.5, num(c.memberRate) || 0.95)),
      catWeekday: Number.isInteger(c.catWeekday) ? c.catWeekday : 5,
      catId: str(c.catId),
      catRate: Math.min(1, Math.max(0.5, num(c.catRate) || 0.9))
    };
  }
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function dayRate(productId) {
    const c = promo();
    if (!c.on) return 1;
    const wd = tz.weekday();
    let rate = 1;
    if (wd === c.memberWeekday) rate = Math.min(rate, c.memberRate);
    if (c.catId && wd === c.catWeekday) {
      const p = productOf(productId);
      if (p && p.catId === c.catId) rate = Math.min(rate, c.catRate);
    }
    return rate;
  }

  route('GET', '/api/promo-days', (req, res) => {
    const c = promo();
    const wd = tz.weekday();
    const out = [];
    if (c.on) {
      if (wd === c.memberWeekday) out.push({ kind: 'member', title: '今天是会员日', sub: `全场 ${(c.memberRate * 10).toFixed(1).replace(/\.0$/, '')} 折，结算自动生效`, rate: c.memberRate });
      if (c.catId && wd === c.catWeekday) {
        const cat = (db.categories || []).find(x => x.id === c.catId);
        out.push({ kind: 'cat', title: `今天是${cat ? cat.name : '品类'}日`, sub: `${cat ? cat.name : '指定品类'} ${(c.catRate * 10).toFixed(1).replace(/\.0$/, '')} 折，结算自动生效`, rate: c.catRate });
      }
    }
    ok(res, { on: c.on, active: out, today: tz.today(), weekdayText: WD[wd] });
  });

  route('GET', '/api/admin/promo-days', (req, res) => {
    if (!adminGuard(req, res)) return;
    const c = promo();
    ok(res, {
      config: c, weekdayText: WD[tz.weekday()], today: tz.today(),
      cats: (db.categories || []).map(x => ({ id: x.id, name: x.name }))
    });
  });

  route('PUT', '/api/admin/promo-days', async (req, res) => {
    if (!adminGuard(req, res)) return;
    const b = await readBody(req);
    const cur = promo();
    const next = {
      on: b.on === undefined ? cur.on : b.on === true,
      memberWeekday: b.memberWeekday === undefined ? cur.memberWeekday : Math.round(num(b.memberWeekday)),
      memberRate: b.memberRate === undefined ? cur.memberRate : num(b.memberRate),
      catWeekday: b.catWeekday === undefined ? cur.catWeekday : Math.round(num(b.catWeekday)),
      catId: b.catId === undefined ? cur.catId : str(b.catId),
      catRate: b.catRate === undefined ? cur.catRate : num(b.catRate)
    };
    if (next.memberWeekday < 0 || next.memberWeekday > 6) return fail(res, '会员日星期取值 0-6');
    if (next.catWeekday < 0 || next.catWeekday > 6) return fail(res, '品类日星期取值 0-6');
    if (next.memberRate < 0.5 || next.memberRate > 1) return fail(res, '会员日折扣要在 5 折到不打折之间');
    if (next.catRate < 0.5 || next.catRate > 1) return fail(res, '品类日折扣要在 5 折到不打折之间');
    if (next.catId && !(db.categories || []).some(x => x.id === next.catId)) return fail(res, '品类不存在');
    db.settings.promoDays = next;
    audit(req, 'promo.update', `会员日/品类日：${next.on ? '开启' : '关闭'} ${WD[next.memberWeekday]} ${(next.memberRate * 10).toFixed(1)}折`);
    save();
    ok(res, { config: next });
  });

  /* ================= 3) 价格带分析 ================= */
  function priceBands() {
    return [
      { key: 'b1', label: '5 元以下', min: 0, max: 5 },
      { key: 'b2', label: '5–10 元', min: 5, max: 10 },
      { key: 'b3', label: '10–20 元', min: 10, max: 20 },
      { key: 'b4', label: '20–50 元', min: 20, max: 50 },
      { key: 'b5', label: '50–100 元', min: 50, max: 100 },
      { key: 'b6', label: '100–300 元', min: 100, max: 300 },
      { key: 'b7', label: '300 元以上', min: 300, max: Infinity }
    ];
  }

  route('GET', '/api/admin/ops/priceband', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const days = Math.min(365, Math.max(7, Math.round(num(query.days) || 90)));
    const from = NOW() - days * DAY;
    const sold = new Map();
    orders().filter(isBiz).filter(o => new Date(o.createdAt).getTime() >= from).forEach(o => {
      (o.items || []).forEach(it => {
        const cur = sold.get(it.productId) || { qty: 0, amount: 0, cost: 0 };
        cur.qty += num(it.qty);
        cur.amount += num(it.price) * num(it.qty);
        cur.cost += num(it.cost) * num(it.qty);
        sold.set(it.productId, cur);
      });
    });
    const bands = priceBands().map(b => ({ key: b.key, label: b.label, sku: 0, onSale: 0, stockQty: 0, stockCost: 0, qty: 0, amount: 0, cost: 0, zero: 0 }));
    const catMap = new Map();
    products().forEach(pr => {
      const price = num(pr.price);
      const i = priceBands().findIndex(b => price >= b.min && price < b.max);
      if (i < 0) return;
      const b = bands[i];
      const s = sold.get(pr.id) || { qty: 0, amount: 0, cost: 0 };
      b.sku += 1;
      if (pr.status !== 'off') b.onSale += 1;
      b.stockQty += num(pr.stock);
      b.stockCost += num(pr.stock) * num(pr.cost);
      b.qty += s.qty;
      b.amount += s.amount;
      b.cost += s.cost;
      if (pr.status !== 'off' && num(pr.stock) > 0 && !s.qty) b.zero += 1;
      if (s.qty > 0) {
        const ck = pr.catId || 'other';
        const cur = catMap.get(ck) || { catId: ck, qty: 0, amount: 0 };
        cur.qty += s.qty; cur.amount += s.amount;
        catMap.set(ck, cur);
      }
    });
    bands.forEach(b => {
      b.gross = round(b.amount - b.cost);
      b.rate = b.amount > 0 ? Math.round((b.gross / b.amount) * 1000) / 10 : null;
      b.stockCost = round(b.stockCost);
      b.amount = round(b.amount);
      b.cost = round(b.cost);
      b.zeroRate = b.onSale ? Math.round((b.zero / b.onSale) * 1000) / 10 : null;
    });
    const cats = (db.categories || []).map(c => {
      const v = catMap.get(c.id) || { qty: 0, amount: 0 };
      return { id: c.id, name: c.name, qty: v.qty, amount: round(v.amount) };
    }).filter(x => x.amount > 0).sort((a, b) => b.amount - a.amount);
    ok(res, { days, bands, cats, totalSku: products().length });
  });

  /* ================= 4) 流失客户推给业务员 ================= */
  function churnList(days, minAmount) {
    const from = NOW() - days * DAY;
    const stat = new Map();
    orders().filter(isBiz).forEach(o => {
      const cur = stat.get(o.userId) || { count: 0, amount: 0, last: 0 };
      cur.count += 1;
      cur.amount += num(o.pay);
      cur.last = Math.max(cur.last, new Date(o.createdAt).getTime());
      stat.set(o.userId, cur);
    });
    return users().filter(u => u.role === 'user').map(u => {
      const s = stat.get(u.id);
      if (!s || s.amount < minAmount) return null;
      const gap = Math.floor((NOW() - s.last) / DAY);
      if (gap < days) return null;
      return { userId: u.id, name: u.company || u.name, phone: u.phone, salesId: u.salesId || '', amount: round(s.amount), count: s.count, gap, lastAt: new Date(s.last).toISOString() };
    }).filter(Boolean).sort((a, b) => b.amount - a.amount);
  }

  route('POST', '/api/admin/ops/churn/push', async (req, res) => {
    if (!adminGuard(req, res)) return;
    const b = await readBody(req);
    const days = Math.min(365, Math.max(30, Math.round(num(b.days) || 45)));
    const minAmount = Math.max(0, num(b.minAmount) || 3000);
    const list = churnList(days, minAmount);
    if (!list.length) return ok(res, { sent: 0, customers: 0, message: '当前没有达到条件的流失客户' });
    const bySales = new Map();
    list.forEach(x => {
      const k = x.salesId || '__none';
      const arr = bySales.get(k) || [];
      arr.push(x);
      bySales.set(k, arr);
    });
    let sent = 0;
    bySales.forEach((arr, sid) => {
      const target = sid === '__none' ? null : users().find(u => u.id === sid && u.role === 'sales');
      if (!target) return;
      const top = arr.slice(0, 6).map(x => `${x.name}（${x.gap} 天未下单，历史 ¥${x.amount}）`).join('；');
      pushMsg(target.id, 'churn', `有 ${arr.length} 家客户在流失`, `${top}${arr.length > 6 ? ` 等 ${arr.length} 家` : ''}。建议本周排进拜访计划。`, '#/radar');
      sent += 1;
    });
    const unassigned = (bySales.get('__none') || []).length;
    audit(req, 'ops.churn.push', `推送流失客户 ${list.length} 家给 ${sent} 名业务员`);
    save();
    ok(res, { sent, customers: list.length, unassigned, list: list.slice(0, 20) });
  });

  /* ================= 结算价挂钩 ================= */
  const prevPriceFor = HOOKS.priceFor;
  HOOKS.priceFor = (user, productId, specName, basePrice) => {
    let base = prevPriceFor ? Number(prevPriceFor(user, productId, specName, basePrice)) : Number(basePrice || 0);
    if (!(base > 0)) return base;
    const f = activeFlash(productId);
    if (f && num(f.price) > 0) base = Math.min(base, num(f.price));
    const r = dayRate(productId);
    if (r < 1) base = base * r;
    return Math.max(0.01, round(base));
  };

  const prevPaid = HOOKS.orderPaid;
  HOOKS.orderPaid = (order) => {
    try { bumpFlashSold(order); save(); } catch (e) { /* 不能影响支付主流程 */ }
    if (typeof prevPaid === 'function') return prevPaid(order);
  };

  /* 秒杀活动开始前 10 分钟给全体客户推一条（每个活动只推一次） */
  function flashReminder() {
    const now = NOW();
    db.flashSales.forEach(f => {
      if (f.remindedAt) return;
      const st = new Date(f.startAt).getTime() - now;
      if (st > 0 && st <= 10 * 60e3) {
        const p = productOf(f.productId);
        if (!p) return;
        users().filter(u => u.role === 'user').forEach(u => {
          pushMsg(u.id, 'flash', '限时秒杀马上开始', `${p.name} 秒杀价 ¥${num(f.price).toFixed(2)}，${cnText(f.endAt)} 结束，先到先得。`, '#/flash');
        });
        f.remindedAt = new Date().toISOString();
      }
    });
  }
  const t1 = setTimeout(() => { try { flashReminder(); save(); } catch (e) {} }, 30e3);
  if (t1.unref) t1.unref();
  const t2 = setInterval(() => { try { flashReminder(); save(); } catch (e) {} }, 5 * 60e3);
  if (t2.unref) t2.unref();
};
