'use strict';
/**
 * 增长四件套（v8）
 * 定位：把「看」变成「买」，全部围绕成交，不碰 ERP。
 * 1) 常一起买：按历史同单共现推荐，数据不足时用同分类热销兜底
 * 2) 注册未下单 3 天唤醒：扫描注册满 3 天仍 0 单的客户，自动推一条并打标，不重复打扰
 * 3) 客户侧老带新：客户专属推荐码，注册填码双方得积分，后台看裂变记录
 * 4) 求购登记：搜不到的药登记需求，后台找货回填，客户收到站内消息
 * 由 server.js 在 server-ops 之后 require 安装，共享同一份 db 与 route 表。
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
  const DAY = 86400e3;

  db.demands = Array.isArray(db.demands) ? db.demands : [];
  db.referrals = Array.isArray(db.referrals) ? db.referrals : [];
  db.settings = db.settings || {};
  const REWARD = () => ({ inviter: num((db.settings.referral || {}).inviter) || 2000, invitee: num((db.settings.referral || {}).invitee) || 1000 });
  save();

  function pushMsg(userId, type, title, content, link) {
    if (!Array.isArray(db.messages)) db.messages = [];
    const msg = { id: uid('m'), userId, type, title, content: content || '', link: link || '', read: false, createdAt: new Date().toISOString() };
    db.messages.unshift(msg);
    if (db.messages.length > 8000) db.messages.length = 8000;
    return msg;
  }
  function addPoints(userId, amount, type, note) {
    const u = users().find(x => x.id === userId);
    if (!u || !Number(amount)) return null;
    u.points = Math.max(0, Math.round(num(u.points) + Number(amount)));
    if (!Array.isArray(db.pointsLogs)) db.pointsLogs = [];
    const log = { id: uid('p'), userId, amount: Math.round(Number(amount)), type, balance: u.points, note: note || '', orderId: null, time: new Date().toISOString() };
    db.pointsLogs.unshift(log);
    if (db.pointsLogs.length > 3000) db.pointsLogs.length = 3000;
    return log;
  }
  function canSeePrice(u) {
    if (!u) return false;
    if (u.role === 'admin') return true;
    if (typeof HOOKS.complianceGate === 'function') {
      try {
        const g = HOOKS.complianceGate(u);
        if (g && typeof g.priceLocked === 'boolean') return !g.priceLocked;
      } catch (e) { /* 忽略，走下方兜底 */ }
    }
    return u.qualStatus === 'approved';
  }
  const specNameOf = p => str(((p.specs || [])[0] || {}).name) || str(p.spec);

  /* ================= 1) 常一起买 ================= */
  route('GET', '/api/products/:id/fbt', (req, res, p) => {
    const user = currentUser(req);
    const me = products().find(x => x.id === p.id);
    if (!me) return fail(res, '商品不存在', 404);
    const stat = new Map();
    let hitOrders = 0;
    orders().filter(isBiz).forEach(o => {
      const items = o.items || [];
      if (!items.some(i => i.productId === p.id)) return;
      hitOrders += 1;
      const seen = new Set();
      items.forEach(i => {
        if (i.productId === p.id || seen.has(i.productId)) return;
        seen.add(i.productId);
        const cur = stat.get(i.productId) || { n: 0, qty: 0 };
        cur.n += 1; cur.qty += num(i.qty);
        stat.set(i.productId, cur);
      });
    });
    const showP = canSeePrice(user);
    let list = [...stat.entries()].map(([id, v]) => {
      const pr = products().find(x => x.id === id);
      if (!pr || pr.status !== 'on') return null;
      return { id, name: pr.name, spec: specNameOf(pr), price: showP ? num(pr.price) : null, stock: num(pr.stock), img: pr.img || '', together: v.n, qty: v.qty };
    }).filter(Boolean).sort((a, b) => b.together - a.together).slice(0, 6);
    let source = 'basket';
    if (list.length < 3) {
      source = list.length ? 'mixed' : 'hot';
      const extra = products()
        .filter(x => x.id !== p.id && x.status === 'on' && x.catId === me.catId && num(x.stock) > 0 && !list.some(y => y.id === x.id))
        .sort((a, b) => num(b.sales) - num(a.sales))
        .slice(0, 6 - list.length)
        .map(pr => ({ id: pr.id, name: pr.name, spec: specNameOf(pr), price: showP ? num(pr.price) : null, stock: num(pr.stock), img: pr.img || '', together: 0, qty: 0 }));
      list = list.concat(extra);
    }
    ok(res, { list, source, hitOrders, priceVisible: showP });
  });

  /* ================= 2) 新客 3 天未下单唤醒 ================= */
  const newbieDays = () => {
    const v = num((db.settings.ops || {}).newbieDays);
    return Number.isFinite(v) && v >= 0 ? v : 3;
  };
  function newbiePending() {
    const now = Date.now();
    const days = newbieDays();
    return users().filter(u => {
      if (u.role !== 'user' || u.active === false) return false;
      if (u.newbieWakeAt) return false;
      const born = Date.parse(u.createdAt) || 0;
      if (!born || (now - born) < days * DAY) return false;
      return !orders().some(o => o.userId === u.id && isBiz(o));
    });
  }
  function newbieRun(dry) {
    const pend = newbiePending();
    if (dry) return pend;
    const shop = str((db.settings || {}).shopName) || '华阳自营商城';
    pend.forEach(u => {
      pushMsg(u.id, 'marketing', '首单帮你配好，登录就能下单',
        `${str(u.company) || str(u.name)} 你好，${shop} 已经把你常用的品种按整件价配好，资质审核通过后即可下单。需要报价单或账期，直接回这条消息即可。`,
        '/#/list?sort=sales');
      u.newbieWakeAt = new Date().toISOString();
    });
    if (pend.length) save();
    return pend;
  }
  /* 每小时扫一次，启动 25 秒后先扫一遍；打标后不重复打扰 */
  const t1 = setTimeout(() => { try { newbieRun(false); } catch (e) { /* 定时任务失败不影响主流程 */ } }, 25e3);
  if (t1.unref) t1.unref();
  const t2 = setInterval(() => { try { newbieRun(false); } catch (e) { /* 同上 */ } }, 3600e3);
  if (t2.unref) t2.unref();

  route('GET', '/api/admin/ops/newbie', (req, res) => {
    if (!adminGuard(req, res)) return;
    const pend = newbiePending();
    const sent = users().filter(u => u.role === 'user' && u.newbieWakeAt).map(u => ({ userId: u.id, display: str(u.company) || str(u.name), phone: str(u.phone), at: u.newbieWakeAt }));
    ok(res, {
      days: newbieDays(),
      pending: pend.map(u => ({ userId: u.id, display: str(u.company) || str(u.name), phone: str(u.phone), company: str(u.company), createdAt: u.createdAt })),
      sent: sent.slice(-50).reverse()
    });
  });
  route('PUT', '/api/admin/ops/newbie/config', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req).catch(() => ({}));
    db.settings.ops = db.settings.ops || {};
    if (b.days != null) db.settings.ops.newbieDays = Math.max(0, Math.min(60, num(b.days)));
    audit(req, 'ops.newbie.config', `新客唤醒天数 ${newbieDays()}`);
    save();
    ok(res, { days: newbieDays() });
  });
  route('POST', '/api/admin/ops/newbie/run', (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const sent = newbieRun(false);
    audit(req, 'ops.newbie', `新客唤醒 ${sent.length} 位`);
    ok(res, { sent: sent.length });
  });

  /* ================= 3) 客户侧老带新 ================= */
  function ensureInviteCode(u) {
    if (str(u.inviteCode)) return str(u.inviteCode);
    let code = '';
    let i = 0;
    do {
      code = 'HY' + String(Math.floor(100000 + Math.random() * 900000));
      i += 1;
    } while (i < 50 && users().some(x => str(x.inviteCode).toUpperCase() === code));
    u.inviteCode = code;
    return code;
  }
  function findInviter(code) {
    const c = str(code).toUpperCase();
    if (!c) return null;
    return users().find(u => u.role === 'user' && str(u.inviteCode).toUpperCase() === c) || null;
  }
  HOOKS.checkReferral = code => (!str(code) ? true : Boolean(findInviter(code)));
  HOOKS.onRegister = (user, referralCode) => {
    const code = str(referralCode);
    if (!code) return null;
    const inviter = findInviter(code);
    if (!inviter || inviter.id === user.id) return null;
    const r = REWARD();
    addPoints(inviter.id, r.inviter, 'referral', `推荐新客户 ${str(user.name) || str(user.phone)} 注册`);
    addPoints(user.id, r.invitee, 'referral', '使用推荐码注册奖励');
    user.referredBy = inviter.id;
    user.referralCode = str(inviter.inviteCode);
    db.referrals.unshift({
      id: uid('ref'), inviterId: inviter.id, inviterName: str(inviter.company) || str(inviter.name),
      inviteeId: user.id, inviteeName: str(user.name), inviteePhone: str(user.phone),
      points: r.inviter, at: new Date().toISOString()
    });
    if (db.referrals.length > 2000) db.referrals.length = 2000;
    pushMsg(inviter.id, 'marketing', '推荐奖励已到账', `${str(user.name) || str(user.phone)} 通过你的推荐码注册，${Math.round(r.inviter / 100)} 元积分已到账。`, '/#/mine?tab=wallet');
    pushMsg(user.id, 'marketing', '推荐码已生效', `注册奖励 ${Math.round(r.invitee / 100)} 元积分已到账，下单时可直接抵现。`, '/#/mine?tab=wallet');
    save();
    return { inviterId: inviter.id };
  };

  route('GET', '/api/me/invite', (req, res) => {
    const me = currentUser(req);
    if (!me) return fail(res, '请先登录', 401);
    const code = ensureInviteCode(me); save();
    const mine = (db.referrals || []).filter(x => x.inviterId === me.id);
    const r = REWARD();
    ok(res, {
      code,
      reward: r,
      points: num(me.points),
      invitedCount: mine.length,
      list: mine.slice(0, 30).map(x => {
        const u = users().find(y => y.id === x.inviteeId) || {};
        return { display: str(u.company) || str(u.name) || '新客户', phone: str(u.phone).replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2'), at: x.at, ordered: orders().some(o => o.userId === x.inviteeId && isBiz(o)) };
      })
    });
  });
  route('GET', '/api/admin/referrals', (req, res) => {
    if (!adminGuard(req, res)) return;
    const list = (db.referrals || []).slice(0, 200).map(x => {
      const u = users().find(y => y.id === x.inviteeId) || {};
      return { ...x, inviteeDisplay: str(u.company) || str(u.name) || x.inviteeName, ordered: orders().some(o => o.userId === x.inviteeId && isBiz(o)), amount: round(orders().filter(o => o.userId === x.inviteeId && isBiz(o)).reduce((s, o) => s + num(o.pay), 0)) };
    });
    ok(res, {
      reward: REWARD(),
      total: (db.referrals || []).length,
      orderedCount: list.filter(x => x.ordered).length,
      pointsIssued: (db.referrals || []).reduce((s, x) => s + num(x.points), 0),
      list
    });
  });

  /* ================= 4) 求购登记 ================= */
  const DEMAND_STATUS = { open: '待找货', sourcing: '找货中', found: '已到货', closed: '已关闭' };
  route('POST', '/api/me/demands', async (req, res) => {
    const me = currentUser(req); if (!me) return fail(res, '请先登录', 401);
    const b = await readBody(req).catch(() => ({}));
    const name = str(b.productName || b.name);
    if (name.length < 2) return fail(res, '请填写药品名称');
    const day = tz.today().replace(/-/g, '');
    db.seq = db.seq || {};
    db.seq.demand = num(db.seq.demand) + 1;
    const no = 'QG' + day + String(db.seq.demand).padStart(3, '0');
    const row = {
      id: uid('d'), no, userId: me.id, name: str(me.name), company: str(me.company), phone: str(me.phone),
      productName: name, spec: str(b.spec), manufacturer: str(b.manufacturer), qty: str(b.qty), note: str(b.note),
      status: 'open', createdAt: new Date().toISOString(), reply: '', replyAt: null, productId: ''
    };
    db.demands.unshift(row);
    if (db.demands.length > 5000) db.demands.length = 5000;
    const admins = users().filter(u => u.role === 'admin' && u.active !== false);
    admins.forEach(a => pushMsg(a.id, 'demand', '新求购登记', `${row.company || row.name} 求购 ${row.productName}${row.spec ? ' · ' + row.spec : ''}${row.qty ? ' × ' + row.qty : ''}`, '/admin.html'));
    audit(req, 'demand.create', `${row.no} ${row.productName}`, me);
    save();
    ok(res, { demand: row, statusText: DEMAND_STATUS.open });
  });
  route('GET', '/api/me/demands', (req, res) => {
    const me = currentUser(req); if (!me) return fail(res, '请先登录', 401);
    const list = (db.demands || []).filter(x => x.userId === me.id).slice(0, 100)
      .map(x => ({ ...x, statusText: DEMAND_STATUS[x.status] || x.status }));
    ok(res, { list });
  });
  route('GET', '/api/admin/demands', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const st = str(query.status);
    let list = (db.demands || []).slice();
    if (st && st !== 'all') list = list.filter(x => x.status === st);
    if (str(query.kw)) {
      const k = str(query.kw).toLowerCase();
      list = list.filter(x => [x.productName, x.company, x.name, x.phone, x.manufacturer].join(' ').toLowerCase().includes(k));
    }
    const stats = { open: 0, sourcing: 0, found: 0, closed: 0, total: (db.demands || []).length };
    (db.demands || []).forEach(x => { if (stats[x.status] != null) stats[x.status] += 1; });
    ok(res, {
      stats,
      list: list.slice(0, 200).map(x => ({ ...x, statusText: DEMAND_STATUS[x.status] || x.status }))
    });
  });
  route('POST', '/api/admin/demands/:id/reply', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const row = (db.demands || []).find(x => x.id === p.id);
    if (!row) return fail(res, '求购记录不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const status = ['open', 'sourcing', 'found', 'closed'].includes(b.status) ? b.status : row.status;
    const reply = str(b.reply);
    row.status = status;
    row.reply = reply;
    row.replyAt = new Date().toISOString();
    row.handledBy = str(admin.name);
    if (str(b.productId)) row.productId = str(b.productId);
    const text = reply || ({ open: '已收到，正在安排找货', sourcing: '正在联系厂家找货，有货第一时间通知你', found: '你求购的品种已到货，可以直接下单', closed: '该求购已关闭，需要再登记一次即可' }[status] || '');
    if (text) {
      pushMsg(row.userId, 'demand', `求购 ${row.no} · ${DEMAND_STATUS[status]}`,
        `${row.productName}${row.spec ? ' ' + row.spec : ''}：${text}`, row.productId ? '/#/product/' + row.productId : '/#/demands');
    }
    audit(req, 'demand.reply', `${row.no} → ${DEMAND_STATUS[status]}`);
    save();
    ok(res, { demand: { ...row, statusText: DEMAND_STATUS[status] }, statusText: DEMAND_STATUS[status] });
  });

  /* 设置：推荐奖励积分 */
  route('GET', '/api/admin/referral/config', (req, res) => {
    if (!adminGuard(req, res)) return;
    ok(res, REWARD());
  });
  route('PUT', '/api/admin/referral/config', async (req, res) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const b = await readBody(req).catch(() => ({}));
    db.settings.referral = db.settings.referral || {};
    if (b.inviter != null) db.settings.referral.inviter = Math.max(0, num(b.inviter));
    if (b.invitee != null) db.settings.referral.invitee = Math.max(0, num(b.invitee));
    audit(req, 'referral.config', `推荐奖励 邀请人 ${db.settings.referral.inviter} / 被邀请人 ${db.settings.referral.invitee}`);
    save();
    ok(res, REWARD());
  });
};
