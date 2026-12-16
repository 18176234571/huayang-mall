'use strict';
const tz = require('./server-tz');
/**
 * 商务增强模块
 * 1. 一客一价：客户协议价（品种 + 规格），下单/代客下单自动取「等级价与协议价中更低者」
 * 2. 客户自助对账单：按月查看发生额与未结，上传转账回单；后台回单核销并批量登记回款
 * 3. 品种资质档案：检验报告 / 注册证 / 说明书等文件按品种挂载，前台可下载
 * 4. 换货：售后收货后自动生成 0 元补发单
 */

module.exports = function install(ctx) {
  const {
    db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS,
    round, tierOf, genOrderNo, deductBatches, saveImageBuffer
  } = ctx;

  const ensure = k => { if (!Array.isArray(db[k])) db[k] = []; };
  ['priceAgreements', 'productDocs', 'statementReceipts', 'shopDocs'].forEach(ensure);

  const nowISO = () => new Date().toISOString();
  const todayStr = () => tz.today();
  const userOf = id => (db.users || []).find(u => u.id === id) || null;
  const productOf = id => (db.products || []).find(p => p.id === id) || null;
  const uid = pre => pre + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const isActive = a => a && a.status !== 'off' &&
    (!a.start || a.start <= todayStr()) && (!a.end || a.end >= todayStr());

  /* ============================================================ 一、一客一价 */
  function agreementFor(user, productId, specName) {
    if (!user || user.role !== 'user') return null;
    return db.priceAgreements
      .filter(a => a.userId === user.id && a.productId === productId && isActive(a) && (!a.spec || a.spec === specName))
      .sort((a, b) => Number(a.price) - Number(b.price))[0] || null;
  }

  /* 挂到下单链路：server.js 自营商城下单与业务员代客下单都会调 */
  HOOKS.priceFor = (user, productId, specName, basePrice) => {
    const rate = Number((tierOf(user) || {}).discount || 1);
    const tier = round(Number(basePrice || 0) * (rate > 0 && rate <= 1 ? rate : 1));
    const ag = agreementFor(user, productId, specName);
    const agPrice = ag ? round(Number(ag.price)) : null;
    return agPrice != null && agPrice < tier ? agPrice : tier;
  };

  route('GET', '/api/me/prices', (req, res) => {
    const u = currentUser(req);
    if (!u) return fail(res, '请先登录', 401);
    if (u.role !== 'user') return ok(res, { list: [], tier: null });
    const list = db.priceAgreements.filter(a => a.userId === u.id && isActive(a)).map(a => {
      const p = productOf(a.productId);
      return {
        id: a.id, productId: a.productId, name: p ? p.name : '', spec: a.spec || '',
        price: round(Number(a.price)), end: a.end || '', note: a.note || ''
      };
    });
    const t = tierOf(u);
    ok(res, { list, tier: { level: t.level, name: t.name, discount: t.discount }, count: list.length });
  });

  route('GET', '/api/admin/agreements', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    let list = db.priceAgreements.slice();
    if (query.userId) list = list.filter(a => a.userId === query.userId);
    if (query.productId) list = list.filter(a => a.productId === query.productId);
    if (query.keyword) {
      const k = String(query.keyword).trim();
      list = list.filter(a => {
        const u = userOf(a.userId), pr = productOf(a.productId);
        return (u && (u.name + (u.company || '') + u.phone).includes(k)) || (pr && pr.name.includes(k));
      });
    }
    const rows = list.map(a => {
      const u = userOf(a.userId), pr = productOf(a.productId);
      const spec = pr ? ((pr.specs || []).find(s => s.name === a.spec) || null) : null;
      return {
        id: a.id, userId: a.userId, customer: u ? (u.company || u.name) : '—', phone: u ? u.phone : '',
        productId: a.productId, product: pr ? pr.name : '—', spec: a.spec || '', listPrice: spec ? spec.price : (pr ? pr.price : 0),
        price: round(Number(a.price)), start: a.start || '', end: a.end || '', status: isActive(a) ? 'on' : 'off',
        note: a.note || '', createdAt: a.createdAt
      };
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    ok(res, { list: rows, total: rows.length });
  });

  function normAgreement(b) {
    const u = userOf(String(b.userId || '').trim());
    if (!u || u.role !== 'user') return { err: '客户不存在' };
    const pr = productOf(String(b.productId || '').trim());
    if (!pr) return { err: '商品不存在' };
    const specName = String(b.spec || '').trim();
    const spec = specName ? (pr.specs || []).find(s => s.name === specName) : null;
    if (specName && !spec) return { err: '规格不存在：' + specName };
    const price = round(Number(b.price));
    if (!(price > 0)) return { err: '协议价必须大于 0' };
    const base = spec ? Number(spec.price) : Number(pr.price);
    const start = /^\d{4}-\d{2}-\d{2}$/.test(String(b.start || '')) ? String(b.start) : '';
    const end = /^\d{4}-\d{2}-\d{2}$/.test(String(b.end || '')) ? String(b.end) : '';
    if (start && end && start > end) return { err: '开始日期不能晚于结束日期' };
    return {
      data: {
        userId: u.id, productId: pr.id, spec: specName, price,
        start, end, note: String(b.note || '').slice(0, 60),
        basePrice: base, status: 'on'
      }
    };
  }

  route('POST', '/api/admin/agreements', async (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    const b = await readBody(req).catch(() => ({}));
    const n = normAgreement(b);
    if (n.err) return fail(res, n.err, 400);
    const dup = db.priceAgreements.find(a => a.userId === n.data.userId && a.productId === n.data.productId && a.spec === n.data.spec && isActive(a));
    if (dup) {
      Object.assign(dup, n.data, { updatedAt: nowISO() });
      audit(req, 'agreement.update', `协议价更新：${n.data.productId} → ${n.data.price} 元`, me);
      save(); return ok(res, { agreement: dup, updated: true });
    }
    const rec = Object.assign({ id: uid('pa'), createdAt: nowISO() }, n.data);
    db.priceAgreements.unshift(rec);
    audit(req, 'agreement.create', `新增协议价：${n.data.productId} ${n.data.spec || ''} ${n.data.price} 元`, me);
    save(); ok(res, { agreement: rec });
  });

  route('PUT', '/api/admin/agreements/:id', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const rec = db.priceAgreements.find(a => a.id === p.id);
    if (!rec) return fail(res, '协议价不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    if (b.price !== undefined) {
      const price = round(Number(b.price));
      if (!(price > 0)) return fail(res, '协议价必须大于 0', 400);
      rec.price = price;
    }
    if (b.start !== undefined) rec.start = /^\d{4}-\d{2}-\d{2}$/.test(String(b.start)) ? String(b.start) : '';
    if (b.end !== undefined) rec.end = /^\d{4}-\d{2}-\d{2}$/.test(String(b.end)) ? String(b.end) : '';
    if (b.note !== undefined) rec.note = String(b.note).slice(0, 60);
    if (b.status !== undefined) rec.status = b.status === 'off' ? 'off' : 'on';
    rec.updatedAt = nowISO();
    audit(req, 'agreement.update', `协议价调整：${rec.productId} → ${rec.price} 元`, me);
    save(); ok(res, { agreement: rec });
  });

  route('DELETE', '/api/admin/agreements/:id', (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const i = db.priceAgreements.findIndex(a => a.id === p.id);
    if (i < 0) return fail(res, '协议价不存在', 404);
    const [rec] = db.priceAgreements.splice(i, 1);
    audit(req, 'agreement.delete', `删除协议价：${rec.productId} ${rec.price} 元`, me);
    save(); ok(res, {});
  });

  /* 批量导入：手机号|商品ID|规格|协议价|开始|结束 */
  route('POST', '/api/admin/agreements/import', async (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    const b = await readBody(req).catch(() => ({}));
    const rows = Array.isArray(b.items) ? b.items : [];
    if (!rows.length) return fail(res, '没有可导入的行', 400);
    const done = [], errors = [];
    rows.forEach((r, i) => {
      const u = userOf(String(r.phone || r.userId || '').trim()) ||
        (db.users || []).find(x => x.phone === String(r.phone || '').trim() && x.role === 'user');
      const pr = productOf(String(r.productId || '').trim()) ||
        (db.products || []).find(x => x.name === String(r.productName || '').trim());
      if (!u || u.role !== 'user') { errors.push(`第 ${i + 1} 行：客户不存在（${r.phone || r.userId || '空'}）`); return; }
      if (!pr) { errors.push(`第 ${i + 1} 行：商品不存在（${r.productId || r.productName || '空'}）`); return; }
      const n = normAgreement({ userId: u.id, productId: pr.id, spec: r.spec, price: r.price, start: r.start, end: r.end, note: r.note });
      if (n.err) { errors.push(`第 ${i + 1} 行：${n.err}`); return; }
      const dup = db.priceAgreements.find(a => a.userId === n.data.userId && a.productId === n.data.productId && a.spec === n.data.spec);
      if (dup) Object.assign(dup, n.data, { updatedAt: nowISO() });
      else db.priceAgreements.unshift(Object.assign({ id: uid('pa'), createdAt: nowISO() }, n.data));
      done.push(`${u.company || u.name} / ${pr.name}${n.data.spec ? ' ' + n.data.spec : ''}`);
    });
    if (done.length) { audit(req, 'agreement.import', `批量导入协议价 ${done.length} 条`, me); save(); }
    ok(res, { ok: done.length > 0, imported: done.length, errors });
  });

  /* ============================================================ 二、自助对账单 */
  function monthRange(m) {
    const r = /^(\d{4})-(\d{1,2})$/.exec(String(m || '').trim());
    const def = tz.monthNow().split('-');
    const y = r ? Number(r[1]) : Number(def[0]);
    const mo = r ? Number(r[2]) : Number(def[1]);
    if (!y || mo < 1 || mo > 12) return null;
    const nextKey = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
    return {
      key: y + '-' + String(mo).padStart(2, '0'),
      label: y + ' 年 ' + mo + ' 月',
      start: new Date(y + '-' + String(mo).padStart(2, '0') + '-01T00:00:00+08:00'),
      end: new Date(nextKey + '-01T00:00:00+08:00')
    };
  }
  const inRange = (iso, r) => {
    if (!iso) return false;
    const t = new Date(iso).getTime();
    return t >= r.start.getTime() && t < r.end.getTime();
  };

  function statementView(user, r) {
    if (typeof HOOKS.buildStatement !== 'function') return null;
    const st = HOOKS.buildStatement(user, r);
    return {
      month: r.key, label: r.label,
      opening: st.opening || 0, monthlyAmount: st.monthlyAmount || 0, onlineAmount: st.onlineAmount || 0,
      paidAmount: st.paidAmount || 0, closing: st.closing || 0, unpaidCount: st.unpaidCount || 0,
      creditLimit: st.creditLimit || 0, creditAvailable: st.creditAvailable || 0,
      items: st.items || [], openingItems: st.openingItems || []
    };
  }

  route('GET', '/api/me/statements', (req, res, p, query) => {
    const u = currentUser(req);
    if (!u || u.role !== 'user') return fail(res, '请先登录', 401);
    const r = monthRange(query.month);
    if (!r) return fail(res, '月份格式应为 2026-12', 400);
    const st = statementView(u, r);
    if (!st) return fail(res, '对账单暂不可用', 500);
    st.receipts = db.statementReceipts.filter(x => x.userId === u.id && x.month === r.key)
      .map(x => ({ id: x.id, amount: x.amount, status: x.status, note: x.note, url: x.url, createdAt: x.createdAt, confirmedAt: x.confirmedAt || '' }));
    ok(res, st);
  });

  /* 客户上传回单/凭证（图片或 PDF） */
  route('POST', '/api/me/upload', async (req, res) => {
    const u = currentUser(req);
    if (!u) return fail(res, '请先登录', 401);
    const b = await readBody(req, 14e6).catch(() => ({}));
    const m = /^data:((?:image\/(?:png|jpe?g|webp|gif))|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
    if (!m) return fail(res, '只支持图片或 PDF', 400);
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return fail(res, '文件内容为空', 400);
    if (buf.length > 10 * 1024 * 1024) return fail(res, '文件不能超过 10MB', 400);
    const ext = m[1] === 'application/pdf' ? '.pdf' : (m[1].indexOf('png') > -1 ? '.png' : (m[1].indexOf('webp') > -1 ? '.webp' : (m[1].indexOf('gif') > -1 ? '.gif' : '.jpg')));
    const saved = saveImageBuffer(buf, ext, 'r');
    ok(res, { url: saved.url, size: saved.size });
  });

  route('POST', '/api/me/statements/receipt', async (req, res) => {
    const u = currentUser(req);
    if (!u || u.role !== 'user') return fail(res, '请先登录', 401);
    const b = await readBody(req, 9e6).catch(() => ({}));
    const r = monthRange(b.month);
    if (!r) return fail(res, '月份格式应为 2026-12', 400);
    const amount = round(Number(b.amount));
    if (!(amount > 0)) return fail(res, '请填写转账金额', 400);
    const rec = {
      id: uid('sr'), no: 'HK' + Date.now().toString().slice(-10), userId: u.id, month: r.key,
      amount, url: String(b.url || '').slice(0, 300), note: String(b.note || '').slice(0, 100),
      status: 'pending', createdAt: nowISO()
    };
    db.statementReceipts.unshift(rec);
    save();
    ok(res, { receipt: rec });
  });

  route('GET', '/api/admin/statement-receipts', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    let list = db.statementReceipts.slice();
    if (query.status && query.status !== 'all') list = list.filter(x => x.status === query.status);
    const rows = list.map(x => {
      const u = userOf(x.userId);
      return Object.assign({}, x, {
        customer: u ? (u.company || u.name) : '—', phone: u ? u.phone : '', salesName: (u && (db.users || []).find(s => s.id === u.salesId) || {}).name || ''
      });
    });
    ok(res, { list: rows, total: rows.length, pending: db.statementReceipts.filter(x => x.status === 'pending').length });
  });

  route('POST', '/api/admin/statement-receipts/:id/confirm', (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const rec = db.statementReceipts.find(x => x.id === p.id);
    if (!rec) return fail(res, '回单不存在', 404);
    if (rec.status !== 'pending') return fail(res, '该回单已处理');
    const r = monthRange(rec.month);
    if (!r) return fail(res, '回单月份异常', 400);
    const unpaid = (db.orders || []).filter(o =>
      o.userId === rec.userId && o.status !== 'cancelled' && inRange(o.createdAt, r) &&
      HOOKS.orderPaymentMethod(o) === 'monthly' && HOOKS.isMonthlyUnsettled(o));
    let settled = 0;
    unpaid.forEach(o => { HOOKS.settleMonthlyOrder(o, `回单核销（${rec.no}）登记回款`, nowISO()); settled += Number(o.pay || 0); });
    rec.status = 'confirmed';
    rec.confirmedAt = nowISO();
    rec.by = me.name;
    rec.settledCount = unpaid.length;
    rec.settledAmount = round(settled);
    audit(req, 'statement.receipt', `核销回单 ${rec.no}：${unpaid.length} 笔，${round(settled)} 元`, me);
    save();
    ok(res, { receipt: rec, settledCount: unpaid.length, settledAmount: round(settled) });
  });

  route('POST', '/api/admin/statement-receipts/:id/reject', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const rec = db.statementReceipts.find(x => x.id === p.id);
    if (!rec) return fail(res, '回单不存在', 404);
    if (rec.status !== 'pending') return fail(res, '该回单已处理');
    const b = await readBody(req).catch(() => ({}));
    rec.status = 'rejected';
    rec.note = String(b.note || rec.note || '').slice(0, 100);
    rec.confirmedAt = nowISO();
    rec.by = me.name;
    save(); ok(res, { receipt: rec });
  });

  /* ============================================================ 三、品种资质档案 */
  const DOC_TYPES = ['检验报告', '注册证', '说明书', '授权书', '其他'];

  route('GET', '/api/products/:id/docs', (req, res, p) => {
    if (!currentUser(req)) return fail(res, '请先登录', 401);
    if (!productOf(p.id)) return fail(res, '商品不存在', 404);
    const list = db.productDocs.filter(d => d.productId === p.id)
      .map(d => ({ id: d.id, name: d.name, type: d.type, url: d.url, expireDate: d.expireDate || '', uploadedAt: d.uploadedAt }));
    ok(res, { list, types: DOC_TYPES });
  });

  route('GET', '/api/admin/products/:id/docs', (req, res, p) => {
    if (!adminGuard(req, res)) return;
    if (!productOf(p.id)) return fail(res, '商品不存在', 404);
    ok(res, { list: db.productDocs.filter(d => d.productId === p.id), types: DOC_TYPES });
  });

  route('POST', '/api/admin/products/:id/docs', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const pr = productOf(p.id);
    if (!pr) return fail(res, '商品不存在', 404);
    const b = await readBody(req, 9e6).catch(() => ({}));
    const url = String(b.url || '').trim();
    if (!url) return fail(res, '请先上传文件', 400);
    const rec = {
      id: uid('pd'), productId: pr.id, name: String(b.name || '').trim() || (b.type || '资质文件'),
      type: DOC_TYPES.includes(b.type) ? b.type : '其他', url,
      expireDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.expireDate || '')) ? String(b.expireDate) : '',
      uploadedAt: nowISO(), uploadedBy: me.name
    };
    db.productDocs.unshift(rec);
    audit(req, 'product.doc', `「${pr.name}」上传资质：${rec.name}`, me);
    save(); ok(res, { doc: rec });
  });

  route('DELETE', '/api/admin/product-docs/:id', (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const i = db.productDocs.findIndex(d => d.id === p.id);
    if (i < 0) return fail(res, '文件不存在', 404);
    const [rec] = db.productDocs.splice(i, 1);
    audit(req, 'product.doc_delete', `删除资质文件：${rec.name}`, me);
    save(); ok(res, {});
  });

  /* ============================================================ 四、换货补发 */
  HOOKS.exchangeAfterReceive = (rec, origin, adminName) => {
    const items = [];
    for (const it of rec.items) {
      const pr = productOf(it.productId);
      if (!pr) return { error: `换货商品已不存在：${it.name}` };
      const sp = (pr.specs || []).find(s => s.name === it.spec);
      if (!sp) return { error: `换货商品规格缺失：${it.name}` };
      const allocs = deductBatches(pr, sp, it.qty);
      if (!allocs) return { error: `换货商品库存不足：${it.name}` };
      items.push({ productId: pr.id, name: pr.name, spec: sp.name, price: 0, basePrice: sp.price, cost: Number(pr.cost || 0), qty: it.qty, img: pr.img, isExchange: true, allocs });
      pr.sales += it.qty;
    }
    const id = db.seq.order++;
    const now = nowISO();
    const order = {
      id, orderNo: genOrderNo(id), userId: rec.userId, status: 'paid',
      items, total: 0, freight: 0, discount: 0, pay: 0, fundUse: 0, cashDiscount: 0,
      pointsUsed: 0, pointsValue: 0,
      address: (origin && origin.address) || {}, remark: `换货补发（售后单 ${rec.no}）`,
      createdAt: now, paidAt: now, paymentMethod: 'aftersale', paymentStatus: 'paid',
      payChannel: 'aftersale', payChannelText: '换货补发', salesId: (origin && origin.salesId) || '', salesName: (origin && origin.salesName) || '',
      createdBy: 'aftersale', express: null,
      timeline: [{ time: now, text: `换货补发单生成（售后单 ${rec.no}，原订单 ${rec.orderNo}）` }]
    };
    db.orders.unshift(order);
    rec.exchangeOrderId = order.id;
    rec.exchangeOrderNo = order.orderNo;
    return { order };
  };

  /* ============================================================ 五、企业证照（平台自身资质） */
  const SHOP_DOC_TYPES = ['营业执照', '药品经营许可证', '医疗器械经营许可', '器械经营备案', '食品经营备案', '质量体系', '授权委托书', '印章备案', '开户与开票', '年度报告', '其他'];
  const docPublic = d => (d.scope === 'public');

  const shapeShopDoc = d => ({
    id: d.id, name: d.name, type: d.type, url: d.url,
    no: d.no || '', expireDate: d.expireDate || '', issuer: d.issuer || '',
    scope: d.scope === 'public' ? 'public' : 'login',
    sort: Number(d.sort || 0), note: d.note || '', uploadedAt: d.uploadedAt || ''
  });

  /* 前台：游客只看公示类；登录客户额外看到首营类 */
  route('GET', '/api/shop-docs', (req, res) => {
    const me = currentUser(req);
    const list = db.shopDocs
      .filter(d => d.scope === 'public' || (me && me.role === 'user'))
      .map(shapeShopDoc)
      .sort((a, b) => (a.sort - b.sort) || String(a.type).localeCompare(String(b.type)));
    const today = todayStr();
    list.forEach(d => { d.expiring = !!(d.expireDate && d.expireDate >= today && (new Date(d.expireDate) - new Date(today)) / 864e5 <= 90); });
    ok(res, { list, types: SHOP_DOC_TYPES });
  });

  /* 后台：全量（含未公开） */
  route('GET', '/api/admin/shop-docs', (req, res) => {
    if (!adminGuard(req, res)) return;
    const list = db.shopDocs.map(shapeShopDoc).sort((a, b) => (a.sort - b.sort) || String(a.type).localeCompare(String(b.type)));
    ok(res, { list, types: SHOP_DOC_TYPES });
  });

  route('POST', '/api/admin/shop-docs', async (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    const b = await readBody(req, 9e6).catch(() => ({}));
    const url = String(b.url || '').trim();
    if (!url) return fail(res, '请先上传证照图片', 400);
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) return fail(res, '请填写证照名称', 400);
    const rec = {
      id: uid('sd'), name,
      type: SHOP_DOC_TYPES.includes(b.type) ? b.type : '其他',
      url,
      no: String(b.no || '').trim().slice(0, 60),
      expireDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.expireDate || '')) ? String(b.expireDate) : '',
      issuer: String(b.issuer || '').trim().slice(0, 60),
      scope: b.scope === 'public' ? 'public' : 'login',
      sort: Number(b.sort || 0) || 0,
      note: String(b.note || '').trim().slice(0, 200),
      uploadedAt: nowISO(), uploadedBy: me.name
    };
    db.shopDocs.push(rec);
    audit(req, 'shop.doc', `上传企业证照：${rec.name}`, me);
    save(); ok(res, { doc: shapeShopDoc(rec) });
  });

  route('PUT', '/api/admin/shop-docs/:id', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const rec = db.shopDocs.find(d => d.id === p.id);
    if (!rec) return fail(res, '证照不存在', 404);
    const b = await readBody(req, 9e6).catch(() => ({}));
    if ('name' in b) { const v = String(b.name || '').trim().slice(0, 60); if (!v) return fail(res, '名称不能为空'); rec.name = v; }
    if ('type' in b && SHOP_DOC_TYPES.includes(b.type)) rec.type = b.type;
    if ('url' in b && String(b.url || '').trim()) rec.url = String(b.url).trim();
    if ('no' in b) rec.no = String(b.no || '').trim().slice(0, 60);
    if ('expireDate' in b) rec.expireDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.expireDate || '')) ? String(b.expireDate) : '';
    if ('issuer' in b) rec.issuer = String(b.issuer || '').trim().slice(0, 60);
    if ('scope' in b) rec.scope = b.scope === 'public' ? 'public' : 'login';
    if ('sort' in b) rec.sort = Number(b.sort || 0) || 0;
    if ('note' in b) rec.note = String(b.note || '').trim().slice(0, 200);
    audit(req, 'shop.doc_update', `修改企业证照：${rec.name}`, me);
    save(); ok(res, { doc: shapeShopDoc(rec) });
  });

  route('DELETE', '/api/admin/shop-docs/:id', (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const i = db.shopDocs.findIndex(d => d.id === p.id);
    if (i < 0) return fail(res, '证照不存在', 404);
    const [rec] = db.shopDocs.splice(i, 1);
    audit(req, 'shop.doc_delete', `删除企业证照：${rec.name}`, me);
    save(); ok(res, {});
  });

  /* 后台证照总览：企业证照 + 客户首营到期合并提醒 */
  route('GET', '/api/admin/shop-docs/overview', (req, res) => {
    if (!adminGuard(req, res)) return;
    const today = todayStr();
    const days = d => (new Date(d) - new Date(today)) / 864e5;
    const list = db.shopDocs.map(shapeShopDoc).map(d => ({ ...d, expireIn: d.expireDate ? Math.round(days(d.expireDate)) : null }));
    const expiring = list.filter(d => d.expireIn != null && d.expireIn <= 120).sort((a, b) => a.expireIn - b.expireIn);
    ok(res, { total: list.length, publicCount: list.filter(docPublic).length, expiring });
  });
};