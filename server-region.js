'use strict';
/**
 * 品种区域限售（v1）
 * - 按「省」或「省 + 市」给单个品种设置可售范围
 * - 两种模式：仅限指定地区（白名单）/ 指定地区禁售（黑名单）
 * - 下单时按收货地址校验（自营商城 + 业务员代客下单），命中即拒单
 * - 前台/业务员端可调 /api/region/check 预校验，避免填完地址才被拒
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
    if (!s || !['allow', 'deny'].includes(s.mode)) return { mode: 'all', regions: [] };
    return { mode: s.mode, regions: (Array.isArray(s.regions) ? s.regions : []).filter(Boolean) };
  }

  function scopeText(p) {
    const s = scopeOf(p);
    if (s.mode === 'all' || !s.regions.length) return '';
    return (s.mode === 'allow' ? '仅限 ' : '禁售 ') + s.regions.join('、');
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

  /* ---------------- 后台：设置与查看 ---------------- */
  route('GET', '/api/admin/sale-regions', (req, res) => {
    if (!adminGuard(req, res)) return;
    const list = (db.products || []).map(p => ({
      id: p.id, name: p.name, status: p.status, scope: scopeOf(p)
    }));
    ok(res, {
      provinces: PROVINCES,
      restricted: list.filter(x => x.scope.mode !== 'all' && x.scope.regions.length),
      total: list.length
    });
  });

  route('PUT', '/api/admin/products/:id/sale-scope', async (req, res, p) => {
    const admin = adminGuard(req, res); if (!admin) return;
    const product = productOf(p.id);
    if (!product) return fail(res, '商品不存在', 404);
    const b = await readBody(req).catch(() => ({}));
    const mode = ['all', 'allow', 'deny'].includes(b.mode) ? b.mode : 'all';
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
    product.saleScope = { mode, regions: mode === 'all' ? [] : Array.from(new Set(regions)), updatedAt: new Date().toISOString() };
    audit(req, 'product.sale_scope', `「${product.name}」限售设置：${mode === 'all' ? '全国可售' : scopeText(product)}`, admin);
    save();
    ok(res, { product: { id: product.id, saleScope: product.saleScope }, text: scopeText(product) });
  });

  /* ---------------- 通用：下单前预校验 ---------------- */
  route('POST', '/api/region/check', async (req, res) => {
    const b = await readBody(req).catch(() => ({}));
    const items = Array.isArray(b.items) ? b.items : [];
    const addr = b.address || { region: b.region || '' };
    const blocked = [];
    for (const it of items) {
      const p = productOf(it.productId); if (!p) continue;
      const r = blockReason(p, addr);
      if (r) blocked.push({ productId: p.id, name: p.name, reason: r });
    }
    ok(res, { ok: blocked.length === 0, blocked, region: clean(addr.region) });
  });

  /* 前台展示用：有区域限制的品种与说明（无需登录） */
  route('GET', '/api/region/rules', (req, res) => {
    const list = (db.products || [])
      .map(p => ({ id: p.id, name: p.name, scope: scopeOf(p), text: scopeText(p) }))
      .filter(x => x.text);
    ok(res, { list });
  });
};