'use strict';
/**
 * 品种销售限制（v1.1）
 * 一、区域限售
 * - 按「省」或「省 + 市」给单个品种设置可售范围
 * - 两种模式：仅限指定地区（白名单）/ 指定地区禁售（黑名单）
 * - 下单时按收货地址校验（自营商城 + 业务员代客下单），命中即拒单
 * 二、渠道限售（限出商业 / 限出第三终端）
 * - product.saleScope.channel：all 全渠道 / terminal 仅第三终端（限出商业）/ commercial 仅商业公司（限出第三终端）
 * - 客户类型存 users[].bizType：commercial 商业公司 / terminal 第三终端（药店、诊所、卫生站），缺省按第三终端
 * 前台/业务员端可调 /api/region/check 预校验，避免填完地址或拍完单才被拒。
 * 由 server.js 在 server-upgrade 之后 require 安装，共享同一份 db 与 route 表。
 */

const PROVINCES = [
  '北京市', '天津市', '上海市', '重庆市',
  '广东省', '广西壮族自治区', '海南省', '福建省', '浙江省', '江苏省', '山东省',
  '河北省', '山西省', '内蒙古自治区', '辽宁省', '吉林省', '黑龙江省', '安徽省',
  '江西省', '河南省', '湖北省', '湖南省', '四川省', '贵州省', '云南省', '西藏自治区',
  '陕西省', '甘肃省', '青海省', '宁夏回族自治区', '新疆维吾尔自治区',
  '香港特别行政区', '澳门特别行政区', '台湾省'
];

module.exports = function install(ctx) {
  const { db, route, ok, fail, save, readBody, currentUser, adminGuard, audit } = ctx;

  const arr = k => { if (!Array.isArray(db[k])) db[k] = []; };
  const productOf = id => (db.products || []).find(p => p.id === id) || null;
  const clean = s => String(s || '').trim();

  /* 省份别名：地址里可能出现「广东」「内蒙」等简写 */
  function provOf(text) {
    const t = String(text || '');
    return PROVINCES.find(p => t.includes(p)) ||
      PROVINCES.find(p => t.includes(p.replace(/(省|市|自治区|特别行政区|壮族|回族|维吾尔)/g, ''))) || '';
  }
  /* 市级：取「XX省 YY市」里的 YY市，拿不到就返回 '' */
  function cityOf(text) {
    const t = String(text || '');
    const m = t.match(/([\u4e00-\u9fa5]{2,10}?(?:市|自治州|地区|盟))/);
    return m ? m[1] : '';
  }

  /* 一条规则（如「广东省」或「广东省 湛江市」）是否命中收货地址 */
  function hitRule(rule, addr) {
    const r = clean(rule);
    if (!r) return false;
    const region = clean(addr.region);
    const rp = provOf(r);
    if (!rp || rp !== provOf(region)) return false;
    const rc = cityOf(r.replace(rp, ''));
    if (!rc) return true;                       // 只写省 → 全省命中
    return cityOf(region.replace(rp, '')) === rc || region.includes(rc);
  }

  function scopeOf(p) {
    const s = p && p.saleScope;
    const channel = s && ['terminal', 'commercial'].includes(s.channel) ? s.channel : 'all';
    if (!s || !['allow', 'deny'].includes(s.mode)) return { mode: 'all', regions: [], channel };
    return { mode: s.mode, regions: (Array.isArray(s.regions) ? s.regions : []).filter(Boolean), channel };
  }

  const BIZ_TEXT = { commercial: '商业公司', terminal: '第三终端' };
  const bizOf = u => (u && u.bizType === 'commercial' ? 'commercial' : 'terminal');

  function channelText(p) {
    const c = scopeOf(p).channel;
    if (c === 'terminal') return '仅限第三终端';
    if (c === 'commercial') return '仅限商业公司';
    return '';
  }

  function channelBlockReason(p, bizType) {
    const c = scopeOf(p).channel;
    if (c === 'all') return '';
    const biz = bizOf({ bizType });
    if (c === biz) return '';
    if (c === 'terminal') return `${p.name} 仅限第三终端（药店、诊所、卫生站）下单，商业公司客户不可购买`;
    return `${p.name} 仅限商业公司调拨，第三终端客户不可购买`;
  }

  function scopeText(p) {
    const s = scopeOf(p);
    const parts = [];
    if (s.mode !== 'all' && s.regions.length) parts.push((s.mode === 'allow' ? '仅限 ' : '禁售 ') + s.regions.join('、'));
    const ct = channelText(p);
    if (ct) parts.push(ct);
    return parts.join(' · ');
  }

  /* 单个品种是否可发往该地址，返回 '' 表示可售 */
  function blockReason(p, addr) {
    const s = scopeOf(p);
    if (s.mode === 'all' || !s.regions.length) return '';
    const hit = s.regions.some(r => hitRule(r, addr));
    if (s.mode === 'allow' && !hit) return `${p.name} 仅限 ${s.regions.join('、')} 销售，当前收货地区（${clean(addr.region)}）不可售`;
    if (s.mode === 'deny' && hit) return `${p.name} 在 ${s.regions.join('、')} 禁售，请调整收货地址或移除该品种`;
    return '';
  }

  function checkItems(items, addr) {
    if (!addr || !clean(addr.region)) return '';
    for (const it of (items || [])) {
      const p = productOf(it.productId);
      if (!p) continue;
      const r = blockReason(p, addr);
      if (r) return r;
    }
    return '';
  }

  /* 挂到下单链路：自营商城 /api/orders 与业务员 /api/sales/orders 都会调用 */
  ctx.HOOKS.regionCheck = (items, addr) => checkItems(items, addr);

  /* 渠道校验：buyer 为下单客户对象（users 里的记录） */
  function checkChannel(items, buyer) {
    for (const it of (items || [])) {
      const p = productOf(it.productId);
      if (!p) continue;
      const r = channelBlockReason(p, buyer && buyer.bizType);
      if (r) return r;
    }
    return '';
  }
  ctx.HOOKS.channelCheck = (items, buyer) => checkChannel(items, buyer);

  /* ---------------- 后台：设置与查看 ---------------- */
  route('GET', '/api/admin/sale-regions', (req, res) => {
    if (!adminGuard(req, res)) return;
    const list = (db.products || []).map(p => ({
      id: p.id, name: p.name, status: p.status, scope: scopeOf(p)
    }));
    ok(res, {
      provinces: PROVINCES,
      bizTypes: BIZ_TEXT,
      restricted: list.filter(x => (x.scope.mode !== 'all' && x.scope.regions.length) || x.scope.channel !== 'all'),
      total: list.length
    });
  });

  route('PUT', '/api/admin/products/:id/sale-scope', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const product = productOf(p.id);
    if (!product) return fail(res, '商品不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const mode = ['all', 'allow', 'deny'].includes(b.mode) ? b.mode : 'all';
    const channel = ['terminal', 'commercial'].includes(b.channel) ? b.channel : 'all';
    const regions = (Array.isArray(b.regions) ? b.regions : String(b.regions || '').split(/[,，、\s]+/))
      .map(x => clean(x)).filter(Boolean)
      .map(r => {
        const prov = provOf(r);
        if (!prov) return '';
        const city = cityOf(r.replace(prov, ''));
        return city ? prov + ' ' + city : prov;
      })
      .filter(Boolean);
    if (mode !== 'all' && !regions.length) return fail(res, '请至少选择一个可售/禁售地区');
    product.saleScope = {
      mode,
      regions: mode === 'all' ? [] : Array.from(new Set(regions)),
      channel,
      updatedAt: new Date().toISOString()
    };
    audit(req, 'product.sale_scope',
      `「${product.name}」限售设置：${scopeText(product) || '全渠道全国可售'}`, admin);
    save();
    ok(res, { product: { id: product.id, saleScope: product.saleScope }, text: scopeText(product) });
  });

  /* 客户类型：商业公司 / 第三终端（影响渠道限售） */
  route('PUT', '/api/admin/users/:id/biz-type', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const user = (db.users || []).find(u => u.id === p.id);
    if (!user) return fail(res, '客户不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    if (!['commercial', 'terminal'].includes(b.bizType)) return fail(res, '客户类型只能是商业公司或第三终端');
    user.bizType = b.bizType;
    audit(req, 'user.biz_type', `「${user.company || user.name}」客户类型改为 ${BIZ_TEXT[b.bizType]}`, admin);
    save();
    ok(res, { id: user.id, bizType: user.bizType, text: BIZ_TEXT[user.bizType] });
  });

  /* ---------------- 通用：下单前预校验（区域 + 渠道） ---------------- */
  route('POST', '/api/region/check', async (req, res) => {
    const b = await readBody(req).catch(() => ({}));
    const items = Array.isArray(b.items) ? b.items : [];
    const addr = b.address || { region: b.region || '' };
    let buyer = null;
    if (b.customerId) buyer = (db.users || []).find(u => u.id === b.customerId) || null;
    if (!buyer) {
      const me = currentUser(req);
      if (me && me.role === 'user') buyer = (db.users || []).find(u => u.id === me.id) || null;
    }
    if (b.bizType && !buyer) buyer = { bizType: b.bizType };
    const blocked = [];
    for (const it of items) {
      const p = productOf(it.productId); if (!p) continue;
      const r = checkItems([it], addr) || channelBlockReason(p, buyer && buyer.bizType);
      if (r) blocked.push({ productId: p.id, name: p.name, reason: r });
    }
    ok(res, {
      ok: blocked.length === 0,
      blocked,
      region: clean(addr.region),
      bizType: buyer ? bizOf(buyer) : '',
      bizTypeText: buyer ? BIZ_TEXT[bizOf(buyer)] : ''
    });
  });

  /* 前台展示用：有区域/渠道限制的品种与说明（无需登录） */
  route('GET', '/api/region/rules', (req, res) => {
    const list = (db.products || [])
      .map(p => ({ id: p.id, name: p.name, scope: scopeOf(p), text: scopeText(p) }))
      .filter(x => x.text);
    ok(res, { list });
  });
};