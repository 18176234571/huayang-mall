/* 华阳自营商城 · 前台 */
const state = { token: localStorage.getItem('hy_token') || '', user: null, home: null, cartItems: [], route: null, promo: null };
const $ = (s, r = document) => r.querySelector(s);
const money = n => '¥' + Number(n || 0).toFixed(2);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* 色块占位图带长缓存，换样式时改这个版本号即可让老浏览器重新拉图 */
const IMG_VER = '3';
function imgSrc(s) {
  const u = String(s == null ? '' : s);
  if (!u) return '';
  if (u.indexOf('/api/ph/') === 0) return u + (u.indexOf('?') >= 0 ? '' : '?v=' + IMG_VER);
  return u;
}
const dayLocal = ts => { const d = ts ? new Date(ts) : new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function couponDate(v, endOfDay) {
  if (!v) return null;
  const s = String(v).trim();
  const text = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s + (endOfDay ? 'T23:59:59.999' : 'T00:00:00.000') : s;
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}
function couponActive(c, now = Date.now()) {
  const start = couponDate(c && c.start, false);
  const end = couponDate(c && c.end, true);
  return Boolean(start && end && now >= start.getTime() && now <= end.getTime());
}

async function api(path, opt = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
  let res;
  try {
    res = await fetch(path, { method: opt.method || 'GET', headers, body: opt.body ? JSON.stringify(opt.body) : undefined });
  } catch (e) {
    throw new Error('网络连接失败，请检查网络后重试');
  }
  const data = await res.json().catch(() => ({ ok: false, message: res.status === 502 || res.status === 503 ? '服务正在启动，请稍后重试' : '服务响应异常' }));
  if (!data.ok) throw new Error(data.message || '请求失败');
  return data;
}

function svcPhone() {
  const s = (state.home && state.home.settings) || {};
  return s.servicePhone || (state.shop && state.shop.servicePhone) || '0759-3126078';
}
/* 页头页脚客服电话跟随后台「店铺设置 → 客服电话」，避免两处不一致 */
function syncSvcPhone() {
  document.querySelectorAll('[data-svc-phone]').forEach(el => {
    const isNav = el.classList.contains('nav-right');
    el.textContent = (isNav ? '客服 ' : '客服热线 ') + svcPhone();
  });
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2200);
}

function openModal(html) {
  $('#modalBox').innerHTML = '<button class="close" onclick="closeModal()">×</button>' + html;
  $('#modalMask').classList.add('show');
}
function closeModal() { $('#modalMask').classList.remove('show'); }
window.closeModal = closeModal;
$('#modalMask').addEventListener('click', e => { if (e.target.id === 'modalMask') closeModal(); });

/* ---------------- 登录 ---------------- */
function needLogin() {
  if (!state.user) { toast('请先登录'); openLogin(); return true; }
  return false;
}

function openLogin(mode = 'login') {
  const isLogin = mode === 'login';
  openModal(`
    <h3>${isLogin ? '登录华阳自营商城' : '注册新账号'}</h3>
    <p class="muted">${isLogin ? '使用手机号登录，查看专属价格与账期' : '注册后提交资质，审核通过即可下单'}</p>
    <div class="field"><label>手机号</label><input id="mPhone" placeholder="请输入 11 位手机号"></div>
    ${isLogin ? '' : '<div class="field"><label>昵称</label><input id="mName" placeholder="怎么称呼您"></div>'}
    ${isLogin ? '' : `<div class="field"><label>业务员邀请码（选填）</label><input id="mCode" placeholder="如 S001，填写后客户归属该业务员" value="${esc(localStorage.getItem('hy_ref') || '')}"></div>`}
    <div class="field"><label>密码</label><input id="mPwd" type="password" placeholder="至少 6 位"></div>
    <button class="btn btn-primary" id="mSubmit">${isLogin ? '登录' : '注册并登录'}</button>
    <div class="switch">${isLogin ? '还没有账号？<a href="javascript:;" onclick="openLogin(\'register\')">立即注册</a>' : '已有账号？<a href="javascript:;" onclick="openLogin(\'login\')">去登录</a>'}</div>
  `);
  $('#mSubmit').onclick = async () => {
    const phone = $('#mPhone').value.trim(), password = $('#mPwd').value.trim();
    try {
      const body = isLogin ? { phone, password } : { phone, password, name: ($('#mName') || {}).value || '', salesCode: ($('#mCode') || {}).value || '' };
      const data = await api('/api/auth/' + (isLogin ? 'login' : 'register'), { method: 'POST', body });
      if (isLogin && data.user.role === 'sales') { closeModal(); toast('业务员请从业务员工作台登录'); location.href = '/sales'; return; }
      state.token = data.token; localStorage.setItem('hy_token', data.token); state.user = data.user;
      closeModal(); toast('登录成功，欢迎回来');
      syncHeader(); refreshCartCount(); render();
    } catch (e) { toast(e.message); }
  };
}
window.openLogin = openLogin;

async function loadUser() {
  if (!state.token) return;
  try { const d = await api('/api/auth/me'); state.user = d.user; }
  catch { state.token = ''; localStorage.removeItem('hy_token'); state.user = null; }
}

function signOut() {
  state.token = ''; state.user = null; localStorage.removeItem('hy_token');
  syncHeader(); toast('已退出登录'); render();
}
window.signOut = signOut;

function syncHeader() {
  $('#topUser').textContent = state.user ? `你好，${state.user.name}` : '你好，请登录';
  $('#topUser').onclick = e => { e.preventDefault(); if (state.user) location.hash = '#/mine'; else openLogin(); };
}

async function refreshCartCount() {
  const setBadge = n => {
    const c = $('#cartCount'); if (c) c.textContent = n;
    const t = $('#tabCartBadge');
    if (t) { t.textContent = n > 99 ? '99+' : n; t.style.display = n > 0 ? 'block' : 'none'; }
  };
  if (!state.user) { setBadge(0); return; }
  try { const d = await api('/api/cart'); state.cartItems = d.list; setBadge(d.list.reduce((s, i) => s + i.qty, 0)); }
  catch { setBadge(0); }
}

/* ---------------- 通用组件 ---------------- */
function stockCfg() {
  const s = (state.home && state.home.settings && state.home.settings.stock) || {};
  const ample = Number(s.ample) > 0 ? Number(s.ample) : 50;
  const low = Number(s.low) >= 0 ? Number(s.low) : 10;
  return { ample, low: Math.min(low, ample - 1) };
}
function stockChip(n, small) {
  const v = Number(n) || 0;
  const { ample, low } = stockCfg();
  if (v <= 0) return '<span class="chip danger">暂时缺货</span>';
  if (v < low) return `<span class="chip warn">仅剩 ${v} 件</span>`;
  if (v < ample) return `<span class="chip">库存 ${v} 件</span>`;
  return `<span class="chip ok">现货充足${small ? '' : ' · ' + v + ' 件'}</span>`;
}
function productChips(p) {
  const out = [stockChip(p.stock, true)];
  if (p.coldChain) out.push('<span class="chip line">冷链配送</span>');
  if (p.traceRequired) out.push('<span class="chip line">批号可追溯</span>');
  if (p.nearExpire) out.push('<span class="chip gold">近效期特惠</span>');
  return out.join('');
}

function productCard(p, rank) {
  const noPrice = p.price == null;
  const off = !noPrice && p.marketPrice > p.price ? (p.marketPrice - p.price) : 0;
  return `<a class="pcard" href="#/product/${p.id}">
    <div class="pic"><img src="${imgSrc(p.img)}" alt="${esc(p.name)}">
      ${rank ? `<span class="rank${rank <= 3 ? ' top' + rank : ''}">${rank}</span>` : ''}
      <span class="badge${off ? ' gold' : ''}">${off ? '立省 ' + money(off) : '自营'}</span>
    </div>
    <div class="body">
      <h3>${esc(p.name)}</h3>
      <div class="sub">${esc(p.sub)}</div>
      <div class="tags">${(p.tags || []).slice(0, 2).map(t => `<span class="tag tag-green">${esc(t)}</span>`).join('')}${productChips(p)}</div>
      <div class="foot">
        <div>${noPrice
          ? '<span class="price-locked">🔒 资质通过后可见价</span>'
          : `<span class="price"><small>¥</small>${Number(p.price).toFixed(2)}${p.fromPrice ? '<em style="font-size:11px;font-style:normal;margin-left:1px">起</em>' : ''}</span>${p.marketPrice > p.price ? `<span class="market">${money(p.marketPrice)}</span>` : ''}`}</div>
        <span class="sales">${Number(p.sales) > 0 ? `已售 ${p.sales}` : '现货可发'}</span>
      </div>
    </div>
  </a>`;
}

const STATUS_TEXT = { pending: '待付款', paid: '待发货', shipped: '已发货', completed: '已完成', cancelled: '已取消' };
function orderStatusText(o) {
  if (o.presale) return '预订待配货';
  const base = STATUS_TEXT[o.status] || o.status;
  if (o.paymentMethod === 'monthly') {
    if (o.paymentStatus === 'settled') return base + ' · 月结已结';
    if (o.status === 'paid') return '月结待发货';
    if (o.status === 'shipped') return '已发货 · 月结未结';
    if (o.status === 'completed') return '已完成 · 月结未结';
  }
  if (o.paymentMethod === 'offline') {
    if (o.paymentStatus === 'paid') return base + ' · 已收款';
    if (o.paymentStatus === 'claimed') return '待确认收款（已转账）';
    if (o.status === 'shipped') return '已发货 · 待收款';
    return o.offlineType === 'cod' ? '货到付款 · 待发货' : '待收款 · 线下转账';
  }
  return base;
}

/* ---------------- 首页 ---------------- */
function renderHome() {
  const h = state.home;
  if (!h) return '<div class="empty">加载中…</div>';
  const bannerHtml = h.banners.map((b, i) => {
    const link = String(b.link || '').trim();
    const ext = /^https?:\/\//.test(link);
    const hit = link ? `<a class="hero-hit" href="${esc(link)}"${ext ? ' target="_blank" rel="noopener"' : ''} aria-label="${esc(b.title)}"></a>` : '';
    const btn = link ? `<a class="btn btn-primary btn-lg" href="${esc(link)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${esc(b.cta || '立即选购')}</a>` : '';
    return `
    <div class="hero-slide${i === 0 ? ' on' : ''}${link ? ' linkable' : ''}">
      <img src="${b.img}" alt="${esc(b.title)}"><div class="veil"></div>${hit}
      <div class="hero-copy">
        <div class="eyebrow">HUAYANG SELF-OPERATED</div>
        <h1>${esc(b.title)}</h1>
        <p>${esc(b.sub)}</p>
        ${btn}
      </div>
    </div>`;
  }).join('');
  const dots = h.banners.map((b, i) => `<i class="${i === 0 ? 'on' : ''}" data-i="${i}"></i>`).join('');
  const cats = h.categories.map(c => `
    <a class="cat-card" href="#/list?cat=${c.id}">
      <div class="ico">${c.icon}</div><b>${esc(c.name)}</b><small>${c.count} 件商品</small>
    </a>`).join('');
  const pts = (state.promo && state.promo.points) || { earn: 3, redeem: 1 };
  return `
  <section class="hero">
    <div class="hero-main" id="heroMain">${bannerHtml}<div class="hero-dots">${dots}</div></div>
    <div class="hero-side">
      <div class="hero-mini">
        <h3>自营仓储 · 当日出库</h3>
        <p>17:00 前付款，仓库当天打包发出</p>
        <div class="amount">99<small> 元包邮</small></div>
      </div>
      <div class="hero-mini gold">
        <h3>会员积分当钱花</h3>
        <p>消费 ${Number(pts.earn || 0) > 0 ? Math.round(10 / Number(pts.earn)) : 10} 元得 1 积分，100 积分抵 ${Number(pts.redeem || 1)} 元</p>
        <div class="amount">${state.user ? state.user.points : '0'}<small> 当前积分</small></div>
      </div>
    </div>
  </section>

  <section class="services">
    ${[['🛡️', '正品保障', '平台自营采购，假一赔十'], ['🚚', '极速发货', '自营仓直发，当日出库'], ['↩️', '质量问题包退换', '24 小时内提交，凭照片核实'], ['🎁', '满额返货款金', '满 299 返 30，下单再抵']]
      .map(([i, t, s]) => `<div class="service"><div class="ico">${i}</div><div><b>${t}</b><small>${s}</small></div></div>`).join('')}
  </section>

  <div id="promoBar" hidden></div>
  <section class="section" id="flashZone" hidden></section>

  ${homeSections(h, cats)}`;
}

/* 首页楼层：顺序、标题文案、显隐、条数全部由后台「首页装修」决定；
   老版本没配过 layout 时按 cats/deals/hot/fresh 的默认顺序渲染 */
function homeSections(h, cats) {
  const head = (s, more) => `<div class="section-head"><h2>${esc(s.title)}<span class="sub">${esc(s.sub || '')}</span></h2>${more || ''}</div>`;
  const list = (Array.isArray(h.layout) && h.layout.length) ? h.layout : [
    { id: 'cats', on: true, title: '商品分类', sub: '按需求快速找到合适的商品' },
    { id: 'deals', on: true, title: '整件特惠', sub: '买满一件再让利，售完即止' },
    { id: 'hot', on: true, title: '热销榜单', sub: '近 30 天销量领先' },
    { id: 'fresh', on: true, title: '新品上架', sub: '平台最新引入的自营商品' }
  ];
  return list.filter(s => s && s.on !== false).map(s => {
    if (s.id === 'cats') {
      if (!cats) return '';
      return `<section class="section" data-sec="cats">${head(s, '<a class="more" href="#/list">查看全部 ›</a>')}<div class="cat-grid">${cats}</div></section>`;
    }
    if (s.id === 'deals') {
      if (!h.deals || !h.deals.length) return '';
      return `<section class="section" data-sec="deals">${head(s, '<a class="more" href="#/list?sort=default">更多优惠 ›</a>')}<div class="grid-products">${h.deals.map(productCard).join('')}</div></section>`;
    }
    if (s.id === 'hot') {
      if (!h.hot || !h.hot.length) return '';
      return `<section class="section" data-sec="hot">${head(s, '<a class="more" href="#/list?sort=sales">完整榜单 ›</a>')}<div class="grid-products">${h.hot.map(productCard).join('')}</div></section>`;
    }
    if (s.id === 'fresh') {
      if (!h.fresh || !h.fresh.length) return '';
      return `<section class="section" data-sec="fresh">${head(s)}<div class="grid-products">${h.fresh.map(productCard).join('')}</div></section>`;
    }
    if (s.id === 'pick') {
      if (!h.picks || !h.picks.length) return '';
      return `<section class="section" data-sec="pick">${head(s, '<a class="more" href="#/list">更多商品 ›</a>')}<div class="grid-products">${h.picks.map(productCard).join('')}</div></section>`;
    }
    return '';
  }).join('');
}

function bindHome() {
  loadPromoBar();
  loadFlashZone();
  const main = $('#heroMain'); if (!main) return;
  const slides = [...main.querySelectorAll('.hero-slide')];
  const dots = [...main.querySelectorAll('.hero-dots i')];
  let idx = 0, timer;
  const go = n => {
    idx = (n + slides.length) % slides.length;
    slides.forEach((s, i) => s.classList.toggle('on', i === idx));
    dots.forEach((d, i) => d.classList.toggle('on', i === idx));
  };
  dots.forEach(d => d.onclick = () => { go(Number(d.dataset.i)); reset(); });
  const reset = () => { clearInterval(timer); timer = setInterval(() => go(idx + 1), 5000); };
  reset();
}

/* 分页条：只显示首尾与当前页附近，避免上百页按钮把页面撑出横向滚动 */
function pagerHtml(pages, cur) {
  if (!(pages > 1)) return '';
  const nums = new Set([1, pages, cur]);
  [cur - 1, cur + 1].forEach(n => { if (n >= 1 && n <= pages) nums.add(n); });
  if (cur <= 3) [2, 3, 4].forEach(n => { if (n <= pages) nums.add(n); });
  if (cur >= pages - 2) [pages - 1, pages - 2, pages - 3].forEach(n => { if (n >= 1) nums.add(n); });
  const sorted = [...nums].sort((a, b) => a - b);
  let html = '', prev = 0;
  for (const n of sorted) {
    if (n - prev > 1) html += '<span class="pg-dot">…</span>';
    html += `<button class="${n === cur ? 'on' : ''}" onclick="gotoPage(${n})">${n}</button>`;
    prev = n;
  }
  const prevBtn = `<button class="pg-step" onclick="gotoPage(${Math.max(1, cur - 1)})"${cur === 1 ? ' disabled' : ''}>上一页</button>`;
  const nextBtn = `<button class="pg-step" onclick="gotoPage(${Math.min(pages, cur + 1)})"${cur === pages ? ' disabled' : ''}>下一页</button>`;
  return `<div class="pager">${prevBtn}${html}${nextBtn}</div>`;
}

/* ---------------- 商品列表 ---------------- */
async function renderList(query) {
  const cat = query.cat || '', keyword = query.q || '', sort = query.sort || 'default';
  const min = query.min || '', max = query.max || '';
  const page = Number(query.page || 1);
  const qs = new URLSearchParams({ page, size: 12 });
  if (cat) qs.set('cat', cat); if (keyword) qs.set('keyword', keyword); if (sort) qs.set('sort', sort);
  if (min) qs.set('min', min); if (max) qs.set('max', max);
  const data = await api('/api/products?' + qs.toString());
  const cats = state.home ? state.home.categories : [];
  const sorts = [['default', '综合'], ['sales', '销量'], ['priceAsc', '价格升序'], ['priceDesc', '价格降序'], ['new', '最新']];
  const catName = (cats.find(c => c.id === cat) || {}).name;
  const pages = Math.ceil(data.total / data.size);
  const isHot = sort === 'sales' && !cat && !keyword;
  const isNew = sort === 'new' && !cat && !keyword;
  const pageNo = Number(data.page) || page;
  const crumbTail = keyword ? '搜索“' + esc(keyword) + '”' : (catName ? esc(catName) : (isHot ? '热销榜单' : (isNew ? '最新上架' : '全部商品')));
  return `
  <div class="crumbs"><a href="#/">首页</a> / ${crumbTail}</div>
  ${isHot ? `<div class="board-head"><div><h2>🔥 热销榜单</h2><p>按近 30 天累计销量排序，可在左侧按分类缩小范围</p></div><span class="board-tag">销量优先</span></div>` : ''}
  ${isNew ? `<div class="board-head"><div><h2>🆕 最新上架</h2><p>最近上架的品种排在前面</p></div><span class="board-tag">新品</span></div>` : ''}
  <div class="list-layout">
    <aside class="filter">
      <h4>商品分类</h4>
      <a class="cat-item${!cat ? ' on' : ''}" href="#/list${keyword ? '?q=' + encodeURIComponent(keyword) : ''}">全部商品</a>
      ${cats.map(c => `<a class="cat-item${cat === c.id ? ' on' : ''}" href="#/list?cat=${c.id}">${c.icon} ${esc(c.name)}</a>`).join('')}
      <h4 style="margin-top:22px">价格区间</h4>
      <div class="price-input">
        <input id="minPrice" placeholder="最低" value="${esc(min)}">
        <span class="muted">-</span>
        <input id="maxPrice" placeholder="最高" value="${esc(max)}">
      </div>
      <button class="apply" id="applyPrice">确定筛选</button>
    </aside>
    <div>
      <div class="list-toolbar">
        ${sorts.map(([k, t]) => `<a class="sort-item${sort === k ? ' on' : ''}" href="#/list?${new URLSearchParams(Object.assign({}, query, { sort: k, page: 1 })).toString()}">${t}</a>`).join('')}
        <span class="toolbar-count">共 ${data.total} 件商品</span>
      </div>
      ${data.list.length ? `<div class="grid-products">${data.list.map((p, i) => productCard(p, sort === 'sales' ? (pageNo - 1) * data.size + i + 1 : 0)).join('')}</div>` : `<div class="empty card"><span class="ico">🔍</span>没有找到相关商品${(query.q || '').trim() ? `<div style="margin-top:16px"><button class="btn btn-primary btn-sm" onclick="openDemand('${esc(query.q)}')">登记求购，到货通知我</button></div><p class="muted" style="font-size:12px;margin-top:8px">登记后采购会按你的需求找货，到货第一时间推给你</p>` : ''}</div>`}
      ${pagerHtml(pages, pageNo)}
    </div>
  </div>`;
}

function bindList(query) {
  const btn = $('#applyPrice');
  if (btn) btn.onclick = () => {
    const min = $('#minPrice').value.trim(), max = $('#maxPrice').value.trim();
    const q = new URLSearchParams(Object.assign({}, state.route.query, { min, max, page: 1 }));
    location.hash = '#/list?' + q.toString();
  };
  window.gotoPage = n => {
    const q = new URLSearchParams(Object.assign({}, state.route.query, { page: n }));
    location.hash = '#/list?' + q.toString();
  };
}

/* ---------------- 商品详情 ---------------- */
function saleScopeText(p) {
  const s = p && p.saleScope;
  if (!s) return '';
  const parts = [];
  if (s.mode && s.mode !== 'all' && Array.isArray(s.regions) && s.regions.length) {
    parts.push((s.mode === 'allow' ? '仅限 ' : '禁售 ') + s.regions.join('、'));
  }
  if (s.channel === 'terminal') parts.push('仅限第三终端（药店、诊所、卫生站）');
  if (s.channel === 'commercial') parts.push('仅限商业公司调拨');
  return parts.join(' · ');
}

function renderProduct(p, related) {
  const locked = p.price == null;
  const specs = p.specs.map((s, i) => `<div class="spec-opt${i === 0 ? ' on' : ''}" data-i="${i}">${esc(s.name)}</div>`).join('');
  const off = (!locked && p.marketPrice > p.price) ? Math.round(p.price / p.marketPrice * 100) / 10 : 0;
  return `
  <div class="crumbs"><a href="#/">首页</a> / <a href="#/list?cat=${p.catId}">${esc((state.home.categories.find(c => c.id === p.catId) || {}).name || '商品')}</a> / ${esc(p.name)}</div>
  <div class="detail">
    <div class="gallery"><div class="main"><img src="${imgSrc(p.img)}" alt="${esc(p.name)}"></div></div>
    <div class="detail-info">
      <div class="tags">${(p.tags || []).map(t => `<span class="tag tag-gold">${esc(t)}</span>`).join('')}</div>
      <h1>${esc(p.name)}</h1>
      <p class="sub">${esc(p.sub)}</p>
      ${locked ? `<div class="scope-note" style="background:#fff4e5;border-color:#f0d3a8;color:#a35a12">🔒 你的首营资质未通过或证照已过期，当前可查看商品与规格，<b>价格与下单需审核通过后开放</b>。补证或加急请联系客服 ${esc(svcPhone())}</div>` : ''}
      <div class="price-row">
        ${locked
          ? '<span class="price-locked-lg">🔒 资质通过后可见价格</span>'
          : `<span class="price now"><small>¥</small>${Number(p.price).toFixed(2)}${p.fromPrice ? '<em style="font-size:12px;font-style:normal;margin-left:2px">起</em>' : ''}</span>
        ${p.marketPrice > p.price ? `<span class="market">${money(p.marketPrice)}</span>` : ''}
        <span class="off">${off ? off + ' 折' : '自营价'}</span>`}
      </div>
      <div class="meta-row">${Number(p.sales) > 0 ? `<span>近 30 天售 ${p.sales} 件</span>` : '<span>现货可发</span>'}${stockChip(p.stock)}<span class="chip">发货地 广东湛江</span>${p.coldChain ? '<span class="chip line">冷链配送</span>' : ''}${p.traceRequired ? '<span class="chip line">批号可追溯</span>' : ''}</div>
      <div id="stockBoard" class="scope-note" style="display:none"></div>
      <div id="agPriceNote" class="scope-note" style="display:none"></div>
      ${saleScopeText(p) ? `<div class="scope-note">📍 销售限制：${esc(saleScopeText(p))}，下单时按收货地址与客户类型校验</div>` : ''}
      ${p.status !== 'on' ? '<div class="scope-note" style="background:#fff4e5;border-color:#f0d3a8;color:#a35a12">⚠️ 该商品已下架，暂不可购买，可先看规格或联系业务员补货</div>' : ''}
      <div class="sla-line">🚚 湛江市区每日 17:00 前下单，当日 20:00 前送达；辖县次日达，省内 2 天，省外 3 天</div>
      <div class="spec-block"><div class="label">选择规格</div><div class="spec-opts" id="specOpts">${specs}</div></div>
      <div id="tierNote" class="scope-note" style="display:none"></div>
      <div class="spec-block" id="packBlock" style="display:none"><div class="label">计价单位</div>
        <div class="spec-opts" id="packOpts">
          <div class="spec-opt on" data-p="0">按${esc(p.unit || '件')}散买</div>
          <div class="spec-opt" data-p="1">整件（<span id="packUnitTxt"></span>）</div>
        </div>
        <div class="scope-note" id="packNote" style="display:none"></div>
      </div>
      <div class="spec-block"><div class="label">购买数量</div>
        <div class="qty"><button id="qMinus">−</button><span id="qNum">1</span><button id="qPlus">+</button></div>
        <div class="scope-note" id="qtyNote" style="display:none"></div>
      </div>
      <div class="buy-row">
        ${p.status !== 'on'
          ? '<button class="btn btn-primary btn-lg" id="offlineTip" disabled>该商品已下架</button>'
          : locked
            ? '<button class="btn btn-primary btn-lg" disabled>资质通过后可下单</button>'
            : (p.stock > 0
              ? '<button class="btn btn-ghost btn-lg" id="addCart">加入购物车</button><button class="btn btn-primary btn-lg" id="buyNow">立即购买</button>'
              : (p.allowPresell
                ? '<button class="btn btn-primary btn-lg" id="buyNow">缺货预订</button>'
                : '<button class="btn btn-primary btn-lg" id="notifyMe">暂时缺货，到货通知我</button>'))}
        ${locked ? '' : '<button class="btn btn-ghost btn-lg" id="sharePoster">分享海报</button>'}
      </div>
      ${p.allowPresell ? '<div class="scope-note" style="background:#fdf6e7;border-color:#f0dcae;color:#8a5a12">📦 该品种支持缺货预订：现在下单锁定价格，到货后自动配货发出</div>' : ''}
      <div class="assure"><span>正品保障</span><span>满 99 包邮</span><span>质量问题包退换</span><span>自营仓直发</span></div>
    </div>
  </div>
  ${locked ? '' : `<div class="buy-bar" id="buyBar"${p.status !== 'on' ? ' style="display:none"' : ''}>
    <div class="bb-price"><small>¥</small><b id="bbPrice">${Number(p.price).toFixed(2)}</b></div>
    <button class="bb-cart" id="bbCart">加入购物车</button>
    <button class="btn btn-primary bb-buy" id="bbBuy">${p.stock > 0 ? '立即购买' : (p.allowPresell ? '缺货预订' : '到货通知')}</button>
  </div>`}
  <div class="detail-tabs">
    <div class="tabs">
      <div class="tab on" data-t="0">商品详情</div><div class="tab" data-t="1">规格参数</div><div class="tab" data-t="2">售后保障</div><div class="tab" data-t="3">资质文件</div>
    </div>
    <div class="dtab-body" id="dtabBody">
      ${p.detail.map(t => `<p>${esc(t)}</p>`).join('')}
    </div>
  </div>
  <div id="fbtBlock"></div>
  <div id="altBlock"></div>
  ${related.length ? `<section class="section"><div class="section-head"><h2>同类商品推荐</h2></div><div class="grid-products">${related.map(productCard).join('')}</div></section>` : ''}`;
}

function bindProduct(p) {
  /* 价格锁定（资质未通过 / 证照过期）：只允许看规格和资质文件，不绑定加购与下单 */
  if (p.price == null) {
    const sOpts = [...$('#specOpts').querySelectorAll('.spec-opt')];
    sOpts.forEach(o => o.onclick = () => { sOpts.forEach(x => x.classList.remove('on')); o.classList.add('on'); });
    bindDetailTabs(p);
    return;
  }
  let specIdx = 0, qtyRaw = 1, packMode = 0;
  const st = (state.home && state.home.settings) || {};
  const packDisc = Number(st.packDiscount == null ? 0.02 : st.packDiscount);
  const packMin = Math.max(1, Math.floor(Number(st.packMinOrder || 1)));
  const opts = [...$('#specOpts').querySelectorAll('.spec-opt')];
  const priceEl = $('.price.now');
  const packOf = () => Number(p.specs[specIdx].packQty || 1);
  const totalQty = () => (packMode === 1 ? qtyRaw * packOf() : qtyRaw);
  const unitPrice = () => {
    const s = p.specs[specIdx], pack = packOf();
    return pack > 1 && packMode === 1 ? Math.round(Number(s.price) * (1 - packDisc) * 100) / 100 : Number(s.price);
  };
  const update = () => {
    const s = p.specs[specIdx];
    const pack = packOf();
    if (packMode === 1 && pack > 1) {
      const up = unitPrice();
      priceEl.innerHTML = `<small>¥</small>${up.toFixed(2)}<span style="font-size:12px;font-weight:400;color:var(--gold,#b8934a);margin-left:6px">整件价 · 原价 ¥${Number(s.price).toFixed(2)}</span>`;
      if ($('#bbPrice')) $('#bbPrice').textContent = up.toFixed(2);
    } else {
      priceEl.innerHTML = `<small>¥</small>${Number(s.price).toFixed(2)}`;
      if ($('#bbPrice')) $('#bbPrice').textContent = Number(s.price).toFixed(2);
    }
    /* 整件装量大于 1、且库存够一件，才出现「计价单位」切换；散买是不限制的最小单位 */
    const packOk = pack > 1 && Number(s.stock) >= pack;
    if (packOk === false && packMode === 1) { packMode = 0; qtyRaw = Math.max(1, qtyRaw); }
    if ($('#packBlock')) $('#packBlock').style.display = packOk ? '' : 'none';
    if ($('#packUnitTxt')) $('#packUnitTxt').textContent = `${pack}${p.unit || '件'}/件`;
    if (pack > 1) { $('#packOpts').querySelectorAll('.spec-opt').forEach(x => x.classList.toggle('on', Number(x.dataset.p) === packMode)); }
    else packMode = 0;
    $('#qNum').textContent = qtyRaw;
    const note = $('#qtyNote');
    if (note) {
      if (packMode === 1) {
        note.style.display = '';
        const up = unitPrice();
        note.textContent = `按整件下单：${qtyRaw} 件 × 整件装量 ${pack}${p.unit || '件'} = ${totalQty()}${p.unit || '件'}，小计 ¥${(totalQty() * up).toFixed(2)}${packDisc > 0 ? `（整件让利 ${(packDisc * 100).toFixed(0)}%，每${p.unit || '件'}省 ¥${(Number(s.price) - up).toFixed(2)}）` : ''}${packMin > 1 ? `，${packMin} 件起订` : ''}`;
      } else {
        note.style.display = 'none';
      }
    }
  };
  opts.forEach(o => o.onclick = () => {
    specIdx = Number(o.dataset.i); qtyRaw = 1; packMode = 0;
    opts.forEach(x => x.classList.remove('on')); o.classList.add('on'); update();
  });
  if ($('#packOpts')) $('#packOpts').querySelectorAll('.spec-opt').forEach(o => o.onclick = () => {
    packMode = Number(o.dataset.p); qtyRaw = packMode === 1 ? packMin : 1; update();
  });
  $('#qMinus').onclick = () => { qtyRaw = Math.max(packMode === 1 ? packMin : 1, qtyRaw - 1); update(); };
  $('#qPlus').onclick = () => {
    const cap = packMode === 1 ? Math.floor(p.specs[specIdx].stock / packOf()) : p.specs[specIdx].stock;
    qtyRaw = Math.min(Math.max(1, cap), qtyRaw + 1); update();
  };
  const specName = () => p.specs[specIdx].name;
  const notifyBtn = $('#notifyMe');
  if (notifyBtn) notifyBtn.onclick = async () => {
    if (needLogin()) return;
    try {
      const r = await api('/api/notify/subscribe', { method: 'POST', body: { productId: p.id, spec: specName() } });
      toast(r.already ? '你已在到货通知名单中' : '已订阅，到货后站内信通知你');
    } catch (e) { toast(e.message); }
  };
  if ($('#addCart')) $('#addCart').onclick = async () => {
    if (needLogin()) return;
    try { await api('/api/cart', { method: 'POST', body: { productId: p.id, spec: specName(), qty: totalQty() } }); await refreshCartCount(); toast(packMode === 1 ? `已加入购物车：${qtyRaw} 件（${totalQty()}${p.unit || '件'}）` : '已加入购物车'); }
    catch (e) { toast(e.message); }
  };
  if ($('#sharePoster')) $('#sharePoster').onclick = () => openPoster(p, specIdx);
  /* 协议价提示：登录客户有该品种协议价时显示，实际成交价由服务端按「等级价与协议价取低」计算
     这里不依赖 state.user（首屏可能还没拉到登录态），直接查接口，未登录静默失败 */
  api('/api/me/prices').then(r => {
      const hit = (r.list || []).filter(a => a.productId === p.id);
      const box = $('#agPriceNote');
      if (!box || !hit.length) return;
      const cur = hit.find(a => !a.spec || a.spec === p.specs[specIdx].name) || hit[0];
      box.style.display = '';
      box.innerHTML = `🏷️ 您的协议价：¥${Number(cur.price).toFixed(2)}${cur.spec ? '（' + esc(cur.spec) + '）' : ''}${cur.end ? '，有效期至 ' + esc(cur.end) : ''}，结算时自动按协议价成交`;
  }).catch(() => {});
  // 移动端吸底购买栏：代理原有按钮
  if ($('#bbCart')) {
    $('#bbCart').style.display = $('#addCart') ? '' : 'none';
    $('#bbCart').onclick = () => { const b = $('#addCart'); if (b) b.click(); else if ($('#buyNow')) $('#buyNow').click(); else if ($('#notifyMe')) $('#notifyMe').click(); };
  }
  if ($('#bbBuy')) $('#bbBuy').onclick = () => { const b = $('#buyNow'); if (b) b.click(); else if ($('#notifyMe')) $('#notifyMe').click(); };
  if ($('#buyNow')) $('#buyNow').onclick = () => {
    if (needLogin()) return;
    const s = p.specs[specIdx];
    sessionStorage.setItem('hy_buynow', JSON.stringify([{ productId: p.id, name: p.name, spec: s.name, price: s.price, qty: totalQty(), qtyText: packMode === 1 ? `${qtyRaw} 件（${totalQty()}${p.unit || '件'}）` : '', img: p.img }]));
    location.hash = '#/checkout?mode=buynow';
  };
  bindDetailTabs(p);
}

/* 详情页三个 tab：商品详情 / 规格参数 / 资质文件（价格锁定客户也能看资质） */
function bindDetailTabs(p) {
  document.querySelectorAll('.detail-tabs .tab').forEach(tab => tab.onclick = async () => {
    document.querySelectorAll('.detail-tabs .tab').forEach(t => t.classList.remove('on'));
    tab.classList.add('on');
    const t = Number(tab.dataset.t);
    if (t === 3) {
      $('#dtabBody').innerHTML = '<p class="muted">资质文件加载中…</p>';
      try {
        const r = await api('/api/products/' + p.id + '/docs');
        const list = r.list || [];
        $('#dtabBody').innerHTML = list.length
          ? `<div class="doc-list">${list.map(d => `<div class="order-line"><span><b>${esc(d.name)}</b> <span class="tag">${esc(d.type)}</span>${d.expireDate ? `<br><small class="muted">有效期至 ${esc(d.expireDate)}</small>` : ''}</span><a class="btn btn-ghost btn-sm" href="${esc(d.url)}" target="_blank" rel="noopener">查看 / 下载</a></div>`).join('')}</div><p class="muted" style="font-size:12px">资质文件由华阳药业提供，随货可一并索取纸质件。</p>`
          : '<p class="muted">该品种暂未上传资质文件，可联系业务员索取检验报告。</p>';
      } catch (e) { $('#dtabBody').innerHTML = '<p class="muted">资质文件加载失败</p>'; }
      return;
    }
    $('#dtabBody').innerHTML = t === 0
      ? p.detail.map(x => `<p>${esc(x)}</p>`).join('')
      : t === 1
        ? `<table class="param-table">${p.params.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`
        : `<p><b>正品保障：</b>平台自营采购，全链路可追溯，假一赔十。</p><p><b>质量问题包退换：</b>签收后 24 小时内在订单详情提交售后，上传实物与签收单照片，核实后补发、换货或退款。药品属特殊商品，非质量问题的拆封商品不支持退货。</p><p><b>发货时效：</b>每日 17:00 前付款的订单当日出库，节假日顺延。</p><p><b>售后客服：</b>${esc(svcPhone())}（08:30–21:00）。</p>`;
  });
}

/* ---------------- 分享海报 ---------------- */
function posterLink(p, specName) {
  const ref = (state.user && state.user.role === 'sales' && state.user.salesCode) ? state.user.salesCode : (localStorage.getItem('hy_ref') || '');
  const base = location.origin + '/?';
  const q = new URLSearchParams();
  if (ref) q.set('ref', ref);
  q.set('p', p.id);
  return base + q.toString() + '#/product/' + p.id;
}
function wrapText(g, text, x, y, maxW, lh, maxLines) {
  const chars = String(text).split('');
  let line = '', lines = [];
  for (const ch of chars) {
    if (g.measureText(line + ch).width > maxW) { lines.push(line); line = ch; if (lines.length === maxLines) break; }
    else line += ch;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.join('').length < chars.length && lines.length) lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
  lines.forEach((l, i) => g.fillText(l, x, y + i * lh));
  return y + lines.length * lh;
}
async function openPoster(p, specIdx) {
  const s = p.specs[specIdx || 0];
  const url = posterLink(p, s.name);
  const W = 750, H = 1200;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#f5f7f6'; g.fillRect(0, 0, W, H);
  const grad = g.createLinearGradient(0, 0, W, 300);
  grad.addColorStop(0, '#16325b'); grad.addColorStop(1, '#2f6f9e');
  g.fillStyle = grad; g.fillRect(0, 0, W, 300);
  g.fillStyle = '#fff'; g.font = 'bold 46px "Microsoft YaHei",sans-serif';
  g.fillText('华阳自营商城', 50, 105);
  g.font = '24px "Microsoft YaHei",sans-serif'; g.fillStyle = 'rgba(255,255,255,.86)';
  g.fillText('正品直供 · 自营仓直发 · 满 99 包邮', 50, 152);
  g.font = '22px "Microsoft YaHei",sans-serif'; g.fillStyle = 'rgba(255,255,255,.7)';
  g.fillText('广东华阳药业有限公司  ZY 自营', 50, 200);

  g.fillStyle = '#fff';
  g.beginPath();
  if (g.roundRect) g.roundRect(40, 240, W - 80, 760, 28); else g.rect(40, 240, W - 80, 760);
  g.fill();

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = p.img;
  const draw = () => {
    const iw = 360, ih = 360, ix = (W - iw) / 2, iy = 262;
    try { g.drawImage(img, ix, iy, iw, ih); } catch { }
    g.fillStyle = '#17212e'; g.font = 'bold 34px "Microsoft YaHei",sans-serif';
    let nameEnd = wrapText(g, p.name, 70, 668, 560, 42, 2);
    g.fillStyle = '#6b7a8d'; g.font = '23px "Microsoft YaHei",sans-serif';
    g.fillText(String(s.name).slice(0, 22), 70, nameEnd + 14);
    const priceY = nameEnd + 88;
    g.fillStyle = '#e0483a'; g.font = 'bold 56px "Microsoft YaHei",sans-serif';
    const pt = '¥' + Number(s.price).toFixed(2);
    g.fillText(pt, 70, priceY);
    const pw = g.measureText(pt).width;
    if (p.marketPrice > s.price) {
      g.fillStyle = '#9aa8a3'; g.font = '23px "Microsoft YaHei",sans-serif';
      const t = '¥' + Number(p.marketPrice).toFixed(2);
      const tx = 70 + pw + 16, ty = priceY - 4;
      g.fillText(t, tx, ty);
      const tw = g.measureText(t).width;
      g.strokeStyle = '#9aa8a3'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(tx, ty - 8); g.lineTo(tx + tw, ty - 8); g.stroke();
    }
    g.fillStyle = '#16325b'; g.font = 'bold 24px "Microsoft YaHei",sans-serif';
    g.fillText('自营价 · 批号可追溯 · 当日出库', 70, priceY + 54);

    // 二维码固定在卡片右下角，和左侧文案分区，避免压字
    const qrSize = 168, qx = 502, qy = 800;
    g.fillStyle = '#f7faf8'; g.fillRect(qx - 10, qy - 10, qrSize + 20, qrSize + 20);
    try {
      const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
      const n = qr.getModuleCount();
      const cell = Math.floor(qrSize / (n + 2));
      const real = cell * n;
      const ox = qx + (qrSize - real) / 2, oy = qy + (qrSize - real) / 2;
      g.fillStyle = '#17212e';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(ox + c * cell, oy + r * cell, cell, cell);
    } catch (e) { }

    g.fillStyle = '#6b7a8d'; g.font = '21px "Microsoft YaHei",sans-serif';
    g.fillText('客服 ' + svcPhone(), 70, priceY + 96);
    g.fillText('湛江市区当日达 · 省内次日达', 70, priceY + 130);
    g.fillStyle = '#16325b'; g.font = '20px "Microsoft YaHei",sans-serif';
    g.fillText('长按识别二维码 / 微信扫一扫，进入华阳自营商城', 70, 1150);

    const dataUrl = cv.toDataURL('image/png');
    openModal(`<h3>商品分享海报</h3>
      <p class="muted" style="font-size:12.5px">已生成 750×1200 海报${localStorage.getItem('hy_ref') ? '，链接已带业务员邀请码 ' + esc(localStorage.getItem('hy_ref')) : ''}</p>
      <img src="${dataUrl}" style="width:100%;max-width:320px;display:block;margin:10px auto;border:1px solid #e5e9e7;border-radius:10px">
      <div style="display:flex;gap:10px;justify-content:center">
        <button class="btn btn-primary" onclick="downloadPoster()">保存到相册</button>
        <button class="btn btn-ghost" onclick="copyPosterLink('${url}')">复制链接</button>
      </div>
      <p class="muted" style="font-size:12px;text-align:center;margin-top:10px">手机端也可长按上图保存，发到微信群/朋友圈</p>`);
    window.__poster = dataUrl;
  };
  img.onload = draw;
  img.onerror = draw;
}
window.openPoster = openPoster;
window.downloadPoster = () => {
  const a = document.createElement('a');
  a.href = window.__poster;
  a.download = '华阳商城_' + Date.now() + '.png';
  a.click();
};
window.copyPosterLink = url => {
  navigator.clipboard.writeText(url).then(() => toast('链接已复制')).catch(() => toast(url));
};

/* ---------------- 购物车 ---------------- */
async function renderCart() {
  if (!state.user) return `<div class="empty card"><span class="ico">🛒</span>登录后查看购物车<div style="margin-top:18px"><button class="btn btn-primary" onclick="openLogin()">去登录</button></div></div>`;
  const { list } = await api('/api/cart');
  state.cartItems = list;
  if (!list.length) return `<div class="empty card"><span class="ico">🛒</span>购物车还是空的<a href="#/list" style="display:inline-block;margin-top:18px"><button class="btn btn-primary">去逛逛</button></a></div>`;
  const allChecked = list.every(i => i.checked);
  const checkedItems = list.filter(i => i.checked);
  const total = checkedItems.reduce((s, i) => s + i.price * i.qty, 0);
  return `
  <div class="section-head" style="margin-top:18px"><h2>购物车<span class="sub">共 ${list.length} 种商品，已选 ${checkedItems.length} 种</span></h2></div>
  <div class="cart-wrap">
    <div class="cart-head"><div></div><div>商品</div><div>单价</div><div>数量</div><div>小计</div><div>操作</div></div>
    ${list.map(i => `
      <div class="cart-item">
        <div class="c-chk"><span class="checkbox${i.checked ? ' on' : ''}" onclick="toggleCart('${i.productId}','${esc(i.spec)}',${!i.checked})">${i.checked ? '✓' : ''}</span></div>
        <div class="c-info">
          <a class="thumb" href="#/product/${i.productId}"><img src="${imgSrc(i.img)}" alt="${esc(i.name)}"></a>
          <div class="c-main">
            <a href="#/product/${i.productId}"><h3>${esc(i.name)}</h3></a>
            <small>${esc(i.spec)}</small>
            <div class="c-mprice"><b>${money(i.price)}</b><span class="muted">小计 ${money(i.price * i.qty)}</span></div>
          </div>
        </div>
        <div class="c-price">${money(i.price)}</div>
        <div class="c-qty"><div class="qty"><button onclick="changeQty('${i.productId}','${esc(i.spec)}',${i.qty - 1})" aria-label="减少">−</button><span>${i.qty}</span><button onclick="changeQty('${i.productId}','${esc(i.spec)}',${i.qty + 1})" aria-label="增加">+</button></div></div>
        <div class="c-sub">${money(i.price * i.qty)}</div>
        <div class="c-op"><button class="btn btn-sm btn-ghost" onclick="removeCart('${i.productId}','${esc(i.spec)}')">删除</button></div>
      </div>`).join('')}
    <div class="cart-sum">
      <span class="c-chk"><span class="checkbox${allChecked ? ' on' : ''}" onclick="selectAll(${!allChecked})">${allChecked ? '✓' : ''}</span></span>
      <span class="c-all muted">全选</span>
      <span class="total">已选商品合计<b>${money(total)}</b></span>
      <span class="c-freight muted">${total >= 99 ? '已享包邮' : `再买 ${money(99 - total)} 免运费`}</span>
      <button class="btn btn-primary btn-lg c-btn" onclick="location.hash='#/checkout'">去结算</button>
    </div>
  </div>`;
}

window.toggleCart = async (pid, spec, checked) => { await api('/api/cart', { method: 'PUT', body: { productId: pid, spec, checked } }); render(); };
window.changeQty = async (pid, spec, qty) => { if (qty < 1) return; await api('/api/cart', { method: 'PUT', body: { productId: pid, spec, qty } }); render(); };
window.removeCart = async (pid, spec) => { await api('/api/cart/' + pid + '?spec=' + encodeURIComponent(spec), { method: 'DELETE' }); refreshCartCount(); render(); toast('已删除'); };
window.selectAll = async checked => {
  for (const i of state.cartItems) await api('/api/cart', { method: 'PUT', body: { productId: i.productId, spec: i.spec, checked } });
  render();
};

/* ---------------- 结算 ---------------- */
async function renderCheckout(mode) {
  if (!state.user) return `<div class="empty card"><span class="ico">🔒</span>请先登录后再结算<div style="margin-top:18px"><button class="btn btn-primary" onclick="openLogin()">去登录</button></div></div>`;
  const [addrRes, cartRes, couponRes, promoRes, walletRes] = await Promise.all([
    api('/api/addresses'), api('/api/cart'), api('/api/coupons/mine'), api('/api/promotions').catch(() => null),
    api('/api/me/wallet').catch(() => null)
  ]);
  const addrs = addrRes.list;
  const coupons = couponRes.list.filter(c => c.status === 'unused' && couponActive(c));
  let bundleReq = null;
  let items;
  if (mode === 'bundle') {
    bundleReq = JSON.parse(sessionStorage.getItem('hy_bundle') || '[]');
    const bres = await api('/api/bundles');
    items = [];
    for (const r of bundleReq) {
      const bd = bres.list.find(x => x.id === r.id);
      if (!bd) continue;
      const origin = bd.items.reduce((s, i) => s + i.price * i.qty, 0) || 1;
      for (const i of bd.items) {
        const lineTotal = bd.price * r.qty * (i.price * i.qty / origin);
        const qty = i.qty * r.qty;
        items.push({ productId: i.productId, name: i.name, spec: i.spec, img: i.img, qty, price: Math.round(lineTotal / qty * 100) / 100, bundleId: bd.id, bundleName: bd.name });
      }
    }
  } else {
    items = mode === 'buynow' ? JSON.parse(sessionStorage.getItem('hy_buynow') || '[]') : cartRes.list.filter(i => i.checked);
  }
  if (!items.length) return `<div class="empty card"><span class="ico">📦</span>没有待结算的商品<a href="#/cart" style="display:inline-block;margin-top:16px">返回购物车</a></div>`;
  const me = (promoRes && promoRes.me) || {};
  /* 等级价：与下单时的定价口径保持一致，避免“结算价 ≠ 成交价” */
  const tierRate = Number(me.discount || 1);
  if (mode !== 'bundle' && tierRate > 0 && tierRate < 1) {
    items = items.map(i => (i.expiringBatchId ? i : { ...i, price: Math.round(i.price * tierRate * 100) / 100 }));
  }
  const total = Math.round(items.reduce((s, i) => s + i.price * i.qty, 0) * 100) / 100;
  const freight = total >= 99 ? 0 : 8;
  const channels = (walletRes && walletRes.channels) || { wechat: { ready: false }, alipay: { ready: false }, mock: { ready: false } };
  const offlinePay = (walletRes && walletRes.wallet && walletRes.wallet.offlinePay) || { enabled: false };
  const payPref = (walletRes && walletRes.wallet && walletRes.wallet.payPref) || state.user.payPref || 'wechat';
  const cashRate = Number(((promoRes || {}).cashDiscount || {}).rate || 0);
  /* 只展示真正可用的在线通道：未开通的微信/支付宝、被后台关掉的模拟通道都不出现 */
  const chOn = k => Boolean(channels[k] && channels[k].ready);
  const canTransfer = offlinePay.enabled !== false && offlinePay.transfer !== false;
  const canCod = offlinePay.enabled !== false && offlinePay.cod !== false;
  const onlineList = ['wechat', 'alipay', 'mock'].filter(chOn);
  const onlineAny = onlineList.length > 0;
  const defMethod = chOn(payPref) ? 'online' : (canTransfer ? 'offline' : (canCod ? 'offline' : 'online'));
  const defChannel = chOn(payPref) ? payPref : (onlineList[0] || 'mock');
  state.checkout = {
    mode, items, total, freight, couponId: '', discount: 0, useFund: false, pointsUse: 0, bundleReq,
    addressId: (addrs.find(a => a.isDefault) || addrs[0] || {}).id || '', addrs, paymentMethod: defMethod,
    payChannel: defMethod === 'offline' ? 'offline' : defChannel,
    offlineType: defMethod === 'offline' ? (canTransfer ? 'transfer' : 'cod') : '',
    channels, cashRate, offlinePay,
    creditAvailable: Number(state.user.creditAvailable || 0), creditDays: Number(state.user.creditDays || 30),
    promo: promoRes || {}, fund: Number(me.fund || 0), points: Number(me.points || 0), tier: me,
    baseFreight: freight
  };
  const tierTip = me.tier && me.tier !== 'C'
    ? `<p class="muted" style="font-size:12px;margin-top:10px">已享 ${esc(me.tierName || '等级价')}：商品按 ${(Number(me.discount) * 10).toFixed(1)} 折成交，下单自动生效，以下金额按折后价预演。</p>`
    : '';
  const u0 = state.user || {};
  const gateBars = [];
  if (u0.priceLocked || u0.canOrder === false) {
    gateBars.push(`<div class="wall-bar">🔒 <div><b>首营资质${u0.qualStatus === 'rejected' ? '未通过' : (u0.qualAllExpired ? '证照已过期' : '审核中')}</b>：当前状态下无法提交订单，请先在<a href="#/mine?tab=qual">首营资质</a>上传资料并通过审核，或联系客服 ${esc(svcPhone())}。</div></div>`);
  }
  if (u0.creditOverdue && u0.creditOverdue.count) {
    gateBars.push(`<div class="wall-bar">⚠️ <div><b>月结货款逾期 ${u0.creditOverdue.maxDays} 天</b>：${u0.creditOverdue.count} 笔共 ${money(u0.creditOverdue.amount)} 未结清，结清前无法下单，可到<a href="#/mine?tab=statement">对账单</a>查看明细。</div></div>`);
  }
  return `
  <div class="section-head" style="margin-top:18px"><h2>确认订单</h2></div>
  ${gateBars.join('')}
  <div class="checkout-grid">
    <div>
      <div class="panel"><h3>收货信息</h3>
        <div id="addrBox">
          <div class="addr-list" id="addrList">
            ${addrs.map(a => `<div class="addr${a.isDefault ? ' on' : ''}" data-id="${a.id}">
              ${a.isDefault ? '<span class="def">默认地址</span>' : ''}
              <b>${esc(a.name)}</b><span class="phone">${esc(a.phone)}</span>
              <p>${esc(a.region)} ${esc(a.detail)}</p></div>`).join('')}
            <div class="addr new" onclick="openAddress()">＋ 新增收货地址</div>
          </div>
          <div id="slaLine" class="sla-line">正在计算预计送达时间…</div>
        </div>
      </div>
      <div class="panel" style="margin-top:18px"><h3>商品清单</h3>
        ${items.map(i => `<div class="ogood" style="width:100%;justify-content:space-between;margin-bottom:14px">
          <div style="display:flex;gap:12px;align-items:center"><img src="${i.img}"><div><b style="font-size:14px">${esc(i.name)}</b><br><small class="muted">${esc(i.spec)}</small></div></div>
          <div><span class="muted">${money(i.price)} × ${i.qty}</span>&nbsp;&nbsp;<span class="price">${money(i.price * i.qty)}</span></div>
        </div>`).join('')}
      </div>
      <div class="panel" style="margin-top:18px"><h3>支付方式</h3>
        <div class="pay-choices" id="payChoices">
          ${chOn('wechat') ? `<label class="pay-choice${defMethod === 'online' && defChannel === 'wechat' ? ' on' : ''}" data-pay="online" data-ch="wechat"><span class="dot"></span><div><b>微信支付</b><small>${cashRate ? `现结立减 ${(cashRate * 100).toFixed(1)}%` : '跳转微信收银台完成付款'}</small></div></label>` : ''}
          ${chOn('alipay') ? `<label class="pay-choice${defMethod === 'online' && defChannel === 'alipay' ? ' on' : ''}" data-pay="online" data-ch="alipay"><span class="dot"></span><div><b>支付宝</b><small>${cashRate ? `现结立减 ${(cashRate * 100).toFixed(1)}%` : '跳转支付宝收银台完成付款'}</small></div></label>` : ''}
          ${chOn('mock') ? `<label class="pay-choice${defMethod === 'online' && defChannel === 'mock' ? ' on' : ''}" data-pay="online" data-ch="mock"><span class="dot"></span><div><b>在线支付（模拟）</b><small>演示用，不产生真实扣款${cashRate ? ` · 现结立减 ${(cashRate * 100).toFixed(1)}%` : ''}</small></div></label>` : ''}
          ${state.user.monthlyEnabled ? `<label class="pay-choice" data-pay="monthly" data-ch=""><span class="dot"></span><div><b>月结</b><small>可用额度 ${money(state.user.creditAvailable)} · 账期 ${state.user.creditDays} 天，先发货后结算</small></div></label>` : ''}
          ${canTransfer ? `<label class="pay-choice${defMethod === 'offline' && state.checkout.offlineType !== 'cod' ? ' on' : ''}" data-pay="offline" data-ch="transfer"><span class="dot"></span><div><b>线下转账</b><small>银行转账 / 对公汇款，财务确认到账后当日出库</small></div></label>` : ''}
          ${canCod ? `<label class="pay-choice${defMethod === 'offline' && state.checkout.offlineType === 'cod' ? ' on' : ''}" data-pay="offline" data-ch="cod"><span class="dot"></span><div><b>货到付款</b><small>司机送达现场收款，可开收据</small></div></label>` : ''}
          ${onlineAny ? '' : '<p class="muted" style="font-size:12.5px;margin:4px 0 0">在线支付正在开通中，请选择线下转账或货到付款；开通后可直接在线结算。</p>'}
        </div>
        ${state.user.monthlyEnabled ? `<p class="muted" style="font-size:12px;margin-top:10px">月结订单会计入客户账期占用额度，回款后释放；超额度时${onlineAny ? '需改用在线支付' : '请联系业务员或改用线下转账'}。</p>` : '<p class="muted" style="font-size:12px;margin-top:10px">当前账号为现款结算，如需月结请联系业务员申请开通。</p>'}
      </div>
      <div class="panel" style="margin-top:18px">
        <h3>订单备注</h3>
        <div class="field"><textarea id="remark" placeholder="如有特殊配送要求请在此说明（选填）"></textarea></div>
      </div>
    </div>
    <div class="panel" style="position:sticky;top:140px">
      <h3>订单汇总</h3>
      <div class="order-line"><span>商品合计</span><span>${money(total)}</span></div>
      <div class="order-line"><span>运费</span><span id="freightText">${freight ? money(freight) : '包邮'}</span></div>
      <div class="coupon-select" id="couponPick"><span>优惠券</span><span id="couponText">${coupons.length ? coupons.length + ' 张可用' : '暂无可用'} ›</span></div>
      <div class="order-line"><span>优惠</span><span id="discountText">-¥0.00</span></div>
      ${state.checkout.fund > 0 ? `<label class="order-line" style="cursor:pointer;align-items:center"><span style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="useFundChk"> 货款金抵扣</span><span id="fundText">-¥0.00</span></label>
      <p class="muted" style="font-size:11.5px;margin:-6px 0 8px">余额 ${money(state.checkout.fund)} · 单笔最多抵商品金额的 ${Math.round(Number(state.checkout.promo.rebate && state.checkout.promo.rebate.maxRatio || 0.3) * 100)}%</p>` : ''}
      ${state.checkout.points > 0 ? `<div class="order-line"><span>积分抵现（${state.checkout.points} 分）</span><span>100 分抵 ¥${state.checkout.promo.points ? state.checkout.promo.points.redeem : 1} <input id="pointsUse" type="number" min="0" step="100" value="0" style="width:74px;padding:2px 6px;margin-left:6px"></span></div>` : ''}
      <div class="order-line"><span>支付方式</span><span id="payMethodText">${state.checkout.paymentMethod === 'offline' ? (state.checkout.offlineType === 'cod' ? '货到付款' : '线下转账') : (defChannel === 'wechat' ? '微信支付' : defChannel === 'alipay' ? '支付宝' : '在线支付（模拟）')}</span></div>
      <div class="order-line" id="cashRow" style="display:none"><span>现结立减</span><span id="cashText">-¥0.00</span></div>
      <div class="order-line total"><span>应付金额</span><b id="payText">${money(total + freight)}</b></div>
      <button class="btn btn-primary btn-lg" style="width:100%;margin-top:18px" id="submitOrder">提交订单</button>
      <p class="muted" id="payHint" style="font-size:12px;margin-top:12px;text-align:center">${state.checkout.paymentMethod === 'offline' ? (state.checkout.offlineType === 'cod' ? '提交后直接安排发货，签收时司机收款' : '提交后按页面提示转账，并点「我已转账」等待财务确认') : (defChannel === 'mock' ? '提交后进入模拟支付，用于完整演示交易流程' : '提交后跳转对应收银台完成付款')}</p>
      ${tierTip}
    </div>
  </div>
  <div class="co-bar" id="coBar">
    <div class="co-bar-sum"><small>应付</small><b id="coBarPay">${money(total + freight)}</b></div>
    <button class="btn btn-primary" id="coBarSubmit" type="button">提交订单</button>
  </div>`;
}

function fmtSlaTs(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '—';
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
window.refreshSla = async () => {
  const box = $('#slaLine');
  const co = state.checkout;
  if (!box || !co) return;
  const a = (co.addrs || []).find(x => String(x.id) === String(co.addressId)) || (co.addrs || [])[0];
  if (!a) { box.textContent = ''; return; }
  try {
    const r = await api('/api/sla/quote?region=' + encodeURIComponent(a.region || ''));
    box.classList.remove('late');
    box.innerHTML = `🚚 <b>${esc(r.text)}</b><br><small class="muted">${esc(r.zoneName)} · 每日 ${r.cutoffHour}:00 截单，超时顺延次日</small>`;
    co.slaQuote = r;
  } catch (e) { box.textContent = ''; }
};

function bindCheckout() {
  const co = state.checkout;
  const pr = co.promo || {};
  const ratio = Math.max(0, Math.min(1, Number((pr.rebate || {}).maxRatio == null ? 0.3 : pr.rebate.maxRatio)));
  const ptsRate = Math.max(0, Number((pr.points || {}).redeem == null ? 3 : pr.points.redeem)) / 100;
  const recalc = () => {
    const disc = co.discount || 0;
    const after = Math.max(0, co.total + co.freight - disc);
    const fundUse = co.useFund ? Math.min(co.fund, co.total * ratio, after) : 0;
    const ptsCap = Math.floor(co.total * 0.5 / (ptsRate || 1));
    const ptsUse = Math.min(Math.max(0, Math.floor(co.pointsUse || 0)), co.points, ptsCap);
    const ptsVal = ptsUse * ptsRate;
    const cd = pr.cashDiscount || {};
    const cash = co.paymentMethod === 'online' && cd.enabled ? Math.max(0, after - fundUse - ptsVal) * Number(cd.rate || 0) : 0;
    const pay = Math.max(0, after - fundUse - ptsVal - cash);
    co.calc = { fundUse, ptsUse, ptsVal, cash, pay };
    const set = (id, v) => { const el = $('#' + id); if (el) el.textContent = v; };
    set('discountText', disc ? '-' + money(disc) : '-¥0.00');
    set('fundText', fundUse ? '-' + money(fundUse) : '-¥0.00');
    const cashRow = $('#cashRow'); if (cashRow) cashRow.style.display = cash > 0 ? 'flex' : 'none';
    set('cashText', cash ? '-' + money(cash) : '-¥0.00');
    set('payText', money(pay));
  };
  const fundChk = $('#useFundChk');
  if (fundChk) fundChk.onchange = () => { co.useFund = fundChk.checked; recalc(); };
  const ptsInput = $('#pointsUse');
  if (ptsInput) ptsInput.oninput = () => { co.pointsUse = Number(ptsInput.value || 0); recalc(); };
  recalc();
  document.querySelectorAll('#addrList .addr[data-id]').forEach(el => el.onclick = () => {
    co.addressId = el.dataset.id;
    document.querySelectorAll('#addrList .addr').forEach(x => x.classList.remove('on'));
    el.classList.add('on');
    if (typeof window.refreshSla === 'function') window.refreshSla();
  });
  if (typeof window.refreshSla === 'function') window.refreshSla();
  document.querySelectorAll('#payChoices .pay-choice[data-pay]').forEach(el => el.onclick = () => {
    const method = el.dataset.pay;
    const ch = el.dataset.ch || '';
    const due = co.calc ? co.calc.pay : co.total + co.freight;
    if (method === 'monthly' && due > co.creditAvailable) { toast(`月结可用额度不足，还差 ${money(due - co.creditAvailable)}`); return; }
    co.paymentMethod = method;
    if (method === 'online' && ch) co.payChannel = ch;
    if (method === 'offline') { co.offlineType = ch === 'cod' ? 'cod' : 'transfer'; co.payChannel = 'offline'; }
    recalc();
    document.querySelectorAll('#payChoices .pay-choice').forEach(x => x.classList.toggle('on', x === el));
    $('#payMethodText').textContent = method === 'monthly' ? `月结（${co.creditDays} 天）`
      : method === 'offline' ? (co.offlineType === 'cod' ? '货到付款' : '线下转账')
        : (co.payChannel === 'wechat' ? '微信支付' : co.payChannel === 'alipay' ? '支付宝' : '在线支付（模拟）');
    const ready = co.payChannel === 'mock' || (co.channels && co.channels[co.payChannel] && co.channels[co.payChannel].ready);
    $('#payHint').textContent = method === 'monthly' ? '提交后先发货，在账期内完成回款结算'
      : method === 'offline' ? (co.offlineType === 'cod' ? '提交后直接安排发货，签收时司机收款' : '提交后按页面提示转账，并点「我已转账」等待财务确认')
        : ready && co.payChannel !== 'mock' ? '提交后跳转对应收银台完成付款' : '提交后进入模拟支付，用于完整演示交易流程';
  });
  $('#couponPick').onclick = async () => {
    const { list } = await api('/api/coupons/mine');
    const usable = list.filter(c => c.status === 'unused' && couponActive(c) && co.total >= c.min);
    openModal(`<h3>选择优惠券</h3><p class="muted">本单商品金额 ${money(co.total)}</p>
      <div id="cpList">
        <div class="addr${!co.couponId ? ' on' : ''}" data-cp="" style="margin-bottom:10px"><b>不使用优惠券</b></div>
        ${usable.map(c => `<div class="addr${co.couponId === c.id ? ' on' : ''}" data-cp="${c.id}" style="margin-bottom:10px">
          <b>${esc(c.name)}</b><p>满 ${c.min} 可用 · 立减 ${money(c.amount)}</p></div>`).join('') || '<div class="empty" style="padding:20px 0">暂无满足条件的优惠券</div>'}
      </div>
      <button class="btn btn-primary" onclick="closeModal()">确定</button>`);
    document.querySelectorAll('#cpList .addr').forEach(el => el.onclick = () => {
      co.couponId = el.dataset.cp;
      const c = usable.find(x => x.id === co.couponId);
      const disc = c ? c.amount : 0;
      co.discount = disc;
      $('#couponText').textContent = c ? c.name : '不使用';
      recalc();
      document.querySelectorAll('#cpList .addr').forEach(x => x.classList.remove('on'));
      el.classList.add('on');
    });
  };
  /* 手机端底部固定提交条：金额跟随汇总实时同步，点击等同提交订单 */
  {
    const barPay = $('#coBarPay'), payEl = $('#payText'), barBtn = $('#coBarSubmit');
    if (barPay && payEl) {
      const syncPay = () => { barPay.textContent = payEl.textContent; };
      syncPay();
      new MutationObserver(syncPay).observe(payEl, { childList: true, characterData: true, subtree: true });
    }
    if (barBtn) barBtn.onclick = () => $('#submitOrder').click();
  }
  $('#submitOrder').onclick = async () => {
    /* 防重复提交：连点只生成一笔订单 */
    const sbtn = $('#submitOrder');
    if (sbtn.dataset.busy === '1') return;
    sbtn.dataset.busy = '1';
    const sbtnOld = sbtn.textContent;
    sbtn.disabled = true; sbtn.textContent = '提交中…';
    const release = () => { sbtn.dataset.busy = ''; sbtn.disabled = false; sbtn.textContent = sbtnOld; };
    if (!co.addressId) { release(); return toast('请选择收货地址'); }
    const addrObj = (co.addrs || []).find(a => a.id === co.addressId);
    if (addrObj) {
      try {
        const chk = await api('/api/region/check', { method: 'POST', body: { items: (co.items || []).map(i => ({ productId: i.productId, spec: i.spec, qty: i.qty })), address: addrObj } });
        if (!chk.ok) { release(); return toast(chk.blocked[0].reason); }
      } catch (e) { /* 预校验失败不阻断，交给下单接口兜底 */ }
    }
    try {
      const body = {
        _cid: co.cid || (co.cid = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)),
        addressId: co.addressId, couponId: co.couponId || null, remark: $('#remark').value.trim(),
        paymentMethod: co.paymentMethod,
        payChannel: co.payChannel,
        offlineType: co.offlineType || undefined,
        useFund: co.useFund === true,
        pointsUse: (co.calc && co.calc.ptsUse) || 0,
        delivery: 'express'
      };
      if (co.mode === 'buynow') body.items = co.items.map(i => ({ productId: i.productId, spec: i.spec, qty: i.qty, expiringBatchId: i.expiringBatchId }));
      if (co.mode === 'bundle' && co.bundleReq && co.bundleReq.length) body.bundles = co.bundleReq;
      const { order } = await api('/api/orders', { method: 'POST', body });
      if (order.paymentMethod === 'monthly') {
        try { const me = await api('/api/auth/me'); state.user = me.user; } catch {}
      }
      await refreshCartCount();
      sessionStorage.removeItem('hy_buynow');
      location.hash = '#/order/' + order.id;
      if (order.paymentMethod === 'monthly') {
        setTimeout(() => toast(`月结订单已提交，账期 ${co.creditDays} 天`), 400);
      } else if (order.paymentMethod === 'offline') {
        setTimeout(() => toast(order.offlineType === 'cod' ? '货到付款订单已提交，等待发货' : '订单已提交，转账后请在订单页点「我已转账」'), 400);
      } else {
        setTimeout(() => showPay(order.id, co.payChannel), 450);
      }
    } catch (e) { release(); toast(e.message); }
  };
}

/* ---------------- 订单 ---------------- */
async function renderOrders(status = 'all') {
  if (!state.user) return `<div class="empty card"><span class="ico">📋</span>登录后查看订单<div style="margin-top:18px"><button class="btn btn-primary" onclick="openLogin()">去登录</button></div></div>`;
  const { list } = await api('/api/orders?status=' + status);
  const tabs = [['all', '全部'], ['pending', '待付款'], ['paid', '待发货'], ['shipped', '待收货'], ['completed', '已完成']];
  return `
  <div class="section-head" style="margin-top:18px"><h2>我的订单</h2></div>
  <div class="tabs" style="margin-bottom:18px">${tabs.map(([k, t]) => `<div class="tab${status === k ? ' on' : ''}"><a href="#/orders${k === 'all' ? '' : '?status=' + k}">${t}</a></div>`).join('')}</div>
  ${list.length ? list.map(orderCard).join('') : `<div class="empty card"><span class="ico">📭</span>暂无相关订单</div>`}`;
}

function orderCard(o) {
  return `<div class="order-card">
    <div class="order-top"><span>订单号 ${o.orderNo}</span><span>${new Date(o.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
      <span class="status status-${o.status}">${orderStatusText(o)}</span></div>
    <div class="order-body">
      <div class="order-goods">${o.items.map(i => `<div class="ogood"><img src="${i.img}" alt="${esc(i.name)}"><div><b style="font-size:13.5px">${esc(i.name)}</b><br><small>${esc(i.spec)} × ${i.qty}</small></div></div>`).join('')}</div>
      <div class="order-amount"><small class="muted">${o.paymentMethod === 'monthly' ? '月结金额' : '实付'}</small><br><b>${money(o.pay)}</b><br><small class="muted">含运费 ${money(o.freight)}</small></div>
    </div>
    ${o.sla ? `<div class="sla-line${(o.sla.state === 'late' || o.sla.state === 'late_done') ? ' late' : ''}">🚚 ${esc(o.sla.shortText)}${o.sla.state === 'late' ? ' · 已超承诺，请联系客服申请时效赔付' : ''}</div>` : ''}
    <div class="order-actions">
      <button class="btn btn-sm btn-ghost" onclick="location.hash='#/order/${o.id}'">订单详情</button>
      ${o.status === 'pending' ? `<button class="btn btn-sm btn-ghost" onclick="cancelOrder(${o.id})">取消订单</button>${o.paymentMethod === 'offline' ? `<button class="btn btn-sm btn-primary" onclick="location.hash='#/order/${o.id}'">查看收款信息</button>` : `<button class="btn btn-sm btn-primary" onclick="payOrder(${o.id})">立即付款</button>`}` : ''}
      ${o.status === 'shipped' ? `<button class="btn btn-sm btn-primary" onclick="confirmOrder(${o.id})">确认收货</button>` : ''}
      ${o.status !== 'cancelled' ? `<button class="btn btn-sm btn-ghost" onclick="rebuyOrder(${o.id})">再来一单</button>` : ''}
    </div>
  </div>`;
}
window.rebuyOrder = async id => {
  try {
    const r = await api('/api/me/reorder', { method: 'POST', body: { orderId: id } });
    await refreshCartCount();
    toast(r.skipped.length ? `已加入 ${r.added.length} 项，缺货跳过：${r.skipped.join('、')}` : `已把 ${r.added.length} 项加入购物车`);
    location.hash = '#/cart';
  } catch (e) { toast(e.message); }
};

window.payOrder = id => showPay(id);
window.claimPaid = async id => {
  if (!confirm('确认已按页面账户完成转账？财务核对到账后安排发货。')) return;
  try { await api('/api/orders/' + id + '/claim-paid', { method: 'POST' }); toast('已通知财务核对到账'); render(); }
  catch (e) { toast(e.message); }
};
window.cancelOrder = async id => { if (!confirm('确定取消该订单？')) return; await api('/api/orders/' + id + '/cancel', { method: 'POST' }); toast('订单已取消'); render(); };
window.confirmOrder = async id => { await api('/api/orders/' + id + '/confirm', { method: 'POST' }); toast('已确认收货'); render(); };

async function showPay(id, presetChannel) {
  let order = null, channels = {};
  try { order = (await api('/api/orders/' + id)).order; } catch { }
  try { channels = (await api('/api/me/wallet')).channels || {}; } catch { }
  const ch = presetChannel || (order && order.payChannel) || 'wechat';
  const amount = order ? order.pay : 0;
  const ready = k => Boolean(channels[k] && channels[k].ready);
  const btn = (k, label, ico) => `<button class="btn btn-ghost" onclick="doPay(${id},'${k}')">${ico} ${label}</button>`;
  const opts = [
    ready('wechat') ? btn('wechat', '微信支付', '💚') : '',
    ready('alipay') ? btn('alipay', '支付宝', '💙') : '',
    ready('mock') ? btn('mock', '在线支付（模拟）', '💳') : ''
  ].filter(Boolean).join('');
  openModal(`<h3>收银台</h3>
    <p class="muted">订单 ${order ? esc(order.orderNo) : id} · 应付 <b style="color:#c0392b">${money(amount)}</b></p>
    ${opts ? `<div style="display:grid;gap:10px">${opts}</div>
    <p class="muted" style="font-size:12px;margin-top:12px">默认选中：${ch === 'wechat' ? '微信支付' : ch === 'alipay' ? '支付宝' : '在线支付（模拟）'}。${ready('mock') ? '演示环境不产生真实扣款。' : ''}</p>`
      : `<div class="empty" style="padding:20px 0">在线支付正在开通中<br><small class="muted">请返回订单页选择「线下转账」或「货到付款」，或联系业务员协助下单</small></div>`}`);
}
window.showPay = showPay;

window.doPay = async (id, channel = 'mock') => {
  try {
    await api('/api/orders/' + id + '/pay', { method: 'POST', body: { channel } });
    closeModal();
    toast((channel === 'wechat' ? '微信支付' : channel === 'alipay' ? '支付宝' : '支付') + '成功');
    refreshCartCount();
    location.hash = '#/order/' + id;
    render();
  } catch (e) { toast(e.message); }
};

async function renderOrderDetail(id) {
  if (!state.user) return `<div class="empty card"><span class="ico">🔒</span>请先登录</div>`;
  const { order: o } = await api('/api/orders/' + id);
  const a = o.address || {};
  const w = o.paymentMethod === 'offline' ? await api('/api/me/wallet').catch(() => null) : null;
  const op = (w && w.wallet && w.wallet.offlinePay) || {};
  const offlineTodo = o.paymentMethod === 'offline' && o.paymentStatus !== 'paid' && o.status !== 'cancelled';
  return `
  <div class="crumbs"><a href="#/orders">我的订单</a> / 订单详情</div>
  <div class="panel" id="trackPanel" data-oid="${o.id}" style="display:none"></div>
  <div class="panel">
    <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
      <h3 style="margin:0">${orderStatusText(o)}</h3>
      <span class="muted" style="font-size:12.5px">订单号 ${o.orderNo} · 下单时间 ${new Date(o.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
      <div style="margin-left:auto;display:flex;gap:10px">
        ${o.status === 'pending' ? `<button class="btn btn-sm btn-ghost" onclick="cancelOrder(${o.id})">取消订单</button>${o.paymentMethod === 'offline' ? '' : `<button class="btn btn-sm btn-primary" onclick="showPay(${o.id})">去支付</button>`}` : ''}
        ${o.status === 'shipped' ? `<button class="btn btn-sm btn-primary" onclick="confirmOrder(${o.id})">确认收货</button>` : ''}
        ${o.status !== 'cancelled' ? `<button class="btn btn-sm btn-ghost" onclick="rebuyOrder(${o.id})">再来一单</button>` : ''}
      </div>
    </div>
    ${o.status === 'pending' && o.paymentMethod !== 'offline' ? `<p style="margin-top:14px;color:#c0392b;font-size:13px">请在 24 小时内完成支付，超时订单将自动取消并释放库存。</p>` : ''}
    ${o.paymentMethod === 'monthly' ? `<p class="credit-note">本单为月结订单 · ${o.paymentStatus === 'settled' ? '已完成回款' : `应结日期 ${o.settlementDueAt ? new Date(o.settlementDueAt).toLocaleDateString('zh-CN') : '-'}`}</p>` : ''}
  </div>
  ${o.presale ? `<div class="panel" style="margin-top:18px;border:1px solid #f0dcae">
    <h3>预订商品待配货</h3>
    <p class="muted" style="font-size:13px;line-height:1.9">本单含缺货预订商品，到货后系统自动配货并转待发货，无需重复下单。可联系业务员了解到货时间。</p>
  </div>` : ''}
  ${o.sla ? `<div class="panel" style="margin-top:18px">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <h3 style="margin:0">配送时效</h3>
      <span class="sla-badge${o.sla.state === 'late' ? ' late' : (o.sla.state === 'done' || o.sla.state === 'late_done') ? ' done' : ''}">${esc(o.sla.zoneName)}${o.sla.sameDay ? ' · 当日达' : ''}</span>
      ${o.sla.state === 'late' ? '<span class="sla-badge late">已超承诺</span>' : ''}
      ${o.sla.state === 'late_done' ? '<span class="sla-badge late">超时送达</span>' : ''}
    </div>
    <div class="sla-box" style="margin-top:12px">
      <div><div class="k">承诺发货</div><div class="v${o.sla.lateShip ? ' late' : ''}">${fmtSlaTs(o.sla.shipAt)}${o.sla.lateShip ? '（已超时）' : ''}</div></div>
      <div><div class="k">承诺送达</div><div class="v${o.sla.lateDeliver ? ' late' : ''}">${fmtSlaTs(o.sla.deliverAt)}${o.sla.lateDeliver ? '（已超时）' : ''}</div></div>
      <div><div class="k">实际发货</div><div class="v">${fmtSlaTs(o.sla.shippedAt)}</div></div>
      <div><div class="k">实际签收</div><div class="v">${fmtSlaTs(o.sla.deliveredAt)}</div></div>
    </div>
    <p class="muted" style="font-size:12px;margin-top:10px">${esc(o.sla.shortText)}。送达超承诺时，系统按应付金额的 3%（最低 5 元、最高 50 元）自动赔付到货款金余额。</p>
    ${o.slaShipReason ? `<p class="muted" style="font-size:12px;margin-top:6px">发货延迟原因：${esc(o.slaShipReason)}</p>` : ''}
  </div>` : ''}
  ${offlineTodo ? `<div class="panel" style="margin-top:18px;border:1px solid #d6e8de">
    <h3>${o.offlineType === 'cod' ? '货到付款' : '线下转账'} · 应付 ${money(o.pay)}</h3>
    ${o.offlineType === 'cod' ? `<p style="font-size:13.5px;line-height:1.9">本单为货到付款，司机送达时现场收款并开具收据；无需提前转账，收到货后付款即可。</p>`
      : `<div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start">
        <div style="flex:1;min-width:260px;font-size:13.5px;line-height:2">
          <div>收款户名：<b>${esc(op.accountName || '—')}</b></div>
          <div>开户银行：<b>${esc(op.bank || '—')}</b></div>
          <div>银行账号：<b>${esc(op.account || '（未配置，请联系客服）')}</b></div>
          <div>转账金额：<b style="color:#c0392b">${money(o.pay)}</b>（请在附言填订单号 ${esc(o.orderNo)}）</div>
          ${op.note ? `<p class="muted" style="font-size:12.5px;margin-top:6px">${esc(op.note)}</p>` : ''}
        </div>
        ${op.qrImg ? `<div style="text-align:center"><img src="${op.qrImg}" style="width:150px;height:150px;object-fit:contain;border:1px solid #eee;border-radius:10px"><div class="muted" style="font-size:12px;margin-top:4px">扫码转账</div></div>` : ''}
      </div>`}
    <div style="margin-top:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      ${o.paymentStatus === 'claimed'
        ? `<span class="badge b-gold">已标记转账 · 等待财务确认</span>`
        : (o.offlineType === 'cod' ? `<span class="badge b-gold">待发货 · 签收时收款</span>`
          : `<button class="btn btn-primary" onclick="claimPaid(${o.id})">我已转账</button><span class="muted" style="font-size:12px">点此通知财务核对到账</span>`)}
    </div>
  </div>` : ''}
  <div class="panel" style="margin-top:18px">
    <h3>商品信息</h3>
    ${o.items.map(i => `<div class="ogood" style="width:100%;justify-content:space-between;margin-bottom:14px">
      <div style="display:flex;gap:12px"><img src="${i.img}"><div><b>${esc(i.name)}</b><br><small class="muted">${esc(i.spec)}</small></div></div>
      <div><span class="muted">${money(i.price)} × ${i.qty}</span> <span class="price" style="margin-left:14px">${money(i.price * i.qty)}</span></div>
    </div>`).join('')}
  </div>
  <div class="panel" style="margin-top:18px">
    <h3>收货信息</h3>
    <p><b>${esc(a.name || '')}</b> ${esc(a.phone || '')}</p>
    <p class="muted">${esc(a.region || '')} ${esc(a.detail || '')}</p>
    ${o.remark ? `<p class="muted">备注：${esc(o.remark)}</p>` : ''}
    ${o.express ? `<p class="muted">物流：${esc(o.express.company)} ${esc(o.express.no)}</p>` : ''}
  </div>
  <div class="checkout-grid" style="margin-top:18px">
    <div class="panel"><h3>订单进度</h3><div class="timeline">
      ${o.timeline.slice().reverse().map(t => `<div class="tl-item"><b>${esc(t.text)}</b><small>${new Date(t.time).toLocaleString('zh-CN', { hour12: false })}</small></div>`).join('')}
    </div></div>
    <div class="panel"><h3>费用明细</h3>
      <div class="order-line"><span>商品合计</span><span>${money(o.total)}</span></div>
      <div class="order-line"><span>运费</span><span>${money(o.freight)}</span></div>
      <div class="order-line"><span>优惠</span><span>-${money(o.discount)}</span></div>
      <div class="order-line"><span>支付方式</span><span>${o.paymentMethod === 'monthly' ? '月结' : (o.payChannelText || '在线支付')}</span></div>
      <div class="order-line total"><span>${o.paymentMethod === 'monthly' ? '月结金额' : '实付款'}</span><b>${money(o.pay)}</b></div>
      ${o.paymentMethod === 'monthly' ? `<div class="order-line"><span>回款状态</span><span>${o.paymentStatus === 'settled' ? '已结算' : '未结算'}</span></div>` : ''}
      ${o.paymentMethod === 'offline' ? `<div class="order-line"><span>收款状态</span><span>${o.paymentStatus === 'paid' ? `已收款${o.offlinePaidAmount ? ' ' + money(o.offlinePaidAmount) : ''}` : (o.paymentStatus === 'claimed' ? '客户已转账，待确认' : '未收款')}</span></div>` : ''}
    </div>
  </div>`;
}

/* ---------------- 个人中心 ---------------- */
const MINE_TABS = [['overview', '概览'], ['statement', '对账单'], ['wallet', '我的钱包'], ['bind', '账号与支付'], ['address', '收货地址'], ['coupon', '我的优惠券'], ['message', '消息通知'], ['frequent', '常购复购'], ['service', '售后与发票'], ['qual', '首营资质']];
const FUND_TYPE_TEXT = { rebate: '满额返利', use: '下单抵扣', refund: '退款退回', adjust: '后台调整', recharge: '充值' };
const POINTS_TYPE_TEXT = { earn: '消费获得', use: '抵现使用', refund: '退回' };

function mineHead(stats) {
  const u = state.user || {};
  const bars = [];
  if (u.priceLocked || u.canOrder === false) {
    bars.push(`<div class="wall-bar">🔒 <div><b>首营资质${u.qualStatus === 'rejected' ? '未通过' : (u.qualAllExpired ? '证照已过期' : '审核中')}</b>：现在只能浏览商品，<b>价格与下单需审核通过后开放</b>。<a href="#/mine?tab=qual">去查看 / 提交资质</a></div></div>`);
  }
  if (u.creditOverdue && u.creditOverdue.count) {
    bars.push(`<div class="wall-bar">⚠️ <div><b>月结逾期 ${u.creditOverdue.maxDays} 天</b>：${u.creditOverdue.count} 笔共 ${money(u.creditOverdue.amount)} 未结清，结清前不能下单。<a href="#/mine?tab=statement">查看对账单</a></div></div>`);
  }
  return `${bars.join('')}
  <div class="mine-head">
    <div class="avatar">${esc(state.user.name.slice(0, 1))}</div>
    <div><h2>${esc(state.user.name)}</h2><p>${esc(state.user.phone)} · ${esc(state.user.tierName || '普通客户')}${Number(state.user.tierDiscount || 1) < 1 ? ` · ${(Number(state.user.tierDiscount) * 10).toFixed(1)} 折` : ''}</p></div>
    <div class="mine-stats">
      <div><b>${money(stats.fund)}</b><small>货款金余额</small></div>
      <div><b>${stats.points}</b><small>可用积分</small></div>
      <div><b>${stats.coupons}</b><small>可用优惠券</small></div>
      <div><b>${money(stats.amount)}</b><small>累计消费</small></div>
    </div>
  </div>
  <div class="tabs" style="margin:18px 0 20px">${MINE_TABS.map(([k, t]) => `<div class="tab${stats.tab === k ? ' on' : ''}"><a href="#/mine?tab=${k}">${t}</a></div>`).join('')}</div>`;
}

function walletTabBody(w) {
  const funds = w.funds || [], pts = w.pointsLogs || [], rcs = w.recharges || [];
  const max = w.recharge ? w.recharge.max : 50000;
  const ch = w.channels || {};
  return `
  <div class="mine-grid" style="grid-template-columns:repeat(3,1fr)">
    <div class="mine-tile" style="cursor:default"><div class="ico">💰</div><div><b>${money(w.wallet.fund)}</b><small>货款金余额 · 下单可直接抵扣</small></div></div>
    <div class="mine-tile" style="cursor:default"><div class="ico">⭐</div><div><b>${w.wallet.points}</b><small>积分 · 100 分抵 1 元</small></div></div>
    <div class="mine-tile" style="cursor:default"><div class="ico">🎟️</div><div><b>${w.wallet.coupons} 张</b><small>可用优惠券</small></div></div>
  </div>
  <div class="panel" style="margin-top:18px">
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
      <h3 style="margin:0">货款金充值</h3>
      <span class="muted" style="font-size:12.5px">单笔 1–${max} 元；充值可用于下单抵扣，取消订单会原路退回余额</span>
      <button class="btn btn-primary btn-sm" style="margin-left:auto" onclick="openRecharge()" ${w.recharge && w.recharge.enabled === false ? 'disabled' : ''}>${w.recharge && w.recharge.enabled === false ? '充值待开通' : '充值'}</button>
    </div>
    <p class="muted" style="font-size:12px;margin-top:10px">当前支付通道：微信${ch.wechat && ch.wechat.ready ? '（已开通）' : '（未开通）'} · 支付宝${ch.alipay && ch.alipay.ready ? '（已开通）' : '（未开通）'}${ch.mock && ch.mock.ready ? ' · 模拟通道（演示）' : ''}</p>
  </div>

  <div class="section-head" style="margin-top:28px"><h2>货款金流水</h2><span class="muted" style="font-size:12.5px">最近 ${funds.length} 笔</span></div>
  <div class="panel">
    ${funds.length ? funds.map(f => `<div class="order-line" style="align-items:flex-start;padding:10px 0;border-bottom:1px dashed #eef0ee">
      <span style="flex:1"><b style="font-size:13.5px">${esc(FUND_TYPE_TEXT[f.type] || f.type)}</b><br><small class="muted">${esc(f.note || '')} · ${new Date(f.time).toLocaleString('zh-CN', { hour12: false })}</small></span>
      <span style="text-align:right"><b style="color:${Number(f.amount) >= 0 ? '#1f7a4d' : '#c0392b'}">${Number(f.amount) >= 0 ? '+' : '-'}${money(Math.abs(Number(f.amount)))}</b><br><small class="muted">余额 ${money(f.balance)}</small></span>
    </div>`).join('') : '<div class="empty" style="padding:24px 0">暂无货款金流水</div>'}
  </div>

  <div class="section-head" style="margin-top:28px"><h2>积分流水</h2><span class="muted" style="font-size:12.5px">最近 ${pts.length} 笔</span></div>
  <div class="panel">
    ${pts.length ? pts.map(f => `<div class="order-line" style="align-items:flex-start;padding:10px 0;border-bottom:1px dashed #eef0ee">
      <span style="flex:1"><b style="font-size:13.5px">${esc(POINTS_TYPE_TEXT[f.type] || f.type)}</b><br><small class="muted">${esc(f.note || '')} · ${new Date(f.time).toLocaleString('zh-CN', { hour12: false })}</small></span>
      <span style="text-align:right"><b style="color:${Number(f.amount) >= 0 ? '#1f7a4d' : '#c0392b'}">${Number(f.amount) >= 0 ? '+' : ''}${Number(f.amount)} 分</b><br><small class="muted">余额 ${f.balance} 分</small></span>
    </div>`).join('') : `<div class="empty" style="padding:24px 0">暂无积分流水${w.wallet.points > 0 ? '（现有积分为历史累计，逐笔流水自本版上线起记录）' : ''}</div>`}
  </div>

  ${rcs.length ? `<div class="section-head" style="margin-top:28px"><h2>充值记录</h2></div>
  <div class="panel">${rcs.map(r => `<div class="order-line"><span>${esc(r.channelText)} · ${new Date(r.time).toLocaleString('zh-CN', { hour12: false })}${r.mock ? '（模拟）' : ''}</span><b>${money(r.amount)}</b></div>`).join('')}</div>` : ''}`;
}

function bindTabBody(bind) {
  const b = bind.bindings || {};
  const ch = bind.channels || {};
  const card = (type, title, ico) => {
    const cur = b[type];
    return `<div class="panel" style="margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:14px">
        <div style="font-size:26px">${ico}</div>
        <div style="flex:1">
          <b>${title}</b><br>
          <small class="muted">${cur ? `已绑定 ${esc(cur.nickname || '')}${cur.mode === 'mock' ? ' · 模拟绑定' : ''} · ${new Date(cur.boundAt).toLocaleDateString('zh-CN')}` : '未绑定'}</small>
        </div>
        ${cur ? `<button class="btn btn-sm btn-ghost" onclick="unbindAccount('${type}')">解绑</button>` : `<button class="btn btn-sm btn-primary" onclick="bindAccount('${type}')">立即绑定</button>`}
      </div>
      <p class="muted" style="font-size:12px;margin-top:10px">${ch[type] && ch[type].ready ? `已配置 ${title} 开放平台参数，点击绑定会跳转官方授权页` : `平台暂未接入 ${title} 开放平台，点击绑定走演示授权（不会获取真实账号信息）`}</p>
    </div>`;
  };
  return `
  <div class="section-head" style="margin-top:6px"><h2>第三方账号绑定</h2><span class="muted" style="font-size:12.5px">绑定后可用对应账号快捷登录</span></div>
  ${card('wechat', '微信', '💚')}
  ${card('alipay', '支付宝', '💙')}
  <div class="section-head" style="margin-top:24px"><h2>默认支付方式</h2><span class="muted" style="font-size:12.5px">结算时默认选中</span></div>
  <div class="panel">
    <div class="pay-choices">
      ${[['wechat', '微信支付', '已开通'], ['alipay', '支付宝', '已开通'], ['mock', '在线支付（模拟）', '演示用，不产生真实扣款']]
        .filter(([k]) => ch[k] && ch[k].ready)
        .map(([k, t, s]) => `<label class="pay-choice${(bind.payPref || 'wechat') === k ? ' on' : ''}" onclick="setPayPref('${k}')"><span class="dot"></span><div><b>${t}</b><small>${s}</small></div></label>`).join('')
        || '<p class="muted" style="font-size:12.5px;margin:4px 0">在线支付正在开通中，暂无可选通道；结算时请用线下转账或货到付款。</p>'}
    </div>
    <p class="muted" style="font-size:12px;margin-top:12px">真实支付需在后台「店铺设置 → 支付与登录」填写微信/支付宝 AppID 与密钥，并由服务商开通商户号与回调域名；未开通前所有在线支付均为模拟，不会产生真实扣款。</p>
  </div>`;
}

async function renderMine(query = {}) {
  if (!state.user) return `<div class="empty card"><span class="ico">👤</span>登录后进入个人中心<div style="margin-top:18px"><button class="btn btn-primary" onclick="openLogin()">登录 / 注册</button></div></div>`;
  const tab = MINE_TABS.some(t => t[0] === query.tab) ? query.tab : 'overview';
  const [addrRes, orderRes, couponRes, walletRes, bindRes] = await Promise.all([
    api('/api/addresses'), api('/api/orders'), api('/api/coupons/mine'),
    api('/api/me/wallet').catch(() => null), api('/api/me/bindings').catch(() => null)
  ]);
  const orders = orderRes.list;
  const stats = {
    tab,
    fund: walletRes ? walletRes.wallet.fund : Number(state.user.fund || 0),
    points: walletRes ? walletRes.wallet.points : Number(state.user.points || 0),
    coupons: couponRes.list.filter(c => c.status === 'unused' && couponActive(c)).length,
    amount: orders.filter(o => o.status !== 'cancelled').reduce((s, o) => s + o.pay, 0),
    total: orders.length,
    pending: orders.filter(o => o.status === 'pending').length,
    shipped: orders.filter(o => o.status === 'shipped').length
  };
  let body = '';
  const extra = {};
  if (tab === 'message') extra.msg = await api('/api/me/messages').catch(() => null);
  if (tab === 'frequent') { extra.freq = await api('/api/me/frequent').catch(() => null); extra.replenish = await api('/api/me/replenish').catch(() => null); }
  if (tab === 'service') {
    extra.ret = await api('/api/returns/mine').catch(() => null);
    extra.inv = await api('/api/me/invoices').catch(() => null);
  }
  if (tab === 'qual') extra.qual = await api('/api/me/qualifications').catch(() => null);
  if (tab === 'statement') extra.st = await api('/api/me/statements' + (query.month ? '?month=' + encodeURIComponent(query.month) : '')).catch(e => ({ error: e.message }));
  if (tab === 'overview') extra.credit = await api('/api/me/credit').catch(() => null);
  if (tab === 'wallet') body = walletRes ? walletTabBody(walletRes) : '<div class="empty card">钱包信息加载失败</div>';
  else if (tab === 'bind') body = bindRes ? bindTabBody({ ...bindRes, payPref: (walletRes && walletRes.wallet.payPref) || state.user.payPref }) : '<div class="empty card">加载失败</div>';
  else if (tab === 'address') body = `
    <div class="section-head" style="margin-top:6px"><h2>收货地址</h2><span class="more" style="cursor:pointer" onclick="openAddress()">＋ 新增地址</span></div>
    <div class="addr-manage">
      ${addrRes.list.map(a => `<div class="addr${a.isDefault ? ' on' : ''}">
        ${a.isDefault ? '<span class="def">默认</span>' : ''}
        <b>${esc(a.name)}</b><span class="phone">${esc(a.phone)}</span>
        <p>${esc(a.region)} ${esc(a.detail)}</p>
        <div style="margin-top:10px;display:flex;gap:12px"><a class="muted" style="font-size:12px" href="javascript:;" onclick="delAddress('${a.id}')">删除</a></div>
      </div>`).join('') || '<div class="muted" style="font-size:13px">还没有收货地址，点击右上角新增</div>'}
    </div>`;
  else if (tab === 'coupon') body = `
    <div class="section-head" style="margin-top:6px"><h2>我的优惠券</h2><a class="more" href="#/coupons">去领券 ›</a></div>
    <div class="grid-products" style="grid-template-columns:repeat(3,1fr)">
      ${couponRes.list.map(c => `<div class="coupon${c.status !== 'unused' ? ' used' : ''}">
        <div class="left"><small>立减</small><b>¥${c.amount}</b><small>满 ${c.min} 可用</small></div>
        <div class="right"><div><h4>${esc(c.name)}</h4><p>有效期至 ${new Date(c.end).toLocaleDateString('zh-CN')}</p></div><span class="tag ${c.status === 'unused' && couponActive(c) ? 'tag-green' : ''}">${c.status === 'used' ? '已使用' : (couponActive(c) ? '可使用' : '已过期')}</span></div>
      </div>`).join('') || '<div class="muted">还没有优惠券</div>'}
    </div>`;
  else if (tab === 'message') body = messageTabBody(extra.msg);
  else if (tab === 'frequent') body = frequentTabBody(extra.freq, orders, extra.replenish);
  else if (tab === 'service') body = serviceTabBody(extra.ret, extra.inv, orders);
  else if (tab === 'statement') body = statementTabBody(extra.st, stats);
  else if (tab === 'qual') body = qualTabBody(extra.qual);
  else body = `
    <div class="mine-grid">
      ${[['#/orders?status=pending', '⏳', '待付款', stats.pending + ' 笔待处理'],
         ['#/orders?status=shipped', '🚚', '待收货', stats.shipped + ' 笔在途'],
         ['#/mine?tab=wallet', '💰', '我的钱包', `货款金 ${money(stats.fund)} · 积分 ${stats.points}`],
         ['#/mine?tab=bind', '🔗', '账号与支付', (state.user.bindings && state.user.bindings.wechat ? '微信已绑' : '微信未绑') + ' · ' + (state.user.bindings && state.user.bindings.alipay ? '支付宝已绑' : '支付宝未绑')],
         ['#/mine?tab=coupon', '🎟️', '我的优惠券', stats.coupons + ' 张可用'],
         ['#/mine?tab=frequent', '🔁', '常购清单', '勾选补货 · 一次下单'],
         ['#/mine?tab=message', '🔔', '消息通知', '到货提醒 / 审核结果 / 发货通知'],
         ['#/mine?tab=service', '🧾', '售后与发票', '申请退货 · 申请开票'],
         ['#/mine?tab=qual', '📑', '首营资质', '药品经营许可证 / 营业执照'],
         ['#/qual', '🪪', '供货方资质', '查看我司证照与授权文件'],
         ['#/tickets', '💬', '客服工单', '问批号库存 · 售后处理进度'],
         ['#/invite', '🎁', '推荐有礼', '邀请同行开户 · 双方得积分'],
         ['#/demands', '🔎', '求购登记', '搜不到的药，到货通知你'],
         ['#/flash', '⏱️', '限时秒杀', '到点结束 · 售完即止'],
         ['#/orders', '📋', '全部订单', '查看历史购物记录']]
        .map(([href, ico, title, sub]) => `<a class="mine-tile" href="${href}"><div class="ico">${ico}</div><div><b>${title}</b><small>${sub}</small></div></a>`).join('')}
    </div>
    <div class="panel" style="margin-top:20px">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <h3 style="margin:0">账户概览</h3>
        <span class="muted" style="font-size:12.5px">共 ${stats.total} 笔订单 · 累计消费 ${money(stats.amount)}</span>
        <a class="more" style="margin-left:auto" href="#/mine?tab=wallet">钱包明细 ›</a>
      </div>
    </div>
    ${creditPanel(extra.credit)}`;
  return mineHead(stats) + body + `<div style="text-align:center;margin:34px 0"><button class="btn btn-ghost btn-sm" onclick="signOut()">退出登录</button></div>`;
}

window.openRecharge = () => {
  openModal(`<h3>货款金充值</h3>
    <p class="muted">充值金额进入账户余额，下单时可直接抵扣货款，取消订单原路退回。</p>
    <div class="field"><label>充值金额（元）</label><input id="rcAmount" type="number" min="1" step="0.01" placeholder="如 1000"></div>
    <div class="field"><label>支付方式</label>
      <div class="pay-choices" id="rcChannels">
        <label class="pay-choice on" data-ch="wechat"><span class="dot"></span><div><b>微信支付</b><small>扫描/跳转（未开通时走模拟）</small></div></label>
        <label class="pay-choice" data-ch="alipay"><span class="dot"></span><div><b>支付宝</b><small>跳转授权（未开通时走模拟）</small></div></label>
        <label class="pay-choice" data-ch="transfer"><span class="dot"></span><div><b>对公转账</b><small>财务确认后入账</small></div></label>
      </div>
    </div>
    <button class="btn btn-primary" id="rcSubmit">确认充值</button>`);
  let ch = 'wechat';
  document.querySelectorAll('#rcChannels .pay-choice').forEach(el => el.onclick = () => {
    ch = el.dataset.ch;
    document.querySelectorAll('#rcChannels .pay-choice').forEach(x => x.classList.toggle('on', x === el));
  });
  $('#rcSubmit').onclick = async () => {
    const amount = Number($('#rcAmount').value || 0);
    if (!(amount >= 1)) return toast('请输入充值金额');
    try {
      const r = await api('/api/me/wallet/recharge', { method: 'POST', body: { amount, channel: ch } });
      closeModal();
      toast(`充值成功，余额 ${money(r.wallet.fund)}`);
      try { const me = await api('/api/auth/me'); state.user = me.user; } catch {}
      render();
    } catch (e) { toast(e.message); }
  };
};

window.bindAccount = async type => {
  try {
    const r = await api('/api/me/bindings/' + type, { method: 'POST', body: {} });
    if (r.needOAuth && r.authUrl) { location.href = r.authUrl; return; }
    toast(r.message || '绑定成功');
    try { const me = await api('/api/auth/me'); state.user = me.user; } catch {}
    render();
  } catch (e) { toast(e.message); }
};
window.unbindAccount = async type => {
  if (!confirm('解绑后该账号将不能用于快捷登录，确定解绑？')) return;
  try {
    await api('/api/me/bindings/' + type, { method: 'DELETE' });
    toast('已解绑');
    try { const me = await api('/api/auth/me'); state.user = me.user; } catch {}
    render();
  } catch (e) { toast(e.message); }
};
window.setPayPref = async ch => {
  try { await api('/api/me/pay-pref', { method: 'PUT', body: { channel: ch } }); state.user.payPref = ch; toast('默认支付方式已更新'); render(); }
  catch (e) { toast(e.message); }
};

window.delAddress = async id => { if (!confirm('删除该地址？')) return; await api('/api/addresses/' + id, { method: 'DELETE' }); toast('已删除'); render(); };

function openAddress() {
  if (!state.user) { openLogin(); return; }
  openModal(`<h3>新增收货地址</h3>
    <div class="field"><label>收货人</label><input id="aName" placeholder="姓名"></div>
    <div class="field"><label>手机号</label><input id="aPhone" placeholder="11 位手机号"></div>
    <div class="field"><label>所在地区</label><input id="aRegion" placeholder="如 广东省 湛江市 赤坎区"></div>
    <div class="field"><label>详细地址</label><textarea id="aDetail" placeholder="街道、门牌号、楼层"></textarea></div>
    <div class="field"><label><input type="checkbox" id="aDefault" style="width:auto;height:auto;margin-right:6px">设为默认地址</label></div>
    <button class="btn btn-primary" id="aSave">保存地址</button>`);
  $('#aSave').onclick = async () => {
    try {
      await api('/api/addresses', { method: 'POST', body: { name: $('#aName').value.trim(), phone: $('#aPhone').value.trim(), region: $('#aRegion').value.trim(), detail: $('#aDetail').value.trim(), isDefault: $('#aDefault').checked } });
      closeModal(); toast('地址已保存'); render();
    } catch (e) { toast(e.message); }
  };
}
window.openAddress = openAddress;

/* ---------------- 领券中心 ---------------- */
async function renderCoupons() {
  const { list } = await api('/api/coupons');
  return `
  <div class="section-head" style="margin-top:18px"><h2>领券中心<span class="sub">自营补贴，领取后下单立减</span></h2></div>
  <div class="grid-products grid-wide">
    ${list.map(c => `<div class="coupon">
      <div class="left"><small>立减</small><b>¥${c.amount}</b><small>满 ${c.min} 可用</small></div>
      <div class="right"><div><h4>${esc(c.name)}</h4><p>有效期至 ${new Date(c.end).toLocaleDateString('zh-CN')} · 剩余 ${Math.max(0, c.total - c.used)} 张</p></div>
        <button class="btn btn-sm ${c.owned || !couponActive(c) ? 'btn-ghost' : 'btn-gold'}" onclick="claimCoupon('${c.id}',${c.owned || !couponActive(c)})">${c.owned ? '已领取' : (couponActive(c) ? '立即领取' : '已过期')}</button>
      </div>
    </div>`).join('')}
  </div>`;
}

window.claimCoupon = async (id, owned) => {
  if (owned) return;
  if (needLogin()) return;
  try { await api('/api/coupons/' + id + '/claim', { method: 'POST' }); toast('领取成功，去使用吧'); render(); }
  catch (e) { toast(e.message); }
};

/* ---------------- 组合套餐 ---------------- */
async function renderBundles() {
  const { list } = await api('/api/bundles');
  if (!list.length) return `<div class="empty card" style="margin-top:18px"><span class="ico">🎁</span>暂无在售套餐</div>`;
  return `
  <div class="section-head" style="margin-top:18px"><h2>组合套餐<span class="sub">常用搭配一次配齐，比单买更划算</span></h2></div>
  <div class="grid-products grid-wide">
    ${list.map(b => `<div class="card" style="padding:18px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
        <div><h3 style="margin:0 0 6px">${esc(b.name)}</h3><p class="muted" style="font-size:12.5px;margin:0">${esc(b.desc || '')}</p></div>
        <span class="tag" style="background:#fdf3e0;color:#b8924a">省 ${b.rate}%</span>
      </div>
      <div style="margin:12px 0;border-top:1px dashed #e6e6e0;padding-top:10px">
        ${b.items.map(i => `<div style="display:flex;justify-content:space-between;font-size:13px;padding:3px 0"><span>${esc(i.name)} <small class="muted">${esc(i.spec)} ×${i.qty}</small></span><span class="muted">${i.price == null ? '—' : '¥' + i.price}</span></div>`).join('')}
      </div>
      <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:10px">
        ${b.price == null
          ? '<b class="price-locked-lg">🔒 资质通过后可见价</b>'
          : `<b class="price" style="font-size:24px">${money(b.price)}</b><s class="muted" style="font-size:13px">${money(b.origin)}</s>`}
        <span class="muted" style="font-size:12px;margin-left:auto">可售 ${b.stock} 套</span>
      </div>
      <button class="btn btn-primary" style="width:100%" ${b.price == null ? 'disabled' : (b.stock > 0 ? '' : 'disabled')} onclick="buyBundle('${b.id}')">${b.price == null ? '资质通过后可购买' : (b.stock > 0 ? '立即购买' : '暂时缺货')}</button>
    </div>`).join('')}
  </div>`;
}
window.buyBundle = id => {
  if (needLogin()) return;
  sessionStorage.setItem('hy_bundle', JSON.stringify([{ id, qty: 1 }]));
  location.hash = '#/checkout?mode=bundle';
};

/* ---------------- 临期特惠 ---------------- */
async function renderExpiring() {
  const { list, cfg } = await api('/api/expiring');
  const head = `<div class="section-head" style="margin-top:18px"><h2>临期特惠<span class="sub">剩余保质期 ${cfg.days} 天内，按 ${(cfg.discount * 10).toFixed(1)} 折清库，效期真实标注</span></h2></div>`;
  if (!list.length) return head + `<div class="empty card"><span class="ico">📦</span>当前没有临期批次</div>`;
  return head + `
  <div class="grid-products" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">
    ${list.map(x => `<div class="pcard" style="cursor:default">
      <div class="pic"><a href="#/product/${x.productId}"><img src="${imgSrc(x.img)}" alt="${esc(x.name)}"></a>
        <span class="badge" style="background:#c0392b">剩 ${x.days} 天</span>
      </div>
      <div class="body">
        <h3><a href="#/product/${x.productId}">${esc(x.name)}</a></h3>
        <div class="sub">${esc(x.spec)}</div>
        <div class="sub" style="font-size:12px">批号 ${esc(x.batchNo)} · ${String(x.expireDate).slice(0, 10)} 到期</div>
        <div class="tags"><span class="tag tag-green">临期特惠</span></div>
        <div class="foot">
          <div>${x.salePrice == null
            ? '<span class="price-locked">🔒 资质通过后可见价</span>'
            : `<span class="price"><small>¥</small>${Number(x.salePrice).toFixed(2)}</span><span class="market">${money(x.price)}</span>`}</div>
          <span class="sales">仅 ${x.stock} 件</span>
        </div>
        <button class="btn btn-primary" style="width:100%;margin-top:10px" ${x.salePrice == null ? 'disabled' : ''} onclick="buyExpiring('${x.productId}','${esc(x.spec)}','${x.batchId}')">${x.salePrice == null ? '资质通过后可购买' : '立即抢购'}</button>
      </div>
    </div>`).join('')}
  </div>
  <p class="muted" style="font-size:12px;margin-top:14px">临期商品按批次锁定发货，不与等级价、优惠券叠加，售出不退不换（质量问题除外）。</p>`;
}
window.buyExpiring = async (productId, spec, batchId) => {
  if (needLogin()) return;
  try {
    const { list } = await api('/api/expiring');
    const it = list.find(x => x.productId === productId && x.spec === spec && x.batchId === batchId);
    if (!it) return toast('该临期批次已售罄，请刷新看看');
    sessionStorage.setItem('hy_buynow', JSON.stringify([{
      productId: it.productId, name: it.name, spec: it.spec, price: it.salePrice,
      qty: 1, img: it.img, expiringBatchId: it.batchId
    }]));
    location.hash = '#/checkout?mode=buynow';
  } catch (e) { toast(e.message); }
};

/* ---------------- 资质证照 ---------------- */
async function renderQual() {
  let d = { list: [] };
  try { d = await api('/api/shop-docs'); } catch (e) { d = { list: [] }; }
  const s = (state.home && state.home.settings) || {};
  const co = s.companyInfo || {};
  const info = [
    ['企业名称', s.companyName || '广东华阳药业有限公司'],
    ['统一社会信用代码', co.creditCode || '91440802745511606C'],
    ['法定代表人', co.legalPerson || '林森'],
    ['药品经营许可证', s.companyLicense || '粤AA759000782'],
    ['注册地址', co.address || '湛江市赤坎区北站路1号'],
    ['仓库地址', co.warehouse || '湛江市赤坎区北站路1号（中威纺织棉纺厂厂区 C 仓、D 仓冷库）'],
    ['经营范围', co.business || '中成药、化学原料药、化学药品制剂、生物制品（含体外诊断试剂）、医疗器械、保健食品；含冷藏冷冻药品'],
    ['质量负责人', co.qualityPerson || '李孟泉（执业药师）'],
    ['联系电话', s.servicePhone || co.tel || '0759-3126078']
  ].filter(x => x[1]);

  return `
  <div class="section-head" style="margin-top:18px"><h2>资质证照<span class="sub">证照均由市场监管与药监部门核发，可对照原件核对</span></h2></div>
  <div class="panel" style="padding:16px 18px">
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px 24px">
      ${info.map(([k, v]) => `<div style="display:flex;gap:10px;font-size:13.5px;line-height:1.7"><span class="muted" style="min-width:120px">${esc(k)}</span><b style="font-weight:600">${esc(v)}</b></div>`).join('')}
    </div>
  </div>
  <div class="section-head"><h2>证照原件</h2><span class="muted" style="font-size:12.5px">点击图片查看大图</span></div>
  ${d.list.length ? `<div class="grid-products" style="grid-template-columns:repeat(auto-fill,minmax(210px,1fr))">
    ${d.list.map(x => `<div class="pcard" style="cursor:pointer" onclick="openDocViewer('${x.id}')">
      <div class="pic" style="background:#fff;display:flex;align-items:center;justify-content:center;height:200px;overflow:hidden">
        <img src="${x.url}" alt="${esc(x.name)}" style="object-fit:contain;width:100%;height:100%">
      </div>
      <div class="body"><h3 style="font-size:13.5px;line-height:1.5">${esc(x.name)}</h3>
        <div class="sub" style="font-size:12px">${esc(x.no || x.type)}${x.expireDate ? ' · 有效期至 ' + x.expireDate : ''}</div>
        ${x.scope === 'public' ? '<div class="tags"><span class="tag tag-green">公示</span></div>' : '<div class="tags"><span class="tag">首营资料</span></div>'}
      </div></div>`).join('')}
  </div>` : `<div class="empty card"><span class="ico">📄</span>证照正在整理上传，如需核验请联系业务员提供</div>`}
  <p class="muted" style="font-size:12px;margin-top:14px">提示：法人授权书、印章备案、开户信息等含敏感信息的资料，仅向已完成首营审核的采购单位提供，不在公开展示范围内。</p>`;
}

window.openDocViewer = async id => {
  try {
    const { list } = await api('/api/shop-docs');
    const d = list.find(x => String(x.id) === String(id));
    if (!d) return toast('证照不存在');
    const mask = document.getElementById('modalMask'), box = document.getElementById('modalBox');
    box.className = 'modal modal-doc';
    box.innerHTML = `<span class="close" onclick="closeModal()">×</span>
      <h3 style="font-size:16px">${esc(d.name)}</h3>
      <div style="text-align:center;background:#f4f6f4;border-radius:12px;padding:10px;max-height:70vh;overflow:auto">
        <img src="${d.url}" alt="${esc(d.name)}" style="max-width:100%;box-shadow:0 4px 18px rgba(0,0,0,.12)">
      </div>
      <p class="muted" style="font-size:12px;margin:8px 0 0">${esc(d.no || '')}${d.expireDate ? ' · 有效期至 ' + d.expireDate : ''}${d.issuer ? ' · ' + esc(d.issuer) : ''}</p>`;
    mask.classList.add('show');
  } catch (e) { toast(e.message); }
};

/* ---------------- 路由 ---------------- */
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p, q] = raw.split('?');
  return { seg: p.split('/').filter(Boolean), query: Object.fromEntries(new URLSearchParams(q || '')) };
}

let renderSeq = 0;

async function render() {
  if (!state.user) { renderGuestWall(); return; }
  if (!state.home) {
    try { state.home = await api('/api/home'); }
    catch (e) {
      if (/请先登录/.test(e.message)) {
        state.token = ''; state.user = null; localStorage.removeItem('hy_token');
        renderGuestWall('登录状态已失效，请重新登录');
        return;
      }
      $('#app').innerHTML = `<div class="empty">数据加载失败：${esc(e.message)}</div>`; return;
    }
  }
  const r = state.route = parseHash();
  const app = $('#app');
  const seq = ++renderSeq;
  app.innerHTML = '<div class="empty">加载中…</div>';
  const seg = r.seg;
  let html = '', detail = null;
  try {
    if (!seg.length) html = renderHome();
    else if (seg[0] === 'list') html = await renderList(r.query);
    else if (seg[0] === 'product') { detail = await api('/api/products/' + seg[1]); html = renderProduct(detail.product, detail.related); }
    else if (seg[0] === 'cart') html = await renderCart();
    else if (seg[0] === 'checkout') html = await renderCheckout(r.query.mode);
    else if (seg[0] === 'orders') html = await renderOrders(r.query.status || 'all');
    else if (seg[0] === 'order') html = await renderOrderDetail(seg[1]);
    else if (seg[0] === 'mine') html = await renderMine(r.query);
    else if (seg[0] === 'coupons') html = await renderCoupons();
    else if (seg[0] === 'bundles') html = await renderBundles();
    else if (seg[0] === 'expiring') html = await renderExpiring();
    else if (seg[0] === 'qual') html = await renderQual();
    else if (seg[0] === 'tickets') html = await renderTickets(seg[1]);
    else if (seg[0] === 'invite') html = await renderInvite();
    else if (seg[0] === 'demands') html = await renderDemands();
    else if (seg[0] === 'flash') html = await renderFlash();
    else html = `<div class="empty">页面不存在</div>`;
  } catch (e) {
    /* 切页过快时旧请求失败，不再打扰用户 */
    if (seq !== renderSeq) return;
    app.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    return;
  }
  /* 渲染期间用户已切到别的页面，丢弃这次结果 */
  if (seq !== renderSeq) return;
  app.innerHTML = html;
  if (!seg.length) bindHome();
  else if (seg[0] === 'list') bindList(r.query);
  else if (seg[0] === 'product') { bindProduct(detail.product); bindPlusDetail(detail.product); }
  else if (seg[0] === 'checkout' && state.checkout) bindCheckout();
  else if (seg[0] === 'mine') { syncHeader(); bindStatement(); }
  else if (seg[0] === 'order') loadTrackPanel();
  // 导航高亮
  document.querySelectorAll('.mainnav a[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === (seg[0] || 'home')));
  if (seg[0] === 'list') {
    const q = state.route.query || {};
    const navKey = (!q.cat && !q.q && q.sort === 'sales') ? 'hot' : 'list';
    const navLink = document.querySelector('.mainnav a[data-nav="' + navKey + '"]');
    if (navLink) navLink.classList.add('active');
    document.querySelectorAll('.mainnav a[data-nav="list"], .mainnav a[data-nav="hot"]').forEach(a => a.classList.toggle('active', a.dataset.nav === navKey));
  }
  // 移动端底部导航高亮 + 适配
  const tab = !seg.length ? 'home' : (seg[0] === 'list' ? 'list' : seg[0]);
  document.querySelectorAll('#tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  // 详情页/结算页隐藏底部导航，给吸底操作栏让位
  document.body.classList.toggle('no-tabbar', seg[0] === 'product' || seg[0] === 'checkout' || seg[0] === 'order');
  window.scrollTo(0, 0);
}

function buildCatDrop() {
  if (!state.home) return;
  $('#catDrop').innerHTML = `<span class="cat-trigger" role="button" tabindex="0" aria-haspopup="true">全部分类 ▾</span>
    <div class="cat-panel">${state.home.categories.map(c => `<a href="#/list?cat=${c.id}"><span>${c.icon} ${esc(c.name)}</span><small>${c.count} 件</small></a>`).join('')}</div>`;
}

/* 分类下拉：hover 打开 + 离开延时关闭（留出从标题移到面板的时间），触屏点击展开 */
function bindCatDrop() {
  const drop = document.getElementById('catDrop');
  if (!drop || drop.dataset.bound === '1') return;
  drop.dataset.bound = '1';
  let timer = null;
  const panel = () => drop.querySelector('.cat-panel');
  /* 打开时把面板夹在视口内：窄屏导航可横向滚动，面板不能跑到屏幕外 */
  const fixPos = () => {
    const p = panel();
    if (!p) return;
    p.style.left = '';
    const dr = drop.getBoundingClientRect();
    const pr = p.getBoundingClientRect();
    const margin = 8;
    let left = pr.left - dr.left;
    if (pr.right > window.innerWidth - margin) left -= (pr.right - (window.innerWidth - margin));
    if (left + dr.left < margin) left = margin - dr.left;
    p.style.left = Math.round(left) + 'px';
  };
  const open = () => { clearTimeout(timer); drop.classList.add('open'); fixPos(); };
  const close = (ms) => { clearTimeout(timer); timer = setTimeout(() => drop.classList.remove('open'), ms == null ? 200 : ms); };
  drop.addEventListener('mouseenter', open);
  drop.addEventListener('mouseleave', () => { drop.classList.remove('suppressed'); close(200); });
  drop.addEventListener('focusin', open);
  drop.addEventListener('focusout', () => close(140));
  drop.addEventListener('click', e => {
    if (e.target.closest('.cat-panel a')) {
      drop.classList.remove('open');
      drop.classList.add('suppressed');
      setTimeout(() => drop.classList.remove('suppressed'), 550);
      return;
    }
    if (e.target.closest('.cat-trigger')) {
      const p = panel();
      if (p && getComputedStyle(p).display !== 'none') drop.classList.remove('open');
      else open();
      e.preventDefault();
    }
  });
  drop.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('cat-trigger')) { open(); e.preventDefault(); }
    else if (e.key === 'Escape') drop.classList.remove('open');
  });
  document.addEventListener('click', e => { if (!drop.contains(e.target)) drop.classList.remove('open'); });
}

/* ---------------- 登录墙：未登录不进入平台 ---------------- */
function renderGuestWall(tip) {
  const app = $('#app');
  if (!app) return;
  const mode = state.wallMode === 'register' ? 'register' : 'login';
  const isLogin = mode === 'login';
  document.body.classList.add('gate-mode');
  app.innerHTML = `
  <div class="gate">
    <div class="gate-card">
      <div class="gate-logo"><span class="gate-mark">华</span><div><b>华阳自营商城</b><small>HUAYANG MALL · 正品直供</small></div></div>
      <h1>${isLogin ? '客户登录' : '注册开户'}</h1>
      <p class="gate-sub">本平台仅对<b>已通过首营审核</b>的医药公司、连锁、单体药店、诊所、卫生站开放，登录后可见价格、库存并下单。</p>
      ${tip ? `<div class="gate-tip">${esc(tip)}</div>` : ''}
      <div class="gate-tabs">
        <a class="${isLogin ? 'on' : ''}" onclick="wallMode('login')">客户登录</a>
        <a class="${isLogin ? '' : 'on'}" onclick="wallMode('register')">注册开户</a>
      </div>
      <div class="gate-form">
        <label>手机号</label>
        <input id="gPhone" inputmode="numeric" maxlength="11" placeholder="11 位手机号">
        ${isLogin ? '' : '<label>企业 / 门店名称</label><input id="gName" placeholder="如：湛江XX大药房">'}
        ${isLogin ? '' : `<label>业务员邀请码（选填）</label><input id="gCode" placeholder="如 S001" value="${esc(localStorage.getItem('hy_ref') || '')}">
        <label>老客户推荐码（选填）</label><input id="gRef" placeholder="如 HY123456，双方各得积分" value="${esc(localStorage.getItem('hy_invite') || '')}">`}
        <label>登录密码</label>
        <input id="gPwd" type="password" placeholder="至少 6 位">
        <button class="btn btn-primary btn-lg" id="gSubmit">${isLogin ? '登录' : '注册并登录'}</button>
        <div class="gate-extra">
          还没有账号？<a onclick="wallMode('${isLogin ? 'register' : 'login'}')">${isLogin ? '注册开户' : '去登录'}</a>
          ｜ 忘记密码 / 加急开户请联系 ${esc(svcPhone())}
        </div>
      </div>
    </div>
    <div class="gate-foot">广东华阳药业有限公司 · 湛江自营仓直发 · 仅服务持证经营企业</div>
  </div>`;
  const submit = async () => {
    const phone = ($('#gPhone').value || '').trim();
    const password = ($('#gPwd').value || '').trim();
    if (!/^1\d{10}$/.test(phone)) return toast('请输入 11 位手机号');
    if (password.length < 6) return toast('密码至少 6 位');
    const btn = $('#gSubmit');
    btn.disabled = true;
    try {
      const body = isLogin ? { phone, password }
        : { phone, password, name: (($('#gName') || {}).value || '').trim(), salesCode: (($('#gCode') || {}).value || '').trim(), referralCode: (($('#gRef') || {}).value || '').trim() };
      const data = await api('/api/auth/' + (isLogin ? 'login' : 'register'), { method: 'POST', body });
      if (data.user.role !== 'user') {
        toast('业务员请从业务员工作台登录');
        location.href = '/sales';
        return;
      }
      state.token = data.token;
      localStorage.setItem('hy_token', data.token);
      state.user = data.user;
      state.wallMode = '';
      toast(isLogin ? '登录成功，欢迎回来' : '注册成功，请提交首营资质后下单');
      await bootAfterLogin();
    } catch (e) { toast(e.message); }
    finally { if (btn) btn.disabled = false; }
  };
  $('#gSubmit').onclick = submit;
  $('#gPwd').onkeydown = e => { if (e.key === 'Enter') submit(); };
  $('#gPhone').onkeydown = e => { if (e.key === 'Enter') $('#gPwd').focus(); };
}
window.wallMode = m => { state.wallMode = m; renderGuestWall(); };

async function bootAfterLogin() {
  syncHeader();
  document.body.classList.remove('gate-mode');
  try { state.home = await api('/api/home'); } catch (e) { state.home = null; }
  try { state.promo = await api('/api/promotions'); } catch { }
  buildCatDrop();
  bindCatDrop();
  syncSvcPhone();
  await refreshCartCount();
  await render();
}

function boot() {
  // 业务员分享链接：?ref=邀请码，注册时自动带入
  try {
    const ref = new URLSearchParams(location.search).get('ref');
    if (ref) localStorage.setItem('hy_ref', String(ref).trim().toUpperCase());
  } catch { }
  syncHeader();
  $('#cartBtn').onclick = () => location.hash = '#/cart';
  $('#searchBtn').onclick = () => {
    const k = $('#searchInput').value.trim();
    location.hash = k ? '#/list?q=' + encodeURIComponent(k) : '#/list';
  };
  $('#searchInput').onkeydown = e => { if (e.key === 'Enter') $('#searchBtn').click(); };
  window.addEventListener('hashchange', render);
  (async () => {
    await loadUser();
    if (!state.user) {
      try { state.shop = await api('/api/public/shop'); } catch { state.shop = null; }
      syncHeader(); syncSvcPhone(); renderGuestWall(); return;
    }
    await bootAfterLogin();
  })();
}
boot();

/* ---------------- 个人中心：消息 / 复购 / 售后发票 / 首营资质 ---------------- */
const MSG_ICO = { arrival: '📦', qual: '📑', order: '🧾', return: '↩️', invoice: '🧮', promo: '🎁', system: '🔔' };
const RET_STATUS_TEXT = { pending: '待审核', approved: '待寄回', done: '已完成', rejected: '已驳回' };
const INV_STATUS_TEXT = { pending: '待开票', issued: '已开票', rejected: '已驳回' };
const QUAL_STATUS_TEXT = { approved: '已通过', pending: '审核中', rejected: '已驳回' };

function messageTabBody(msg) {
  if (!msg) return '<div class="empty card">消息加载失败</div>';
  return `
  <div class="section-head" style="margin-top:6px"><h2>消息通知</h2>
    <span class="muted" style="font-size:12.5px">${msg.unread ? msg.unread + ' 条未读' : '全部已读'}</span>
    <a class="more" style="cursor:pointer" onclick="readAllMessages()">全部标为已读</a></div>
  <div class="panel">
    ${msg.list.length ? msg.list.map(m => `<div class="order-line" style="align-items:flex-start;padding:12px 0;border-bottom:1px dashed #eef0ee${m.read ? '' : ';background:#fbfdfb'}">
      <span style="font-size:20px;margin-right:10px">${MSG_ICO[m.type] || '🔔'}</span>
      <span style="flex:1">
        <b style="font-size:13.5px">${esc(m.title)}${m.read ? '' : ' <span class="tag tag-green" style="transform:scale(.85)">未读</span>'}</b>
        <br><small class="muted">${esc(m.content || '')}</small>
        <br><small class="muted">${new Date(m.createdAt).toLocaleString('zh-CN', { hour12: false })}</small>
      </span>
      ${m.link ? `<a class="more" href="${m.link}">查看 ›</a>` : ''}
    </div>`).join('') : '<div class="empty" style="padding:30px 0">还没有消息，到货、审核、发货通知都会出现在这里</div>'}
  </div>`;
}
window.readAllMessages = async () => {
  try { await api('/api/me/messages/read', { method: 'POST', body: {} }); toast('已全部标为已读'); render(); } catch (e) { toast(e.message); }
};

function frequentTabBody(freq, orders, repl) {
  const list = (freq && freq.list) || [];
  const due = (repl && repl.list) || [];
  const last = orders.find(o => o.status !== 'cancelled');
  const rows = (due.length ? due : list).filter(x => x.available);
  const totalAll = rows.reduce((s, x) => s + (x.price || 0) * (due.length ? x.qty : Math.max(1, Math.min(x.qty, x.stock))), 0);
  return `
  <div class="panel" style="margin-bottom:20px;border:1px solid #f0d9a8;background:#fffdf6">
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
      <div style="flex:1"><b>${due.length ? '该补货了' : '常购清单'} · ${rows.length} 个品种可下单</b><br><small class="muted">${due.length ? `按购买间隔推算，${due[0].daysLeft <= 0 ? '已有品种到最后补货日，建议尽快下单' : '最早还有 ' + due[0].daysLeft + ' 天到期'}` : '按历史购买频次排序，勾选后一次下单'}</small></div>
      ${rows.length > 1 ? `<button class="btn btn-ghost btn-sm" onclick="toggleReplenishAll(true)">全选</button>
      <button class="btn btn-ghost btn-sm" onclick="toggleReplenishAll(false)">清空</button>` : ''}
    </div>
    <div style="margin-top:14px" id="rpList">
      ${rows.map((x, i) => {
        const q = due.length ? x.qty : Math.max(1, Math.min(x.qty, x.stock));
        return `<div class="order-line rp-row" data-i="${i}" style="align-items:center;gap:10px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:10px;flex:1;min-width:0">
          <input type="checkbox" class="rp-chk" checked data-pid="${x.productId}" data-spec="${esc(x.spec)}" data-price="${x.price}" data-max="${x.stock}" style="width:18px;height:18px;flex:0 0 auto">
          <img src="${x.img}" style="width:42px;height:42px;border-radius:8px;object-fit:cover;flex:0 0 auto">
          <span style="min-width:0"><b style="font-size:13.5px">${esc(x.name)}${x.source === 'monthly' ? ' <span class="tag" style="transform:scale(.85);background:#eef4ff;color:#1e3a5f">月度固定</span>' : ''}</b><br><small class="muted">${esc(x.spec)} · ${x.source === 'monthly' ? `每月 ${x.planDay} 号补货 · 建议 ${x.qty} 件 · ${x.daysLeft <= 0 ? '已到提醒日' : '还有 ' + x.daysLeft + ' 天'}` : (due.length ? '约 ' + x.cycle + ' 天一次 · ' + (x.daysLeft <= 0 ? '已到最后补货日' : '还有 ' + x.daysLeft + ' 天') : '买过 ' + x.times + ' 次 / 累计 ' + x.qty + ' 件')}</small></span>
        </label>
        <span style="display:flex;align-items:center;gap:6px">
          <button class="btn btn-ghost btn-sm" onclick="rpStep(${i},-1)">－</button>
          <input class="rp-qty" type="number" min="1" max="${x.stock}" value="${q}" style="width:56px;height:32px;text-align:center;border:1px solid #e6eae7;border-radius:7px">
          <button class="btn btn-ghost btn-sm" onclick="rpStep(${i},1)">＋</button>
          <b style="color:#c0392b;min-width:64px;text-align:right">${money(x.price * q)}</b>
        </span>
      </div>`;
      }).join('') || '<div class="muted" style="font-size:13px">暂无可补货品种，下单后这里会自动生成你的常购清单</div>'}
    </div>
    ${rows.length ? `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:14px;padding-top:12px;border-top:1px dashed #eadfc4">
      <span class="muted" style="font-size:12.5px">已选 <b id="rpCount">${rows.length}</b> 种 · 合计 <b id="rpTotal" style="color:#c0392b">${money(totalAll)}</b>（按当前价）</span>
      <span class="grow" style="flex:1"></span>
      <button class="btn btn-primary" onclick="submitReplenish()">加入购物车并去结算</button>
    </div>` : ''}
  </div>
  <div class="section-head" style="margin-top:6px"><h2>再买一次</h2><span class="muted" style="font-size:12.5px">按上一单明细整单加购</span></div>
  <div class="panel" style="margin-bottom:20px">
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
      <div style="flex:1"><b>一键复购上一单</b><br><small class="muted">${last ? `按 ${last.orderNo} 的明细重新加入购物车，价格取当前价，缺货自动跳过` : '还没有历史订单'}</small></div>
      <button class="btn btn-primary btn-sm" onclick="quickReorder()"> ${last ? '再次购买' : '暂无可用订单'}</button>
    </div>
  </div>
  ${due.length ? '' : `<div class="grid-products" style="grid-template-columns:repeat(4,1fr)">
    ${list.slice(0, 8).map(x => `<div class="card" style="padding:12px">
      <img src="${x.img}" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px">
      <b style="display:block;margin-top:8px;font-size:13px">${esc(x.name)}</b>
      <small class="muted">${esc(x.spec)} · 买过 ${x.times} 次</small>
    </div>`).join('')}
  </div>`}`;
}
window.rpStep = (i, d) => {
  const row = document.querySelector(`.rp-row[data-i="${i}"]`); if (!row) return;
  const inp = row.querySelector('.rp-qty');
  const max = Number(row.querySelector('.rp-chk').dataset.max) || 9999;
  inp.value = Math.max(1, Math.min(max, Number(inp.value || 1) + d));
  calcReplenish();
};
window.toggleReplenishAll = on => {
  document.querySelectorAll('.rp-chk').forEach(c => c.checked = on);
  calcReplenish();
};
function calcReplenish() {
  let count = 0, total = 0;
  document.querySelectorAll('.rp-row').forEach(row => {
    const chk = row.querySelector('.rp-chk'), qty = Number(row.querySelector('.rp-qty').value || 0);
    row.querySelector('b:last-child').textContent = money(Number(chk.dataset.price) * qty);
    if (chk.checked) { count += 1; total += Number(chk.dataset.price) * qty; }
  });
  const c = document.getElementById('rpCount'), t = document.getElementById('rpTotal');
  if (c) c.textContent = count; if (t) t.textContent = money(total);
}
document.addEventListener('change', e => { if (e.target.classList && (e.target.classList.contains('rp-chk') || e.target.classList.contains('rp-qty'))) calcReplenish(); });
document.addEventListener('input', e => { if (e.target.classList && e.target.classList.contains('rp-qty')) calcReplenish(); });
function creditPanel(c) {
  if (!c || !c.monthlyEnabled || !c.limit) return '';
  const over = c.overdue > 0 || (c.bills || []).some(b => b.overdueDays > 0);
  const pct = Math.min(100, Math.round(c.used / Math.max(1, c.limit) * 100));
  const color = c.over ? '#c0392b' : (c.warn ? '#b8860b' : '#16325b');
  const nearest = (c.bills || [])[0];
  return `<div class="panel" style="margin-top:20px${over ? ';border-color:#f0d9a8;background:#fffdf6' : ''}">
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
      <b style="flex:1">月结账期</b>
      <span class="muted" style="font-size:12.5px">账期 ${c.days} 天</span>
    </div>
    <div style="height:8px;border-radius:6px;background:#eef2ef;margin:12px 0 8px;overflow:hidden">
      <div style="height:100%;width:${pct}%;background:${color}"></div>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:12.5px" class="muted">
      <span>已用 <b style="color:${color}">${money(c.used)}</b> / 额度 ${money(c.limit)}</span>
      <span>可用 <b>${money(c.available)}</b></span>
    </div>
    ${over ? `<p style="margin:10px 0 0;font-size:12.5px;color:#b8860b">${nearest && nearest.overdueDays > 0 ? `有货款已逾期 ${nearest.overdueDays} 天，请尽快回款以免影响下单` : '账款即将到期，请提前安排回款'}</p>` : (c.warn ? '<p style="margin:10px 0 0;font-size:12.5px;color:#b8860b">额度已使用 80% 以上，继续下单前建议先回款</p>' : '')}
    ${(c.bills || []).length ? `<div style="margin-top:12px;border-top:1px dashed #e6eae7;padding-top:10px">
      ${c.bills.slice(0, 3).map(b => `<div style="display:flex;justify-content:space-between;font-size:12.5px;padding:3px 0">
        <span class="muted">${b.orderNo} · ${String(b.dueAt).slice(0, 10)} 到期</span>
        <span>${money(b.pay)}${b.overdueDays > 0 ? ` <span class="tag" style="color:#c0392b">逾期 ${b.overdueDays} 天</span>` : ''}</span>
      </div>`).join('')}
    </div>` : ''}
  </div>`;
}

window.submitReplenish = async () => {
  const items = [];
  document.querySelectorAll('.rp-row').forEach(row => {
    const chk = row.querySelector('.rp-chk');
    if (!chk.checked) return;
    items.push({ productId: chk.dataset.pid, spec: chk.dataset.spec, qty: Math.max(1, Number(row.querySelector('.rp-qty').value || 1)) });
  });
  if (!items.length) return toast('请先勾选要补货的商品');
  try {
    const r = await api('/api/me/replenish/order', { method: 'POST', body: { items } });
    await refreshCartCount();
    toast(r.skipped.length ? `已加入 ${r.added.length} 项，缺货跳过：${r.skipped.join('、')}` : `已加入 ${r.added.length} 项，去结算`);
    location.hash = '#/cart';
    render();
  } catch (e) { toast(e.message); }
};
window.quickReorder = async () => {
  try {
    const r = await api('/api/me/reorder', { method: 'POST', body: {} });
    await refreshCartCount();
    toast(r.skipped.length ? `已加入 ${r.added.length} 项，缺货跳过：${r.skipped.join('、')}` : `已把 ${r.added.length} 项加入购物车`);
    render();
  } catch (e) { toast(e.message); }
};
window.reorderItem = async (productId, spec, qty) => {
  try { await api('/api/cart', { method: 'POST', body: { productId, spec, qty } }); await refreshCartCount(); toast('已加入购物车'); }
  catch (e) { toast(e.message); }
};
window.addAllReplenish = async () => {
  const r = await api('/api/me/replenish').catch(() => null);
  const list = (r && r.list) || [];
  if (!list.length) return toast('暂无需要补货的品种');
  let okCount = 0, skip = [];
  for (const x of list) {
    if (!x.available) { skip.push(x.name); continue; }
    try { await api('/api/cart', { method: 'POST', body: { productId: x.productId, spec: x.spec, qty: x.qty } }); okCount++; }
    catch (e) { skip.push(x.name); }
  }
  await refreshCartCount();
  toast(`已加入 ${okCount} 个品种${skip.length ? '，跳过：' + skip.join('、') : ''}`);
};

/* ---------------- 对账单 ---------------- */
const RECEIPT_STATUS = { pending: '待核销', confirmed: '已核销', rejected: '已驳回' };

function statementTabBody(st, stats) {
  if (!st || st.error) return `<div class="empty card">对账单加载失败${st && st.error ? '：' + esc(st.error) : ''}</div>`;
  const items = st.items || [];
  const receipts = st.receipts || [];
  const rows = items.map(o => `<tr>
      <td>${esc(o.orderNo)}</td>
      <td>${new Date(o.createdAt).toLocaleDateString('zh-CN')}</td>
      <td class="muted">${esc(o.summary || '')}</td>
      <td style="text-align:right">${money(o.pay)}</td>
      <td style="text-align:right">${o.paymentStatus === 'settled' ? '<span class="tag tag-green">已回款</span>' : (o.paymentMethod === 'monthly' ? '<span class="tag">未结</span>' : '<span class="tag tag-green">已付</span>')}</td>
    </tr>`).join('');
  return `
  <div class="section-head" style="margin-top:6px"><h2>对账单</h2>
    <span class="muted" style="font-size:12.5px">月结订单按「期初未结 + 本期发生 − 本期回款 = 期末未结」结算</span></div>
  <div class="panel" style="margin-bottom:16px">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <label class="muted" style="font-size:13px">账期</label>
      <input type="month" id="stMonth" value="${esc(st.month)}" style="width:150px;padding:6px 10px">
      <span class="grow" style="flex:1"></span>
      <button class="btn btn-ghost btn-sm" onclick="printStatement()">打印 / 存 PDF</button>
    </div>
    <div class="stat-strip" style="margin-top:14px">
      <span>期初未结 <b>${money(st.opening)}</b></span>
      <span>本期发生 <b>${money(st.monthlyAmount)}</b></span>
      <span>本期回款 <b class="good">${money(st.paidAmount)}</b></span>
      <span>期末未结 <b>${money(st.closing)}</b></span>
      <span>可用额度 <b>${money(st.creditAvailable)}</b> / ${money(st.creditLimit)}</span>
    </div>
  </div>
  <div class="panel" style="padding:0;overflow:hidden;margin-bottom:16px">
    <div style="overflow-x:auto"><table><thead><tr><th>订单号</th><th>日期</th><th>摘要</th><th style="text-align:right">金额</th><th style="text-align:right">状态</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="5"><div class="empty">本期没有发生额</div></td></tr>'}</tbody></table></div>
  </div>
  <div class="panel" style="margin-bottom:16px">
    <div class="panel-head"><h3>上传转账回单</h3><span class="muted">财务核销后自动登记本期月结回款</span></div>
    <div class="row2">
      <div class="field"><label>转账金额（元）</label><input id="srAmount" type="number" step="0.01" value="${st.closing > 0 ? st.closing.toFixed(2) : ''}"></div>
      <div class="field"><label>回单文件（图片或 PDF）</label><input type="file" id="srFile" accept="image/*,application/pdf"></div>
    </div>
    <div class="field"><label>备注</label><input id="srNote" placeholder="如：对公转账，尾号 8899"></div>
    <button class="btn btn-primary" id="srSubmit">提交回单</button>
    <div style="margin-top:12px">
      ${receipts.length ? receipts.map(r => `<div class="order-line"><span><b>${money(r.amount)}</b> <span class="tag ${r.status === 'confirmed' ? 'tag-green' : ''}">${RECEIPT_STATUS[r.status] || r.status}</span>${r.note ? ' <small class="muted">' + esc(r.note) + '</small>' : ''}</span><small class="muted">${new Date(r.createdAt).toLocaleString('zh-CN', { hour12: false })}</small></div>`).join('') : '<small class="muted">本期还没有上传回单</small>'}
    </div>
  </div>`;
}

window.printStatement = async () => {
  const month = ($('#stMonth') || {}).value || '';
  try {
    const st = await api('/api/me/statements' + (month ? '?month=' + encodeURIComponent(month) : ''));
    const w = window.open('', '_blank');
    if (!w) return toast('浏览器拦截了弹窗，请允许后重试');
    const rows = (st.items || []).map(o => `<tr><td>${o.orderNo}</td><td>${dayLocal(o.createdAt)}</td><td>${o.summary || ''}</td><td style="text-align:right">${Number(o.pay).toFixed(2)}</td><td>${o.paymentStatus === 'settled' ? '已回款' : (o.paymentMethod === 'monthly' ? '未结' : '已付')}</td></tr>`).join('');
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>对账单 ${st.month}</title>
      <style>body{font-family:-apple-system,"Microsoft YaHei",sans-serif;padding:28px;color:#17212e}h1{font-size:20px;margin:0 0 6px}h2{font-size:13px;font-weight:400;color:#6b7a8d;margin:0 0 18px}
      table{width:100%;border-collapse:collapse;font-size:13px}th,td{border-bottom:1px solid #e6e9ef;padding:8px 6px;text-align:left}th{background:#f5f7fa}
      .sum{margin:18px 0;font-size:13px;line-height:1.9}.sum b{font-size:15px}</style></head><body>
      <h1>${esc((state.home && state.home.settings && state.home.settings.companyName) || '广东华阳药业有限公司')} · 客户对账单</h1>
      <h2>账期 ${st.label} · 客户 ${esc(state.user.company || state.user.name)} · 打印时间 ${new Date().toLocaleString('zh-CN', { hour12: false })}</h2>
      <div class="sum">期初未结 <b>${Number(st.opening).toFixed(2)}</b> 元 · 本期发生 <b>${Number(st.monthlyAmount).toFixed(2)}</b> 元 · 本期回款 <b>${Number(st.paidAmount).toFixed(2)}</b> 元 · <b>期末未结 ${Number(st.closing).toFixed(2)} 元</b>（可用额度 ${Number(st.creditAvailable).toFixed(2)} 元）</div>
      <table><thead><tr><th>订单号</th><th>日期</th><th>摘要</th><th style="text-align:right">金额</th><th>状态</th></tr></thead><tbody>${rows || '<tr><td colspan="5">本期没有发生额</td></tr>'}</tbody></table>
      <p style="margin-top:26px;font-size:12px;color:#6b7a8d">本对账单由系统生成，如有疑问请联系业务员核对。</p>
      </body></html>`);
    w.document.close();
    setTimeout(() => w.print(), 350);
  } catch (e) { toast(e.message); }
};

function bindStatement() {
  const m = $('#stMonth');
  if (m) m.onchange = () => { location.hash = '#/mine?tab=statement&month=' + encodeURIComponent(m.value); };
  const btn = $('#srSubmit');
  if (!btn) return;
  btn.onclick = async () => {
    const amount = Number(($('#srAmount') || {}).value || 0);
    if (!(amount > 0)) return toast('请填写转账金额');
    const month = ($('#stMonth') || {}).value || '';
    btn.disabled = true;
    btn.textContent = '提交中…';
    try {
      let url = '';
      const file = ($('#srFile') || {}).files && $('#srFile').files[0];
      if (file) {
        if (file.size > 10 * 1024 * 1024) throw new Error('文件不能超过 10MB');
        const dataUrl = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = () => reject(new Error('读取文件失败'));
          fr.readAsDataURL(file);
        });
        const up = await api('/api/me/upload', { method: 'POST', body: { data: dataUrl } });
        url = up.url;
      }
      await api('/api/me/statements/receipt', { method: 'POST', body: { month, amount, url, note: ($('#srNote') || {}).value || '' } });
      toast('回单已提交，财务核销后自动登记回款');
      render();
    } catch (e) {
      toast(e.message);
      btn.disabled = false;
      btn.textContent = '提交回单';
    }
  };
}

function serviceTabBody(ret, inv, orders) {
  const returns = (ret && ret.list) || [];
  const invoices = (inv && inv.list) || [];
  const canReturn = orders.filter(o => ['shipped', 'completed'].includes(o.status));
  const canInvoice = orders.filter(o => !['pending', 'cancelled'].includes(o.status) && !invoices.some(i => i.orderIds.includes(o.id) && i.status !== 'rejected'));
  return `
  <div class="section-head" style="margin-top:6px"><h2>售后与发票</h2>
    <span class="muted" style="font-size:12.5px">签收后 7 天内可申请退货退款或换货</span></div>
  <div class="panel" style="margin-bottom:20px">
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
      <div style="flex:1"><b>申请售后</b><br><small class="muted">${canReturn.length ? `有 ${canReturn.length} 笔订单可申请退货或换货` : '暂无可售后订单（发货后可申请）'}</small></div>
      <button class="btn btn-ghost btn-sm" onclick="openReturnApply()" ${canReturn.length ? '' : 'disabled'}>发起退货 / 换货</button>
      <button class="btn btn-primary btn-sm" onclick="openInvoiceApply()" ${canInvoice.length ? '' : 'disabled'}>申请开票</button>
    </div>
  </div>
  <div class="section-head"><h2>售后记录</h2><span class="muted" style="font-size:12.5px">${returns.length} 笔</span></div>
  <div class="panel" style="margin-bottom:20px">
    ${returns.length ? returns.map(r => `<div class="order-line" style="align-items:flex-start">
      <span style="flex:1"><b>${r.no}</b> <span class="tag ${r.kind === 'exchange' ? 'tag-gold' : ''}">${r.kind === 'exchange' ? '换货' : '退货'}</span> <span class="tag ${r.status === 'rejected' ? '' : 'tag-green'}">${RET_STATUS_TEXT[r.status] || r.status}</span>
        <br><small class="muted">原订单 ${r.orderNo} · ${r.items.map(i => esc(i.name) + '×' + i.qty).join('、')}</small>
        <br><small class="muted">原因：${esc(r.reason)}${r.note ? ' · 处理：' + esc(r.note) : ''}${r.exchangeOrderNo ? ' · 补发单 ' + esc(r.exchangeOrderNo) : ''}</small></span>
      <span style="text-align:right"><b>${r.kind === 'exchange' ? '换货' : money(r.amount)}</b><br><small class="muted">${new Date(r.createdAt).toLocaleDateString('zh-CN')}</small></span>
    </div>`).join('') : '<div class="empty" style="padding:22px 0">没有售后记录</div>'}
  </div>
  <div class="section-head"><h2>发票记录</h2><span class="muted" style="font-size:12.5px">${invoices.length} 张</span></div>
  <div class="panel">
    ${invoices.length ? invoices.map(i => `<div class="order-line" style="align-items:flex-start">
      <span style="flex:1"><b>${esc(i.title)}</b> <span class="tag ${i.status === 'issued' ? 'tag-green' : ''}">${INV_STATUS_TEXT[i.status] || i.status}</span>
        <br><small class="muted">${esc(i.taxNo)} · ${i.type === 'special' ? '专票' : '普票'} · 订单 ${i.orderNos.join('、')}</small>
        ${i.invoiceNo ? `<br><small class="muted">发票号 ${esc(i.invoiceNo)}</small>` : ''}</span>
      <span style="text-align:right"><b>${money(i.amount)}</b><br><small class="muted">${new Date(i.createdAt).toLocaleDateString('zh-CN')}</small></span>
    </div>`).join('') : '<div class="empty" style="padding:22px 0">没有开票记录</div>'}
  </div>`;
}

window.openReturnApply = async () => {
  const { list } = await api('/api/orders');
  const orders = list.filter(o => ['shipped', 'completed'].includes(o.status));
  if (!orders.length) return toast('暂无可退货订单');
  openModal(`<h3>申请售后</h3>
    <div class="field"><label>售后类型</label>
      <select id="rtKind"><option value="refund">退货退款</option><option value="exchange">换货补发（退回后重新发一件）</option></select>
    </div>
    <div class="field"><label>选择订单</label>
      <select id="rtOrder">${orders.map(o => `<option value="${o.id}">${o.orderNo} · ${money(o.pay)} · ${o.items.map(i => i.name).join('/').slice(0, 30)}</option>`).join('')}</select>
    </div>
    <div class="field"><label>售后原因</label><textarea id="rtReason" placeholder="如：临期、包装破损、发错货"></textarea></div>
    <p class="muted" style="font-size:12px">默认整单退回；换货会在商品入库后自动生成 0 元补发单，差额不退不补。部分退货请联系客服。</p>
    <button class="btn btn-primary" id="rtSubmit">提交申请</button>`);
  $('#rtSubmit').onclick = async () => {
    const reason = $('#rtReason').value.trim();
    if (!reason) return toast('请填写售后原因');
    const kind = ($('#rtKind') || {}).value || 'refund';
    try {
      await api('/api/returns', { method: 'POST', body: { orderId: Number($('#rtOrder').value), reason, kind } });
      closeModal(); toast(kind === 'exchange' ? '换货申请已提交，等待审核' : '退货申请已提交，等待审核'); render();
    } catch (e) { toast(e.message); }
  };
};

window.openInvoiceApply = async () => {
  const { list } = await api('/api/orders');
  const inv = await api('/api/me/invoices').catch(() => ({ list: [] }));
  const orders = list.filter(o => !['pending', 'cancelled'].includes(o.status) && !inv.list.some(i => i.orderIds.includes(o.id) && i.status !== 'rejected'));
  if (!orders.length) return toast('暂无可开票订单');
  openModal(`<h3>申请开票</h3>
    <div class="field"><label>选择订单（可多选）</label>
      <div style="max-height:160px;overflow:auto;border:1px solid #eef0ee;border-radius:8px;padding:8px">
      ${orders.map(o => `<label style="display:block;font-size:13px;padding:4px 0"><input type="checkbox" class="inv-ck" value="${o.id}" style="width:auto;height:auto;margin-right:6px">${o.orderNo} · ${money(o.pay)}</label>`).join('')}
      </div>
    </div>
    <div class="field"><label>发票抬头</label><input id="invTitle" value="${esc(state.user.company || state.user.name)}"></div>
    <div class="field"><label>纳税人识别号</label><input id="invTax" placeholder="15–20 位"></div>
    <div class="field"><label>接收邮箱</label><input id="invEmail" placeholder="用于接收电子发票"></div>
    <div class="field"><label>发票类型</label><select id="invType"><option value="normal">增值税普通发票</option><option value="special">增值税专用发票</option></select></div>
    <button class="btn btn-primary" id="invSubmit">提交申请</button>`);
  $('#invSubmit').onclick = async () => {
    const orderIds = [...document.querySelectorAll('.inv-ck')].filter(x => x.checked).map(x => Number(x.value));
    if (!orderIds.length) return toast('请选择订单');
    try {
      await api('/api/me/invoices', { method: 'POST', body: { orderIds, title: $('#invTitle').value.trim(), taxNo: $('#invTax').value.trim(), email: $('#invEmail').value.trim(), type: $('#invType').value } });
      closeModal(); toast('开票申请已提交'); render();
    } catch (e) { toast(e.message); }
  };
};

function qualTabBody(q) {
  if (!q) return '<div class="empty card">资质信息加载失败</div>';
  const ok = q.status === 'approved';
  const today0 = new Date(new Date().toDateString());
  const docs = (q.docs || []).map(d => {
    const left = d.expireDate ? Math.round((new Date(d.expireDate + 'T00:00:00') - today0) / 86400000) : null;
    return { ...d, left };
  });
  const expired = docs.filter(d => d.left != null && d.left < 0);
  const expiring = docs.filter(d => d.left != null && d.left >= 0 && d.left <= 60);
  const alert = expired.length
    ? `<div class="panel" style="margin-bottom:18px;border-color:#f3c7c7;background:#fff8f8"><b style="color:#c0392b">证照已过期</b><p class="muted" style="font-size:12.5px;margin-top:6px">${expired.map(d => d.name + '（' + d.expireDate + ' 到期）').join('、')}。证照过期后下单会被限制，请尽快上传新证照。</p></div>`
    : (expiring.length ? `<div class="panel" style="margin-bottom:18px;border-color:#f0d9a8;background:#fffdf6"><b style="color:#b8860b">证照即将到期</b><p class="muted" style="font-size:12.5px;margin-top:6px">${expiring.map(d => d.name + '（还剩 ' + d.left + ' 天，' + d.expireDate + ' 到期）').join('、')}。请提前办理换证并上传。</p></div>` : '');
  return `
  ${alert}
  <div class="section-head" style="margin-top:6px"><h2>首营资质</h2>
    <span class="tag ${ok ? 'tag-green' : ''}">${QUAL_STATUS_TEXT[q.status] || q.status}</span></div>
  <div class="panel" style="margin-bottom:18px">
    <b>当前状态：${QUAL_STATUS_TEXT[q.status] || q.status}</b>
    <p class="muted" style="font-size:12.5px;margin-top:8px">
      ${ok ? '资料已通过审核，可正常下单。证照到期前 60 天会收到提醒，请及时换证。' : '审核通过前，下单可能会被限制（以平台设置为准）。请上传清晰的证照照片。'}
      ${q.note ? `<br>审核说明：${esc(q.note)}` : ''}
    </p>
    <p class="muted" style="font-size:12.5px">已开通经营范围：${(q.scopes || []).map(s => q.scopeText[s] || s).join('、') || '暂未开通'}</p>
  </div>
  <div class="panel" style="margin-bottom:18px">
    <b>${expired.length || expiring.length ? '上传新证照（换证）' : '上传证照'}</b>
    <div class="field" style="margin-top:10px"><label>资料类型</label>
      <select id="qType">${Object.entries(q.types).map(([k, v]) => `<option value="${k}" ${expired.length && k === 'license' ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <div class="field"><label>有效期至</label><input id="qExpire" type="date"></div>
    <div class="field"><label>证照照片</label><input id="qFile" type="file" accept="image/*"></div>
    <button class="btn btn-primary" id="qSubmit">提交审核</button>
  </div>
  <div class="section-head"><h2>已提交资料</h2><span class="muted" style="font-size:12.5px">${docs.length} 份</span></div>
  <div class="panel">
    ${docs.length ? docs.map(d => `<div class="order-line">
      <span style="flex:1"><b>${esc(d.name)}</b> <span class="tag ${d.status === 'approved' ? 'tag-green' : ''}">${QUAL_STATUS_TEXT[d.status] || d.status}</span>
        ${d.left != null ? `<span class="tag" style="font-weight:600;${d.left < 0 ? 'color:#c0392b' : (d.left <= 60 ? 'color:#b8860b' : '')}">${d.left < 0 ? '已过期' : '剩 ' + d.left + ' 天'}</span>` : ''}
        <br><small class="muted">${d.expireDate ? '有效期至 ' + d.expireDate + ' · ' : ''}提交于 ${new Date(d.createdAt).toLocaleDateString('zh-CN')}</small></span>
      ${d.url && d.url.startsWith('data:') ? `<img src="${d.url}" style="width:56px;height:56px;object-fit:cover;border-radius:8px">` : (d.url ? `<img src="${d.url}" style="width:56px;height:56px;object-fit:cover;border-radius:8px">` : '')}
    </div>`).join('') : '<div class="empty" style="padding:22px 0">还没有提交证照</div>'}
  </div>`;
}

function readImageDataUrl(file, max = 1400) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = reject;
      img.src = fr.result;
    };
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}
document.addEventListener('click', async e => {
  if (!e.target || e.target.id !== 'qSubmit') return;
  const f = $('#qFile').files[0];
  if (!f) return toast('请选择证照图片');
  try {
    const url = await readImageDataUrl(f);
    await api('/api/me/qualifications', { method: 'POST', body: { type: $('#qType').value, expireDate: $('#qExpire').value, url } });
    toast('已提交，等待审核'); render();
  } catch (err) { toast(err.message || '上传失败'); }
});


/* ================= 体验增强 v6：库存看板 / 阶梯量价 / 同类替代 / 配送跟踪 / 客服工单 ================= */

async function loadStockBoard(p) {
  const box = $('#stockBoard');
  if (!box) return;
  try {
    const s = await api('/api/products/' + p.id + '/stock');
    const unit = p.unit || '件';
    const bits = ['可售 ' + s.total + ' ' + unit];
    if (s.packQty > 1) bits.push('整件 ' + s.boxes + ' 件 + 散 ' + s.loose + ' ' + unit + '（每件 ' + s.packQty + unit + '）');
    if (s.incoming > 0) bits.push('在途 ' + s.incoming + ' ' + unit);
    if (s.presale) bits.push('可缺货预订');
    if (s.batches && s.batches.length) {
      const parts = s.batches.slice(0, 2).filter(b => b.batchNo).map(b => {
        const tail = [];
        if (b.expireAt) tail.push('效期 ' + b.expireAt);
        if (b.daysLeft != null) tail.push('剩 ' + b.daysLeft + ' 天');
        return b.batchNo + (tail.length ? '（' + tail.join('，') + '）' : '');
      });
      if (parts.length) bits.push('批号 ' + parts.join('；'));
    }
    box.style.display = '';
    box.innerHTML = '📊 ' + bits.map(x => esc(String(x))).join(' · ');
  } catch (e) { box.style.display = 'none'; }
}

async function loadAlternatives(p) {
  const box = $('#altBlock');
  if (!box) return;
  try {
    const r = await api('/api/products/' + p.id + '/alternatives');
    const list = r.list || [];
    if (!list.length) return;
    box.innerHTML = '<section class="section"><div class="section-head"><h2>同类可选（有货）</h2>'
      + '<span class="more">该品种暂时缺货，可先看这些</span></div><div class="doc-list">'
      + list.map(x => '<div class="order-line"><span><b>' + esc(x.name) + '</b><br><small class="muted">'
        + esc(x.spec || '') + (x.manufacturer ? ' · ' + esc(x.manufacturer) : '') + ' · 库存 ' + x.stock
        + '</small></span><span><b>¥' + Number(x.price).toFixed(2) + '</b> <a class="btn btn-ghost btn-sm" href="#/product/'
        + x.id + '">查看</a></span></div>').join('') + '</div></section>';
  } catch (e) { /* 推荐失败不影响下单 */ }
}

function bindPlusDetail(p) {
  loadStockBoard(p);
  loadFbt(p);
  if (Number(p.stock || 0) <= 0) loadAlternatives(p);
  const box = $('#tierNote');
  if (!box) return;
  const curSpec = () => {
    const opts = $('#specOpts');
    if (!opts) return (p.specs || [])[0] || {};
    const i = [...opts.children].findIndex(x => x.classList.contains('on'));
    return (p.specs || [])[i < 0 ? 0 : i] || {};
  };
  const curQty = () => {
    let n = Number(($('#qNum') || {}).textContent) || 1;
    const packOn = $('#packOpts') && $('#packOpts').querySelector('.spec-opt.on[data-p="1"]');
    if (packOn) n = n * Math.max(1, Number(curSpec().packQty || 1));
    return n;
  };
  const paint = () => {
    const sp = curSpec();
    const tiers = Array.isArray(sp.tiers) ? sp.tiers.slice().sort((a, b) => Number(a.qty) - Number(b.qty)) : [];
    if (!tiers.length) { box.style.display = 'none'; return; }
    const q = curQty();
    const hit = tiers.filter(t => q >= Number(t.qty)).sort((a, b) => Number(b.qty) - Number(a.qty))[0];
    box.style.display = '';
    box.innerHTML = '📦 阶梯量价：' + tiers.map(t => '满 ' + t.qty + ' 件 ¥' + Number(t.price).toFixed(2) + '/件').join('　')
      + (hit ? '　<b style="color:#c0392b">当前 ' + q + ' 件已享 ¥' + Number(hit.price).toFixed(2) + '/件</b>' : '');
  };
  ['#specOpts', '#packOpts', '#qMinus', '#qPlus'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('click', () => setTimeout(paint, 0));
  });
  paint();
}

async function loadTrackPanel() {
  const box = $('#trackPanel');
  if (!box || !box.dataset.oid) return;
  try {
    const t = await api('/api/me/orders/' + box.dataset.oid + '/track');
    if (!t.driver && !t.loc) { box.style.display = 'none'; return; }
    const loc = t.loc;
    box.style.display = '';
    box.innerHTML = '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">配送进度</h3>'
      + '<span class="badge b-gold">' + esc(t.statusText) + '</span>'
      + (t.etaMin != null && t.status !== 'signed'
        ? '<span class="muted" style="font-size:12.5px">预计 ' + t.etaMin + ' 分钟到达'
          + (t.distanceKm != null ? ' · 距收货点约 ' + t.distanceKm + ' km' : '') + '</span>' : '')
      + '</div>'
      + (t.driver ? '<div class="meta-row" style="margin-top:10px"><span>司机 ' + esc(t.driver.name) + '</span>'
        + (t.driver.vehicle ? '<span>' + esc(t.driver.vehicle) + '</span>' : '')
        + '<a href="tel:' + esc(t.driver.phone) + '">' + esc(t.driver.phone) + '</a>'
        + (t.remainingStops ? '<span>前方还有 ' + t.remainingStops + ' 单</span>' : '') + '</div>' : '')
      + (loc ? '<p class="muted" style="font-size:12.5px;margin-top:8px">司机最后定位 '
        + (loc.address ? esc(loc.address) + ' · ' : '')
        + new Date(loc.at).toLocaleTimeString('zh-CN', { hour12: false })
        + (loc.ageSec > 600 ? '（超过 10 分钟未更新）' : '') + '</p>' : '');
  } catch (e) { box.style.display = 'none'; }
}

async function renderTickets(id) {
  if (!state.user) return '<div class="empty card">请先登录</div>';
  if (id) {
    const { ticket: t } = await api('/api/me/tickets/' + id);
    return '<div class="crumbs"><a href="#/tickets">客服工单</a> / ' + esc(t.no) + '</div>'
      + '<div class="panel"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">'
      + '<h3 style="margin:0">' + esc(t.title) + '</h3><span class="tag">' + esc(t.type) + '</span>'
      + '<span class="badge ' + (t.status === 'open' ? 'b-gold' : (t.status === 'replied' ? 'b-green' : '')) + '">' + esc(t.statusText) + '</span>'
      + '<span class="muted" style="font-size:12px;margin-left:auto">' + esc(t.no)
      + (t.orderNo ? ' · 订单 ' + esc(t.orderNo) : '') + '</span></div>'
      + '<div class="ticket-thread">' + (t.messages || []).map(m =>
        '<div class="ticket-msg ' + (m.by === 'admin' ? 'admin' : '') + '"><div class="who">'
        + (m.by === 'admin' ? '客服' : '我') + ' · ' + new Date(m.at).toLocaleString('zh-CN', { hour12: false })
        + '</div><div class="txt">' + esc(m.content) + '</div>'
        + ((m.images || []).map(u => '<img src="' + esc(u) + '" alt="">').join('')) + '</div>').join('') + '</div>'
      + (t.status === 'closed'
        ? '<p class="muted" style="margin-top:14px">该工单已关闭，如有新问题请新建工单。</p>'
        : '<div style="margin-top:16px"><textarea id="tkReply" class="input" rows="3" placeholder="补充说明或回复客服…" style="width:100%"></textarea>'
          + '<div style="margin-top:10px"><button class="btn btn-primary" onclick="ticketReply(\'' + t.id + '\')">发送回复</button></div></div>')
      + '</div>';
  }
  const [res, ord] = await Promise.all([
    api('/api/me/tickets'),
    api('/api/orders').catch(() => ({ list: [] }))
  ]);
  const list = res.list || [];
  return '<div class="crumbs">客服工单</div>'
    + '<div class="panel"><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">'
    + '<h3 style="margin:0">提问 / 售后</h3><span class="muted" style="font-size:12.5px">问批号效期、库存、配送进度，或申请售后，客服会在这里回复</span></div>'
    + '<div style="margin-top:14px"><div style="display:flex;gap:10px;flex-wrap:wrap">'
    + '<select id="tkType" class="input" style="max-width:140px">' + (res.types || ['咨询']).map(t => '<option>' + t + '</option>').join('') + '</select>'
    + '<input id="tkTitle" class="input" placeholder="一句话说明问题，例如：阿莫西林现在批号是多少" style="flex:1;min-width:220px"></div>'
    + '<textarea id="tkBody" class="input" rows="3" placeholder="详细描述（品种、数量、订单号）" style="width:100%;margin-top:10px"></textarea>'
    + '<div style="display:flex;gap:10px;align-items:center;margin-top:10px;flex-wrap:wrap">'
    + '<select id="tkOrder" class="input" style="max-width:220px"><option value="">不关联订单</option>'
    + (ord.list || []).slice(0, 20).map(o => '<option value="' + o.id + '">' + esc(o.orderNo) + '</option>').join('') + '</select>'
    + '<button class="btn btn-primary" onclick="ticketNew()">提交工单</button>'
    + '<span class="muted" style="font-size:12px">客服电话 ' + esc(svcPhone()) + '</span></div></div></div>'
    + '<div class="panel" style="margin-top:18px"><h3 style="margin:0 0 6px">我的工单（' + list.length + '）</h3>'
    + (list.length ? list.map(t => '<a class="order-line" href="#/tickets/' + t.id + '" style="display:flex;gap:10px;align-items:center">'
      + '<span style="flex:1"><b>' + esc(t.title) + '</b><br><small class="muted">' + esc(t.no) + ' · ' + esc(t.type) + ' · '
      + new Date(t.lastAt).toLocaleString('zh-CN', { hour12: false }) + (t.lastText ? ' · ' + esc(t.lastText) : '')
      + '</small></span><span class="badge ' + (t.status === 'open' ? 'b-gold' : (t.status === 'replied' ? 'b-green' : '')) + '">'
      + esc(t.statusText) + '</span></a>').join('') : '<p class="muted">还没有工单</p>')
    + '</div>';
}

window.ticketNew = async function () {
  const type = ($('#tkType') || {}).value || '咨询';
  const title = ((($('#tkTitle') || {}).value) || '').trim();
  const content = ((($('#tkBody') || {}).value) || '').trim();
  const orderId = ($('#tkOrder') || {}).value || '';
  if (title.length < 3) return toast('标题至少 3 个字');
  if (content.length < 5) return toast('请把问题描述清楚一些');
  try {
    const body = { type, title, content };
    if (orderId) body.orderId = Number(orderId);
    const r = await api('/api/me/tickets', { method: 'POST', body });
    toast('工单已提交：' + r.ticket.no);
    location.hash = '#/tickets/' + r.ticket.id;
  } catch (e) { toast(e.message || '提交失败'); }
};

window.ticketReply = async function (id) {
  const el = $('#tkReply');
  const content = ((el && el.value) || '').trim();
  if (content.length < 2) return toast('回复内容太短');
  try {
    await api('/api/me/tickets/' + id + '/reply', { method: 'POST', body: { content } });
    toast('已发送');
    render();
  } catch (e) { toast(e.message || '发送失败'); }
};

/* ================= 增长 v8：常一起买 / 老带新 / 求购登记 ================= */

async function loadFbt(p) {
  const box = $('#fbtBlock');
  if (!box) return;
  try {
    const r = await api('/api/products/' + p.id + '/fbt');
    const list = r.list || [];
    if (!list.length) return;
    const head = r.source === 'basket' ? '客户常一起买' : (r.source === 'mixed' ? '常一起买 · 同类热销' : '同类热销');
    const sub = r.source === 'basket' ? '和这个同单下单最多的品种' : '同类里卖得最好的';
    box.innerHTML = '<section class="section"><div class="section-head"><h2>' + head + '</h2>'
      + '<span class="more">' + sub + '</span></div><div class="doc-list">'
      + list.map(x => '<div class="order-line"><span><b>' + esc(x.name) + '</b><br><small class="muted">'
        + esc(x.spec || '') + (x.together ? ' · ' + x.together + ' 单一起买' : (x.stock ? ' · 库存 ' + x.stock : ''))
        + '</small></span><span><b>' + (x.price == null ? '登录可见' : '¥' + Number(x.price).toFixed(2))
        + '</b> <a class="btn btn-ghost btn-sm" href="#/product/' + x.id + '">查看</a></span></div>').join('')
      + '</div></section>';
  } catch (e) { /* 推荐失败不影响下单 */ }
}

window.openDemand = function (name) {
  openModal(`<h3>登记求购</h3>
  <p class="muted" style="font-size:12.5px">按你的需求找货，到货后用站内消息通知你，不用天天来搜。</p>
  <div class="field"><label>药品名称 *</label><input id="dmName" value="${esc(name || '')}" placeholder="如 人血白蛋白 10g"></div>
  <div class="field"><label>规格</label><input id="dmSpec" placeholder="如 10g*50ml*50瓶"></div>
  <div class="field"><label>厂家（选填）</label><input id="dmMfr" placeholder="如 某某生物"></div>
  <div class="field"><label>需要数量</label><input id="dmQty" placeholder="如 5 瓶 / 2 件"></div>
  <div class="field"><label>备注</label><input id="dmNote" placeholder="效期要求、可接受替代等"></div>
  <button class="btn btn-primary" id="dmSubmit">提交登记</button>`);
  const btn = $('#dmSubmit');
  const val = sel => ((($(sel) || {}).value) || '').trim();
  btn.onclick = async () => {
    const nm = val('#dmName');
    if (nm.length < 2) return toast('请填写药品名称');
    btn.disabled = true;
    try {
      const r = await api('/api/me/demands', {
        method: 'POST',
        body: { productName: nm, spec: val('#dmSpec'), manufacturer: val('#dmMfr'), qty: val('#dmQty'), note: val('#dmNote') }
      });
      toast('已登记：' + ((r.demand || {}).no || ''));
      closeModal();
      if (location.hash.indexOf('/demands') >= 0) render();
    } catch (e) { toast(e.message || '提交失败'); }
    finally { btn.disabled = false; }
  };
};

window.copyInvite = function (code) {
  const done = () => toast('推荐码已复制：' + code);
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done).catch(() => { localStorage.setItem('hy_invite', code); done(); });
      return;
    }
  } catch (e) { /* 走兜底 */ }
  localStorage.setItem('hy_invite', code);
  done();
};

async function renderInvite() {
  if (!state.user) return `<div class="empty card"><span class="ico">🎁</span>登录后查看你的推荐码<div style="margin-top:18px"><button class="btn btn-primary" onclick="openLogin()">登录</button></div></div>`;
  const d = await api('/api/me/invite');
  const r = d.reward || {};
  const list = d.list || [];
  const yuan = n => (Number(n || 0) / 100).toFixed(0);
  return `<section class="section">
    <div class="section-head"><h2>推荐有礼</h2><span class="more">同行药店开户，双方都有积分</span></div>
    <div class="panel" style="padding:16px">
      <p class="muted" style="margin:0 0 8px;font-size:13px">把推荐码发给同行，对方注册时填在「老客户推荐码」里：</p>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <b style="font-size:26px;letter-spacing:2px;color:#16325b">${esc(d.code)}</b>
        <button class="btn btn-primary btn-sm" onclick="copyInvite('${esc(d.code)}')">复制推荐码</button>
      </div>
      <p class="muted" style="margin:10px 0 0;font-size:12.5px">
        对方注册成功：你 +${yuan(r.inviter)} 元积分，对方 +${yuan(r.invitee)} 元积分（10 元 = 1 分，100 分抵 1 元）
      </p>
    </div>
    <div class="panel" style="padding:16px;margin-top:14px">
      <div style="display:flex;gap:20px;flex-wrap:wrap">
        <span class="muted">已邀请 <b style="color:#16325b;font-size:18px">${d.invitedCount}</b> 家</span>
        <span class="muted">我的积分 <b style="color:#16325b;font-size:18px">${d.points}</b></span>
      </div>
    </div>
    <section class="section" style="margin-top:18px">
      <div class="section-head"><h2>邀请记录</h2></div>
      ${list.length ? list.map(x => `<div class="order-line"><span><b>${esc(x.display)}</b><br><small class="muted">${esc(x.phone || '')} · ${new Date(x.at).toLocaleDateString('zh-CN')}</small></span>
        <span>${x.ordered ? '<span class="tag tag-green">已下单</span>' : '<span class="tag">已注册</span>'}</span></div>`).join('')
      : '<div class="empty" style="padding:24px 0">还没有邀请记录，把推荐码发给同行试试</div>'}
    </section>
  </section>`;
}

async function renderDemands() {
  if (!state.user) return `<div class="empty card"><span class="ico">🔎</span>登录后登记求购<div style="margin-top:18px"><button class="btn btn-primary" onclick="openLogin()">登录</button></div></div>`;
  const d = await api('/api/me/demands');
  const list = d.list || [];
  const tone = s => (s === 'found' ? 'tag-green' : s === 'closed' ? 'tag' : 'tag-green');
  return `<section class="section">
    <div class="section-head"><h2>求购登记</h2>
      <button class="btn btn-primary btn-sm" onclick="openDemand('')">登记新求购</button></div>
    <p class="muted" style="font-size:12.5px;margin-top:-6px">搜不到、缺货、要特定厂家的品种都可以登记，采购按需求找货，到货用站内消息通知你。</p>
    ${list.length ? list.map(x => `<div class="panel" style="padding:14px;margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div><b>${esc(x.productName)}</b>${x.spec ? `<br><small class="muted">${esc(x.spec)}</small>` : ''}</div>
        <span class="tag ${tone(x.status)}">${esc(x.statusText)}</span>
      </div>
      <div class="muted" style="font-size:12.5px;margin-top:8px">
        ${esc(x.no)} · ${new Date(x.createdAt).toLocaleString('zh-CN', { hour12: false })}
        ${x.manufacturer ? ' · ' + esc(x.manufacturer) : ''}${x.qty ? ' · 需要 ' + esc(x.qty) : ''}
      </div>
      ${x.reply ? `<div style="margin-top:8px;padding:8px 10px;background:#f4f7fb;border-radius:8px;font-size:13px">回复：${esc(x.reply)}</div>` : ''}
    </div>`).join('') : '<div class="empty" style="padding:30px 0">还没有登记记录</div>'}
  </section>`;
}

/* ================= 运营加速包 v9：限时秒杀 / 会员日 ================= */
function flashCard(x) {
  const inRun = x.status === 'running';
  const pct = x.quota ? Math.min(100, Math.round((x.sold / x.quota) * 100)) : 0;
  const priceHtml = x.priceVisible
    ? `<span class="price"><small>¥</small>${Number(x.price).toFixed(2)}</span>${x.original > x.price ? `<span class="market">${money(x.original)}</span>` : ''}`
    : '<span class="price-locked">🔒 资质通过后可见价</span>';
  return `<a class="pcard" href="#/product/${x.productId}">
    <div class="pic"><img src="${imgSrc(x.img) || '/images/noimg.svg'}" alt="${esc(x.name)}">
      <span class="badge gold">${inRun ? '秒杀中' : (x.status === 'upcoming' ? '即将开始' : '已售完')}</span>
    </div>
    <div class="body">
      <h3>${esc(x.name)}</h3>
      <div class="sub">${esc(x.spec || '')}</div>
      <div class="flash-timer" data-end="${x.endAt || ''}" data-start="${x.startAt || ''}" data-status="${x.status}" style="font-size:12.5px;color:#b8860b;margin-top:2px">${inRun ? '倒计时' : (x.status === 'upcoming' ? '开抢倒计时' : '本场已结束')}</div>
      <div class="foot"><div>${priceHtml}</div>
        <span class="sales">${x.quota ? `已抢 ${x.sold}/${x.quota}` : `库存 ${x.stock}`}</span></div>
      ${x.quota ? `<div style="height:4px;background:#eef1f6;border-radius:3px;margin-top:6px"><i style="display:block;height:4px;width:${pct}%;background:#b8860b;border-radius:3px"></i></div>` : ''}
    </div>
  </a>`;
}

function flashTick() {
  document.querySelectorAll('.flash-timer').forEach(el => {
    const st = el.dataset.status;
    const target = st === 'upcoming' ? el.dataset.start : el.dataset.end;
    if (!target) return;
    let ms = new Date(target).getTime() - Date.now();
    if (ms <= 0) {
      el.textContent = st === 'upcoming' ? '已开抢，刷新看看' : '本场已结束';
      return;
    }
    const d = Math.floor(ms / 86400e3); ms -= d * 86400e3;
    const h = Math.floor(ms / 3600e3); ms -= h * 3600e3;
    const m = Math.floor(ms / 60000); const s = Math.floor((ms - m * 60000) / 1000);
    el.textContent = (st === 'upcoming' ? '开抢还有 ' : '距结束 ') + (d ? d + ' 天 ' : '') +
      String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  });
}
let flashTimer = null;
function flashStartTick() {
  if (flashTimer) clearInterval(flashTimer);
  flashTick();
  flashTimer = setInterval(flashTick, 1000);
}

async function loadFlashZone() {
  const zone = $('#flashZone');
  if (!zone) return;
  try {
    const r = await api('/api/flash');
    const list = (r.list || []).filter(x => x.status !== 'soldout').slice(0, 4);
    if (!list.length) { zone.hidden = true; return; }
    zone.hidden = false;
    zone.innerHTML = `<div class="section-head"><h2>限时秒杀<span class="sub">到点结束，售完即止</span></h2><a class="more" href="#/flash">全部活动 ›</a></div>
      <div class="grid-products">${list.map(flashCard).join('')}</div>`;
    flashStartTick();
  } catch (e) { zone.hidden = true; }
}

async function loadPromoBar() {
  const bar = $('#promoBar');
  if (!bar) return;
  try {
    const r = await api('/api/promo-days');
    const act = r.active || [];
    if (!act.length) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.innerHTML = `<div class="panel" style="padding:12px 16px;margin-bottom:14px;background:linear-gradient(90deg,#1b2a4a,#263a63);color:#fff;border-radius:10px">
      ${act.map(a => `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><b style="font-size:15px">${esc(a.title)}</b><span style="opacity:.85;font-size:13px">${esc(a.sub)}</span></div>`).join('')}
    </div>`;
  } catch (e) { bar.hidden = true; }
}

async function renderFlash() {
  const r = await api('/api/flash');
  const list = r.list || [];
  const running = list.filter(x => x.status === 'running');
  const soon = list.filter(x => x.status === 'upcoming');
  const block = (title, arr, sub) => arr.length ? `<section class="section">
    <div class="section-head"><h2>${title}<span class="sub">${sub}</span></h2></div>
    <div class="grid-products">${arr.map(flashCard).join('')}</div>
  </section>` : '';
  if (!list.length) return `<div class="empty card"><span class="ico">⏱️</span>暂时没有秒杀活动，先看看其他优惠<div style="margin-top:18px"><a class="btn btn-primary" href="#/list">去逛商品</a></div></div>`;
  setTimeout(flashStartTick, 0);
  return `${block('正在秒杀', running, '下单自动按秒杀价结算')}
    ${block('即将开始', soon, '开场提醒会发到消息通知')}
    ${!running.length && !soon.length ? '<div class="empty">当前没有进行中的活动</div>' : ''}`;
}
