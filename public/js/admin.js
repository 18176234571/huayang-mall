/* 华阳自营商城 · 管理后台 */
const S = { token: localStorage.getItem('hy_admin_token') || '', user: null, page: 'dashboard', tab: {}, cache: {} };
const $ = (s, r = document) => r.querySelector(s);
const money = n => '¥' + Number(n || 0).toFixed(2);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dayLocal = ts => { const d = ts ? new Date(ts) : new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
/* 单据抬头：以后台「店铺设置 → 公司主体」为准，拉不到时用默认全称 */
const ORG = { name: '广东华阳药业有限公司', license: '' };
async function loadOrg() {
  try {
    const d = await api('/api/admin/settings');
    const s = (d && d.settings) || {};
    ORG.name = String(s.companyName || '').trim() || ORG.name;
    ORG.license = String(s.companyLicense || '').trim();
  } catch (e) { /* 拉取失败沿用默认抬头 */ }
  return ORG;
}

async function api(path, opt = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (S.token) headers['Authorization'] = 'Bearer ' + S.token;
  const res = await fetch(path, { method: opt.method || 'GET', headers, body: opt.body ? JSON.stringify(opt.body) : undefined });
  const data = await res.json().catch(() => ({ ok: false, message: '服务响应异常' }));
  if (!data.ok) throw new Error(data.message || '请求失败');
  return data;
}
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 2200);
}
function openModal(html) { $('#modalBox').innerHTML = '<span class="close" onclick="closeModal()">×</span>' + html; $('#modalMask').classList.add('show'); }
function closeModal() { $('#modalMask').classList.remove('show'); }
window.closeModal = closeModal;
$('#modalMask').addEventListener('click', e => { if (e.target.id === 'modalMask') closeModal(); });

const MENU = [
  ['dashboard', '📊', '数据看板'],
  ['ops', '📈', '运营中心'],
  ['products', '📦', '商品管理'],
  ['orders', '🧾', '订单管理'],
  ['dispatch', '🚚', '配送调度'],
  ['inventory', '📥', '库存管理'],
  ['marketing', '🎟️', '营销中心'],
  ['members', '👥', '会员管理'],
  ['sales', '👔', '业务员管理'],
  ['settings', '⚙️', '店铺设置'],
  ['system', '🛡️', '系统管理']
];
const TITLES = {
  dashboard: ['数据看板', '区间经营分析、毛利结构与待办提醒'],
  ops: ['运营中心', '今天该打的电话、该清的货、该追的单'],
  products: ['商品管理', '维护自营商品、规格与上下架状态'],
  orders: ['订单管理', '处理待发货订单、查看交易明细'],
  dispatch: ['配送调度', '派单给司机、跟踪配送与签收留证'],
  inventory: ['库存管理', '监控可售库存，及时补货'],
  marketing: ['营销中心', '七套促销工具：返货款金、满额赠品、组合套餐、临期特惠、等级价、现结立减、复购券'],
  members: ['会员管理', '查看会员消费与订单情况'],
  sales: ['业务员管理', '业务团队、客户归属与业绩'],
  settings: ['店铺设置', '店铺基础信息与首页轮播'],
  system: ['系统管理', '操作日志与子账号权限']
};
const STATUS_TEXT = { pending: '待付款', paid: '待发货', shipped: '已发货', completed: '已完成', cancelled: '已取消' };
function orderStatusText(o) {
  const base = STATUS_TEXT[o.status] || o.status;
  if (o.presale) return '预订待配货';
  if (o.paymentMethod === 'monthly') {
    if (o.paymentStatus === 'settled') return base + ' · 已结';
    if (o.status === 'paid') return '月结待发货';
    if (o.status === 'shipped') return '已发货 · 未结';
    if (o.status === 'completed') return '已完成 · 未结';
  }
  if (o.paymentMethod === 'offline') {
    if (o.paymentStatus === 'paid') return base + ' · 已收款';
    if (o.paymentStatus === 'claimed') return '待确认收款 · 客户已转账';
    if (o.status === 'shipped') return '已发货 · 待收款';
    return o.offlineType === 'cod' ? '货到付款 · 待发货' : '待收款 · 线下转账';
  }
  return base;
}
function orderBadgeClass(o) {
  if (o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status !== 'cancelled') return 'b-gold';
  if (o.paymentMethod === 'offline' && o.paymentStatus !== 'paid' && o.status !== 'cancelled') return 'b-gold';
  return STATUS_BADGE[o.status] || 'b-gray';
}
const STATUS_BADGE = { pending: 'b-gold', paid: 'b-navy1', shipped: 'b-navy2', completed: 'b-navy3', cancelled: 'b-gray' };

/* ---------------- 登录 ---------------- */
$('#loginBtn').onclick = async () => {
  try {
    const data = await api('/api/auth/login', { method: 'POST', body: { phone: $('#loginPhone').value.trim(), password: $('#loginPwd').value.trim() } });
    if (data.user.role !== 'admin') throw new Error('该账号不是管理员');
    S.token = data.token; S.user = data.user; localStorage.setItem('hy_admin_token', data.token);
    enterAdmin();
  } catch (e) { toast(e.message); }
};
window.logout = () => { S.token = ''; localStorage.removeItem('hy_admin_token'); location.reload(); };

function enterAdmin() {
  $('#loginGate').hidden = true;
  $('#adminShell').hidden = false;
  $('#adminName').textContent = S.user.name;
  buildNav();
  go(S.page);
}
function buildNav() {
  const perms = Array.isArray(S.user && S.user.perms) ? S.user.perms : null;
  const items = MENU.filter(([k]) => !perms || perms.includes(k));
  if (!items.some(([k]) => k === S.page)) S.page = items.length ? items[0][0] : 'dashboard';
  $('#sideNav').innerHTML = items.map(([k, ico, name]) => `<a href="javascript:;" data-k="${k}" class="${S.page === k ? 'on' : ''}"><span class="ico">${ico}</span>${name}</a>`).join('');
  document.querySelectorAll('#sideNav a').forEach(a => a.onclick = () => go(a.dataset.k));
}

function go(page) {
  S.page = page;
  document.querySelectorAll('#sideNav a').forEach(a => a.classList.toggle('on', a.dataset.k === page));
  $('#pageTitle').textContent = TITLES[page][0];
  $('#pageSub').textContent = TITLES[page][1];
  closeNav();
  renderPage();
}

/* 移动端侧边栏抽屉 */
function toggleNav(force) {
  const sb = document.querySelector('.sidebar'), mask = $('#sideMask');
  if (!sb) return;
  const open = force === undefined ? !sb.classList.contains('open') : !!force;
  sb.classList.toggle('open', open);
  if (mask) mask.classList.toggle('show', open);
  document.body.style.overflow = open ? 'hidden' : '';
}
function closeNav() { toggleNav(false); }
window.toggleNav = toggleNav;
window.closeNav = closeNav;

/* ---------------- 框架 ---------------- */
function setTabs(page, tabs, active) {
  return `<div class="tabs">${tabs.map(([k, t]) => `<div class="tab${active === k ? ' on' : ''}" onclick="switchTab('${page}','${k}')">${t}</div>`).join('')}</div>`;
}
window.switchTab = (page, k) => { S.tab[page] = k; renderPage(); };

/* 渲染序号：连续快速切页时，只让最后一次渲染写进页面 */
let renderSeq = 0;

async function renderPage() {
  const page = $('#page');
  const seq = ++renderSeq;
  page.innerHTML = '<div class="empty">加载中…</div>';
  try {
    if (S.page === 'dashboard') { if ((S.tab.dashboard || 'home') === 'profit') await renderProfit(page); else await renderDashboard(page); }
    else if (S.page === 'ops') await renderOps(page);
    else if (S.page === 'products') await renderProducts(page);
    else if (S.page === 'orders') await renderOrders(page);
    else if (S.page === 'dispatch') await renderDispatch(page);
    else if (S.page === 'inventory') await renderInventory(page);
    else if (S.page === 'marketing') await renderMarketing(page);
    else if (S.page === 'members') await renderMembers(page);
    else if (S.page === 'sales') await renderSales(page);
    else if (S.page === 'settings') await renderSettings(page);
    else if (S.page === 'system') await renderSystem(page);
  } catch (e) {
    if (seq === renderSeq) page.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    if (String(e.message) === '无管理权限' || e.message === '请先登录') { S.token = ''; localStorage.removeItem('hy_admin_token'); setTimeout(() => location.reload(), 800); }
  }
  if (seq === renderSeq) decorateTables();
}

/* 移动端把页面表格转成卡片：给每个 td 补 data-label，CSS 负责堆叠 */
function decorateTables() {
  if (window.innerWidth > 900) return;
  document.querySelectorAll('#page .panel table').forEach(t => {
    if (t.classList.contains('sc-grid') || t.closest('.modal')) return;
    const ths = [...t.querySelectorAll('thead th')].map(th => (th.textContent || '').trim());
    if (!ths.length) return;
    t.classList.add('mstack');
    t.querySelectorAll('tbody tr').forEach(tr => {
      [...tr.children].forEach((td, i) => {
        if (!td.hasAttribute('data-label')) td.setAttribute('data-label', i === 0 ? '' : (ths[i] || ''));
        if (i === 0 || td.querySelector(':scope > .td-v')) return;
        const w = document.createElement('span');
        w.className = 'td-v';
        while (td.firstChild) w.appendChild(td.firstChild);
        td.appendChild(w);
      });
    });
  });
}
window.addEventListener('resize', () => { if (window.innerWidth > 900) document.querySelectorAll('table.mstack').forEach(t => t.classList.remove('mstack')); });

/* ---------------- 数据看板（经营驾驶舱） ---------------- */
const DASH_PRESETS = [['today', '今日'], ['7', '近 7 日'], ['30', '近 30 日'], ['month', '本月'], ['custom', '自定义']];
function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function dashRange() {
  const preset = S.cache.dashRange || '30';
  const now = new Date();
  const to = ymd(now);
  if (preset === 'today') return { from: to, to };
  if (preset === '7') return { from: ymd(new Date(Date.now() - 6 * 864e5)), to };
  if (preset === '30') return { from: ymd(new Date(Date.now() - 29 * 864e5)), to };
  if (preset === 'month') return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to };
  return { from: S.cache.dashFrom || ymd(new Date(Date.now() - 29 * 864e5)), to: S.cache.dashTo || to };
}
async function renderDashboard(page) {
  const range = dashRange();
  const [ins, ov] = await Promise.all([
    api(`/api/admin/insight?from=${range.from}&to=${range.to}`),
    api('/api/admin/overview')
  ]);
  const k = ins.kpi, t = ins.todos;
  const maxSales = Math.max(1, ...ins.trend.map(x => x.sales));
  const catMax = Math.max(1, ...ins.cats.map(x => x.amount));
  const catColors = ['#16325b', '#2f6f9e', '#7fa5c4', '#b8924a', '#c9a55f', '#a9b3c4'];
  const rLabel = ins.range.from === ins.range.to ? ins.range.from : `${ins.range.from} ~ ${ins.range.to}`;

  page.innerHTML = setTabs('dashboard', [['home', '经营驾驶舱'], ['profit', '毛利月报']], 'home') + `
    <div class="toolbar">
      <div class="seg">${DASH_PRESETS.map(([v, n]) => `<button class="${(S.cache.dashRange || '30') === v ? 'on' : ''}" onclick="dashPreset('${v}')">${n}</button>`).join('')}</div>
      ${(S.cache.dashRange === 'custom') ? `<input type="date" id="dashFrom" value="${ins.range.from}"><span class="muted sep">至</span><input type="date" id="dashTo" value="${ins.range.to}"><button class="btn btn-sm btn-ghost" onclick="dashApply()">应用</button>` : ''}
      <span class="grow"></span><span class="muted" style="font-size:12.5px">统计区间 ${rLabel} · 按已付款订单计</span>
    </div>

    <div class="kpi-grid kpi-4">
      <div class="kpi"><div class="label"><i>💰</i>销售额</div><b>${money(k.sales)}</b><small>成本 ${money(k.cost)}</small></div>
      <div class="kpi"><div class="label"><i>📈</i>毛利</div><b>${money(k.gross)}</b><small>毛利率 ${k.grossRate}%</small></div>
      <div class="kpi"><div class="label"><i>🧾</i>订单数</div><b>${k.orders}</b><small>客单价 ${money(k.aov)}</small></div>
      <div class="kpi"><div class="label"><i>👥</i>成交客户</div><b>${k.customers}</b><small>新增 ${k.newCustomers} 家 · 复购率 ${k.repeatRate}%</small></div>
    </div>

    <div class="panel todo-panel">
      <div class="panel-head" style="margin-bottom:10px"><h3>今日待办</h3><span class="sub">点数字直接进入对应处理页</span></div>
      <div class="todo-grid">
        <a href="javascript:;" onclick="goTab('orders','paid')"><b>${t.pendingShip}</b><span>待发货</span></a>
        <a href="javascript:;" onclick="goTab('orders','pending')"><b>${t.pendingPay}</b><span>待付款</span></a>
        <a href="javascript:;" onclick="goTab('orders','monthly')"><b>${t.monthlyOverdue}</b><span>月结超期未结</span></a>
        <a href="javascript:;" onclick="goTab('inventory','ledger')"><b>${t.expiring}</b><span>近效期批次</span></a>
        <a href="javascript:;" onclick="goTab('dispatch','board')"><b>${t.dispatchException}</b><span>配送异常</span></a>
        <a href="javascript:;" onclick="goTab('inventory','stock')"><b>${t.lowStock}</b><span>库存偏低</span></a>
      </div>
    </div>

    <div class="grid-2" style="grid-template-columns:minmax(0,1.55fr) minmax(300px,1fr);align-items:start">
      <div class="panel">
        <div class="panel-head"><h3>销售与毛利趋势</h3><span class="sub">${ins.range.days <= 31 ? '按日' : '按月'} · 柱高为销售额</span></div>
        <div class="chart" style="height:250px">
          ${ins.trend.map((x, i) => `<div class="bar-wrap" title="销售额 ${x.sales} 元 / 毛利 ${x.gross} 元">
            <div class="bar" style="height:${Math.max(2, Math.round(x.sales / maxSales * 100))}%"><span class="val">${x.sales ? Math.round(x.sales) : ''}</span></div>
            <span class="day">${(i % (ins.trend.length > 20 ? 5 : (ins.trend.length > 12 ? 3 : 1)) === 0 || i === ins.trend.length - 1) ? x.label : ''}</span></div>`).join('') || '<div class="empty">区间内暂无订单</div>'}
        </div>
        <div class="trend-foot">毛利合计 <b>${money(k.gross)}</b> · 日均销售 <b>${money(ins.range.days ? k.sales / ins.range.days : 0)}</b></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>品类结构与毛利</h3></div>
        <table><thead><tr><th>品类</th><th>销售额</th><th>毛利</th><th>占比</th></tr></thead>
        <tbody>${ins.cats.map((x, i) => `<tr>
          <td><span class="dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px;background:${catColors[i % 6]}"></span>${esc(x.name)}</td>
          <td class="price">${money(x.amount)}</td>
          <td>${money(x.gross)}</td>
          <td style="min-width:72px"><div class="progress" style="margin:0"><i style="width:${Math.round(x.amount / catMax * 100)}%;background:${catColors[i % 6]}"></i></div></td>
        </tr>`).join('') || '<tr><td colspan="4"><div class="empty">区间内暂无销售</div></td></tr>'}</tbody></table>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>客户消费 TOP8</h3><span class="sub">按区间内实付金额</span></div>
        <table><thead><tr><th>客户</th><th>订单</th><th>金额</th><th>毛利</th><th>复购</th></tr></thead>
        <tbody>${ins.topCustomers.map(x => `<tr><td><b>${esc(x.name)}</b><br><small class="muted">${esc(x.phone)}</small></td><td>${x.orders}</td><td class="price">${money(x.amount)}</td><td>${money(x.gross)}</td><td>${x.repeat ? '<span class="badge b-green">是</span>' : '<span class="badge b-gray">首单</span>'}</td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">区间内暂无成交</div></td></tr>'}</tbody></table>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>业务员业绩</h3><span class="sub">按订单归属统计</span></div>
        <table><thead><tr><th>业务员</th><th>订单</th><th>金额</th><th>毛利</th></tr></thead>
        <tbody>${ins.salesRank.map(x => `<tr><td>${esc(x.name)}</td><td>${x.orders}</td><td class="price">${money(x.amount)}</td><td>${money(x.gross)}</td></tr>`).join('') || '<tr><td colspan="4"><div class="empty">区间内暂无业绩</div></td></tr>'}</tbody></table>
      </div>
    </div>

    <div class="grid-2 even">
      <div class="panel">
        <div class="panel-head"><h3>商品毛利 TOP10</h3><span class="sub">按区间内毛利贡献</span></div>
        <table style="table-layout:fixed"><colgroup><col style="width:40%"><col style="width:11%"><col style="width:19%"><col style="width:16%"><col style="width:14%"></colgroup><thead><tr><th>商品</th><th>销量</th><th>销售额</th><th>毛利</th><th>毛利率</th></tr></thead>
        <tbody>${ins.productMargins.map(x => `<tr><td>${esc(x.name)}</td><td>${x.qty}</td><td>${money(x.amount)}</td><td class="price">${money(x.gross)}</td><td>${x.rate}%</td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">区间内暂无销售</div></td></tr>'}</tbody></table>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>低毛利预警</h3><span class="sub">按售价与成本计算</span></div>
        <table style="table-layout:fixed"><colgroup><col style="width:40%"><col style="width:14%"><col style="width:14%"><col style="width:16%"><col style="width:16%"></colgroup><thead><tr><th>商品</th><th>售价</th><th>成本</th><th>毛利</th><th>毛利率</th></tr></thead>
        <tbody>${ins.lowMargin.map(x => `<tr><td>${esc(x.name)}</td><td>${money(x.price)}</td><td>${money(x.cost)}</td><td>${money(x.gross)}</td><td><span class="badge ${x.rate < 10 ? 'b-red' : x.rate < 20 ? 'b-gold' : 'b-gray'}">${x.rate}%</span></td></tr>`).join('')}</tbody></table>
        ${ins.lowMarginUnitSuspect ? `<div class="muted" style="font-size:11.5px;padding:8px 14px 10px">另有 ${ins.lowMarginUnitSuspect} 个品种成本与售价计价单位不一致，已先排除在预警外，需回 ERP 核对</div>` : ''}
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>最新订单</h3><a class="btn btn-sm btn-ghost" href="javascript:;" onclick="go('orders')">全部订单</a></div>
        <table><thead><tr><th>订单号</th><th>收货人</th><th>金额</th><th>状态</th><th>下单时间</th></tr></thead>
        <tbody>${ov.recent.map(o => `<tr><td>${o.orderNo}</td><td>${esc((o.address || {}).name || '-')}</td><td class="price">${money(o.pay)}</td><td><span class="badge ${orderBadgeClass(o)}">${orderStatusText(o)}</span></td><td class="muted">${new Date(o.createdAt).toLocaleString('zh-CN', { hour12: false })}</td></tr>`).join('')}</tbody></table>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>热销商品 TOP5</h3><span class="sub">所选区间真实成交件数</span></div>
        <table style="table-layout:fixed"><colgroup><col style="width:36%"><col style="width:17%"><col style="width:19%"><col style="width:14%"><col style="width:14%"></colgroup><thead><tr><th>商品</th><th>单价</th><th>毛利/件</th><th>销量</th><th>库存</th></tr></thead>
        <tbody>${ov.top.map(p => {
          const gross = Number(p.price || 0) - Number(p.cost || 0);
          const grossHtml = p.unitSuspect ? '<span class="muted" title="成本与售价计价单位不一致，需回 ERP 核对">—</span>' : money(gross);
          return `<tr><td><div class="goods-cell"><img src="${p.img}"><div>${esc(p.name)}</div></div></td><td>${money(p.price)}${p.fromPrice ? '<small class="muted"> 起</small>' : ''}</td><td>${grossHtml}</td><td>${p.sales}</td><td>${p.stock}</td></tr>`;
        }).join('')}</tbody></table>
      </div>
    </div>`;
}
window.dashPreset = v => {
  S.cache.dashRange = v;
  if (v !== 'custom') { S.cache.dashFrom = ''; S.cache.dashTo = ''; }
  renderPage();
};
window.dashApply = () => {
  S.cache.dashRange = 'custom';
  S.cache.dashFrom = $('#dashFrom').value;
  S.cache.dashTo = $('#dashTo').value;
  renderPage();
};
window.goTab = (page, tab) => { S.tab[page] = tab; go(page); };

/* ---------------- 商品管理 ---------------- */
/* ==================== 首页推荐位（手工置顶） ==================== */
async function renderHomePin(page) {
  const [d, st] = await Promise.all([api('/api/admin/products'), api('/api/admin/settings')]);
  S.cache.pinProds = (d && d.list) || [];
  const cfg = Object.assign({ enabled: true, only: false, ids: [] }, (st.settings || {}).homePin || {});
  if (!Array.isArray(S.cache.pinIds)) S.cache.pinIds = (cfg.ids || []).slice();
  if (!S.cache.pinFlags) S.cache.pinFlags = { enabled: cfg.enabled !== false, only: !!cfg.only };
  page.innerHTML = setTabs('products', [['list', '商品列表'], ['home', '首页装修'], ['cats', '分类管理'], ['agreement', '客户协议价']], 'home') + '<div id="decoBody"></div><div id="pinBody"></div>';
  pinRender();
  renderDeco();
}

function pinProductOf(id) {
  return (S.cache.pinProds || []).find(p => p.id === id) || null;
}

function pinRender() {
  const body = $('#pinBody');
  if (!body) return;
  const ids = S.cache.pinIds || [];
  const flags = S.cache.pinFlags || { enabled: true, only: false };
  const kw = String(S.cache.pinKw || '').trim();
  const chosen = new Set(ids);
  const pool = (S.cache.pinProds || []).filter(p => !chosen.has(p.id)
    && (!kw || String(p.name).includes(kw) || String(p.barcode || '').includes(kw)));
  const rows = ids.map((id, i) => {
    const p = pinProductOf(id);
    const pic = p ? (p.img || '/images/noimg.svg') : '/images/noimg.svg';
    return `<tr>
      <td><b>${i + 1}</b></td>
      <td>${p ? `<div class="goods-cell"><img src="${pic}"><div><b>${esc(p.name)}</b><br><small class="muted">${esc(p.sub || '')}</small></div></div>`
        : '<span class="muted">该商品已删除或不存在，保存时会被自动去掉</span>'}</td>
      <td>${p ? money(p.price) : '-'}</td>
      <td>${p ? (p.stock || 0) : '-'}</td>
      <td style="text-align:right">
        <button class="btn btn-sm btn-ghost" ${i === 0 ? 'disabled' : ''} onclick="pinMove('${id}',-1)">上移</button>
        <button class="btn btn-sm btn-ghost" ${i === ids.length - 1 ? 'disabled' : ''} onclick="pinMove('${id}',1)">下移</button>
        <button class="btn btn-sm btn-ghost" onclick="pinDel('${id}')">移除</button>
      </td>
    </tr>`;
  }).join('');
  body.innerHTML = `
    <div class="panel" style="padding:0;overflow:hidden">
      <div style="padding:18px 22px 6px" class="panel-head"><h3>首页推荐位</h3><span class="sub">指定商品固定在首页「热销榜单」前几位，顺序就是展示顺序</span></div>
      <div class="toolbar" style="padding:0 22px 10px">
        <label><input type="checkbox" ${flags.enabled ? 'checked' : ''} onchange="pinFlag('enabled', this.checked)">启用首页置顶</label>
        <label><input type="checkbox" ${flags.only ? 'checked' : ''} onchange="pinFlag('only', this.checked)">首页只展示这几个商品</label>
        <button class="btn btn-sm btn-ghost" onclick="pinAutoFill()">按销量填满 8 个</button>
        <button class="btn btn-sm btn-ghost" onclick="pinClear()">清空</button>
        <span class="grow"></span>
        <button class="btn btn-sm btn-primary" onclick="pinSave()">保存首页推荐</button>
      </div>
      <div style="padding:0 22px 10px;font-size:12.5px" class="muted">已选 <b>${ids.length}</b> / 8 个。不足 8 个时，其余位置按销量自动补满；「只展示这几个」打开后首页热销区就只显示这几个。</div>
      <table><thead><tr><th style="width:56px">位次</th><th>商品</th><th style="width:110px">售价</th><th style="width:90px">库存</th><th style="text-align:right;width:236px">调整</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5"><div class="empty">还没有指定商品，在下面搜索后加入</div></td></tr>'}</tbody></table>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:16px 22px" class="panel-head"><h3>添加商品</h3><span class="sub">共 ${(S.cache.pinProds || []).length} 个商品，最多显示 20 个匹配</span></div>
      <div class="toolbar" style="padding:0 22px 12px">
        <input id="pinKw" placeholder="搜商品名或条码" value="${esc(kw)}" style="width:260px" onkeydown="if(event.key==='Enter')pinSearch()">
        <button class="btn btn-sm btn-primary" onclick="pinSearch()">搜索</button>
        <button class="btn btn-sm btn-ghost" onclick="pinSearchClear()">清空条件</button>
      </div>
      <table><thead><tr><th>商品</th><th style="width:110px">售价</th><th style="width:90px">库存</th><th style="text-align:right;width:110px">操作</th></tr></thead>
      <tbody>${pool.slice(0, 20).map(p => `<tr>
        <td><div class="goods-cell"><img src="${p.img || '/images/noimg.svg'}"><div><b>${esc(p.name)}</b><br><small class="muted">${esc(p.sub || '')}</small></div></div></td>
        <td>${money(p.price)}</td><td>${p.stock || 0}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="pinAdd('${p.id}')">加入</button></td>
      </tr>`).join('') || '<tr><td colspan="4"><div class="empty">没有可添加的商品</div></td></tr>'}</tbody></table>
    </div>`;
}

window.pinSearch = () => {
  const el = $('#pinKw');
  S.cache.pinKw = el ? el.value : '';
  pinRender();
};
window.pinSearchClear = () => { S.cache.pinKw = ''; pinRender(); };
window.pinFlag = (k, v) => {
  S.cache.pinFlags = Object.assign({ enabled: true, only: false }, S.cache.pinFlags || {}, { [k]: !!v });
  pinRender();
};
window.pinAdd = id => {
  const ids = S.cache.pinIds || [];
  if (ids.includes(id)) return;
  if (ids.length >= 8) return toast('最多置顶 8 个商品，先移除一个');
  ids.push(id);
  S.cache.pinIds = ids;
  pinRender();
};
window.pinDel = id => {
  S.cache.pinIds = (S.cache.pinIds || []).filter(x => x !== id);
  pinRender();
};
window.pinMove = (id, dir) => {
  const ids = (S.cache.pinIds || []).slice();
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  ids[i] = ids[j];
  ids[j] = id;
  S.cache.pinIds = ids;
  pinRender();
};
window.pinClear = () => { S.cache.pinIds = []; pinRender(); };
window.pinAutoFill = () => {
  const top = (S.cache.pinProds || []).slice()
    .sort((a, b) => Number(b.sales || 0) - Number(a.sales || 0))
    .slice(0, 8).map(p => p.id);
  S.cache.pinIds = top;
  pinRender();
  toast('已按销量放入 8 个，可再手动调整顺序');
};
window.pinSave = async () => {
  try {
    const flags = S.cache.pinFlags || { enabled: true, only: false };
    const d = await api('/api/admin/settings', { method: 'PUT', body: { settings: { homePin: {
      enabled: !!flags.enabled, only: !!flags.only, ids: (S.cache.pinIds || []).slice()
    } } } });
    const saved = (d.settings && d.settings.homePin) || {};
    S.cache.pinIds = (saved.ids || []).slice();
    S.cache.pinFlags = { enabled: saved.enabled !== false, only: !!saved.only };
    pinRender();
    if (!saved.ids || !saved.ids.length) toast('已保存：首页恢复按销量自动展示');
    else if (!saved.enabled) toast('已保存，但还没启用——勾选「启用首页置顶」才会生效');
    else toast('首页推荐已保存（' + saved.ids.length + ' 个），前台刷新即可看到');
  } catch (e) { toast(e.message); }
};

/* ==================== 首页装修：楼层顺序 / 文案 / 条数 / 运营精选 ==================== */
const DECO_NAME = { cats: '商品分类', deals: '整件特惠', hot: '热销榜单', fresh: '新品上架', pick: '运营精选' };

async function renderDeco() {
  const box = $('#decoBody');
  if (!box) return;
  if (!S.cache.deco) {
    try {
      const r = await api('/api/admin/home-layout');
      S.cache.deco = (r.layout || []).map(s => Object.assign({}, s));
    } catch (e) {
      box.innerHTML = `<div class="panel"><div class="empty">装修数据加载失败：${esc(e.message)}</div></div>`;
      return;
    }
  }
  if (!S.cache.pinProds) {
    try { const d = await api('/api/admin/products'); S.cache.pinProds = (d && d.list) || []; } catch (e) { S.cache.pinProds = []; }
  }
  if (!S.cache.pickIds) {
    const p = (S.cache.deco || []).find(s => s.id === 'pick');
    S.cache.pickIds = ((p && p.ids) || []).slice();
  }
  const lay = S.cache.deco || [];
  const rows = lay.map((s, i) => {
    const isCats = s.id === 'cats', isPick = s.id === 'pick';
    return `<tr>
      <td><b>${i + 1}</b></td>
      <td><b>${DECO_NAME[s.id] || s.id}</b>${isPick ? `<br><small class="muted">已选 ${(S.cache.pickIds || []).length} 个</small>` : ''}</td>
      <td><input class="deco-t" data-id="${s.id}" value="${esc(s.title)}" style="width:130px" maxlength="20"></td>
      <td><input class="deco-s" data-id="${s.id}" value="${esc(s.sub || '')}" style="width:190px" maxlength="40"></td>
      <td>${isCats ? '<span class="muted">全部</span>' : `<input class="deco-n" data-id="${s.id}" type="number" min="1" max="24" value="${s.n || 4}" style="width:66px">`}</td>
      <td><input type="checkbox" class="deco-on" data-id="${s.id}" ${s.on !== false ? 'checked' : ''}></td>
      <td style="text-align:right;white-space:nowrap">
        ${isPick ? `<button class="btn btn-sm btn-ghost" onclick="decoPickOpen()">选品种</button>` : ''}
        <button class="btn btn-sm btn-ghost" ${i === 0 ? 'disabled' : ''} onclick="decoMove('${s.id}',-1)">上移</button>
        <button class="btn btn-sm btn-ghost" ${i === lay.length - 1 ? 'disabled' : ''} onclick="decoMove('${s.id}',1)">下移</button>
      </td>
    </tr>`;
  }).join('');
  box.innerHTML = `
    <div class="panel" style="padding:0;overflow:hidden">
      <div style="padding:18px 22px 6px" class="panel-head"><h3>首页楼层装修</h3><span class="sub">顺序即前台从上到下的顺序；关掉「显示」这一层就不出现在首页</span></div>
      <div class="toolbar" style="padding:0 22px 10px">
        <span class="muted" style="font-size:12.5px">标题、副标题可改成当期活动话术；条数是这一层最多放几个商品</span>
        <span class="grow"></span>
        <button class="btn btn-sm btn-ghost" onclick="decoReset()">恢复默认</button>
        <button class="btn btn-sm btn-primary" onclick="decoSave()">保存装修</button>
      </div>
      <table><thead><tr><th style="width:52px">顺序</th><th style="width:130px">楼层</th><th>标题</th><th>副标题</th><th style="width:80px">条数</th><th style="width:60px">显示</th><th style="text-align:right;width:250px">调整</th></tr></thead>
      <tbody>${rows}</tbody></table>
    </div>`;
}

window.decoCollect = () => {
  const lay = S.cache.deco || [];
  document.querySelectorAll('.deco-t').forEach(el => {
    const s = lay.find(x => x.id === el.dataset.id); if (s) s.title = el.value.trim();
  });
  document.querySelectorAll('.deco-s').forEach(el => {
    const s = lay.find(x => x.id === el.dataset.id); if (s) s.sub = el.value.trim();
  });
  document.querySelectorAll('.deco-n').forEach(el => {
    const s = lay.find(x => x.id === el.dataset.id);
    if (s) s.n = Math.min(24, Math.max(1, Number(el.value) || 4));
  });
  document.querySelectorAll('.deco-on').forEach(el => {
    const s = lay.find(x => x.id === el.dataset.id); if (s) s.on = el.checked;
  });
};
window.decoMove = (id, dir) => {
  decoCollect();
  const lay = S.cache.deco || [];
  const i = lay.findIndex(x => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= lay.length) return;
  const tmp = lay[i]; lay[i] = lay[j]; lay[j] = tmp;
  S.cache.deco = lay; renderDeco();
};
window.decoReset = async () => {
  S.cache.deco = null;
  try { const r = await api('/api/admin/home-layout'); S.cache.deco = (r.layout || []).map(s => Object.assign({}, s)); } catch (e) {}
  renderDeco();
  toast('已还原为线上当前配置（点保存前不会改动前台）');
};
window.decoSave = async () => {
  decoCollect();
  const layout = (S.cache.deco || []).map(s => ({
    id: s.id, on: s.on !== false, title: s.title, sub: s.sub, n: s.n || 4,
    ids: s.id === 'pick' ? (S.cache.pickIds || []).slice() : []
  }));
  try {
    const r = await api('/api/admin/home-layout', { method: 'PUT', body: { layout } });
    S.cache.deco = (r.layout || []).map(s => Object.assign({}, s));
    renderDeco();
    toast('首页装修已保存，前台刷新即可看到');
  } catch (e) { toast(e.message); }
};

window.decoPickOpen = () => {
  openModal(`<h3>运营精选 · 指定主推品种</h3>
    <div class="muted" style="font-size:12.5px;margin-bottom:10px">按下面的顺序展示在前台「运营精选」楼层；下架或停售的品种自动跳过。改完点上方「保存装修」才生效。</div>
    <div id="dpWrap"></div>`);
  decoPickPaint();
};
window.decoPickPaint = () => {
  const wrap = $('#dpWrap');
  if (!wrap) return;
  const ids = S.cache.pickIds || [];
  const pool = S.cache.pinProds || [];
  const kw = String(S.cache.dpKw || '').trim();
  const map = new Map(pool.map(p => [p.id, p]));
  const chosen = ids.map(id => map.get(id)).filter(Boolean);
  const cand = pool.filter(p => !ids.includes(p.id) && (!kw || String(p.name).includes(kw) || String(p.barcode || '').includes(kw))).slice(0, 20);
  wrap.innerHTML = `
    <div style="font-size:12.5px;margin-bottom:6px"><b>已选 ${ids.length} 个</b> <span class="muted">（最多 24 个）</span></div>
    <div style="max-height:210px;overflow:auto;border:1px solid #e6e9f0;border-radius:8px">
      <table><tbody>${chosen.map((p, i) => `<tr>
        <td style="width:46px"><b>${i + 1}</b></td>
        <td><div class="goods-cell"><img src="${p.img || '/images/noimg.svg'}"><div><b>${esc(p.name)}</b><br><small class="muted">${money(p.price)} · 库存 ${p.stock || 0}</small></div></div></td>
        <td style="text-align:right;width:190px;white-space:nowrap">
          <button class="btn btn-sm btn-ghost" ${i === 0 ? 'disabled' : ''} onclick="decoPickMove('${p.id}',-1)">上移</button>
          <button class="btn btn-sm btn-ghost" ${i === chosen.length - 1 ? 'disabled' : ''} onclick="decoPickMove('${p.id}',1)">下移</button>
          <button class="btn btn-sm btn-ghost" onclick="decoPickDel('${p.id}')">移除</button>
        </td></tr>`).join('') || '<tr><td><div class="empty">还没有选品种</div></td></tr>'}</tbody></table>
    </div>
    <div class="toolbar" style="margin-top:12px">
      <input id="dpKw" placeholder="搜商品名或条码" value="${esc(kw)}" style="width:220px" onkeydown="if(event.key==='Enter')decoPickSearch()">
      <button class="btn btn-sm btn-primary" onclick="decoPickSearch()">搜索</button>
      <button class="btn btn-sm btn-ghost" onclick="decoPickSearchClear()">清空条件</button>
      <span class="grow"></span>
      <button class="btn btn-sm btn-primary" onclick="decoPickClose()">完成</button>
    </div>
    <table><thead><tr><th>可添加商品</th><th style="width:110px">售价</th><th style="width:80px">库存</th><th style="text-align:right;width:90px">操作</th></tr></thead>
    <tbody>${cand.map(p => `<tr>
      <td><div class="goods-cell"><img src="${p.img || '/images/noimg.svg'}"><div><b>${esc(p.name)}</b><br><small class="muted">${esc(p.sub || '')}</small></div></div></td>
      <td>${money(p.price)}</td><td>${p.stock || 0}</td>
      <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="decoPickAdd('${p.id}')">加入</button></td>
    </tr>`).join('') || '<tr><td colspan="4"><div class="empty">没有可添加的商品</div></td></tr>'}</tbody></table>`;
};
window.decoPickSearch = () => { const el = $('#dpKw'); S.cache.dpKw = el ? el.value : ''; decoPickPaint(); };
window.decoPickSearchClear = () => { S.cache.dpKw = ''; decoPickPaint(); };
window.decoPickAdd = id => {
  decoCollect();
  const ids = S.cache.pickIds || [];
  if (ids.length >= 24) return toast('运营精选最多 24 个，先移除一个');
  if (!ids.includes(id)) ids.push(id);
  S.cache.pickIds = ids; decoPickPaint(); renderDeco();
};
window.decoPickDel = id => { decoCollect(); S.cache.pickIds = (S.cache.pickIds || []).filter(x => x !== id); decoPickPaint(); renderDeco(); };
window.decoPickMove = (id, dir) => {
  decoCollect();
  const ids = (S.cache.pickIds || []).slice();
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  ids[i] = ids[j]; ids[j] = id; S.cache.pickIds = ids;
  decoPickPaint(); renderDeco();
};
window.decoPickClose = () => { closeModal(); renderDeco(); };

// 商品列表行内快捷置顶 / 取消置顶
window.pinQuick = async id => {
  try {
    const sp = await api('/api/admin/settings');
    const hp = (sp.settings || {}).homePin || {};
    const ids = (hp.ids || []).slice();
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1);
    else {
      if (ids.length >= 8) return toast('首页最多置顶 8 个，先到「首页推荐」里移除一个');
      ids.push(id);
    }
    await api('/api/admin/settings', { method: 'PUT', body: { settings: { homePin: {
      enabled: ids.length ? true : hp.enabled !== false, only: !!hp.only, ids
    } } } });
    toast(i >= 0 ? '已取消置顶' : '已置顶到首页第 ' + ids.length + ' 位，可在「首页推荐」调顺序');
    renderPage();
  } catch (e) { toast(e.message); }
};

async function renderProducts(page) {
  const tab = S.tab.products || 'list';
  if (tab === 'home') return renderHomePin(page);
  const qs = new URLSearchParams();
  if (S.cache.pKeyword) qs.set('keyword', S.cache.pKeyword);
  if (S.cache.pCat) qs.set('cat', S.cache.pCat);
  const d = await api('/api/admin/products?' + qs.toString());
  S.cache.products = d;
  let pinIds = [];
  try { const sp = await api('/api/admin/settings'); pinIds = ((sp.settings || {}).homePin || {}).ids || []; } catch (e) { pinIds = []; }
  const status = S.cache.pStatus || '';
  const sort = S.cache.pSort || 'default';
  const grossOf = p => Number(p.price || 0) - Number(p.cost || 0);
  const rateOf = p => Number(p.price) > 0 ? grossOf(p) / Number(p.price) : 0;
  let rows = d.list.slice();
  if (status) rows = rows.filter(p => p.status === status);
  const sorters = {
    rate_asc: (a, b) => rateOf(a) - rateOf(b),
    gross_desc: (a, b) => grossOf(b) - grossOf(a),
    sales_desc: (a, b) => Number(b.sales) - Number(a.sales),
    stock_asc: (a, b) => Number(a.stock) - Number(b.stock),
    price_desc: (a, b) => Number(b.price) - Number(a.price)
  };
  if (sorters[sort]) rows.sort(sorters[sort]);
  const size = 15;
  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  const pageNo = Math.min(Math.max(1, Number(S.cache.pPage || 1)), totalPages);
  const view = rows.slice((pageNo - 1) * size, pageNo * size);
  S.cache.pSel = S.cache.pSel || [];
  const sel = S.cache.pSel;
  if (tab === 'cats') {
    page.innerHTML = setTabs('products', [['list', '商品列表'], ['home', '首页装修'], ['cats', '分类管理'], ['agreement', '客户协议价']], 'cats') + `
      <div class="panel">
        <div class="panel-head"><h3>商品分类</h3><button class="btn btn-sm btn-primary" onclick="editCategory()">＋ 新增分类</button></div>
        <div class="muted" style="font-size:12.5px;padding:0 22px 10px">前台首页分类区按这里的顺序从左到右展示；「隐藏」只是不露出这一格，分类下商品照常可搜可买</div>
        <table><thead><tr><th style="width:52px">顺序</th><th style="width:60px">图标</th><th>分类名称</th><th>描述</th><th style="width:80px">商品数</th><th style="width:70px">前台</th><th style="text-align:right;width:260px">操作</th></tr></thead>
        <tbody>${d.categories.map((c, i) => {
          const n = d.list.filter(p => p.catId === c.id).length;
          return `<tr>
            <td><b>${i + 1}</b></td>
            <td style="font-size:18px">${c.icon || '📦'}</td>
            <td><b>${esc(c.name)}</b></td>
            <td class="muted">${esc(c.desc || '')}</td>
            <td>${n}</td>
            <td>${c.hidden ? '<span class="tag tag-gold">已隐藏</span>' : '<span class="tag tag-green">展示中</span>'}</td>
            <td style="text-align:right;white-space:nowrap">
              <button class="btn btn-sm btn-ghost" ${i === 0 ? 'disabled' : ''} onclick="catMove('${c.id}',-1)">上移</button>
              <button class="btn btn-sm btn-ghost" ${i === d.categories.length - 1 ? 'disabled' : ''} onclick="catMove('${c.id}',1)">下移</button>
              <button class="btn btn-sm btn-ghost" onclick="catEdit('${c.id}')">编辑</button>
              <button class="btn btn-sm btn-ghost" onclick="catToggle('${c.id}',${c.hidden ? 'false' : 'true'})">${c.hidden ? '显示' : '隐藏'}</button>
              <button class="btn btn-sm btn-ghost" onclick="catDel('${c.id}')">删除</button>
            </td></tr>`;
        }).join('')}</tbody></table>
      </div>`;
    return;
  }
  if (tab === 'agreement') {
    const ag = await api('/api/admin/agreements');
    page.innerHTML = setTabs('products', [['list', '商品列表'], ['home', '首页装修'], ['cats', '分类管理'], ['agreement', '客户协议价']], 'agreement') + `
      <div class="toolbar">
        <span class="muted" style="font-size:12.5px">协议价按「客户 + 品种 + 规格」设置，下单自动与客户等级价取更低者，到期自动失效</span>
        <span class="grow"></span>
        <button class="btn btn-sm btn-ghost" onclick="aggImport()">批量导入</button>
        <button class="btn btn-sm btn-primary" onclick="aggCreate()">＋ 新增协议价</button>
      </div>
      <div class="panel" style="padding:0;overflow:hidden">
        <table><thead><tr><th>客户</th><th>商品</th><th>规格</th><th>原价</th><th>协议价</th><th>有效期</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${(ag.list || []).map(a => `<tr>
          <td><b>${esc(a.customer)}</b><br><small class="muted">${esc(a.phone)}</small></td>
          <td>${esc(a.product)}</td>
          <td class="muted">${esc(a.spec || '全部规格')}</td>
          <td class="muted" style="text-decoration:line-through">${money(a.listPrice)}</td>
          <td class="price">${money(a.price)}</td>
          <td class="muted"><small>${a.start || '即日'} ~ ${a.end || '长期'}</small></td>
          <td><span class="badge ${a.status === 'on' ? 'b-green' : 'b-gray'}">${a.status === 'on' ? '生效中' : '已失效'}</span></td>
          <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="aggEdit('${a.id}', ${a.price})">改价</button>
            <button class="btn btn-sm btn-danger" onclick="aggDel('${a.id}')">删除</button></td>
        </tr>`).join('') || '<tr><td colspan="8"><div class="empty">还没有协议价，点右上角新增或批量导入</div></td></tr>'}</tbody></table>
      </div>`;
    return;
  }
  page.innerHTML = setTabs('products', [['list', '商品列表'], ['home', '首页装修'], ['cats', '分类管理'], ['agreement', '客户协议价']], 'list') + `
    <div class="toolbar">
      <input id="pKeyword" placeholder="搜索商品名称" value="${esc(S.cache.pKeyword || '')}">
      <select id="pCat"><option value="">全部分类</option>${d.categories.map(c => `<option value="${c.id}" ${S.cache.pCat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select id="pStatus"><option value="">全部状态</option><option value="on" ${status === 'on' ? 'selected' : ''}>在售</option><option value="off" ${status === 'off' ? 'selected' : ''}>已下架</option></select>
      <select id="pSort">
        <option value="default" ${sort === 'default' ? 'selected' : ''}>默认排序</option>
        <option value="rate_asc" ${sort === 'rate_asc' ? 'selected' : ''}>毛利率从低到高</option>
        <option value="gross_desc" ${sort === 'gross_desc' ? 'selected' : ''}>毛利额从高到低</option>
        <option value="sales_desc" ${sort === 'sales_desc' ? 'selected' : ''}>销量从高到低</option>
        <option value="stock_asc" ${sort === 'stock_asc' ? 'selected' : ''}>库存从低到高</option>
        <option value="price_desc" ${sort === 'price_desc' ? 'selected' : ''}>售价从高到低</option>
      </select>
      <button class="btn btn-sm btn-ghost" onclick="searchProducts()">查询</button>
      <span class="grow"></span>
      <button class="btn btn-sm btn-ghost" onclick="importProducts()">批量导入</button>
      <button class="btn btn-sm btn-ghost" onclick="exportProducts()">导出 CSV</button>
      <button class="btn btn-sm btn-primary" onclick="editProduct()">＋ 新增商品</button>
    </div>
    <div class="stat-strip">
      <span>商品 <b>${d.summary.count}</b></span>
      <span>在售 <b>${d.summary.onSale}</b></span>
      <span>库存件数 <b>${d.summary.stockQty}</b></span>
      <span>库存成本 <b>${money(d.summary.stockCost)}</b></span>
      <span>库存售价 <b>${money(d.summary.stockSale)}</b></span>
      <span>潜在毛利 <b class="good">${money(d.summary.stockSale - d.summary.stockCost)}</b></span>
    </div>
    <div class="batch-bar" id="pBatchBar"><span class="sel-text">已选 0 项</span>
      <button class="btn btn-sm btn-ghost" onclick="batchProduct('on')">批量上架</button>
      <button class="btn btn-sm btn-ghost" onclick="batchProduct('off')">批量下架</button>
      <button class="btn btn-sm btn-ghost" onclick="openBatchValue('price')">批量调价</button>
      <button class="btn btn-sm btn-ghost" onclick="openBatchValue('cost')">批量改成本</button>
      <button class="btn btn-sm btn-ghost" onclick="clearProductSel()">取消选择</button>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th style="width:36px"><input type="checkbox" id="pAll" onclick="toggleAllProducts(this.checked)"></th><th>商品</th><th>分类</th><th>售价 / 划线价</th><th>成本</th><th>毛利</th><th>库存</th><th>销量</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${view.map(p => {
        const gross = Number(p.price || 0) - Number(p.cost || 0);
        const rate = Number(p.price) > 0 ? Math.round(gross / Number(p.price) * 1000) / 10 : 0;
        return `<tr>
        <td><input type="checkbox" class="pck" data-id="${p.id}" ${sel.includes(p.id) ? 'checked' : ''} onclick="toggleProductSel('${p.id}', this.checked)"></td>
        <td><div class="goods-cell"><img src="${p.img}"><div><b>${esc(p.name)}</b>${pinIds.indexOf(p.id) >= 0 ? ` <span class="tag tag-gold" title="已固定在首页热销第 ${pinIds.indexOf(p.id) + 1} 位">置顶${pinIds.indexOf(p.id) + 1}</span>` : ''}${p.saleScope && p.saleScope.mode && p.saleScope.mode !== 'all' ? ` <span class="tag tag-gold" title="${esc((p.saleScope.regions || []).join('、'))}">${p.saleScope.mode === 'allow' ? '限区可售' : '区域禁售'}</span>` : ''}${p.saleScope && p.saleScope.channel === 'terminal' ? ' <span class="tag tag-gold" title="仅限第三终端（药店、诊所、卫生站）下单">限终端</span>' : ''}${p.saleScope && p.saleScope.channel === 'commercial' ? ' <span class="tag tag-gold" title="仅限商业公司调拨">限商业</span>' : ''}<br><small class="muted">${esc(p.sub)}</small></div></div></td>
        <td>${esc((d.categories.find(c => c.id === p.catId) || {}).name || '-')}</td>
        <td><span class="price">${money(p.price)}</span><br><small class="muted" style="text-decoration:line-through">${money(p.marketPrice)}</small></td>
        <td>${money(p.cost)}</td>
        <td><b>${money(gross)}</b><br><span class="badge ${rate < 10 ? 'b-red' : rate < 20 ? 'b-gold' : 'b-green'}">${rate}%</span></td>
        <td>${p.stock}${p.stock < ((d.stockCfg || {}).low || 10) ? ' <span class="badge b-red">偏低</span>' : ''}</td>
        <td>${p.sales}</td>
        <td><span class="badge ${p.status === 'on' ? 'b-green' : 'b-gray'}">${p.status === 'on' ? '在售' : '已下架'}</span></td>
        <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="pinQuick('${p.id}')">${pinIds.indexOf(p.id) >= 0 ? '取消置顶' : '置顶'}</button>
          <button class="btn btn-sm btn-ghost" onclick="editProduct('${p.id}')">编辑</button>
          <button class="btn btn-sm btn-ghost" onclick="openDocs('${p.id}','${esc(p.name).replace(/'/g, '')}')">资质</button>
        <button class="btn btn-sm btn-ghost" onclick="openTiers('${p.id}')">阶梯价</button>
        <button class="btn btn-sm btn-ghost" onclick="openMeta('${p.id}','${esc(p.name).replace(/'/g, '')}')">找药资料</button>
          <button class="btn btn-sm btn-ghost" onclick="toggleProduct('${p.id}','${p.status}')">${p.status === 'on' ? '下架' : '上架'}</button>
          <button class="btn btn-sm btn-danger" onclick="delProduct('${p.id}')">删除</button></td>
      </tr>`;
      }).join('') || '<tr><td colspan="10"><div class="empty">暂无商品</div></td></tr>'}</tbody></table>
      <div class="pager"><span class="muted">共 ${rows.length} 条 · 第 ${pageNo}/${totalPages} 页</span><span class="grow"></span>
        <button class="btn btn-sm btn-ghost" ${pageNo <= 1 ? 'disabled' : ''} onclick="productPage(${pageNo - 1})">上一页</button>
        <button class="btn btn-sm btn-ghost" ${pageNo >= totalPages ? 'disabled' : ''} onclick="productPage(${pageNo + 1})">下一页</button>
      </div>
    </div>`;
  const bar = $('#pBatchBar');
  const paintSel = () => {
    if (!bar) return;
    bar.querySelector('.sel-text').textContent = `已选 ${sel.length} 项`;
    bar.classList.toggle('on', sel.length > 0);
  };
  paintSel();
  window.searchProducts = () => {
    S.cache.pKeyword = $('#pKeyword').value.trim();
    S.cache.pCat = $('#pCat').value;
    S.cache.pStatus = $('#pStatus').value;
    S.cache.pSort = $('#pSort').value;
    S.cache.pPage = 1;
    renderPage();
  };
  page.querySelector('#pKeyword').onkeydown = e => { if (e.key === 'Enter') searchProducts(); };
  page.querySelector('#pStatus').onchange = () => { S.cache.pStatus = $('#pStatus').value; S.cache.pPage = 1; renderPage(); };
  page.querySelector('#pSort').onchange = () => { S.cache.pSort = $('#pSort').value; S.cache.pPage = 1; renderPage(); };
  window.__paintSel = paintSel;
}

window.productPage = n => { S.cache.pPage = n; renderPage(); };
window.toggleProductSel = (id, checked) => {
  const sel = S.cache.pSel || (S.cache.pSel = []);
  const i = sel.indexOf(id);
  if (checked && i < 0) sel.push(id);
  if (!checked && i >= 0) sel.splice(i, 1);
  const all = $('#pAll');
  const boxes = [...document.querySelectorAll('.pck')];
  if (all) all.checked = boxes.length > 0 && boxes.every(b => b.checked);
  if (window.__paintSel) window.__paintSel();
};
window.toggleAllProducts = checked => {
  const boxes = [...document.querySelectorAll('.pck')];
  S.cache.pSel = checked ? boxes.map(b => b.dataset.id) : [];
  boxes.forEach(b => { b.checked = checked; });
  const all = $('#pAll');
  if (all) all.checked = checked;
  if (window.__paintSel) window.__paintSel();
};
window.clearProductSel = () => {
  S.cache.pSel = [];
  document.querySelectorAll('.pck').forEach(b => { b.checked = false; });
  const all = $('#pAll'); if (all) all.checked = false;
  if (window.__paintSel) window.__paintSel();
};
window.batchProduct = async action => {
  const ids = S.cache.pSel || [];
  if (!ids.length) return toast('请先勾选商品');
  if (action === 'off' && !confirm(`确定下架 ${ids.length} 个商品？下架后前台不可购买。`)) return;
  try {
    const r = await api('/api/admin/products/batch', { method: 'POST', body: { ids, action } });
    toast(`已处理 ${r.updated} 个商品`);
    S.cache.pSel = []; renderPage();
  } catch (e) { toast(e.message); }
};
window.openBatchValue = kind => {
  const ids = S.cache.pSel || [];
  if (!ids.length) return toast('请先勾选商品');
  const isPrice = kind === 'price';
  openModal(`<h3>批量${isPrice ? '调价' : '修改成本'}（${ids.length} 个商品）</h3>
    <div class="field"><label>调整方式</label>
      <select id="bvMode"><option value="pct">按比例调整（%）</option><option value="set">统一定额（元）</option></select></div>
    <div class="field"><label id="bvLabel">调整幅度（正数上调、负数下调）</label><input id="bvValue" type="number" step="0.01" placeholder="如 5 表示上调 5%，-10 表示下调 10%"></div>
    <p class="muted" style="font-size:12px">${isPrice ? '改售价会同步调整各规格价格，划线价不会低于新售价。' : '改成本只影响毛利统计，不影响前台售价。'}</p>
    <button class="btn btn-primary" style="margin-top:12px" onclick="doBatchValue('${kind}')">确认执行</button>`);
  $('#bvMode').onchange = () => {
    const pct = $('#bvMode').value === 'pct';
    $('#bvLabel').textContent = pct ? '调整幅度（正数上调、负数下调）' : (isPrice ? '统一售价（元）' : '统一成本（元）');
  };
};
window.doBatchValue = async kind => {
  const ids = S.cache.pSel || [];
  const mode = $('#bvMode').value;
  const value = Number($('#bvValue').value);
  if (!ids.length) return toast('请先勾选商品');
  if (!Number.isFinite(value) || value === 0) return toast('请输入有效数值');
  try {
    const r = await api('/api/admin/products/batch', { method: 'POST', body: { ids, action: kind, mode, value } });
    closeModal(); toast(`已更新 ${r.updated} 个商品`); S.cache.pSel = []; renderPage();
  } catch (e) { toast(e.message); }
};
window.exportProducts = async () => {
  try {
    const res = await fetch('/api/admin/products/export', { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) throw new Error('导出失败，请重新登录后重试');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `商品清单_${dayLocal()}.csv`;
    a.click(); URL.revokeObjectURL(url);
    toast('已导出 CSV');
  } catch (e) { toast(e.message); }
};
window.importProducts = () => {
  openModal(`<h3>批量导入商品</h3>
    <p class="muted" style="font-size:12.5px">按表头导入，可先「导出 CSV」拿到模板。表头需包含：商品名称、售价；可选：商品ID、分类、成本价、库存、状态。带商品ID或同名商品会被更新，其余为新增。</p>
    <div class="field" style="margin-top:12px"><label>选择 CSV 文件</label><input type="file" id="impFile" accept=".csv,text/csv"></div>
    <div class="field"><label>或直接粘贴内容</label><textarea id="impText" rows="8" placeholder="商品名称,分类,售价,成本价,库存&#10;布洛芬缓释胶囊,家庭常备,19.9,14.3,320"></textarea></div>
    <button class="btn btn-primary" onclick="doImportProducts()">开始导入</button>`);
  $('#impFile').onchange = async () => {
    const f = $('#impFile').files && $('#impFile').files[0];
    if (!f) return;
    $('#impText').value = await f.text();
  };
};
window.doImportProducts = async () => {
  const csv = $('#impText').value.trim();
  if (!csv) return toast('请选择文件或粘贴内容');
  try {
    const r = await api('/api/admin/products/import', { method: 'POST', body: { csv } });
    closeModal(); toast(`导入完成：新增 ${r.created}、更新 ${r.updated}、跳过 ${r.skipped}`); renderPage();
  } catch (e) { toast(e.message); }
};

window.toggleProduct = async (id, status) => {
  await api('/api/admin/products/' + id + '/status', { method: 'POST', body: { status: status === 'on' ? 'off' : 'on' } });
  toast('状态已更新'); renderPage();
};
window.delProduct = async id => {
  if (!confirm('删除后不可恢复，确定删除该商品？')) return;
  await api('/api/admin/products/' + id, { method: 'DELETE' }); toast('商品已删除'); renderPage();
};

const PROVS = ['北京市', '天津市', '上海市', '重庆市', '广东省', '广西壮族自治区', '海南省', '福建省', '浙江省', '江苏省', '山东省', '河北省', '山西省', '内蒙古自治区', '辽宁省', '吉林省', '黑龙江省', '安徽省', '江西省', '河南省', '湖北省', '湖南省', '四川省', '贵州省', '云南省', '西藏自治区', '陕西省', '甘肃省', '青海省', '宁夏回族自治区', '新疆维吾尔自治区', '香港特别行政区', '澳门特别行政区', '台湾省'];

function scopeEditor(p) {
  const sc = (p && p.saleScope) || { mode: 'all', regions: [] };
  const ch = sc.channel === 'terminal' || sc.channel === 'commercial' ? sc.channel : 'all';
  const provs = Array.from(new Set((sc.regions || []).map(r => String(r).split(' ')[0]).filter(Boolean)));
  const cities = (sc.regions || []).filter(r => String(r).includes(' '));
  return `<div class="field scope-box">
    <label>渠道限售（能不能卖给商业公司 / 第三终端）</label>
    <select id="fScopeChannel" onchange="scopeChannelChange()">
      <option value="all" ${ch === 'all' ? 'selected' : ''}>全渠道可售（商业公司 + 第三终端）</option>
      <option value="terminal" ${ch === 'terminal' ? 'selected' : ''}>仅限第三终端（不出商业公司）</option>
      <option value="commercial" ${ch === 'commercial' ? 'selected' : ''}>仅限商业公司（不出第三终端）</option>
    </select>
    <label style="margin-top:14px">区域限售</label>
    <select id="fScopeMode" onchange="scopeModeChange()">
      <option value="all" ${sc.mode === 'all' ? 'selected' : ''}>全国可售（不限区域）</option>
      <option value="allow" ${sc.mode === 'allow' ? 'selected' : ''}>仅限指定地区可售（白名单）</option>
      <option value="deny" ${sc.mode === 'deny' ? 'selected' : ''}>指定地区禁售（黑名单）</option>
    </select>
    <div id="fScopeBody" style="margin-top:10px;${sc.mode === 'all' ? 'display:none' : ''}">
      <div class="muted" style="font-size:12px;margin-bottom:6px">按省勾选，可精确到市（多个城市用逗号分隔，如「湛江市,茂名市」，不填即整省）</div>
      <div class="scope-provs">${PROVS.map(v => `<label><input type="checkbox" class="fScopeProv" value="${v}" ${provs.includes(v) ? 'checked' : ''}> ${v.replace(/(省|市|自治区|特别行政区|壮族|回族|维吾尔)/g, '')}</label>`).join('')}</div>
      <input id="fScopeCities" style="margin-top:8px" placeholder="精确到市：湛江市,茂名市" value="${esc(cities.map(c => c.split(' ')[1]).join(','))}">
    </div>
    <small class="muted" id="fScopeTip">${scopeTipText(sc.mode, ch)}</small>
  </div>`;
}
function scopeTipText(mode, ch) {
  const a = mode === 'all' ? '所有地区均可下单'
    : mode === 'allow' ? '仅勾选地区可下单' : '勾选地区禁售';
  const b = ch === 'terminal' ? '商业公司客户下单会被拒'
    : ch === 'commercial' ? '第三终端客户下单会被拒' : '商业公司 / 第三终端均可下单';
  return a + '，' + b + '（下单时校验，命中即拒单）';
}
window.scopeModeChange = () => {
  const m = $('#fScopeMode').value;
  $('#fScopeBody').style.display = m === 'all' ? 'none' : '';
  $('#fScopeTip').textContent = scopeTipText(m, ($('#fScopeChannel') || {}).value || 'all');
};
window.scopeChannelChange = () => {
  $('#fScopeTip').textContent = scopeTipText(($('#fScopeMode') || {}).value || 'all', $('#fScopeChannel').value);
};

window.editProduct = id => {
  const d = S.cache.products;
  const p = id ? d.list.find(x => x.id === id) : { name: '', sub: '', catId: d.categories[0].id, brand: '华阳严选', price: '', marketPrice: '', stock: '', img: '/images/p1.jpg', tags: [], status: 'on', specs: [] };
  const specText = (p.specs || []).map(s => `${s.name}|${s.price}|${s.stock}`).join('\n');
  openModal(`<h3>${id ? '编辑商品' : '新增商品'}</h3>
    <div class="row2">
      <div class="field"><label>商品名称</label><input id="fName" value="${esc(p.name)}"></div>
      <div class="field"><label>所属分类</label><select id="fCat">${d.categories.map(c => `<option value="${c.id}" ${p.catId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>副标题</label><input id="fSub" value="${esc(p.sub)}"></div>
    <div class="row2">
      <div class="field"><label>售价（元）</label><input id="fPrice" type="number" step="0.01" value="${p.price}"></div>
      <div class="field"><label>划线价（元）</label><input id="fMarket" type="number" step="0.01" value="${p.marketPrice}"></div>
    </div>
    <div class="row2">
      <div class="field"><label>成本价（元）</label><input id="fCost" type="number" step="0.01" value="${p.cost == null ? '' : p.cost}" placeholder="用于毛利统计"><small class="muted" id="fGap">—</small></div>
      <div class="field"><label>成本更新时间</label><input value="${p.costUpdatedAt ? new Date(p.costUpdatedAt).toLocaleString('zh-CN', { hour12: false }) : '—'}" readonly></div>
    </div>
    <div class="row2">
      <div class="field"><label>总库存</label><input id="fStock" type="number" value="${p.stock}"></div>
      <div class="field"><label>状态</label><select id="fStatus"><option value="on" ${p.status === 'on' ? 'selected' : ''}>在售</option><option value="off" ${p.status === 'off' ? 'selected' : ''}>下架</option></select></div>
    </div>
    <div class="field"><label>商品主图</label>
      <div class="img-upload">
        <img id="fImgPreview" class="img-upload-preview" src="${esc(p.img)}" alt="主图预览">
        <div class="img-upload-side">
          <input id="fImg" value="${esc(p.img)}" placeholder="/images/p1.jpg 或 https://…">
          <div class="img-upload-actions">
            <label class="btn btn-sm btn-ghost img-upload-btn">上传本地图片<input type="file" id="fImgFile" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label>
            <span class="muted" id="fImgTip">支持 JPG/PNG/WebP，≤5MB，也可直接填图片地址</span>
          </div>
        </div>
      </div>
    </div>
    <div class="field"><label>标签（逗号分隔）</label><input id="fTags" value="${esc((p.tags || []).join(','))}"></div>
    ${scopeEditor(p)}
    <div class="field"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="fPresell" ${p.allowPresell ? 'checked' : ''} style="width:auto"> 允许缺货预订</label>
      <small class="muted">勾选后库存为 0 时客户仍可下单锁定价格，到货后自动配货；不勾选则只能「到货通知」</small></div>
    <div class="field"><label>规格（每行：规格名|价格|库存）</label><textarea id="fSpecs" placeholder="0.3g×20粒/盒|19.9|200">${esc(specText)}</textarea></div>
    <button class="btn btn-primary" onclick="saveProduct(${id ? "'" + id + "'" : 'null'})">保存商品</button>`);
  const fileInput = $('#fImgFile');
  if (fileInput) {
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) return toast('图片不能超过 5MB');
      const tip = $('#fImgTip');
      tip.textContent = '上传中…';
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = () => reject(new Error('读取图片失败'));
          fr.readAsDataURL(file);
        });
        const r = await api('/api/admin/upload', { method: 'POST', body: { data: dataUrl } });
        $('#fImg').value = r.url;
        $('#fImgPreview').src = r.url;
        tip.textContent = '已上传，保存商品后生效';
      } catch (e) { tip.textContent = '上传失败'; toast(e.message); }
    });
  }
  const urlInput = $('#fImg');
  if (urlInput) urlInput.addEventListener('input', () => { $('#fImgPreview').src = urlInput.value.trim() || '/images/p1.jpg'; });
};

window.saveProduct = async id => {
  const body = {
    name: $('#fName').value.trim(), sub: $('#fSub').value.trim(), catId: $('#fCat').value,
    price: Number($('#fPrice').value), marketPrice: Number($('#fMarket').value), stock: Number($('#fStock').value),
    cost: $('#fCost').value === '' ? null : Number($('#fCost').value),
    img: $('#fImg').value.trim(), status: $('#fStatus').value,
    allowPresell: !!(($('#fPresell') || {}).checked),
    tags: $('#fTags').value.split(',').map(s => s.trim()).filter(Boolean),
    specs: $('#fSpecs').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [n, pr, st] = l.split('|'); return { name: n, price: Number(pr || 0), stock: Number(st || 0) }; })
  };
  if (!body.name || !body.price) return toast('请填写商品名称与价格');
  const mode = ($('#fScopeMode') || {}).value || 'all';
  const channel = ($('#fScopeChannel') || {}).value || 'all';
  const provs = Array.from(document.querySelectorAll('.fScopeProv')).filter(x => x.checked).map(x => x.value);
  const cityRaw = ($('#fScopeCities') || {}).value || '';
  const cities = cityRaw.split(/[,，、\s]+/).map(s => s.trim()).filter(Boolean).map(s => (/市|州|盟|地区$/.test(s) ? s : s + '市'));
  if (mode !== 'all') {
    if (!provs.length && !cities.length) return toast('请至少勾选一个地区，或改成全国可售');
    if (cities.length && !provs.length) return toast('精确到市时，请先勾选该市所属省份');
  }
  const regions = cities.length ? cities.map(c => provs[0] + ' ' + c) : provs;
  try {
    let pid = id;
    if (id) await api('/api/admin/products/' + id, { method: 'PUT', body });
    else { const r = await api('/api/admin/products', { method: 'POST', body }); pid = r.product && r.product.id; }
    if (pid) await api('/api/admin/products/' + pid + '/sale-scope', { method: 'PUT', body: { mode, regions, channel } });
    closeModal(); toast('保存成功'); renderPage();
  } catch (e) { toast(e.message); }
};

window.editCategory = () => {
  openModal(`<h3>新增商品分类</h3>
    <div class="field"><label>分类名称</label><input id="cName" placeholder="如 家庭常备"></div>
    <div class="field"><label>图标（emoji）</label><input id="cIcon" value="📦"></div>
    <div class="field"><label>分类描述</label><input id="cDesc" placeholder="一句话说明"></div>
    <button class="btn btn-primary" onclick="saveCategory()">保存分类</button>`);
};
window.saveCategory = async () => {
  try { await api('/api/admin/categories', { method: 'POST', body: { name: $('#cName').value.trim(), icon: $('#cIcon').value.trim(), desc: $('#cDesc').value.trim() } }); closeModal(); toast('分类已新增'); renderPage(); }
  catch (e) { toast(e.message); }
};
/* 分类：改名/换图标/改描述，不动商品 */
window.catEdit = id => {
  const c = ((S.cache.products && S.cache.products.categories) || []).find(x => x.id === id);
  if (!c) return toast('分类不存在，请刷新');
  openModal(`<h3>编辑分类</h3>
    <div class="field"><label>分类名称</label><input id="ceName" value="${esc(c.name)}" maxlength="20"></div>
    <div class="field"><label>图标（emoji）</label><input id="ceIcon" value="${esc(c.icon || '📦')}" maxlength="4"></div>
    <div class="field"><label>分类描述</label><input id="ceDesc" value="${esc(c.desc || '')}" placeholder="一句话说明" maxlength="60"></div>
    <button class="btn btn-primary" onclick="catSave('${c.id}')">保存</button>`);
};
window.catSave = async id => {
  try {
    await api('/api/admin/categories/' + id, { method: 'PUT', body: {
      name: $('#ceName').value.trim(), icon: $('#ceIcon').value.trim(), desc: $('#ceDesc').value.trim()
    } });
    closeModal(); toast('分类已更新'); renderPage();
  } catch (e) { toast(e.message); }
};
window.catToggle = async (id, hidden) => {
  try {
    await api('/api/admin/categories/' + id, { method: 'PUT', body: { hidden: !!hidden } });
    toast(hidden ? '已隐藏，前台分类区不再显示这一格' : '已恢复展示'); renderPage();
  } catch (e) { toast(e.message); }
};
window.catMove = async (id, dir) => {
  const cats = ((S.cache.products && S.cache.products.categories) || []).slice();
  const i = cats.findIndex(x => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= cats.length) return;
  const tmp = cats[i]; cats[i] = cats[j]; cats[j] = tmp;
  try {
    await api('/api/admin/categories', { method: 'PUT', body: { ids: cats.map(x => x.id) } });
    renderPage();
  } catch (e) { toast(e.message); }
};
window.catDel = id => {
  const c = ((S.cache.products && S.cache.products.categories) || []).find(x => x.id === id) || {};
  const n = ((S.cache.products && S.cache.products.list) || []).filter(p => p.catId === id).length;
  openModal(`<h3>删除分类</h3>
    <p style="font-size:13px;line-height:1.7">确定删除分类「<b>${esc(c.name || id)}</b>」吗？${n ? `<br><span class="muted">该分类下还有 ${n} 个品种，需要先把商品改到其他分类才能删除。</span>` : '<br><span class="muted">该分类下没有商品，删除后前台分类区立即消失。</span>'}</p>
    <button class="btn btn-primary" onclick="catDelDo('${id}')">确认删除</button>`);
};
window.catDelDo = async id => {
  try { await api('/api/admin/categories/' + id, { method: 'DELETE' }); closeModal(); toast('分类已删除'); renderPage(); }
  catch (e) { closeModal(); toast(e.message); }
};

/* ---------------- 订单管理 ---------------- */
async function renderOrders(page) {
  const tab = S.tab.orders || 'all';
  if (tab === 'statement') return renderStatements(page);
  if (tab === 'returns') return renderReturns(page);
  if (tab === 'sla') return renderSla(page);
  if (tab === 'invoices') return renderInvoices(page);
  if (tab === 'reconcile') return renderReconcile(page);
  if (tab === 'presale') return renderPresales(page);
  const qs = new URLSearchParams({ status: tab });
  if (S.cache.oKeyword) qs.set('keyword', S.cache.oKeyword);
  if (S.cache.oFrom) qs.set('from', S.cache.oFrom);
  if (S.cache.oTo) qs.set('to', S.cache.oTo);
  const d = await api('/api/admin/orders?' + qs.toString());
  S.cache.ordersList = d.list;
  const sort = S.cache.oSort || 'time_desc';
  const sorters = {
    time_desc: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
    time_asc: (a, b) => new Date(a.createdAt) - new Date(b.createdAt),
    pay_desc: (a, b) => b.pay - a.pay,
    pay_asc: (a, b) => a.pay - b.pay
  };
  const rows = d.list.slice().sort(sorters[sort]);
  const size = 20;
  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  const pageNo = Math.min(Math.max(1, Number(S.cache.oPage || 1)), totalPages);
  const view = rows.slice((pageNo - 1) * size, pageNo * size);
  S.cache.oSel = S.cache.oSel || [];
  const sel = S.cache.oSel;
  const sum = rows.reduce((s, o) => s + o.pay, 0);
  page.innerHTML = setTabs('orders', ORDER_TABS, tab) + `
    <div class="toolbar">
      <input id="oKeyword" placeholder="搜索订单号 / 收货人" value="${esc(S.cache.oKeyword || '')}">
      <input type="date" id="oFrom" value="${esc(S.cache.oFrom || '')}"><span class="muted sep">至</span>
      <input type="date" id="oTo" value="${esc(S.cache.oTo || '')}">
      <select id="oSort">
        <option value="time_desc" ${sort === 'time_desc' ? 'selected' : ''}>下单时间最新</option>
        <option value="time_asc" ${sort === 'time_asc' ? 'selected' : ''}>下单时间最早</option>
        <option value="pay_desc" ${sort === 'pay_desc' ? 'selected' : ''}>金额从高到低</option>
        <option value="pay_asc" ${sort === 'pay_asc' ? 'selected' : ''}>金额从低到高</option>
      </select>
      <button class="btn btn-sm btn-ghost" onclick="searchOrders()">查询</button>
      <span class="grow"></span>
      <button class="btn btn-sm btn-ghost" onclick="exportOrders()">导出 CSV</button>
      <span class="muted" style="font-size:12.5px">共 ${rows.length} 笔 · ${money(sum)}</span>
    </div>
    <div class="batch-bar" id="oBatchBar"><span class="sel-text">已选 0 单</span>
      <button class="btn btn-sm btn-ghost" onclick="batchShipOrders()">批量发货</button>
      <button class="btn btn-sm btn-ghost" onclick="printPicking()">打印拣货单</button>
      <button class="btn btn-sm btn-ghost" onclick="clearOrderSel()">取消选择</button>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th style="width:36px"><input type="checkbox" id="oAll" onclick="toggleAllOrders(this.checked)"></th><th>订单号</th><th>商品</th><th>收货人</th><th>金额</th><th>状态</th><th>下单时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${view.map(o => `<tr>
        <td><input type="checkbox" class="ock" data-id="${o.id}" ${sel.includes(o.id) ? 'checked' : ''} onclick="toggleOrderSel(${o.id}, this.checked)"></td>
        <td><b>${o.orderNo}</b>${o.isTest ? ' <span class="tag tag-gold">测试单</span>' : ''}<br><small class="muted">${o.items.reduce((s, i) => s + i.qty, 0)} 件</small></td>
        <td><div class="goods-cell"><img src="${o.items[0].img}"><div>${esc(o.items[0].name)}${o.items.length > 1 ? `<br><small class="muted">等 ${o.items.length} 种</small>` : ''}</div></div></td>
        <td>${esc((o.address || {}).name || '-')}<br><small class="muted">${esc((o.address || {}).phone || '')}</small>${o.salesName ? `<br><small class="muted">业务员 ${esc(o.salesName)}</small>` : ''}</td>
        <td class="price">${money(o.pay)}${o.paymentMethod === 'monthly' ? '<br><small class="credit-text">月结</small>' : ''}</td>
        <td><span class="badge ${orderBadgeClass(o)}">${orderStatusText(o)}</span></td>
        <td class="muted">${new Date(o.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
        <td style="text-align:right">
          <button class="btn btn-sm btn-ghost" onclick="viewOrder(${o.id})">详情</button>
          ${o.paymentMethod === 'offline' && o.paymentStatus !== 'paid' && o.status !== 'cancelled' ? `<button class="btn btn-sm btn-primary" onclick="receiveOrder(${o.id})">确认收款</button>` : ''}
          ${o.status === 'paid' || (o.paymentMethod === 'offline' && o.offlineType === 'cod' && o.status === 'pending') ? `<button class="btn btn-sm btn-primary" onclick="shipOrder(${o.id})">发货</button>` : ''}
          ${o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status !== 'cancelled' ? `<button class="btn btn-sm btn-primary" onclick="settleOrder(${o.id})">登记回款</button>` : ''}
          <button class="btn btn-sm btn-ghost" onclick="toggleTestOrder(${o.id}, ${o.isTest ? 'false' : 'true'})">${o.isTest ? '取消测试标记' : '标为测试'}</button>
        </td></tr>`).join('') || '<tr><td colspan="8"><div class="empty">暂无订单</div></td></tr>'}</tbody></table>
      <div class="pager"><span class="muted">第 ${pageNo}/${totalPages} 页</span><span class="grow"></span>
        <button class="btn btn-sm btn-ghost" ${pageNo <= 1 ? 'disabled' : ''} onclick="orderPage(${pageNo - 1})">上一页</button>
        <button class="btn btn-sm btn-ghost" ${pageNo >= totalPages ? 'disabled' : ''} onclick="orderPage(${pageNo + 1})">下一页</button>
      </div>
    </div>`;
  const bar = $('#oBatchBar');
  const paint = () => {
    if (!bar) return;
    bar.querySelector('.sel-text').textContent = `已选 ${sel.length} 单`;
    bar.classList.toggle('on', sel.length > 0);
  };
  paint();
  window.__paintOrderSel = paint;
  window.searchOrders = () => {
    S.cache.oKeyword = $('#oKeyword').value.trim();
    S.cache.oFrom = $('#oFrom').value;
    S.cache.oTo = $('#oTo').value;
    S.cache.oSort = $('#oSort').value;
    S.cache.oPage = 1;
    renderPage();
  };
  page.querySelector('#oKeyword').onkeydown = e => { if (e.key === 'Enter') searchOrders(); };
  page.querySelector('#oSort').onchange = () => { S.cache.oSort = $('#oSort').value; renderPage(); };
}

window.orderPage = n => { S.cache.oPage = n; renderPage(); };
window.toggleOrderSel = (id, checked) => {
  const sel = S.cache.oSel || (S.cache.oSel = []);
  const i = sel.indexOf(id);
  if (checked && i < 0) sel.push(id);
  if (!checked && i >= 0) sel.splice(i, 1);
  const all = $('#oAll'), boxes = [...document.querySelectorAll('.ock')];
  if (all) all.checked = boxes.length > 0 && boxes.every(b => b.checked);
  if (window.__paintOrderSel) window.__paintOrderSel();
};
window.toggleAllOrders = checked => {
  const boxes = [...document.querySelectorAll('.ock')];
  S.cache.oSel = checked ? boxes.map(b => Number(b.dataset.id)) : [];
  boxes.forEach(b => { b.checked = checked; });
  const all = $('#oAll'); if (all) all.checked = checked;
  if (window.__paintOrderSel) window.__paintOrderSel();
};
window.clearOrderSel = () => {
  S.cache.oSel = [];
  document.querySelectorAll('.ock').forEach(b => { b.checked = false; });
  const all = $('#oAll'); if (all) all.checked = false;
  if (window.__paintOrderSel) window.__paintOrderSel();
};
window.batchShipOrders = async () => {
  const ids = S.cache.oSel || [];
  if (!ids.length) return toast('请先勾选订单');
  if (!confirm(`将 ${ids.length} 笔订单批量发货？仅「待发货」状态会处理，其余自动跳过。`)) return;
  try {
    const r = await api('/api/admin/orders/batch-ship', { method: 'POST', body: { ids, company: '顺丰速运' } });
    toast(`已发货 ${r.shipped} 单${r.skipped.length ? `，跳过 ${r.skipped.length} 单` : ''}`);
    S.cache.oSel = []; renderPage();
  } catch (e) { toast(e.message); }
};
window.exportOrders = async () => {
  const qs = new URLSearchParams({ status: S.tab.orders || 'all' });
  if (S.cache.oFrom) qs.set('from', S.cache.oFrom);
  if (S.cache.oTo) qs.set('to', S.cache.oTo);
  try {
    const res = await fetch('/api/admin/orders/export?' + qs.toString(), { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) throw new Error('导出失败，请重新登录后重试');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `订单清单_${dayLocal()}.csv`;
    a.click(); URL.revokeObjectURL(url);
    toast('已导出 CSV');
  } catch (e) { toast(e.message); }
};
window.printPicking = () => {
  const ids = (S.cache.oSel || []).slice();
  const all = S.cache.ordersList || [];
  const list = ids.length ? all.filter(o => ids.includes(o.id)) : all.slice(0, 1);
  if (!list.length) return toast('请先勾选订单');
  const lines = [];
  list.forEach(o => (o.items || []).forEach(i => {
    const allocs = (i.allocs && i.allocs.length) ? i.allocs : [null];
    allocs.forEach(a => lines.push({
      orderNo: o.orderNo, name: i.name, spec: i.spec, qty: a ? a.qty : i.qty,
      batchNo: a ? (a.batchNo || '-') : '-', expire: a ? (a.expireDate || '-') : '-'
    }));
  }));
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>拣货单</title>
<style>@page{size:A4;margin:14mm}body{font-family:"Microsoft YaHei",sans-serif;color:#222;font-size:12.5px}
h1{font-size:19px;text-align:center;letter-spacing:4px;margin:0 0 4px}.sub{text-align:center;color:#666;font-size:12px;margin-bottom:12px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:6px 8px}th{background:#f5f7f6}
.c{text-align:center}.r{text-align:right}.tip{margin-top:18px;font-size:11.5px;color:#777;border-top:1px dashed #ccc;padding-top:8px}
</style></head><body>
<h1>拣货单</h1><div class="sub">共 ${list.length} 张订单 · ${lines.length} 个品项 · 打印时间 ${new Date().toLocaleString('zh-CN', { hour12: false })}</div>
<table><thead><tr><th style="width:18%">订单号</th><th style="width:30%">品名</th><th style="width:20%">规格</th><th style="width:10%">批号</th><th style="width:12%">有效期至</th><th style="width:6%">数量</th><th style="width:8%">已拣</th></tr></thead>
<tbody>${lines.map((x, i) => `<tr><td>${i === 0 || lines[i - 1].orderNo !== x.orderNo ? x.orderNo : ''}</td><td>${x.name}</td><td>${x.spec}</td><td>${x.batchNo}</td><td>${x.expire}</td><td class="c">${x.qty}</td><td></td></tr>`).join('')}</tbody></table>
<div class="tip">拣货人（签字）：____________　　复核人（签字）：____________　　日期：____________<br>按批号先进先出拣货，核对品名、规格、数量与效期后签字。</div>
</body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('浏览器拦截了打印窗口，请允许弹出窗口');
  w.document.write(html); w.document.close(); w.focus();
  setTimeout(() => w.print(), 350);
};

window.viewOrder = id => {
  api('/api/admin/orders?status=all').then(({ list }) => {
    const o = list.find(x => x.id === id);
    if (!o) return;
    openModal(`<h3>订单 ${o.orderNo}</h3>
      <p class="muted">状态：${orderStatusText(o)} · 下单 ${new Date(o.createdAt).toLocaleString('zh-CN', { hour12: false })}</p>
      <div style="margin:16px 0">${o.items.map(i => `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f1f4f2"><span>${esc(i.name)} <small class="muted">${esc(i.spec)} × ${i.qty}</small></span><span class="price">${money(i.price * i.qty)}</span></div>`).join('')}</div>
      <table style="font-size:12.5px"><tr><td>商品合计</td><td style="text-align:right">${money(o.total)}</td></tr><tr><td>运费</td><td style="text-align:right">${money(o.freight)}</td></tr><tr><td>优惠</td><td style="text-align:right">-${money(o.discount)}</td></tr><tr><td>支付方式</td><td style="text-align:right">${o.paymentMethod === 'monthly' ? '月结' : '在线支付'}</td></tr><tr><td><b>${o.paymentMethod === 'monthly' ? '月结金额' : '实付款'}</b></td><td style="text-align:right" class="price"><b>${money(o.pay)}</b></td></tr></table>
      ${o.paymentMethod === 'monthly' ? `<p class="credit-note">${o.paymentStatus === 'settled' ? `月结已回款（${new Date(o.settledAt).toLocaleDateString('zh-CN')}）` : `月结未结 · 应结日期 ${o.settlementDueAt ? new Date(o.settlementDueAt).toLocaleDateString('zh-CN') : '-'}`}</p>` : ''}
      <p style="margin-top:14px;font-size:12.5px"><b>收货：</b>${esc((o.address || {}).name || '')} ${esc((o.address || {}).phone || '')}<br><span class="muted">${esc((o.address || {}).region || '')} ${esc((o.address || {}).detail || '')}</span></p>
      ${o.delivery ? `<p style="font-size:12.5px;margin-top:8px"><b>配送：</b>${deliveryPill(o.delivery.status)} ${esc(o.delivery.driverName || '')}${o.delivery.signedAt ? ` · ${new Date(o.delivery.signedAt).toLocaleString('zh-CN', { hour12: false })} ${esc(o.delivery.signName)} 签收` : ''}
        ${o.delivery.status === 'signed' || o.delivery.status === 'exception' ? `<button class="btn btn-sm btn-ghost" style="margin-left:8px" onclick="closeModal();viewSigning(${o.id})">查看配送记录</button>` : ''}
        ${o.delivery.status === 'signed' ? `<button class="btn btn-sm btn-ghost" onclick="printReceipt(${o.id})">打印回单</button>` : ''}</p>`
        : (o.status === 'paid' || o.status === 'shipped' ? `<button class="btn btn-primary" style="width:100%;margin-top:14px" onclick="closeModal();openAssign([${o.id}])">派单给司机</button>` : '')}
      ${o.express ? `<p style="font-size:12.5px;margin-top:8px"><b>物流：</b>${esc(o.express.company)} ${esc(o.express.no)}</p>` : ''}
      ${o.remark ? `<p style="font-size:12.5px;margin-top:8px"><b>备注：</b>${esc(o.remark)}</p>` : ''}
      ${o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status !== 'cancelled' ? `<button class="btn btn-primary" style="width:100%;margin-top:14px" onclick="settleOrder(${o.id})">登记月结回款</button>` : ''}
      <button class="btn btn-ghost" style="width:100%;margin-top:8px" onclick="printDelivery(${o.id})">打印随货同行单</button>`);
  });
};

/* 随货同行单：按发货批次打印，供随车交接与客户签收 */
window.printDelivery = id => {
  api('/api/admin/orders?status=all').then(async ({ list }) => {
    await loadOrg();
    const o = list.find(x => x.id === id);
    if (!o) return;
    const addr = o.address || {};
    const cust = o.customer || {};
    const rows = [];
    o.items.forEach(i => {
      const allocs = (i.allocs && i.allocs.length) ? i.allocs : [{ batchNo: '-', expireDate: '-', qty: i.qty }];
      allocs.forEach((a, ai) => rows.push(`<tr>
        <td>${ai === 0 ? esc(i.name) : ''}</td><td>${esc(i.spec)}</td>
        <td>${esc(a.batchNo || '-')}</td><td>${a.expireDate || '-'}</td>
        <td class="c">${a.qty}</td><td class="r">${ai === 0 ? i.price.toFixed(2) : ''}</td>
        <td class="r">${(i.price * a.qty).toFixed(2)}</td></tr>`));
    });
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>随货同行单 ${o.orderNo}</title>
<style>
@page{size:A4;margin:14mm}
body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#222;font-size:12.5px}
h1{font-size:20px;text-align:center;letter-spacing:6px;margin:0 0 4px}
.sub{text-align:center;color:#666;font-size:12px;margin-bottom:14px}
table{width:100%;border-collapse:collapse}
table.info td{border:1px solid #bbb;padding:7px 9px}
table.info td.k{background:#f5f7f6;width:110px;color:#444}
table.items th,table.items td{border:1px solid #bbb;padding:6px 8px}
table.items th{background:#f5f7f6;font-weight:600}
.c{text-align:center}.r{text-align:right}
.sum{margin-top:10px;text-align:right;font-size:13px}
.sum b{font-size:15px}
.sign{margin-top:34px;display:flex;gap:40px;font-size:12.5px}
.sign div{flex:1;border-top:1px solid #999;padding-top:6px;color:#555}
.tip{margin-top:22px;font-size:11.5px;color:#777;line-height:1.7;border-top:1px dashed #ccc;padding-top:10px}
</style></head><body>
<h1>随货同行单</h1>
<div class="sub">${ORG.name} · 自营配送 · 单据号 ${o.orderNo}</div>
<table class="info">
  <tr><td class="k">购货单位</td><td>${esc(cust.company || addr.name || '')}</td><td class="k">订单号</td><td>${o.orderNo}</td></tr>
  <tr><td class="k">许可证号</td><td>${esc(cust.licenseNo || '—')}</td><td class="k">下单日期</td><td>${new Date(o.createdAt).toLocaleDateString('zh-CN')}</td></tr>
  <tr><td class="k">收货人</td><td>${esc(addr.name || '')} ${esc(addr.phone || '')}</td><td class="k">业务员</td><td>${esc(o.salesName || '—')}</td></tr>
  <tr><td class="k">收货地址</td><td colspan="3">${esc(addr.region || '')} ${esc(addr.detail || '')}</td></tr>
</table>
<table class="items" style="margin-top:12px">
  <thead><tr><th style="width:26%">品名</th><th style="width:16%">规格</th><th style="width:16%">批号</th><th style="width:14%">有效期至</th><th style="width:8%">数量</th><th style="width:9%">单价</th><th style="width:11%">金额</th></tr></thead>
  <tbody>${rows.join('')}</tbody>
</table>
<div class="sum">商品金额 ¥${o.total.toFixed(2)} ｜ 运费 ¥${o.freight.toFixed(2)} ｜ 优惠 -¥${o.discount.toFixed(2)} ｜ <b>合计 ¥${o.pay.toFixed(2)}</b>（${o.paymentMethod === 'monthly' ? '月结' : '已付款'}）</div>
<div class="sign"><div>发货人（签字）</div><div>收货人（签字）</div><div>签收日期</div></div>
<div class="tip">1. 请核对品名、规格、批号、数量与效期，确认无误后签字；<br>2. 冷链及特殊管理药品按相关规定交接；<br>3. 如发现包装破损、数量不符，请当场提出并联系业务员。</div>
</body></html>`;
    const w = window.open('', '_blank');
    if (!w) return toast('浏览器拦截了打印窗口，请允许弹出窗口');
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 350);
  });
};

window.shipOrder = id => {
  const o = (S.cache.ordersList || []).find(x => x.id === Number(id)) || {};
  const sla = o.sla || null;
  const late = sla && sla.lateShip;
  openModal(`<h3>订单发货</h3>
    ${sla ? `<div class="sla-line${late ? ' late' : ''}" style="margin-bottom:12px">🚚 ${esc(sla.shipText)} · ${esc(sla.deliverText)}${late ? '<br><b>已超承诺发货时间，需填写原因</b>' : ''}</div>` : ''}
    <div class="field"><label>快递公司</label><select id="sCompany"><option>顺丰速运</option><option>京东物流</option><option>中通快递</option><option>圆通速递</option><option>邮政EMS</option><option>自营配送</option></select></div>
    <div class="field"><label>运单号</label><input id="sNo" placeholder="留空将自动生成"></div>
    ${late ? `<div class="field"><label>超时原因（必填，客户可见）</label><textarea id="sReason" placeholder="如：批号待检、仓库盘点、缺货补货中"></textarea></div>` : ''}
    <button class="btn btn-primary" onclick="doShip(${id})">确认发货</button>`);
};
window.doShip = async id => {
  const body = { company: $('#sCompany').value, no: $('#sNo').value.trim() };
  const rs = $('#sReason');
  if (rs) {
    body.reason = rs.value.trim();
    if (!body.reason) return toast('已超承诺发货时间，请填写超时原因');
  }
  try { await api('/api/admin/orders/' + id + '/ship', { method: 'POST', body }); closeModal(); toast('已发货'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.settleOrder = async id => {
  if (!confirm('确认该笔月结账款已回款？')) return;
  try { await api('/api/admin/orders/' + id + '/settle', { method: 'POST' }); closeModal(); toast('月结回款已登记'); renderPage(); }
  catch (e) { toast(e.message); }
};
/* 线下收款：确认到账（转账/货到付款/现金） */
window.toggleTestOrder = async (id, test) => {
  try {
    await api('/api/admin/orders/' + id + '/test', { method: 'POST', body: { test: test === true || test === 'true' } });
    toast(test === true || test === 'true' ? '已标记测试单，不计入经营统计' : '已取消测试标记');
    renderPage();
  } catch (e) { toast(e.message); }
};
window.receiveOrder = async id => {
  const list = S.cache.ordersList || [];
  const o = list.find(x => x.id === Number(id)) || {};
  const cod = o.offlineType === 'cod';
  openModal(`<h3>确认线下收款</h3>
    <p class="muted" style="font-size:12.5px">订单 ${esc(o.orderNo || id)} · ${esc((o.address || {}).name || '')} ${esc((o.address || {}).phone || '')}</p>
    ${o.paymentStatus === 'claimed' ? '<p class="badge b-gold" style="display:inline-block;margin-bottom:10px">客户已标记转账，请核对银行流水</p>' : ''}
    <div class="field"><label>收款方式</label>
      <select id="rcvMethod">
        ${cod ? '<option value="现金">现金</option><option value="微信收款码">微信收款码</option><option value="支付宝收款码">支付宝收款码</option><option value="转账">对公转账</option>'
      : '<option value="转账">对公转账</option><option value="微信收款码">微信收款码</option><option value="支付宝收款码">支付宝收款码</option><option value="现金">现金</option>'}
      </select>
    </div>
    <div class="field"><label>实收金额（应付 ${money(o.pay || 0)}）</label><input id="rcvAmount" type="number" step="0.01" value="${Number(o.pay || 0).toFixed(2)}"></div>
    <div class="field"><label>备注（可填流水号 / 收款人）</label><input id="rcvNote" placeholder="如：建行流水 6217…7890"></div>
    <button class="btn btn-primary" onclick="doReceive(${id})">确认到账</button>`);
};
window.doReceive = async id => {
  const amount = Number($('#rcvAmount').value);
  if (!(amount > 0)) return toast('请填写实收金额');
  try {
    await api('/api/admin/orders/' + id + '/receive', { method: 'POST', body: { amount, method: $('#rcvMethod').value, note: $('#rcvNote').value.trim() } });
    closeModal(); toast('已确认收款，订单进入待发货'); renderPage();
  } catch (e) { toast(e.message); }
};

/* ---------------- 客户月度对账单 ---------------- */
function currentMonth() {
  const t = new Date();
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0');
}
window.statementMonthChange = v => { S.cache.stMonth = v; renderPage(); };

/* ---------------- 时效看板 ---------------- */
async function renderSla(page) {
  const [d, cl, nt] = await Promise.all([
    api('/api/admin/sla/board?days=30'),
    api('/api/admin/sla/claims?status=pending').catch(() => ({ list: [], summary: {} })),
    api('/api/admin/notify/config').catch(() => ({ config: {}, logs: [] }))
  ]);
  S.cache.sla = d; S.cache.slaClaims = cl; S.cache.notify = nt;
  const k = d.kpi, cfg = d.config;
  const ntc = nt.config || {};
  const ntl = nt.logs || [];
  const pct = v => `${v}%`;
  const tone = v => v >= 95 ? 'good' : (v >= 85 ? '' : 'warn');
  const comp = cfg.compensate || {};
  page.innerHTML = setTabs('orders', ORDER_TABS, 'sla') + `
    <div class="stat-strip">
      <span>待发货 <b>${k.waitingShip}</b></span>
      <span>发货超时 <b class="${k.lateShip ? 'warn' : ''}">${k.lateShip}</b></span>
      <span>送达超时 <b class="${k.lateDeliver ? 'warn' : ''}">${k.lateDeliver}</b></span>
      <span>发货及时率 <b class="${tone(k.shipOnTime)}">${pct(k.shipOnTime)}</b></span>
      <span>准时送达率 <b class="${tone(k.deliverOnTime)}">${pct(k.deliverOnTime)}</b></span>
      <span>平均发货 <b>${k.avgShipH}h</b></span>
      <span>平均送达 <b>${k.avgDeliverH}h</b></span>
      <span>超时赔付 <b>${money(k.compensateAmount)}</b> <small class="muted">${k.compensateCount} 单</small></span>
      <span>待审批赔付 <b class="${cl.summary.pending ? 'warn' : ''}">${cl.summary.pending || 0}</b> <small class="muted">${money(cl.summary.pendingAmount || 0)}</small></span>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>区域时效规则</h3><span class="sub">截单 ${cfg.cutoffHour}:00 · 当日达 ${cfg.sameDayDeliverHour}:00 前送达</span></div>
      <div class="sla-zones">
        ${d.byZone.map(z => `<div class="sla-zone">
          <div class="n">${esc(z.name)}${z.key === 'city' ? ' <span class="badge b-green">当日达</span>' : ''}</div>
          <div class="m">${z.orders
            ? `${z.orders} 单 · 发货 <b class="${tone(z.onTimeShip)}">${pct(z.onTimeShip)}</b> · 送达 <b class="${tone(z.onTimeDeliver)}">${pct(z.onTimeDeliver)}</b> · 均 ${z.avgDeliverH}h`
            : '近 30 天暂无订单'}</div>
        </div>`).join('')}
      </div>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <div class="panel-head" style="padding:14px 16px 0"><h3>超时订单</h3><span class="sub">近 30 天发货或送达超承诺</span></div>
      <table class="mstack"><thead><tr><th>订单号</th><th>客户 / 区域</th><th>承诺送达</th><th>超时</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.late.map(x => `<tr>
        <td data-label="订单号"><b>${x.orderNo}</b></td>
        <td data-label="客户 / 区域">${esc(x.customer)}<br><small class="muted">${esc(x.region)}</small></td>
        <td data-label="承诺送达">${fmtSla(x.deliverAt)}</td>
        <td data-label="超时" class="${x.lateDeliver ? 'warn' : ''}">${x.lateDeliver ? Math.round(x.delayMin / 60) + ' 小时' : '发货超时'}${x.shipReason ? `<br><small class="muted">原因：${esc(x.shipReason)}</small>` : ''}</td>
        <td data-label="" style="text-align:right">${x.compensated ? '<span class="badge b-gray">已赔付</span>' : `<button class="btn btn-sm btn-ghost" onclick="slaCompensate(${x.id})">赔付</button>`}</td>
      </tr>`).join('') || '<tr><td colspan="5"><div class="empty">近 30 天没有超时订单</div></td></tr>'}</tbody></table>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <div class="panel-head" style="padding:14px 16px 0"><h3>赔付审批</h3><span class="sub">待批 ${cl.summary.pending || 0} 笔 · 合计 ${money(cl.summary.pendingAmount || 0)}</span></div>
      <table class="mstack"><thead><tr><th>订单号</th><th>客户 / 区域</th><th>超时情况</th><th>金额</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${(cl.list || []).map(c => `<tr>
        <td data-label="订单号"><b>${esc(c.orderNo)}</b><br><small class="muted">${esc(c.source === 'manual' ? '手动发起' : '系统自动生成')}</small></td>
        <td data-label="客户 / 区域">${esc(c.customer)}<br><small class="muted">${esc(c.region)}</small></td>
        <td data-label="超时情况">${esc(c.lateText || '')}${c.note ? `<br><small class="muted">${esc(c.note)}</small>` : ''}</td>
        <td data-label="金额" class="price">${money(c.amount)}</td>
        <td data-label="" style="text-align:right;white-space:nowrap"><button class="btn btn-sm btn-primary" onclick="slaApprove('${c.id}')">批准</button> <button class="btn btn-sm btn-ghost" onclick="slaReject('${c.id}')">驳回</button></td>
      </tr>`).join('') || '<tr><td colspan="5"><div class="empty">没有待审批的赔付</div></td></tr>'}</tbody></table>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>时效设置</h3><span class="sub">改完立即对新订单生效</span></div>
      <div class="row2">
        <div class="field"><label>当日达截单时间（点）</label><input id="slaCutoff" type="number" min="0" max="23" value="${cfg.cutoffHour}"></div>
        <div class="field"><label>当日达最晚送达（点）</label><input id="slaDeliverHour" type="number" min="0" max="23" value="${cfg.sameDayDeliverHour}"></div>
      </div>
      <div class="row2">
        <div class="field"><label>超时赔付比例（%）</label><input id="slaRate" type="number" step="0.5" value="${Math.round((comp.rate || 0) * 1000) / 10}"></div>
        <div class="field"><label>赔付下限 / 上限（元）</label><div style="display:flex;gap:8px"><input id="slaMin" type="number" value="${comp.min || 0}"><input id="slaMax" type="number" value="${comp.max || 0}"></div></div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin:4px 0 10px"><input id="slaAuto" type="checkbox" ${comp.autoDeliver !== false ? 'checked' : ''} style="width:16px;height:16px"> 系统自动识别超时并生成赔付申请</label>
      <div class="field" style="max-width:320px"><label>赔付到账方式</label>
        <select id="slaMode">
          <option value="approval" ${comp.mode !== 'auto' ? 'selected' : ''}>先审批，批准后再打款（推荐）</option>
          <option value="auto" ${comp.mode === 'auto' ? 'selected' : ''}>自动到账，无需审批</option>
        </select>
      </div>
      <div class="muted" style="font-size:12px;margin-bottom:12px">自动识别只对 ${comp.since ? fmtSla(comp.since) + ' 之后付款' : '功能启用后付款'}的订单生效，历史旧单不会被批量赔付。区域时效（发货小时 / 送达天数 / 送达时点）在接口里按 zone 配置，当前：${d.config.zones.map(z => `${esc(z.name)} ${z.shipHours}h/${z.sameDay ? '当日' : z.deliverDays + '天'}/${z.deliverHour}:00`).join('；')}</div>
      <button class="btn btn-primary" onclick="saveSlaConfig()">保存设置</button>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>时效消息通知</h3><span class="sub">站内消息必发，微信模板消息配好后自动推送</span></div>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:12px"><input id="ntEnabled" type="checkbox" ${ntc.enabled !== false ? 'checked' : ''} style="width:16px;height:16px"> 开启消息通知</label>
      <div class="row2">
        <div class="field"><label>公众号 AppID</label><input id="ntAppId" value="${esc(ntc.wechat ? ntc.wechat.appId : '')}" placeholder="wx 开头"></div>
        <div class="field"><label>AppSecret</label><input id="ntSecret" type="password" value="${esc(ntc.wechat ? ntc.wechat.appSecret : '')}" placeholder="未修改留空"></div>
      </div>
      <div class="row2">
        <div class="field"><label>模板 ID · 已付款</label><input id="ntTplPaid" value="${esc(ntc.templates ? ntc.templates.paid : '')}"></div>
        <div class="field"><label>模板 ID · 已发货</label><input id="ntTplShip" value="${esc(ntc.templates ? ntc.templates.ship : '')}"></div>
      </div>
      <div class="field" style="max-width:340px"><label>模板 ID · 赔付到账</label><input id="ntTplComp" value="${esc(ntc.templates ? ntc.templates.compensate : '')}"></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 14px">
        <button class="btn btn-primary" onclick="saveNotifyConfig()">保存通知配置</button>
        <button class="btn btn-ghost" onclick="testNotify()">发一条测试消息</button>
      </div>
      <div class="muted" style="font-size:12px;margin-bottom:10px">微信限制：客户要在公众号里关注并绑定手机号后才能收到；未绑定真实微信的客户只发站内消息。</div>
      <div style="font-size:12.5px">${(ntl || []).slice(0, 6).map(l => `<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px dashed #eef1f4">
        <span>${esc(l.orderNo || '')} · ${esc({ paid: '已付款', ship: '已发货', compensate: '赔付' }[l.event] || l.event)}</span>
        <span class="muted">${l.status === 'sent' ? '已推送' : l.status === 'failed' ? '失败' : '跳过'}${l.note ? '（' + esc(l.note) + '）' : ''}</span>
      </div>`).join('') || '<div class="muted">还没有推送记录</div>'}</div>
    </div>`;
}
function fmtSla(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
window.saveSlaConfig = async () => {
  const body = {
    cutoffHour: Number($('#slaCutoff').value),
    sameDayDeliverHour: Number($('#slaDeliverHour').value),
    compensate: {
      enabled: true,
      rate: Number($('#slaRate').value) / 100,
      min: Number($('#slaMin').value),
      max: Number($('#slaMax').value),
      autoDeliver: $('#slaAuto').checked,
      mode: $('#slaMode').value
    }
  };
  try { await api('/api/admin/sla/config', { method: 'PUT', body }); toast('时效设置已保存'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.slaApprove = async id => {
  if (!confirm('批准后立即把赔付金额打到客户货款金余额？')) return;
  try { const r = await api('/api/admin/sla/claims/' + id + '/approve', { method: 'POST', body: {} }); toast(`已赔付 ${money(r.claim.amount)}`); renderPage(); }
  catch (e) { toast(e.message); }
};
window.slaReject = async id => {
  const note = prompt('驳回原因（客户看不到，用于内部记录）', '');
  if (note === null) return;
  try { await api('/api/admin/sla/claims/' + id + '/reject', { method: 'POST', body: { note } }); toast('已驳回'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.saveNotifyConfig = async () => {
  const body = {
    enabled: $('#ntEnabled').checked,
    wechat: { appId: $('#ntAppId').value.trim(), appSecret: $('#ntSecret').value.trim() },
    templates: { paid: $('#ntTplPaid').value.trim(), ship: $('#ntTplShip').value.trim(), compensate: $('#ntTplComp').value.trim() }
  };
  try { await api('/api/admin/notify/config', { method: 'PUT', body }); toast('通知配置已保存'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.testNotify = async () => {
  try {
    const r = await api('/api/admin/notify/test', { method: 'POST', body: {} });
    toast(r.sent ? '测试消息已推送' : `站内消息已发，微信跳过：${r.skipped || r.failed || '未配置'}`);
    setTimeout(() => renderPage(), 600);
  } catch (e) { toast(e.message); }
};
window.slaCompensate = async id => {
  if (!confirm('按规则给该客户赔付到货款金余额？')) return;
  try { const r = await api('/api/admin/orders/' + id + '/compensate', { method: 'POST', body: {} }); toast(`已赔付 ${money(r.amount)}`); renderPage(); }
  catch (e) { toast(e.message); }
};

window.openDocs = async (pid, pname) => {
  const d = await api('/api/admin/products/' + pid + '/docs');
  openModal(`<h3>${esc(pname)} · 资质档案</h3>
    <div style="max-height:220px;overflow:auto;margin-bottom:12px">
      ${(d.list || []).map(x => `<div class="order-line"><span style="flex:1"><b>${esc(x.name)}</b> <span class="tag">${esc(x.type)}</span>${x.expireDate ? `<br><small class="muted">有效期至 ${esc(x.expireDate)}</small>` : ''}</span>
        <a class="btn btn-sm btn-ghost" href="${esc(x.url)}" target="_blank" rel="noopener">查看</a>
        <button class="btn btn-sm btn-danger" onclick="delDoc('${pid}','${x.id}','${esc(pname).replace(/'/g, '')}')">删除</button></div>`).join('') || '<p class="muted">暂未上传资质文件</p>'}
    </div>
    <div class="field"><label>文件名称</label><input id="docName" placeholder="如 布洛芬缓释胶囊 检验报告（2026 批）"></div>
    <div class="field"><label>类型</label><select id="docType">${['检验报告', '注册证', '说明书', '授权书', '其他'].map(t => `<option>${t}</option>`).join('')}</select></div>
    <div class="field"><label>有效期至（可空）</label><input id="docExpire" type="date"></div>
    <div class="field"><label>文件（图片或 PDF，≤10MB）</label><input id="docFile" type="file" accept="image/*,application/pdf"></div>
    <button class="btn btn-primary" id="docSubmit">上传资质</button>`);
  $('#docSubmit').onclick = async () => {
    const f = ($('#docFile').files || [])[0];
    if (!f) return toast('请选择文件');
    const name = $('#docName').value.trim() || pname;
    $('#docSubmit').disabled = true;
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(new Error('读取文件失败'));
        fr.readAsDataURL(f);
      });
      const up = await api('/api/me/upload', { method: 'POST', body: { data: dataUrl } });
      await api('/api/admin/products/' + pid + '/docs', { method: 'POST', body: { name, type: $('#docType').value, url: up.url, expireDate: $('#docExpire').value || '' } });
      toast('资质已上传'); closeModal();
    } catch (e) { toast(e.message); $('#docSubmit').disabled = false; }
  };
};
window.delDoc = async (pid, id, pname) => {
  if (!confirm('删除该资质文件？')) return;
  try { await api('/api/admin/product-docs/' + id, { method: 'DELETE' }); toast('已删除'); closeModal(); openDocs(pid, pname); } catch (e) { toast(e.message); }
};
async function aggPickers() {
  const [u, p] = await Promise.all([api('/api/admin/users'), api('/api/admin/products')]);
  const customers = (u.list || []).filter(x => x.role === 'user');
  return { customers, products: p.list || [] };
}
window.aggCreate = async () => {
  const { customers, products } = await aggPickers();
  openModal(`<h3>新增客户协议价</h3>
    <div class="field"><label>客户</label><select id="agUser">${customers.map(c => `<option value="${c.id}">${esc(c.company || c.name)} · ${esc(c.phone)}</option>`).join('')}</select></div>
    <div class="field"><label>商品</label><select id="agProd" onchange="aggSpecOptions()">${products.map(p => `<option value="${p.id}">${esc(p.name)}（${money(p.price)}）</option>`).join('')}</select></div>
    <div class="field"><label>规格</label><select id="agSpec"></select></div>
    <div class="field"><label>协议价（元）</label><input id="agPrice" type="number" step="0.01"></div>
    <div class="field"><label>有效期（可空，空为长期）</label><div style="display:flex;gap:8px"><input id="agStart" type="date"><input id="agEnd" type="date"></div></div>
    <div class="field"><label>备注</label><input id="agNote" placeholder="如 2027 年度协议，月结 30 天"></div>
    <button class="btn btn-primary" id="agSubmit">保存</button>`);
  window.__aggProducts = products;
  aggSpecOptions();
  $('#agSubmit').onclick = async () => {
    const price = Number($('#agPrice').value);
    if (!(price > 0)) return toast('请填写协议价');
    try {
      await api('/api/admin/agreements', { method: 'POST', body: { userId: Number($('#agUser').value), productId: $('#agProd').value, spec: $('#agSpec').value, price, start: $('#agStart').value, end: $('#agEnd').value, note: $('#agNote').value } });
      closeModal(); toast('协议价已生效'); renderPage();
    } catch (e) { toast(e.message); }
  };
};
window.aggSpecOptions = () => {
  const p = (window.__aggProducts || []).find(x => x.id === $('#agProd').value);
  $('#agSpec').innerHTML = '<option value="">全部规格</option>' + ((p && p.specs) || []).map(s => `<option value="${esc(s.name)}">${esc(s.name)}</option>`).join('');
};
window.aggEdit = async (id, price) => {
  const v = prompt('新的协议价（元）', price);
  if (v === null) return;
  const n = Number(v);
  if (!(n > 0)) return toast('价格不合法');
  try { await api('/api/admin/agreements/' + id, { method: 'PUT', body: { price: n } }); toast('已改价'); renderPage(); } catch (e) { toast(e.message); }
};
window.aggDel = async id => {
  if (!confirm('删除该协议价？删除后按客户等级价成交')) return;
  try { await api('/api/admin/agreements/' + id, { method: 'DELETE' }); toast('已删除'); renderPage(); } catch (e) { toast(e.message); }
};
window.aggImport = async () => {
  openModal(`<h3>批量导入协议价</h3>
    <p class="muted" style="font-size:12.5px">每行一条，用竖线分隔：手机号 | 商品名称或 ID | 规格（可空） | 协议价 | 开始日期（可空） | 结束日期（可空）</p>
    <div class="field"><textarea id="agCsv" style="min-height:150px" placeholder="13900000001|布洛芬缓释胶囊|0.3g*20粒|18.5|2026-12-01|2027-12-31"></textarea></div>
    <button class="btn btn-primary" id="agImpSubmit">导入</button>`);
  $('#agImpSubmit').onclick = async () => {
    const items = $('#agCsv').value.split(/\n/).map(l => l.trim()).filter(Boolean).map(l => {
      const [phone, productName, spec, price, start, end] = l.split('|').map(s => (s || '').trim());
      return { phone, productName, spec, price: Number(price), start, end };
    });
    if (!items.length) return toast('没有可导入的行');
    try {
      const r = await api('/api/admin/agreements/import', { method: 'POST', body: { items } });
      toast(`成功 ${r.imported} 条${r.errors && r.errors.length ? '，失败 ' + r.errors.length + ' 条：' + r.errors[0] : ''}`); closeModal(); renderPage();
    } catch (e) { toast(e.message); }
  };
};

async function renderStatements(page) {
  const month = S.cache.stMonth || currentMonth();
  const d = await api('/api/admin/statements?month=' + month);
  const rc = await api('/api/admin/statement-receipts?status=pending').catch(() => ({ list: [] }));
  const s = d.summary;
  page.innerHTML = setTabs('orders', ORDER_TABS, 'statement') + `
    <div class="toolbar">
      <span class="muted" style="font-size:12.5px">账期月份</span>
      <input id="stMonth" type="month" value="${month}" style="width:170px" onchange="statementMonthChange(this.value)">
      <span class="grow"></span><span class="muted" style="font-size:12.5px">${d.label} · 共 ${s.customers} 家月结客户</span>
    </div>
    <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr)">
      <div class="kpi"><div class="label"><i>🧾</i>本期发生</div><b>${money(s.periodAmount)}</b><small>含在线支付 ${money(s.onlineAmount || 0)}</small></div>
      <div class="kpi"><div class="label"><i>💰</i>本期回款</div><b>${money(s.paidAmount)}</b><small>当月登记回款</small></div>
      <div class="kpi"><div class="label"><i>📌</i>期末未结</div><b>${money(s.closing)}</b><small>含以前月份遗留</small></div>
      <div class="kpi"><div class="label"><i>👥</i>待收款客户</div><b>${s.unpaidCustomers}</b><small>期末未结 &gt; 0</small></div>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:18px 22px" class="panel-head"><h3>客户对账</h3><span class="sub">期初未结 ＋ 本期月结发生 － 本期回款 ＝ 期末未结（在线支付已到账，只计入发生额）</span></div>
      <div style="overflow-x:auto"><table class="st-list"><thead><tr><th>客户</th><th>业务员</th><th>本期单数</th><th>期初未结</th><th>本期发生</th><th>其中在线支付</th><th>本期回款</th><th>期末未结</th><th>可用额度</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(x => `<tr>
        <td><b>${esc(x.company || x.name)}</b><br><small class="muted">${esc(x.name)} ${esc(x.phone)}</small></td>
        <td>${esc(x.salesName || '-')}</td><td>${x.orders}</td>
        <td class="muted">${money(x.opening)}</td>
        <td class="price">${money(x.periodAmount)}</td>
        <td class="muted">${money(x.onlineAmount || 0)}</td>
        <td>${money(x.paidAmount)}</td>
        <td><b style="color:${x.closing > 0 ? '#c0392b' : '#16325b'}">${money(x.closing)}</b></td>
        <td class="muted" title="授信总额 ${money(x.creditLimit)}">${money(x.creditAvailable)}<small> / ${Math.round(x.creditLimit)}</small></td>
        <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="showStatement('${x.userId}','${month}')">对账单</button><button class="btn btn-sm btn-ghost" onclick="exportStatement('${x.userId}','${month}')">导出</button></td>
      </tr>`).join('') || '<tr><td colspan="10"><div class="empty">本月没有月结客户</div></td></tr>'}</tbody></table></div>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:18px 22px" class="panel-head"><h3>客户上传的转账回单</h3><span class="sub">核销后自动把该客户当月未结月结订单登记为已回款</span></div>
      <table><thead><tr><th>客户</th><th>账期</th><th>金额</th><th>备注</th><th>提交时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${(rc.list || []).map(r => `<tr>
        <td><b>${esc(r.customer)}</b><br><small class="muted">${esc(r.phone)}</small></td>
        <td>${esc(r.month)}</td>
        <td class="price">${money(r.amount)}</td>
        <td class="muted">${esc(r.note || '-')}${r.url ? ` <a href="${esc(r.url)}" target="_blank" rel="noopener">看回单</a>` : ''}</td>
        <td class="muted">${new Date(r.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-primary" onclick="confirmReceipt('${r.id}')">核销</button>
          <button class="btn btn-sm btn-ghost" onclick="rejectReceipt('${r.id}')">驳回</button></td>
      </tr>`).join('') || '<tr><td colspan="6"><div class="empty">没有待核销回单</div></td></tr>'}</tbody></table>
    </div>`;
}

function settleCell(x) {
  if (x.paymentMethod && x.paymentMethod !== 'monthly') return '<span class="badge b-blue">在线已付</span>';
  return x.paymentStatus === 'settled' ? '<span class="badge b-green">已结清</span>' : '<span class="badge b-gold">未结清</span>';
}
function statementRows(items, label) {
  if (!items.length) return `<tr><td colspan="6" class="muted">${label}无记录</td></tr>`;
  return items.map(x => `<tr>
    <td class="muted">${new Date(x.createdAt).toLocaleDateString('zh-CN')}</td>
    <td>${x.orderNo}</td>
    <td>${esc(x.summary)}${x.qty ? ` <small class="muted">共 ${x.qty} 件</small>` : ''}</td>
    <td class="price">${money(x.pay)}</td>
    <td>${settleCell(x)}</td>
    <td class="muted">${x.settledAt ? new Date(x.settledAt).toLocaleDateString('zh-CN') : '-'}</td>
  </tr>`).join('');
}

window.showStatement = async (userId, month) => {
  const d = await api('/api/admin/statements/' + userId + '?month=' + month);
  openModal(`<h3>${esc(d.user.company || d.user.name)} · ${d.label}对账单</h3>
    <div class="statement-box">
      <div class="st-meta">
        <span>许可证号：${esc(d.user.licenseNo || '—')}</span>
        <span>业务员：${esc(d.salesName || '—')}</span>
        <span>账期：${d.creditDays} 天</span>
      </div>
      <div class="st-sum">
        <div><small>期初未结</small><b>${money(d.opening)}</b></div>
        <div><small>本期发生</small><b>${money(d.periodAmount)}</b><em class="st-on">含在线支付 ${money(d.onlineAmount || 0)}</em></div>
        <div><small>本期回款</small><b>${money(d.paidAmount)}</b></div>
        <div><small>期末未结</small><b class="red">${money(d.closing)}</b></div>
      </div>
      <div class="st-title">期初未结（以前月份）</div>
      <table><thead><tr><th>日期</th><th>订单号</th><th>商品</th><th>金额</th><th>状态</th><th>结算日期</th></tr></thead>
      <tbody>${statementRows(d.openingItems, '期初')}</tbody></table>
      <div class="st-title">本期发生（${d.label}）<span class="muted" style="font-weight:400;font-size:12px"> · 含在线支付 ${money(d.onlineAmount || 0)} / ${d.onlineCount || 0} 单</span></div>
      <table><thead><tr><th>日期</th><th>订单号</th><th>商品</th><th>金额</th><th>状态</th><th>结算日期</th></tr></thead>
      <tbody>${statementRows(d.items, '本期')}</tbody></table>
    </div>
    <button class="btn btn-primary" style="margin-top:14px;width:auto" onclick="printStatement('${userId}','${month}')">打印对账单</button>`);
};

window.exportStatement = async (userId, month) => {
  try {
    const res = await fetch('/api/admin/statements/' + userId + '/export?month=' + month, { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) throw new Error('导出失败，请重新登录后重试');
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '对账单-' + month + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('已导出 CSV');
  } catch (e) { toast(e.message); }
};

window.printStatement = async (userId, month) => {
  await loadOrg();
  const d = await api('/api/admin/statements/' + userId + '?month=' + month);
  const day = s => (s ? new Date(s).toLocaleDateString('zh-CN') : '-');
  const line = x => `<tr>
    <td>${day(x.createdAt)}</td><td>${x.orderNo}</td><td>${esc(x.summary)}</td>
    <td class="c">${x.qty}</td><td class="r">${x.pay.toFixed(2)}</td>
    <td class="c">${x.paymentMethod && x.paymentMethod !== 'monthly' ? '在线已付' : (x.paymentStatus === 'settled' ? '月结已结清' : '月结未结清')}</td><td>${day(x.settledAt)}</td></tr>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>对账单 ${esc(d.user.company || d.user.name)} ${d.month}</title>
<style>
@page{size:A4;margin:14mm}
body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#222;font-size:12.5px}
h1{font-size:20px;text-align:center;letter-spacing:6px;margin:0 0 4px}
.sub{text-align:center;color:#666;font-size:12px;margin-bottom:14px}
table{width:100%;border-collapse:collapse}
table.info td{border:1px solid #bbb;padding:7px 9px}
table.info td.k{background:#f5f7f6;width:96px;color:#444}
table.items th,table.items td{border:1px solid #bbb;padding:6px 8px}
table.items th{background:#f5f7f6;font-weight:600}
.c{text-align:center}.r{text-align:right}
.sum{display:flex;gap:10px;margin:12px 0}
.sum div{flex:1;border:1px solid #bbb;padding:8px 10px}
.sum small{display:block;color:#777;font-size:11px;margin-bottom:4px}
.sum b{font-size:15px}
.sum i{display:block;font-style:normal;color:#888;font-size:10.5px;margin-top:2px}
h3{font-size:13px;margin:16px 0 6px}
.sign{margin-top:30px;display:flex;gap:40px;font-size:12.5px}
.sign div{flex:1;border-top:1px solid #999;padding-top:6px;color:#555}
.tip{margin-top:18px;font-size:11.5px;color:#777;line-height:1.7;border-top:1px dashed #ccc;padding-top:10px}
</style></head><body>
<h1>客户月度对账单</h1>
<div class="sub">${ORG.name} · 账期 ${d.month} · 共 ${d.items.length} 笔本期订单</div>
<table class="info">
  <tr><td class="k">客户单位</td><td>${esc(d.user.company || d.user.name)}</td><td class="k">账期月份</td><td>${d.label}</td></tr>
  <tr><td class="k">许可证号</td><td>${esc(d.user.licenseNo || '—')}</td><td class="k">业务员</td><td>${esc(d.salesName || '—')}</td></tr>
  <tr><td class="k">联系人</td><td>${esc(d.user.name)} ${esc(d.user.phone)}</td><td class="k">结算账期</td><td>${d.creditDays} 天</td></tr>
</table>
<div class="sum">
  <div><small>期初未结</small><b>¥${d.opening.toFixed(2)}</b></div>
  <div><small>本期发生</small><b>¥${d.periodAmount.toFixed(2)}</b><i>含在线 ¥${(d.onlineAmount || 0).toFixed(2)}</i></div>
  <div><small>本期回款</small><b>¥${d.paidAmount.toFixed(2)}</b></div>
  <div><small>期末未结</small><b>¥${d.closing.toFixed(2)}</b></div>
</div>
<h3>一、期初未结（以前月份挂账）</h3>
<table class="items"><thead><tr><th>下单日期</th><th>订单号</th><th>商品</th><th style="width:8%">数量</th><th style="width:12%">金额</th><th style="width:12%">结算状态</th><th style="width:16%">结算日期</th></tr></thead>
<tbody>${d.openingItems.map(line).join('') || '<tr><td colspan="7" class="c">无</td></tr>'}</tbody></table>
<h3>二、本期发生（${d.label}）</h3>
<table class="items"><thead><tr><th>下单日期</th><th>订单号</th><th>商品</th><th style="width:8%">数量</th><th style="width:12%">金额</th><th style="width:12%">结算状态</th><th style="width:16%">结算日期</th></tr></thead>
<tbody>${d.items.map(line).join('') || '<tr><td colspan="7" class="c">无</td></tr>'}</tbody></table>
<div class="sign"><div>供货方（盖章 / 财务）</div><div>购货方（盖章 / 确认）</div><div>对账日期</div></div>
<div class="tip">1. 本对账单统计当月全部订单：月结订单计入挂账，在线支付订单已收款、仅计入发生额不进入未结；<br>2. 期末未结 = 期初未结 + 本期月结发生 − 本期回款；<br>3. 如对账目有异议，请在收到后 5 个工作日内联系业务员核对，逾期视为确认。<br>4. 供货单位：${ORG.name}${d.companyLicense ? ' · 许可证号 ' + esc(d.companyLicense) : ''}</div>
</body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('浏览器拦截了打印窗口，请允许弹出窗口');
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 350);
};

/* ---------------- 库存管理（批号与效期） ---------------- */
const BATCH_STATUS = {
  ok: ['b-green', '正常'], warn: ['b-gold', '近效期'], danger: ['b-red', '临近过期'],
  expired: ['b-red', '已过期'], unknown: ['b-gray', '未登记']
};
function batchTag(b) {
  const s = BATCH_STATUS[b.status] || BATCH_STATUS.unknown;
  return `<span class="badge ${s[0]}">${s[1]}</span>`;
}

async function renderInventory(page) {
  const tab = S.tab.inventory || 'stock';
  page.innerHTML = setTabs('inventory', [['stock', '库存明细'], ['purchase', '采购补货'], ['ledger', '效期台账'], ['expiry', '效期催销'], ['loss', '报损记录'], ['stocktake', '库存盘点'], ['transfers', '仓库调拨']], tab) + '<div id="invBody"></div>';
  const body = page.querySelector('#invBody');
  if (tab === 'purchase') return renderPurchase(body);
  if (tab === 'ledger') return renderLedger(body);
  if (tab === 'expiry') return renderExpiryTasks(body);
  if (tab === 'loss') return renderLosses(body);
  if (tab === 'stocktake') return renderStocktake(body);
  if (tab === 'transfers') return renderTransfers(body);
  return renderStockTable(body);
}

async function renderStockTable(body) {
  const d = await api('/api/admin/inventory');
  const sum = d.summary || {};
  /* 1556 个品种全量渲染会卡（每行还带图），改前端分页 + 搜索 + 只看预警 */
  const q = String(S.cache.invQ || '').trim().toLowerCase();
  const onlyLow = !!S.cache.invLow;
  let rows = d.list;
  if (q) rows = rows.filter(p => (p.name + ' ' + (p.specs || []).map(s => s.name).join(' ')).toLowerCase().includes(q));
  if (onlyLow) rows = rows.filter(p => p.warn);
  const size = 40;
  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  const pageNo = Math.min(Math.max(1, Number(S.cache.invPage || 1)), totalPages);
  const view = rows.slice((pageNo - 1) * size, pageNo * size);
  body.innerHTML = `
    <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr)">
      <div class="kpi"><div class="label"><i>📦</i>商品总数</div><b>${d.list.length}</b><small>含下架商品</small></div>
      <div class="kpi"><div class="label"><i>⚠️</i>库存预警</div><b>${sum.low || 0}</b><small>低于偏低线（见店铺设置）</small></div>
      <div class="kpi"><div class="label"><i>⏳</i>近效期批次</div><b>${sum.expiringBatches || 0}</b><small>180 天内到期 · ${sum.expiringQty || 0} 件</small></div>
      <div class="kpi"><div class="label"><i>🚫</i>过期库存</div><b>${sum.expiredQty || 0}</b><small>已锁定不可售</small></div>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:18px 22px" class="panel-head"><h3>库存明细</h3><span class="sub">出库按有效期先进先出，过期批次自动不计入可售</span></div>
      <div class="toolbar" style="padding:0 22px 12px">
        <input id="invQ" placeholder="搜商品名或规格" value="${esc(S.cache.invQ || '')}" style="width:240px" onkeydown="if(event.key==='Enter')invSearch()">
        <label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" ${onlyLow ? 'checked' : ''} onchange="invLow(this.checked)">只看库存预警</label>
        <button class="btn btn-sm btn-primary" onclick="invSearch()">查询</button>
        <span class="grow"></span>
        <span class="muted" style="font-size:12px">共 ${rows.length} 个品种</span>
      </div>
      <table><thead><tr><th>商品</th><th>规格库存</th><th>批次</th><th>总库存</th><th>累计销量</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${view.map(p => `<tr>
        <td><div class="goods-cell"><img src="${p.img}"><div><b>${esc(p.name)}</b><br><small class="muted">${p.status === 'on' ? '在售' : '已下架'}</small></div></div></td>
        <td>${p.specs.map(s => `<small class="muted">${esc(s.name)}：${s.stock}</small>`).join('<br>')}</td>
        <td><small class="muted">${p.specs.reduce((n, s) => n + (s.batches || []).length, 0)} 个批次</small>
          ${p.expiringQty ? `<br><span class="badge b-gold">近效期 ${p.expiringQty}</span>` : ''}
          ${p.expiredQty ? `<br><span class="badge b-red">过期 ${p.expiredQty}</span>` : ''}</td>
        <td><input id="st-${p.id}" type="number" value="${p.stock}" style="width:90px;height:32px;border:1px solid #e6eae7;border-radius:7px;padding:0 8px"> ${p.warn ? '<span class="badge b-red">预警</span>' : ''}</td>
        <td>${p.sales}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="showBatches('${p.id}')">批次</button><button class="btn btn-sm btn-primary" onclick="saveStock('${p.id}')">保存</button></td>
      </tr>`).join('') || '<tr><td colspan="6"><div class="empty">没有符合条件的品种</div></td></tr>'}</tbody></table>
      <div class="pager"><span class="muted">共 ${rows.length} 个品种 · 第 ${pageNo}/${totalPages} 页</span><span class="grow"></span>
        <button class="btn btn-sm btn-ghost" ${pageNo <= 1 ? 'disabled' : ''} onclick="invPage(${pageNo - 1})">上一页</button>
        <button class="btn btn-sm btn-ghost" ${pageNo >= totalPages ? 'disabled' : ''} onclick="invPage(${pageNo + 1})">下一页</button>
      </div>
    </div>`;
}
window.invPage = n => { S.cache.invPage = n; renderPage(); };
window.invSearch = () => {
  S.cache.invQ = $('#invQ').value || '';
  S.cache.invPage = 1;
  renderPage();
};
window.invLow = v => { S.cache.invLow = v; S.cache.invPage = 1; renderPage(); };
window.saveStock = async id => {
  const v = $('#st-' + id).value;
  const p = (await api('/api/admin/inventory')).list.find(x => x.id === id);
  try {
    await api('/api/admin/inventory/' + id, { method: 'POST', body: { stock: Number(v), specs: p.specs.map(s => ({ name: s.name, price: s.price, stock: Math.max(0, Math.round(Number(v) * (s.stock / (p.stock || 1)))) })) } });
    toast('库存已更新'); renderPage();
  } catch (e) { toast(e.message); }
};

window.showBatches = async id => {
  const p = (await api('/api/admin/inventory')).list.find(x => x.id === id);
  const blocks = p.specs.map((s, si) => `
    <div style="margin-top:16px">
      <div style="display:flex;align-items:center;gap:10px"><b>${esc(s.name)}</b><small class="muted">可售 ${s.stock}</small></div>
      <table style="font-size:12.5px;margin-top:6px"><thead><tr><th>批号</th><th>生产日期</th><th>有效期至</th><th>剩余</th><th>数量</th><th>状态</th><th></th></tr></thead>
      <tbody>${(s.batches || []).map(b => `<tr>
        <td>${esc(b.batchNo)}</td><td class="muted">${b.prodDate || '-'}</td><td>${b.expireDate || '-'}</td>
        <td>${b.days == null ? '-' : (b.days < 0 ? '已过期 ' + (-b.days) + ' 天' : b.days + ' 天')}</td>
        <td>${b.qty}</td><td>${batchTag(b)}</td>
        <td style="text-align:right">${b.qty > 0 ? `<button class="btn btn-sm btn-danger" onclick="scrapBatch('${b.id}','${esc(b.batchNo)}',${b.qty})">报损</button>` : ''}</td>
      </tr>`).join('') || '<tr><td colspan="7" class="muted">暂无批次，可新增入库</td></tr>'}</tbody></table>
      <button class="btn btn-sm btn-ghost" style="margin-top:8px" onclick="newBatch('${p.id}',${si},'${esc(s.name)}')">＋ 新增批次入库</button>
    </div>`).join('');
  openModal(`<h3>${esc(p.name)} · 批次明细</h3><p class="muted" style="font-size:12.5px">总库存 ${p.stock} 件，其中近效期 ${p.expiringQty || 0} 件、过期 ${p.expiredQty || 0} 件</p><div class="batch-tables">${blocks}</div>`);
};

window.newBatch = (pid, si, specName) => {
  const y = new Date().getFullYear();
  openModal(`<h3>新增批次 · ${esc(specName)}</h3>
    <div class="field"><label>批号</label><input id="nbNo" placeholder="如 HY260512"></div>
    <div class="row2"><div class="field"><label>生产日期</label><input id="nbProd" type="date" value="${y}-06-01"></div>
      <div class="field"><label>有效期至</label><input id="nbExp" type="date" value="${y + 2}-05-31"></div></div>
    <div class="field"><label>入库数量</label><input id="nbQty" type="number" value="100" min="1"></div>
    <button class="btn btn-primary" onclick="doNewBatch('${pid}',${si})">确认入库</button>`);
};
window.doNewBatch = async (pid, si) => {
  try {
    await api('/api/admin/batches', { method: 'POST', body: { productId: pid, specIndex: si, batchNo: $('#nbNo').value.trim(), prodDate: $('#nbProd').value, expireDate: $('#nbExp').value, qty: Number($('#nbQty').value) } });
    closeModal(); toast('批次已入库'); renderPage();
  } catch (e) { toast(e.message); }
};
window.scrapBatch = (id, no, max) => {
  openModal(`<h3>报损出库</h3>
    <p class="muted" style="font-size:12.5px">批号 ${esc(no)} · 当前批次库存 ${max}</p>
    <div class="field"><label>报损数量</label><input id="scQty" type="number" value="${max}" min="1" max="${max}"></div>
    <div class="field"><label>报损原因</label><select id="scReason"><option>过期报损</option><option>破损污染</option><option>召回退货</option><option>其他</option></select></div>
    <button class="btn btn-danger" onclick="doScrap('${id}')">确认报损</button>`);
};
window.doScrap = async id => {
  try {
    await api('/api/admin/batches/' + id + '/scrap', { method: 'POST', body: { qty: Number($('#scQty').value), reason: $('#scReason').value } });
    closeModal(); toast('已报损出库'); renderPage();
  } catch (e) { toast(e.message); }
};
window.setLedger = k => { S.cache.ledgerFilter = k; renderPage(); };

/* 导出待报损清单：给质管部拿去 ERP 走报损，平台只出口径，不做审批 */
window.exportExpired = async () => {
  try {
    const d = await api('/api/admin/expiry-report');
    if (!d.list || !d.list.length) return toast('当前没有过期批次，无需报损');
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const head = ['序号', '商品名称', '规格', '类别', '批号', '生产日期', '有效期至', '过期天数',
      '数量', '单位', '成本单价(元)', '损失金额(元)', '售价(元)', '货值(元)', '商品状态'];
    const rows = d.list.map((x, i) => [i + 1, x.productName, x.spec, x.catName, x.batchNo,
      x.prodDate || '', x.expireDate, -x.days, x.qty, x.unit,
      Number(x.cost).toFixed(2), Number(x.loss).toFixed(2),
      Number(x.price).toFixed(2), Number(x.salesValue).toFixed(2),
      x.status === 'on' ? '在售（过期批次已停售）' : '已下架']);
    rows.push(['合计', '', '', '', '', '', '', '', d.summary.qty, '件', '',
      Number(d.summary.loss).toFixed(2), '', Number(d.summary.salesValue).toFixed(2), '']);
    const csv = '\ufeff' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '华阳药业_待报损清单_' + dayLocal().replace(/-/g, '') + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('已导出 ' + d.list.length + ' 个批次，合计 ' + d.summary.qty + ' 件');
  } catch (e) { toast(e.message); }
};

window.runExpiryWatch = async () => {
  try {
    const r = await api('/api/admin/expiry-watch/run', { method: 'POST', body: {} });
    toast(`已重扫：新过期 ${r.fresh} 个批次，当前待报损 ${r.batches} 批 / ${r.qty} 件`);
    renderPage();
  } catch (e) { toast(e.message); }
};

async function renderLedger(body) {
  const f = S.cache.ledgerFilter || 'attention';
  const d = await api('/api/admin/batches?status=' + f);
  const sum = d.summary || {};
  const rep = await api('/api/admin/expiry-report').catch(() => ({ summary: {} }));
  const rsum = rep.summary || {};
  body.innerHTML = `
    ${(sum.expired || 0) > 0 ? `<div class="panel mb16" style="padding:12px 18px;border-left:4px solid #c0392b;background:#fdf3f2;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <b style="color:#c0392b">过期停售提醒</b>
      <span style="font-size:13px">${sum.expired} 个批次、${sum.expiredQty} 件已过期，系统已不计入可售库存、前台无法下单；成本约 ¥${(rsum.loss || 0).toFixed(2)}。</span>
      <span class="grow"></span>
      <button class="btn btn-sm btn-primary" onclick="exportExpired()">导出待报损清单</button>
      <button class="btn btn-sm btn-ghost" onclick="runExpiryWatch()">立即重扫</button>
    </div>` : ''}
    <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr)">
      <div class="kpi"><div class="label"><i>🧾</i>在库批次</div><b>${sum.total || 0}</b><small>有效批次总数</small></div>
      <div class="kpi"><div class="label"><i>⏳</i>近效期</div><b>${(sum.warn || 0) + (sum.danger || 0)}</b><small>${sum.expiringQty || 0} 件，180 天内</small></div>
      <div class="kpi"><div class="label"><i>🚫</i>已过期</div><b>${sum.expired || 0}</b><small>${sum.expiredQty || 0} 件待报损</small></div>
      <div class="kpi"><div class="label"><i>📊</i>需关注合计</div><b>${(sum.warn || 0) + (sum.danger || 0) + (sum.expired || 0)}</b><small>按有效期升序</small></div>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:16px 22px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        ${[['all', '全部'], ['attention', '需关注'], ['expiring', '近效期'], ['expired', '已过期']].map(x => `<button class="btn btn-sm ${f === x[0] ? 'btn-primary' : 'btn-ghost'}" onclick="setLedger('${x[0]}')">${x[1]}</button>`).join('')}
        <span class="grow"></span><span class="muted" style="font-size:12.5px">共 ${d.list.length} 个批次</span>
        <button class="btn btn-sm btn-ghost" onclick="exportExpired()">⬇ 导出报损清单</button>
      </div>
      <table><thead><tr><th>商品 / 规格</th><th>批号</th><th>生产日期</th><th>有效期至</th><th>剩余</th><th>数量</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(b => `<tr>
        <td><b>${esc(b.productName)}</b><br><small class="muted">${esc(b.spec)}</small></td>
        <td>${esc(b.batchNo)}</td>
        <td class="muted">${b.prodDate || '-'}</td><td>${b.expireDate || '-'}</td>
        <td>${b.days == null ? '-' : (b.days < 0 ? `<span class="badge b-red">过期 ${-b.days} 天</span>` : b.days + ' 天')}</td>
        <td>${b.qty}</td><td>${batchTag(b)}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-danger" onclick="scrapBatch('${b.id}','${esc(b.batchNo)}',${b.qty})">报损</button></td>
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">暂无需要关注的批次</div></td></tr>'}</tbody></table>
    </div>`;
}

async function renderLosses(body) {
  const d = await api('/api/admin/losses');
  body.innerHTML = `
    <div class="panel" style="padding:0;overflow:hidden">
      <div style="padding:18px 22px" class="panel-head"><h3>报损记录</h3><span class="sub">最近 100 条，含过期、破损与召回</span></div>
      <table><thead><tr><th>时间</th><th>商品 / 规格</th><th>批号</th><th>有效期</th><th>数量</th><th>原因</th></tr></thead>
      <tbody>${d.list.map(l => `<tr>
        <td class="muted">${new Date(l.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
        <td><b>${esc(l.productName)}</b><br><small class="muted">${esc(l.spec)}</small></td>
        <td>${esc(l.batchNo)}</td><td class="muted">${l.expireDate || '-'}</td>
        <td class="price">-${l.qty}</td><td>${esc(l.reason)}</td>
      </tr>`).join('') || '<tr><td colspan="6"><div class="empty">暂无报损记录</div></td></tr>'}</tbody></table>
    </div>`;
}

/* ---------------- 预订待发 ---------------- */
async function renderPresales(page) {
  const d = await api('/api/admin/presales');
  const readyCnt = d.list.filter(o => o.lines.every(l => l.ready)).length;
  page.innerHTML = setTabs('orders', ORDER_TABS, 'presale') + `
    <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr)">
      <div class="kpi"><div class="label"><i>📦</i>预订待发订单</div><b>${d.total}</b><small>含缺货预订行</small></div>
      <div class="kpi"><div class="label"><i>✅</i>库存已就绪</div><b>${readyCnt}</b><small>可点一键配货</small></div>
      <div class="kpi"><div class="label"><i>⏳</i>仍待补货</div><b>${d.total - readyCnt}</b><small>等采购到货自动配</small></div>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:18px 22px" class="panel-head"><h3>缺货预订待配货</h3>
        <button class="btn btn-sm btn-primary" onclick="allocatePresales()">一键配货</button></div>
      <table><thead><tr><th>订单号</th><th>客户</th><th>预订明细</th><th>金额</th><th>下单时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(o => `<tr>
        <td><b>${o.orderNo}</b></td>
        <td>${esc(o.customer || '-')}<br><small class="muted">${esc(o.phone || '')}</small></td>
        <td>${o.lines.map(l => `<small>${esc(l.name)} ${esc(l.spec)} ×${l.qty} ${l.ready ? '<span class="badge b-green">库存够</span>' : `<span class="badge b-gold">缺 ${l.qty - l.stock}</span>`}</small>`).join('<br>')}</td>
        <td class="price">${money(o.pay)}</td>
        <td class="muted">${new Date(o.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="viewOrder(${o.id})">详情</button></td>
      </tr>`).join('') || '<tr><td colspan="6"><div class="empty">暂无预订待发订单</div></td></tr>'}</tbody></table>
      <div style="padding:12px 22px" class="muted"><small>采购收货入库后系统会自动尝试配货；也可随时点「一键配货」把库存已够的行立即出库。</small></div>
    </div>`;
}
window.allocatePresales = async () => {
  try { const r = await api('/api/admin/presales/allocate', { method: 'POST', body: {} }); toast(`配货 ${r.allocated} 行，完成 ${r.cleared} 单`); renderPage(); } catch (e) { toast(e.message); }
};

/* ---------------- 营销中心 ---------------- */
/* 页内 tab 统一在顶部定义：任何子页面都用同一套，避免进到深层页面后回不到别的 tab */
const ORDER_TABS = [['all', '全部'], ['pending', '待付款'], ['paid', '待发货'], ['presale', '预订待发'], ['monthly', '月结未结'],
  ['statement', '月度对账单'], ['returns', '售后退货'], ['invoices', '电子发票'], ['reconcile', '支付对账'],
  ['sla', '时效看板'], ['shipped', '已发货'], ['completed', '已完成']];
const MEMBER_TABS = [['list', '客户列表'], ['replenish', '补货提醒'], ['credit', '账期风控'], ['quals', '首营审核'], ['tickets', '客服工单'], ['referral', '老带新']];
const DISPATCH_TABS = [['board', '今日调度'], ['plan', '排班'], ['lines', '市区线路'], ['drivers', '司机管理'], ['live', '实时位置']];
const MK_TABS = [['coupons', '优惠券'], ['flash', '限时秒杀'], ['promo', '会员日'], ['rebate', '返货款金'], ['gifts', '满额赠品'], ['bundles', '组合套餐'], ['expiring', '临期特惠'], ['tiers', '客户等级价'], ['cash', '现结与复购'], ['compete', '竞品价库'], ['freight', '包邮与运费'], ['broadcast', '群发消息']];
const mkPct = x => (Number(x || 0) * 100).toFixed(1).replace(/\.0$/, '') + '%';

async function renderMarketing(page) {
  const tab = S.tab.marketing || 'coupons';
  const tabs = setTabs('marketing', MK_TABS, tab);
  if (tab === 'flash') return renderFlashAdmin(page, tabs);
  if (tab === 'promo') return renderPromoDays(page, tabs);
  if (tab === 'broadcast') return renderBroadcast(page);
  if (tab === 'compete') {
    const kw = S.cache.cpKeyword || '';
    const d = await api('/api/admin/competitor-prices' + (kw ? '?keyword=' + encodeURIComponent(kw) : ''));
    page.innerHTML = tabs + `
      <div class="stat-strip">
        <span>登记记录 <b>${d.count}</b> 条</span>
        <span>比我方贵 <b class="good">${d.list.filter(x => x.diff > 0).length}</b> 条</span>
        <span>比我方便宜 <b class="warn">${d.list.filter(x => x.diff < 0).length}</b> 条</span>
        <span>平均价差 <b>${d.list.length ? (d.list.reduce((s, x) => s + (x.diff || 0), 0) / d.list.length).toFixed(2) : 0} 元</b></span>
      </div>
      <div class="toolbar">
        <input id="cpKw" placeholder="搜竞品名 / 门店 / 业务员" value="${esc(kw)}">
        <button class="btn btn-sm btn-ghost" onclick="cpSearch()">查询</button>
        <span class="grow"></span>
        <span class="muted" style="font-size:12.5px">由业务员在手机端拜访时登记</span>
      </div>
      <div class="panel" style="padding:0;overflow:hidden">
        <table><thead><tr><th>竞品</th><th>门店 / 业务员</th><th>竞品价</th><th>我方价</th><th>价差</th><th>登记时间</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${d.list.map(x => `<tr>
          <td>${x.photo ? `<div class="goods-cell"><img src="${x.photo}"><div><b>${esc(x.productName)}</b><br><small class="muted">${esc(x.spec || '—')}</small></div></div>` : `<b>${esc(x.productName)}</b><br><small class="muted">${esc(x.spec || '—')}</small>`}${x.note ? `<br><small class="muted">${esc(x.note)}</small>` : ''}</td>
          <td>${esc(x.shopName || '—')}<br><small class="muted">${esc(x.salesName || '')}</small></td>
          <td class="price">${money(x.price)}</td>
          <td>${x.ourPrice == null ? '<span class="muted">未匹配</span>' : money(x.ourPrice) + `<br><small class="muted">${esc(x.ourName)}</small>`}</td>
          <td>${x.diff == null ? '—' : `<span class="badge ${x.diff > 0 ? 'b-green' : (x.diff < 0 ? 'b-red' : 'b-gray')}">${x.diff > 0 ? '+' : ''}${money(x.diff)} ${x.diffRate > 0 ? '+' : ''}${x.diffRate}%</span>`}</td>
          <td class="muted">${new Date(x.createdAt).toLocaleDateString('zh-CN')}</td>
          <td style="text-align:right"><button class="btn btn-sm btn-danger" onclick="cpDel('${x.id}')">删除</button></td>
        </tr>`).join('') || '<tr><td colspan="7"><div class="empty">还没有竞品价记录，业务员在拜访页登记后会出现在这里</div></td></tr>'}</tbody></table>
      </div>`;
    page.querySelector('#cpKw').onkeydown = e => { if (e.key === 'Enter') cpSearch(); };
    return;
  }
  if (tab === 'coupons') {
    const d = await api('/api/admin/coupons');
    page.innerHTML = tabs + `
      <div class="toolbar"><button class="btn btn-sm btn-primary" onclick="newCoupon()">＋ 新建优惠券</button><button class="btn btn-sm btn-ghost" onclick="grantCoupons()">批量发券</button><span class="grow"></span><span class="muted" style="font-size:12.5px">共 ${d.list.length} 种优惠券</span></div>
      <div class="panel" style="padding:0;overflow:hidden">
        <table><thead><tr><th>券名称</th><th>面额</th><th>使用门槛</th><th>发放/领取</th><th>有效期</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${d.list.map(c => `<tr>
          <td><b>${esc(c.name)}</b>${c.userId ? ' <span class="tag">定向</span>' : ''}</td><td class="price">¥${c.amount}</td><td>满 ${c.min} 元可用</td>
          <td>${c.used} / ${c.total}</td><td class="muted">${new Date(c.start).toLocaleDateString('zh-CN')} 至 ${new Date(c.end).toLocaleDateString('zh-CN')}</td>
          <td style="text-align:right"><button class="btn btn-sm btn-danger" onclick="delCoupon('${c.id}')">删除</button></td></tr>`).join('')}</tbody></table>
      </div>`;
    return;
  }
  if (tab === 'freight') {
    const s = await api('/api/admin/settings');
    page.innerHTML = tabs + `
      <div class="panel" style="max-width:560px">
        <div class="panel-head"><h3>配送规则</h3></div>
        <div class="field"><label>包邮门槛（元）</label><input id="fFree" type="number" value="${s.settings.freeFreight}"></div>
        <div class="field"><label>基础运费（元）</label><input id="fFreight" type="number" value="${s.settings.freight}"></div>
        <div class="field"><label>库存“现货充足”阈值（件）</label><input id="fStockAmple" type="number" min="1" value="${(s.settings.stock || {}).ample || 50}"><small class="muted">库存 ≥ 此值，前台显示“现货充足”</small></div>
        <div class="field"><label>库存“偏低”阈值（件）</label><input id="fStockLow" type="number" min="0" value="${(s.settings.stock || {}).low || 10}"><small class="muted">库存低于此值，前台显示“仅剩 n 件”、后台标红“偏低”并在待办里计入库存偏低</small></div>
        <div class="field"><label>整件让利（%）</label><input id="fPackDisc" type="number" min="0" max="10" step="0.5" value="${((s.settings.packDiscount == null ? 0.02 : s.settings.packDiscount) * 100).toFixed(1)}"><small class="muted">买满一件后单价再让这个比例，0 为不让利，最多 10%。购物车、结算、订单同一口径</small></div>
        <div class="field"><label>整件最小起订（件）</label><input id="fPackMin" type="number" min="1" max="99" value="${s.settings.packMinOrder || 1}"><small class="muted">选“按件”下单时最少几件，1 表示不限制</small></div>
        <div class="field"><label>店铺公告</label><textarea id="fNotice">${esc(s.settings.notice)}</textarea></div>
        <button class="btn btn-primary" onclick="saveFreight()">保存配送规则</button>
      </div>`;
    return;
  }

  const d = await api('/api/admin/promotions');
  const p = d.promotions;

  if (tab === 'rebate') {
    const rules = (p.rebate.rules || []).map(r => `${r.min}:${r.back}`).join('\n');
    page.innerHTML = tabs + `
      <div class="grid-2">
        <div class="panel">
          <div class="panel-head"><h3>满额返货款金</h3><span class="muted">付款后返到客户账户，只能抵下次货款，不当场让价</span></div>
          <div class="field"><label>启停</label><select id="rbEn"><option value="1" ${p.rebate.enabled ? 'selected' : ''}>启用</option><option value="0" ${!p.rebate.enabled ? 'selected' : ''}>停用</option></select></div>
          <div class="field"><label>阶梯规则（每行：门槛金额:返金额）</label><textarea id="rbRules" rows="5" placeholder="299:30">${rules}</textarea></div>
          <div class="field"><label>单笔最多抵扣商品金额比例（%）</label><input id="rbRatio" type="number" step="1" value="${Math.round(Number(p.rebate.maxRatio) * 100)}"></div>
          <button class="btn btn-primary" onclick="savePromoRebate()">保存返货款金规则</button>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>客户货款金余额</h3><span class="muted">合计 ${money(d.funds.reduce((s, f) => s + f.fund, 0))}</span></div>
          <table><thead><tr><th>客户</th><th>余额</th><th style="text-align:right">操作</th></tr></thead><tbody>
          ${d.funds.map(f => `<tr><td>${esc(f.company || f.name)}</td><td class="price">${money(f.fund)}</td>
            <td style="text-align:right"><button class="btn btn-sm" onclick="adjustFund('${f.id}','${esc(f.company || f.name)}',${f.fund})">调整</button></td></tr>`).join('')}
          </tbody></table>
          <p class="muted" style="font-size:12.5px;margin-top:10px">当前阶梯：${(p.rebate.rules || []).map(r => `满${r.min}返${r.back}`).join('　') || '未设置'}</p>
        </div>
      </div>`;
    return;
  }

  if (tab === 'gifts') {
    const prods = (S.cache.mkProducts || []).length ? S.cache.mkProducts : (await api('/api/admin/products')).list;
    S.cache.mkProducts = prods;
    const nameOf = id => (prods.find(x => x.id === id) || {}).name || id;
    const rules = (p.gifts.rules || []).map(r => `${r.min}:${r.productId}:${r.spec}:${r.qty}`).join('\n');
    page.innerHTML = tabs + `
      <div class="panel" style="max-width:760px">
        <div class="panel-head"><h3>满额赠品（按成本价赠送，不计销售额）</h3></div>
        <div class="field"><label>启停</label><select id="gfEn"><option value="1" ${p.gifts.enabled ? 'selected' : ''}>启用</option><option value="0" ${!p.gifts.enabled ? 'selected' : ''}>停用</option></select></div>
        <div class="field"><label>规则（每行：门槛金额:商品ID:规格:数量）</label><textarea id="gfRules" rows="4" placeholder="199:p6:50只/盒（蓝色）:1">${rules}</textarea></div>
        <details class="muted" style="font-size:12.5px"><summary>可用商品（共 ${prods.length} 个，点开看前 50 个）</summary><div style="margin-top:6px;line-height:1.9">${prods.slice(0, 50).map(x => `${x.id} ${esc(x.name)}`).join('　')}<br>其余商品请到「商品管理」搜索后复制商品 ID</div></details>
        <button class="btn btn-primary" onclick="savePromoGifts()">保存赠品规则</button>
        <div style="margin-top:16px" class="muted">生效后下单将自动追加赠品行（价格 0，不参与金额与优惠计算，库存不足自动跳过）。</div>
      </div>
      <div class="panel" style="margin-top:14px">
        <div class="panel-head"><h3>当前生效</h3></div>
        ${(p.gifts.rules || []).length ? `<table><thead><tr><th>门槛</th><th>赠品</th><th>数量</th></tr></thead><tbody>${p.gifts.rules.map(r => `<tr><td>满 ¥${r.min}</td><td>${esc(nameOf(r.productId))}（${esc(r.spec)}）</td><td>×${r.qty}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">尚未配置赠品</div>'}
      </div>`;
    return;
  }

  if (tab === 'bundles') {
    page.innerHTML = tabs + `
      <div class="toolbar"><button class="btn btn-sm btn-primary" onclick="newBundle()">＋ 新建套餐</button><span class="grow"></span><span class="muted" style="font-size:12.5px">套餐价低于原价即为让利，建议控制在 5%–10%</span></div>
      <div class="grid-2">
      ${d.bundles.map(b => `<div class="panel">
        <div class="panel-head"><h3>${esc(b.name)}</h3><span class="tag">${b.status === 'off' ? '已停用' : '在售'}</span></div>
        <div class="muted" style="font-size:12.5px;margin-bottom:8px">${esc(b.desc || '')}</div>
        <div style="display:flex;align-items:baseline;gap:10px"><b class="price" style="font-size:22px">${money(b.price)}</b><s class="muted">${money(b.origin)}</s><span class="tag">省 ${b.rate}%</span></div>
        <table style="margin-top:10px"><tbody>${b.items.map(i => `<tr><td>${esc(i.name)}</td><td class="muted">${esc(i.spec)} ×${i.qty}</td><td style="text-align:right" class="muted">¥${i.price}</td></tr>`).join('')}</tbody></table>
        <div class="muted" style="font-size:12.5px;margin-top:8px">可售 ${b.stock} 套</div>
        <div style="margin-top:10px;display:flex;gap:8px">
          <button class="btn btn-sm" onclick="editBundle('${b.id}')">编辑</button>
          <button class="btn btn-sm" onclick="toggleBundle('${b.id}','${b.status === 'off' ? 'on' : 'off'}')">${b.status === 'off' ? '启用' : '停用'}</button>
          <button class="btn btn-sm btn-danger" onclick="delBundle('${b.id}')">删除</button>
        </div>
      </div>`).join('') || '<div class="empty">还没有套餐，点右上角新建</div>'}
      </div>`;
    S.cache.bundles = d.bundles;
    return;
  }

  if (tab === 'expiring') {
    const ex = await api('/api/expiring');
    page.innerHTML = tabs + `
      <div class="panel" style="max-width:700px">
        <div class="panel-head"><h3>临期特惠规则</h3></div>
        <div class="row2">
          <div class="field"><label>剩余保质期 ≤（天）</label><input id="exDays" type="number" value="${ex.cfg.days}"></div>
          <div class="field"><label>折让比例（%，按原价打折）</label><input id="exRate" type="number" step="1" value="${Math.round(ex.cfg.discount * 100)}"></div>
        </div>
        <button class="btn btn-primary" onclick="savePromoExpiring()">保存临期规则</button>
        <p class="muted" style="font-size:12.5px;margin-top:10px">折让价按原价重算，不与客户等级价叠加；下单时优先扣减对应批次，报损直接转销售。</p>
      </div>
      <div class="panel" style="margin-top:14px;padding:0;overflow:hidden">
        <table><thead><tr><th>商品</th><th>规格</th><th>批号</th><th>到期日</th><th>剩余</th><th>可售</th><th>原价</th><th>临期价</th></tr></thead><tbody>
        ${ex.list.map(x => `<tr><td>${esc(x.name)}</td><td class="muted">${esc(x.spec)}</td><td>${esc(x.batchNo)}</td><td>${x.expireDate}</td>
          <td><b style="color:${x.days <= 30 ? '#c0392b' : '#b8924a'}">${x.days} 天</b></td><td>${x.stock}</td><td class="muted"><s>¥${x.price}</s></td><td class="price">¥${x.salePrice}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">当前没有落入窗口的批次</td></tr>'}
        </tbody></table>
      </div>`;
    return;
  }

  if (tab === 'tiers') {
    const users = (await api('/api/admin/users')).list.filter(u => u.role === 'user');
    page.innerHTML = tabs + `
      <div class="panel" style="max-width:820px">
        <div class="panel-head"><h3>客户等级价（替代公开满减券）</h3></div>
        <table><thead><tr><th>等级</th><th>名称</th><th>年采购额门槛（元）</th><th>折扣（%）</th></tr></thead><tbody>
        ${d.tiers.map(t => `<tr><td><b>${t.level}</b></td>
          <td><input data-tier="${t.level}" data-f="name" value="${esc(t.name)}" style="width:120px"></td>
          <td><input data-tier="${t.level}" data-f="minAmount" type="number" value="${t.minAmount}" style="width:120px"></td>
          <td><input data-tier="${t.level}" data-f="discount" type="number" step="1" value="${Math.round(t.discount * 100)}" style="width:80px"></td></tr>`).join('')}
        </tbody></table>
        <p class="muted" style="font-size:12.5px;margin:8px 0">折扣填 96 表示 9.6 折；等级价对全部商品生效，与优惠券可叠加，但不再叠加临期价以外的其他让价。</p>
        <button class="btn btn-primary" onclick="saveTiers()">保存等级价</button>
      </div>
      <div class="panel" style="margin-top:14px;padding:0;overflow:hidden">
        <table><thead><tr><th>客户</th><th>年采购额</th><th>当前等级</th><th>货款金</th></tr></thead><tbody>
        ${users.map(u => `<tr><td>${esc(u.company || u.name)}</td><td>${money(u.amount)}</td>
          <td><select onchange="setTier('${u.id}',this.value)">${['A', 'B', 'C'].map(l => `<option value="${l}" ${(u.tier || 'C') === l ? 'selected' : ''}>${l}（${(d.tiers.find(t => t.level === l) || {}).name || ''}）</option>`).join('')}</select></td>
          <td class="price">${money(u.fund || 0)}</td></tr>`).join('')}
        </tbody></table>
      </div>`;
    return;
  }

  // cash & repurchase & points
  page.innerHTML = tabs + `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>现结立减</h3><span class="muted">用账期成本换现金流</span></div>
        <div class="field"><label>启停</label><select id="csEn"><option value="1" ${p.cashDiscount.enabled ? 'selected' : ''}>启用</option><option value="0" ${!p.cashDiscount.enabled ? 'selected' : ''}>停用</option></select></div>
        <div class="field"><label>立减比例（%）</label><input id="csRate" type="number" step="0.1" value="${(Number(p.cashDiscount.rate) * 100).toFixed(1)}"></div>
        <p class="muted" style="font-size:12.5px">当前力度 ${mkPct(p.cashDiscount.rate)}，仅在线支付订单生效，月结订单不享受。</p>
        <button class="btn btn-primary" onclick="savePromoCash()">保存现结规则</button>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>首单后复购券</h3></div>
        <div class="field"><label>启停</label><select id="rpEn"><option value="1" ${p.repurchase.enabled ? 'selected' : ''}>启用</option><option value="0" ${!p.repurchase.enabled ? 'selected' : ''}>停用</option></select></div>
        <div class="row2">
          <div class="field"><label>有效天数</label><input id="rpDays" type="number" value="${p.repurchase.days}"></div>
          <div class="field"><label>券面额（元）</label><input id="rpAmount" type="number" value="${p.repurchase.amount}"></div>
        </div>
        <div class="field"><label>使用门槛（元）</label><input id="rpMin" type="number" value="${p.repurchase.min}"></div>
        <button class="btn btn-primary" onclick="savePromoRepurchase()">保存复购券规则</button>
      </div>
    </div>
    <div class="panel" style="margin-top:14px;max-width:700px">
      <div class="panel-head"><h3>积分力度</h3><span class="muted">下单按实付金额返积分，积分可抵现</span></div>
      <div class="row2">
        <div class="field"><label>每消费 1 元得积分（0.1 = 10 元 1 分）</label><input id="ptEarn" type="number" step="0.1" min="0" value="${p.points.earn}"></div>
        <div class="field"><label>每 100 积分抵（元）</label><input id="ptRedeem" type="number" step="0.5" value="${p.points.redeem}"></div>
      </div>
      <p class="muted" style="font-size:12.5px">折算返利 ${(Number(p.points.earn) * Number(p.points.redeem)).toFixed(2)} 元 / 100 元；10 元得 ${(Number(p.points.earn) * 10).toFixed(2)} 分；单笔最多抵商品金额 50%。</p>
      <button class="btn btn-primary" onclick="savePromoPoints()">保存积分规则</button>
    </div>`;
}

function mkLines(v) {
  return String(v || '').split('\n').map(s => s.trim()).filter(Boolean);
}
async function mkSavePromo(patch) {
  try { await api('/api/admin/promotions', { method: 'PUT', body: { promotions: patch } }); toast('已保存'); renderPage(); }
  catch (e) { toast(e.message); }
}
window.savePromoRebate = async () => {
  const rules = mkLines($('#rbRules').value).map(l => { const a = l.split(':'); return { min: Number(a[0] || 0), back: Number(a[1] || 0) }; }).filter(r => r.min > 0 && r.back > 0);
  if (!rules.length) return toast('至少配置一条阶梯');
  mkSavePromo({ rebate: { enabled: $('#rbEn').value === '1', maxRatio: Number($('#rbRatio').value) / 100, rules } });
};
window.savePromoGifts = async () => {
  const rules = mkLines($('#gfRules').value).map(l => { const a = l.split(':'); return { min: Number(a[0] || 0), productId: a[1], spec: a[2] || '', qty: Number(a[3] || 1) }; }).filter(r => r.min > 0 && r.productId);
  mkSavePromo({ gifts: { enabled: $('#gfEn').value === '1', rules } });
};
window.savePromoExpiring = async () => {
  mkSavePromo({ expiring: { enabled: true, days: Number($('#exDays').value), discount: Number($('#exRate').value) / 100 } });
};
window.savePromoCash = async () => {
  mkSavePromo({ cashDiscount: { enabled: $('#csEn').value === '1', rate: Number($('#csRate').value) / 100 } });
};
window.savePromoRepurchase = async () => {
  mkSavePromo({ repurchase: { enabled: $('#rpEn').value === '1', days: Number($('#rpDays').value), amount: Number($('#rpAmount').value), min: Number($('#rpMin').value) } });
};
window.savePromoPoints = async () => {
  mkSavePromo({ points: { enabled: true, earn: Number($('#ptEarn').value), redeem: Number($('#ptRedeem').value) } });
};
window.saveTiers = async () => {
  const tiers = ['A', 'B', 'C'].map(level => {
    const g = f => { const el = document.querySelector(`[data-tier="${level}"][data-f="${f}"]`); return el ? el.value : ''; };
    return { level, name: g('name'), minAmount: Number(g('minAmount')), discount: Number(g('discount')) / 100 };
  });
  try { await api('/api/admin/promotions', { method: 'PUT', body: { tiers } }); toast('等级价已保存'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.setTier = async (id, level) => {
  try { await api('/api/admin/customers/' + id + '/tier', { method: 'PUT', body: { level } }); toast('等级已调整'); }
  catch (e) { toast(e.message); renderPage(); }
};
window.toggleBundle = async (id, status) => {
  try { await api('/api/admin/bundles/' + id, { method: 'PUT', body: { status } }); toast('已更新'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.delBundle = async id => {
  if (!confirm('确定删除该套餐？')) return;
  try { await api('/api/admin/bundles/' + id, { method: 'DELETE' }); toast('已删除'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.adjustFund = (userId, name, cur) => {
  openModal(`<h3>调整货款金 · ${esc(name)}</h3>
    <div class="muted" style="font-size:12.5px;margin-bottom:8px">当前余额 ${money(cur)}；正数增加，负数扣减</div>
    <div class="field"><label>调整金额（元）</label><input id="fdAmount" type="number" value="0"></div>
    <div class="field"><label>备注</label><input id="fdNote" placeholder="如：活动返利补录"></div>
    <button class="btn btn-primary" onclick="doAdjustFund('${userId}')">确认调整</button>`);
};
window.doAdjustFund = async userId => {
  try {
    await api('/api/admin/funds/adjust', { method: 'POST', body: { userId, amount: Number($('#fdAmount').value), note: $('#fdNote').value.trim() } });
    closeModal(); toast('已调整'); renderPage();
  } catch (e) { toast(e.message); }
};
window.newBundle = async () => {
  const prods = (await api('/api/admin/products')).list;
  S.cache.mkProducts = prods;
  openModal(`<h3>新建组合套餐</h3>
    <div class="field"><label>套餐名称</label><input id="bdName" placeholder="如 诊所感冒常备包"></div>
    <div class="field"><label>一句话说明</label><input id="bdDesc" placeholder="布洛芬×2 + 感冒灵×3 + 口罩×1"></div>
    <div class="row2"><div class="field"><label>套餐价（元）</label><input id="bdPrice" type="number" value="99"></div>
      <div class="field"><label>状态</label><select id="bdStatus"><option value="on">在售</option><option value="off">停用</option></select></div></div>
    <div class="field"><label>套餐内容（每行：商品ID:规格:数量）</label><textarea id="bdItems" rows="4" placeholder="p1:0.3g×20粒/盒:2"></textarea></div>
    <details class="muted" style="font-size:12px;margin-bottom:10px"><summary>可用商品（共 ${prods.length} 个，点开看前 50 个）</summary><div style="margin-top:6px;line-height:1.9">${prods.slice(0, 50).map(x => `${x.id} ${esc(x.name)}`).join('　')}<br>其余商品请到「商品管理」搜索后复制商品 ID</div></details>
    <button class="btn btn-primary" onclick="saveBundle()">创建套餐</button>`);
};
window.editBundle = async id => {
  const b = (S.cache.bundles || []).find(x => x.id === id);
  if (!b) return;
  const prods = S.cache.mkProducts || (await api('/api/admin/products')).list;
  S.cache.mkProducts = prods;
  openModal(`<h3>编辑套餐</h3>
    <div class="field"><label>套餐名称</label><input id="bdName" value="${esc(b.name)}"></div>
    <div class="field"><label>一句话说明</label><input id="bdDesc" value="${esc(b.desc || '')}"></div>
    <div class="row2"><div class="field"><label>套餐价（元）</label><input id="bdPrice" type="number" value="${b.price}"></div>
      <div class="field"><label>状态</label><select id="bdStatus"><option value="on" ${b.status !== 'off' ? 'selected' : ''}>在售</option><option value="off" ${b.status === 'off' ? 'selected' : ''}>停用</option></select></div></div>
    <div class="field"><label>套餐内容（每行：商品ID:规格:数量）</label><textarea id="bdItems" rows="4">${b.items.map(i => `${i.productId}:${i.spec}:${i.qty}`).join('\n')}</textarea></div>
    <div class="muted" style="font-size:12px;margin-bottom:10px">原价合计 ${money(b.origin)}</div>
    <button class="btn btn-primary" onclick="saveBundle('${id}')">保存修改</button>`);
};
window.saveBundle = async id => {
  const items = mkLines($('#bdItems').value).map(l => { const a = l.split(':'); return { productId: a[0].trim(), spec: (a[1] || '').trim(), qty: Number(a[2] || 1) }; }).filter(i => i.productId);
  if (!items.length) return toast('请填写套餐内容');
  const body = { name: $('#bdName').value.trim(), desc: $('#bdDesc').value.trim(), price: Number($('#bdPrice').value), status: $('#bdStatus').value, items };
  try {
    if (id) await api('/api/admin/bundles/' + id, { method: 'PUT', body });
    else await api('/api/admin/bundles', { method: 'POST', body });
    closeModal(); toast('套餐已保存'); renderPage();
  } catch (e) { toast(e.message); }
};
window.newCoupon = () => {
  openModal(`<h3>新建优惠券</h3>
    <div class="field"><label>券名称</label><input id="nName" placeholder="如 满199减25"></div>
    <div class="row2"><div class="field"><label>立减金额（元）</label><input id="nAmount" type="number" value="10"></div>
      <div class="field"><label>使用门槛（元）</label><input id="nMin" type="number" value="99"></div></div>
    <div class="field"><label>发放数量</label><input id="nTotal" type="number" value="200"></div>
    <button class="btn btn-primary" onclick="saveCoupon()">创建</button>`);
};
window.saveCoupon = async () => {
  try { await api('/api/admin/coupons', { method: 'POST', body: { name: $('#nName').value.trim(), amount: Number($('#nAmount').value), min: Number($('#nMin').value), total: Number($('#nTotal').value) } }); closeModal(); toast('优惠券已创建'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.delCoupon = async id => { if (!confirm('确定删除该优惠券？')) return; await api('/api/admin/coupons/' + id, { method: 'DELETE' }); toast('已删除'); renderPage(); };
window.saveFreight = async () => {
  try { await api('/api/admin/settings', { method: 'PUT', body: { settings: { freeFreight: Number($('#fFree').value), freight: Number($('#fFreight').value), notice: $('#fNotice').value.trim(), packDiscount: Number($('#fPackDisc').value) / 100, packMinOrder: Number($('#fPackMin').value), stock: { ample: Number($('#fStockAmple').value), low: Number($('#fStockLow').value) } } } }); toast('配送规则已保存'); }
  catch (e) { toast(e.message); }
};

/* ---------------- 会员管理 ---------------- */
async function renderMembers(page) {
  const mtab = S.tab.members || 'list';
  if (mtab === 'tickets') return renderTickets(page);
  if (mtab === 'quals') return renderQuals(page);
  if (mtab === 'replenish') return renderReplenish(page);
  if (mtab === 'credit') return renderCredit(page);
  if (mtab === 'referral') return renderReferrals(page);
  const d = await api('/api/admin/users');
  S.cache.members = d.list;
  const kw = S.cache.mKeyword || '';
  const role = S.cache.mRole || 'user';
  let rows = d.list.filter(u => (role === 'all' ? true : u.role === role));
  if (kw) rows = rows.filter(u => String(u.name).includes(kw) || String(u.phone).includes(kw) || String(u.company || '').includes(kw));
  const sort = S.cache.mSort || 'amount_desc';
  const sorters = {
    amount_desc: (a, b) => b.amount - a.amount,
    orders_desc: (a, b) => b.orderCount - a.orderCount,
    recent_desc: (a, b) => new Date(b.lastOrderAt || 0) - new Date(a.lastOrderAt || 0),
    created_desc: (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
  };
  rows.sort(sorters[sort]);
  const size = 20;
  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  const pageNo = Math.min(Math.max(1, Number(S.cache.mPage || 1)), totalPages);
  const view = rows.slice((pageNo - 1) * size, pageNo * size);
  const users = d.list.filter(u => u.role === 'user');
  const withOrders = users.filter(u => u.orderCount > 0).length;
  const repeat = users.filter(u => u.orderCount >= 2).length;
  const totalAmount = users.reduce((s, u) => s + u.amount, 0);
  page.innerHTML = setTabs('members', MEMBER_TABS, mtab) + `
    <div class="stat-strip">
      <span>客户账号 <b>${users.length}</b></span>
      <span>有成交 <b>${withOrders}</b></span>
      <span>复购客户 <b>${repeat}</b></span>
      <span>累计消费 <b class="good">${money(totalAmount)}</b></span>
      <span>复购率 <b>${withOrders ? Math.round(repeat / withOrders * 1000) / 10 : 0}%</b></span>
    </div>
    <div class="toolbar">
      <input id="mKeyword" placeholder="搜索单位/联系人/手机" value="${esc(kw)}">
      <select id="mRole"><option value="user" ${role === 'user' ? 'selected' : ''}>仅客户</option><option value="all" ${role === 'all' ? 'selected' : ''}>全部账号</option><option value="sales" ${role === 'sales' ? 'selected' : ''}>业务员</option></select>
      <select id="mSort">
        <option value="amount_desc" ${sort === 'amount_desc' ? 'selected' : ''}>累计消费最高</option>
        <option value="orders_desc" ${sort === 'orders_desc' ? 'selected' : ''}>订单数最多</option>
        <option value="recent_desc" ${sort === 'recent_desc' ? 'selected' : ''}>最近下单</option>
        <option value="created_desc" ${sort === 'created_desc' ? 'selected' : ''}>注册时间最新</option>
      </select>
      <button class="btn btn-sm btn-ghost" onclick="searchMembers()">查询</button>
      <span class="grow"></span>
      <button class="btn btn-sm btn-ghost" onclick="exportMembers()">导出 CSV</button>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>会员</th><th>手机号</th><th>角色</th><th>客户类型</th><th>订单数</th><th>累计消费</th><th>货款金</th><th>积分</th><th>账期</th><th>最近下单</th><th>注册时间</th></tr></thead>
      <tbody>${view.map(u => `<tr>
        <td><div class="goods-cell"><div style="width:34px;height:34px;border-radius:50%;background:#e8eef7;color:#16325b;display:flex;align-items:center;justify-content:center">${esc(String(u.name || '?').slice(0, 1))}</div><div><b>${esc(u.name)}</b>${u.company ? `<br><small class="muted">${esc(u.company)}</small>` : ''}</div></div>${u.role === 'user' ? `<button class="btn btn-sm btn-ghost" style="margin-top:6px" onclick="openPlan('${u.id}','')">月度用量</button>` : ''}</td>
        <td>${u.phone}</td><td><span class="badge ${u.role === 'admin' ? 'b-gold' : (u.role === 'sales' ? 'b-blue' : 'b-green')}">${u.role === 'admin' ? '管理员' : (u.role === 'sales' ? '业务员' : '会员')}</span>${u.role === 'user' ? `<br><small class="muted">${esc(u.salesName || '未分配业务员')}</small>` : ''}</td>
        <td>${u.role === 'user' ? `<select class="biz-select" onchange="setMemberBizType('${u.id}', this.value)"><option value="terminal" ${u.bizType !== 'commercial' ? 'selected' : ''}>第三终端</option><option value="commercial" ${u.bizType === 'commercial' ? 'selected' : ''}>商业公司</option></select>` : '-'}</td>
        <td>${u.orderCount}${u.orderCount >= 2 ? ' <span class="badge b-green">复购</span>' : ''}</td>
        <td class="price">${money(u.amount)}</td><td>${money(u.fund || 0)}</td><td>${u.points}</td>
        <td>${u.role === 'user' ? (u.monthlyEnabled ? `<span class="badge b-green">月结</span> <small class="credit-text">可用 ${money(u.creditAvailable)} / ${money(u.creditLimit)} · ${u.creditDays}天</small>` : '<span class="badge b-gray">现款</span>') + ` <button class="btn btn-sm btn-ghost" onclick="openCredit('${u.id}')">设置</button>` : '-'}</td>
        <td class="muted">${u.lastOrderAt ? new Date(u.lastOrderAt).toLocaleDateString('zh-CN') : '—'}</td>
        <td class="muted">${new Date(u.createdAt).toLocaleDateString('zh-CN')}</td></tr>`).join('') || '<tr><td colspan="11"><div class="empty">暂无会员</div></td></tr>'}</tbody></table>
      <div class="pager"><span class="muted">共 ${rows.length} 条 · 第 ${pageNo}/${totalPages} 页</span><span class="grow"></span>
        <button class="btn btn-sm btn-ghost" ${pageNo <= 1 ? 'disabled' : ''} onclick="memberPage(${pageNo - 1})">上一页</button>
        <button class="btn btn-sm btn-ghost" ${pageNo >= totalPages ? 'disabled' : ''} onclick="memberPage(${pageNo + 1})">下一页</button>
      </div>
    </div>`;
  window.searchMembers = () => {
    S.cache.mKeyword = $('#mKeyword').value.trim();
    S.cache.mRole = $('#mRole').value;
    S.cache.mSort = $('#mSort').value;
    S.cache.mPage = 1;
    renderPage();
  };
  page.querySelector('#mKeyword').onkeydown = e => { if (e.key === 'Enter') searchMembers(); };
  page.querySelector('#mRole').onchange = () => { S.cache.mRole = $('#mRole').value; S.cache.mPage = 1; renderPage(); };
  page.querySelector('#mSort').onchange = () => { S.cache.mSort = $('#mSort').value; renderPage(); };
}
window.memberPage = n => { S.cache.mPage = n; renderPage(); };
window.setMemberBizType = async (id, bizType) => {
  try {
    const r = await api('/api/admin/users/' + id + '/biz-type', { method: 'PUT', body: { bizType } });
    toast('客户类型已改为 ' + r.text + (bizType === 'commercial' ? '（限终端品种将不可下单）' : '（限商业品种将不可下单）'));
  } catch (e) { toast(e.message); renderPage(); }
};
window.exportMembers = async () => {
  try {
    const res = await fetch('/api/admin/users/export', { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) throw new Error('导出失败，请重新登录后重试');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `客户名单_${dayLocal()}.csv`;
    a.click(); URL.revokeObjectURL(url);
    toast('已导出 CSV');
  } catch (e) { toast(e.message); }
};

window.openCredit = id => {
  const u = (S.cache.members || []).find(x => x.id === id);
  if (!u) return;
  openModal(`<h3>月结账期设置</h3>
    <p class="muted" style="margin-bottom:14px">${esc(u.name)} · ${esc(u.company || '未填写单位')}<br>当前已占用 ${money(u.creditUsed)}，可用 ${money(u.creditAvailable)}</p>
    <label class="credit-switch"><input type="checkbox" id="crEnabled" ${u.monthlyEnabled ? 'checked' : ''}> 允许该客户选择月结</label>
    <div class="row2" style="margin-top:14px">
      <div class="field"><label>月结额度（元）</label><input id="crLimit" type="number" min="0" max="1000000" value="${u.creditLimit || 0}"></div>
      <div class="field"><label>账期（天）</label><input id="crDays" type="number" min="0" max="180" value="${u.creditDays == null ? 30 : u.creditDays}"></div>
    </div>
    <p class="muted" style="font-size:12px;margin-top:6px">额度按未结算的月结订单占用，登记回款后自动释放。关闭月结不影响已产生的欠款。</p>
    <button class="btn btn-primary" style="margin-top:12px" onclick="saveCredit('${u.id}')">保存账期设置</button>`);
};
window.saveCredit = async id => {
  const body = { monthlyEnabled: $('#crEnabled').checked, creditLimit: Number($('#crLimit').value), creditDays: Number($('#crDays').value) };
  try { await api('/api/admin/customers/' + id + '/credit', { method: 'PUT', body }); closeModal(); toast('账期设置已保存'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* ---------------- 业务员管理 ---------------- */
const SALES_TABS = [['team', '业务员团队'], ['customers', '客户分配'], ['visits', '拜访记录'], ['commission', '提成结算']];
async function renderSales(page) {
  const tab = S.tab.sales || 'team';
  if (tab === 'visits' || tab === 'commission') {
    page.innerHTML = setTabs('sales', SALES_TABS, tab) + '<div id="salesBody"></div>';
    const sbody = page.querySelector('#salesBody');
    return tab === 'visits' ? renderVisits(sbody) : renderCommissions(sbody);
  }
  const d = await api('/api/admin/sales');
  S.cache.adminSales = d.list;
  const members = (await api('/api/admin/users')).list.filter(u => u.role === 'user');
  const cov = await api('/api/admin/radar/coverage').catch(() => null);
  const monthAmount = d.list.reduce((s, x) => s + x.monthAmount, 0);
  const unassigned = members.filter(u => !u.salesId).length;
  if (tab === 'team') {
    page.innerHTML = setTabs('sales', SALES_TABS, tab) + `
      <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr)">
        <div class="kpi"><div class="label"><i>👔</i>业务员</div><b>${d.list.length}</b><small>在岗 ${d.list.filter(x => x.active).length} 人</small></div>
        <div class="kpi"><div class="label"><i>💰</i>本月开单</div><b>${money(monthAmount)}</b><small>按业务员归属统计</small></div>
        <div class="kpi"><div class="label"><i>⚠️</i>未分配客户</div><b>${unassigned}</b><small>共 ${members.length} 个客户账号</small></div>
      </div>
      <div class="toolbar" style="margin-top:18px"><button class="btn btn-sm btn-primary" onclick="newSales()">＋ 新增业务员</button><span class="grow"></span><span class="muted" style="font-size:12.5px">业务员登录入口 /sales</span></div>
      <div class="panel" style="padding:0;overflow:hidden">
        <table><thead><tr><th>业务员</th><th>手机号</th><th>客户数</th><th>本月开单</th><th>提成</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${d.list.map(s => `<tr>
          <td><b>${esc(s.name)}</b><br><small class="muted">${esc(s.salesCode)} · ${esc(s.region || '未设置区域')}</small></td>
          <td>${s.phone}</td><td>${s.customers}</td>
          <td class="price">${money(s.monthAmount)}<br><small class="muted">${s.monthOrders} 单</small></td>
          <td>${s.commissionRate}%<br><small class="muted">${money(s.commission)}</small></td>
          <td><span class="badge ${s.active ? 'b-green' : 'b-gray'}">${s.active ? '启用' : '停用'}</span></td>
          <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="editSales('${s.id}')">编辑</button><button class="btn btn-sm ${s.active ? 'btn-danger' : 'btn-ghost'}" onclick="toggleSales('${s.id}',${s.active})">${s.active ? '停用' : '启用'}</button></td>
        </tr>`).join('') || '<tr><td colspan="7"><div class="empty">还没有业务员，点击右上角新增</div></td></tr>'}</tbody></table>
      </div>`;
    return;
  }
  page.innerHTML = setTabs('sales', SALES_TABS, 'customers') + `
    <div class="stat-strip">
      <span>客户账号 <b>${members.length}</b></span>
      <span>已定位 <b class="good">${cov ? Math.round((cov.total - cov.none) / Math.max(1, cov.total) * 1000) / 10 : 0}%</b></span>
      <span>到店精确定位 <b>${cov ? cov.gps : 0}</b></span>
      <span>区级估算 <b>${cov ? cov.region : 0}</b></span>
      <span>未定位 <b>${cov ? cov.none : 0}</b></span>
    </div>
    <div class="toolbar"><span class="muted" style="font-size:12.5px">共 ${members.length} 个客户，${unassigned} 个未分配</span><span class="grow"></span><span class="muted" style="font-size:12.5px">坐标供业务员「客户雷达」就近排序，点「定位」可修正</span></div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>客户</th><th>手机号</th><th>单位 / 许可证</th><th>累计消费</th><th>坐标</th><th>归属业务员</th></tr></thead>
      <tbody>${members.map(u => `<tr>
        <td><b>${esc(u.name)}</b><br><small class="muted">${u.orderCount} 单 · 积分 ${u.points}</small></td>
        <td>${u.phone}</td>
        <td>${esc(u.company || '-')}<br><small class="muted">${esc(u.licenseNo || '未登记许可证')}</small></td>
        <td class="price">${money(u.amount)}</td>
        <td>${u.lat != null ? (u.geoSrc === 'gps' ? '<span class="badge b-green">精确</span>' : (u.geoSrc === 'region' ? '<span class="badge b-gray">估算</span>' : '<span class="badge b-blue">手工</span>')) : '<span class="badge b-gold">未定位</span>'}<br><button class="btn btn-sm btn-ghost" style="margin-top:6px" onclick="openGeo('${u.id}')">定位</button></td>
        <td><select onchange="assignCustomer('${u.id}',this.value)" style="height:34px;border:1px solid #e6eae7;border-radius:8px;padding:0 8px;background:#fff">
          <option value="">未分配</option>
          ${d.list.map(s => `<option value="${s.id}" ${u.salesId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
        </select></td>
      </tr>`).join('') || '<tr><td colspan="6"><div class="empty">暂无客户账号</div></td></tr>'}</tbody></table>
    </div>`;
}

function openSalesModal(sales) {
  const s = sales || {};
  openModal(`<h3>${sales ? '编辑业务员' : '新增业务员'}</h3>
    ${sales ? `<p class="muted" style="margin-bottom:14px">业务员编码 ${esc(s.salesCode)}</p>` : ''}
    <div class="field"><label>姓名</label><input id="saName" value="${esc(s.name || '')}" placeholder="如 业务员小李"></div>
    <div class="row2">
      <div class="field"><label>手机号（登录账号）</label><input id="saPhone" value="${esc(s.phone || '')}" placeholder="11 位手机号"></div>
      <div class="field"><label>${sales ? '新密码（留空不改）' : '登录密码'}</label><input id="saPwd" type="password" placeholder="至少 6 位"></div>
    </div>
    <div class="row2">
      <div class="field"><label>提成比例（%）</label><input id="saRate" type="number" min="0" max="20" value="${s.commissionRate || 3}"></div>
      <div class="field"><label>负责区域</label><input id="saRegion" value="${esc(s.region || '')}" placeholder="如 湛江市区"></div>
    </div>
    <button class="btn btn-primary" onclick="saveSales(${sales ? `'${sales.id}'` : 'null'})">${sales ? '保存修改' : '创建业务员'}</button>`);
}
window.newSales = () => openSalesModal(null);
window.editSales = id => openSalesModal((S.cache.adminSales || []).find(x => x.id === id));

window.saveSales = async id => {
  const body = {
    name: $('#saName').value.trim(), phone: $('#saPhone').value.trim(),
    password: $('#saPwd').value, commissionRate: Number($('#saRate').value),
    region: $('#saRegion').value.trim()
  };
  if (!body.password) delete body.password;
  try {
    if (id) await api('/api/admin/sales/' + id, { method: 'PUT', body });
    else await api('/api/admin/sales', { method: 'POST', body });
    closeModal();
    toast(id ? '业务员信息已更新' : '业务员已创建，可用手机号登录 /sales');
    renderPage();
  } catch (e) { toast(e.message); }
};

window.toggleSales = async (id, active) => {
  if (!confirm(active ? '确定停用该业务员？停用后无法登录工作台。' : '确定启用该业务员？')) return;
  try { await api('/api/admin/sales/' + id + '/status', { method: 'POST', body: { active: !active } }); toast(active ? '已停用' : '已启用'); renderPage(); }
  catch (e) { toast(e.message); }
};

window.assignCustomer = async (id, salesId) => {
  try { await api('/api/admin/customers/' + id + '/assign', { method: 'POST', body: { salesId } }); toast(salesId ? '客户归属已更新' : '已取消归属'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* 客户坐标：给业务雷达提供就近排序的基准点 */
window.openGeo = id => {
  const u = (S.cache.members || []).find(x => x.id === id);
  if (!u) return;
  openModal(`<h3>客户坐标</h3>
    <p class="muted" style="margin-bottom:14px">${esc(u.name)} · ${esc(u.company || '未填写单位')}<br>${esc(u.region || '未填区域')} ${esc(u.detail || '')}</p>
    <div class="row2">
      <div class="field"><label>纬度 lat</label><input id="geoLat" value="${u.lat != null ? Number(u.lat).toFixed(6) : ''}" placeholder="21.270700"></div>
      <div class="field"><label>经度 lng</label><input id="geoLng" value="${u.lng != null ? Number(u.lng).toFixed(6) : ''}" placeholder="110.365600"></div>
    </div>
    <p class="muted" style="font-size:12px">当前来源：${u.lat != null ? (u.geoSrc === 'gps' ? '业务员到店 GPS（精确）' : (u.geoSrc === 'region' ? '按区域估算（区级，±3 公里）' : '手工录入')) : '未定位，雷达里看不到该客户'}</p>
    <div style="display:flex;gap:8px;margin-top:12px">
      <button class="btn btn-ghost" onclick="geoUseHere()">用我这台电脑的位置</button>
      <button class="btn btn-primary" onclick="saveGeo('${u.id}')">保存坐标</button>
    </div>`);
};
window.geoUseHere = () => {
  if (!navigator.geolocation) return toast('当前浏览器不支持定位');
  navigator.geolocation.getCurrentPosition(
    p => { $('#geoLat').value = p.coords.latitude.toFixed(6); $('#geoLng').value = p.coords.longitude.toFixed(6); toast(`已取本机位置，精度 ±${Math.round(p.coords.accuracy)} 米`); },
    () => toast('定位失败或权限被拒绝'));
};
window.saveGeo = async id => {
  const lat = Number($('#geoLat').value), lng = Number($('#geoLng').value);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return toast('请填写有效经纬度');
  try { await api('/api/admin/customers/' + id + '/geo', { method: 'PUT', body: { lat, lng, src: 'manual' } }); closeModal(); toast('坐标已保存'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* ---------------- 店铺设置 ---------------- */
async function renderSettings(page) {
  const [d, payRes, erpRes, chk, prodRes, acRes] = await Promise.all([api('/api/admin/settings'), api('/api/admin/pay').catch(() => null), api('/api/admin/integration').catch(() => null), api('/api/admin/pay/check').catch(() => null), api('/api/products?size=50').catch(() => null), api('/api/admin/auto-cancel').catch(() => null)]);
  const ac = (acRes && acRes.cfg) || { enabled: true, hoursOnline: 24, hoursOffline: 72 };
  const acSoon = (acRes && acRes.soon) || [];
  const comp = (d.settings.compliance) || { requireQual: false, enforceScope: false, returnDays: 7, qualWarnDays: 60 };
  const sms = (d.settings.sms) || { enabled: false, provider: 'mock', webhook: '', sign: '' };
  const erp = erpRes && erpRes.key ? erpRes : null;
  const pay = (payRes && payRes.pay) || { wechat: {}, alipay: {}, mode: 'mock', rechargeEnabled: true, rechargeMax: 50000 };
  const op = d.settings.offlinePay || { enabled: true, transfer: true, cod: true, accountName: '', bank: '', account: '', qrImg: '', note: '' };
  page.innerHTML = `
    <div class="panel" style="max-width:560px">
      <div class="panel-head"><h3>店铺基础信息</h3></div>
      <div class="field"><label>店铺名称</label><input id="sName" value="${esc(d.settings.shopName)}"></div>
      <div class="field"><label>品牌口号</label><input id="sSlogan" value="${esc(d.settings.slogan)}"></div>
      <div class="field"><label>客服电话</label><input id="sPhone" value="${esc(d.settings.servicePhone)}"></div>
      <button class="btn btn-primary" onclick="saveSettings()">保存信息</button>
    </div>
    <div class="panel mt16">
      <div class="panel-head"><h3>首页轮播</h3><span class="sub">共 <b id="bnCount">0</b> 张 · 每张可单独设置点击跳转的页面</span></div>
      <div id="bnList"></div>
      <div class="bn-bar">
        <button class="btn btn-ghost" style="width:auto" onclick="bnAdd()">+ 新增一张</button>
        <span class="muted" style="font-size:12px;flex:1">图片建议 800×800，前台按横幅裁切；↑↓ 调整播放顺序，最多 8 张。</span>
        <button class="btn btn-primary" style="width:auto" onclick="saveBanners()">保存轮播</button>
      </div>
    </div>
    <div class="panel mt16" style="max-width:560px">
      <div class="panel-head"><h3>公司主体（单据抬头）</h3><span class="sub">随货同行单 / 配送签收回单 / 客户对账单</span></div>
      <div class="field"><label>公司全称</label><input id="orgName" value="${esc(d.settings.companyName || '广东华阳药业有限公司')}" placeholder="与营业执照一致"></div>
      <div class="field"><label>药品经营许可证号</label><input id="orgLicense" value="${esc(d.settings.companyLicense || '')}" placeholder="如 粤AA7590123"></div>
      <div class="row2">
        <div class="field"><label>统一社会信用代码</label><input id="orgCredit" value="${esc((d.settings.companyInfo || {}).creditCode || '')}" maxlength="20" placeholder="91440802745511606C"></div>
        <div class="field"><label>法定代表人</label><input id="orgLegal" value="${esc((d.settings.companyInfo || {}).legalPerson || '')}" maxlength="20" placeholder="林森"></div>
      </div>
      <div class="field"><label>注册地址</label><input id="orgAddr" value="${esc((d.settings.companyInfo || {}).address || '')}" maxlength="80" placeholder="湛江市赤坎区北站路1号"></div>
      <div class="field"><label>仓库地址</label><input id="orgWh" value="${esc((d.settings.companyInfo || {}).warehouse || '')}" maxlength="120" placeholder="湛江市赤坎区北站路1号（中威纺织厂区 C 仓、D 仓冷库）"></div>
      <div class="field"><label>经营范围</label><textarea id="orgBiz" rows="3" maxlength="300" placeholder="中成药、化学原料药、化学药品制剂……">${esc((d.settings.companyInfo || {}).business || '')}</textarea></div>
      <div class="row2">
        <div class="field"><label>质量负责人</label><input id="orgQP" value="${esc((d.settings.companyInfo || {}).qualityPerson || '')}" maxlength="30" placeholder="李孟泉（执业药师）"></div>
        <div class="field"><label>传真</label><input id="orgFax" value="${esc((d.settings.companyInfo || {}).fax || '')}" maxlength="20" placeholder="0759-3126177"></div>
      </div>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">以上信息与下方「企业证照」图片一起在前台「资质证照」页展示，客户可直接核验。</p>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">未填证号时，单据该栏印“—”。保存后新打印的单据立即生效，已打印的纸质件不受影响。</p>
      <div class="org-preview" id="orgPreview"></div>
      <button class="btn btn-primary" onclick="saveOrg()">保存主体信息</button>
    </div>
    <div class="panel mt16" style="max-width:980px">
      <div class="panel-head"><h3>企业证照</h3><span class="sub">营业执照 / 许可证 / 备案 / 授权书 — 前台「资质证照」页展示</span></div>
      <div class="stat-strip" style="margin-bottom:12px">
        <span>合计 <b id="sdTotal">0</b> 份</span>
        <span>对外公示 <b id="sdPub" class="good">0</b> 份</span>
        <span>仅登录客户可见 <b id="sdLogin">0</b> 份</span>
        <span>90 天内到期 <b id="sdExp" class="warn">0</b> 份</span>
      </div>
      <div id="sdList"><span class="muted" style="font-size:12.5px">加载中…</span></div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:12px;flex-wrap:wrap">
        <button class="btn btn-primary" style="width:auto" onclick="sdNew()">+ 上传证照</button>
        <span class="muted" style="font-size:12px">建议 jpg/png，单张 1MB 内；证照编号与有效期会显示在前台。</span>
      </div>
    </div>
    <div class="panel mt16" style="max-width:560px">
      <div class="panel-head"><h3>支付与登录</h3><span class="sub">微信 / 支付宝接入参数</span></div>
      <div class="row2">
        <div class="field"><label>微信 AppID</label><input id="payWxId" value="${esc(pay.wechat.appId || '')}" placeholder="wx 开头，未填则该通道为模拟"></div>
        <div class="field"><label>微信商户号</label><input id="payWxMch" value="${esc(pay.wechat.mchId || '')}" placeholder="可选"></div>
      </div>
      <div class="field"><label>微信 AppSecret</label><input id="payWxSecret" type="password" placeholder="${pay.wechat.appSecret ? '已配置，留空表示不修改' : '未配置'}"></div>
      <div class="row2" style="margin-top:6px">
        <div class="field"><label>支付宝 AppID</label><input id="payAliId" value="${esc(pay.alipay.appId || '')}" placeholder="2021 开头"></div>
        <div class="field"><label>支付宝 应用私钥</label><input id="payAliSecret" type="password" placeholder="${pay.alipay.appSecret ? '已配置，留空表示不修改' : '未配置'}"></div>
      </div>
      <div class="row2">
        <div class="field"><label>微信 APIv3 密钥</label><input id="payWxV3" type="password" placeholder="${pay.wechat.apiV3Key ? '已配置，留空表示不修改' : '32 位'}"></div>
        <div class="field"><label>微信证书序列号</label><input id="payWxSerial" value="${esc(pay.wechat.serialNo || '')}" placeholder="商户 API 证书序列号"></div>
      </div>
      <div class="field"><label>微信商户私钥（apiclient_key.pem 内容）</label><textarea id="payWxKey" rows="3" placeholder="${pay.wechat.privateKey ? '已配置，留空表示不修改' : '-----BEGIN PRIVATE KEY-----'}"></textarea></div>
      <div class="field"><label>支付宝 公钥（回调验签用）</label><textarea id="payAliPub" rows="3" placeholder="${pay.alipay.publicKey ? '已配置，留空表示不修改' : '-----BEGIN PUBLIC KEY-----'}"></textarea></div>
      <div class="field"><label>支付回调域名</label><input id="payNotifyBase" value="${esc(pay.notifyBase || '')}" placeholder="留空按当前访问域名，如 https://huayang-mall-production.up.railway.app"></div>
      ${chk ? `<div class="stat-strip" style="margin-bottom:10px">
        <span>微信 <b class="${chk.list[0].configured ? 'good' : 'warn'}">${chk.list[0].configured ? '已配置' : '未配置'}</b>${chk.list[0].configured ? (chk.list[0].signOk ? ' · 签名正常' : ' · 签名失败') : ''}</span>
        <span>支付宝 <b class="${chk.list[1].configured ? 'good' : 'warn'}">${chk.list[1].configured ? '已配置' : '未配置'}</b>${chk.list[1].configured ? (chk.list[1].signOk ? ' · 签名正常' : ' · 签名失败') : ''}</span>
        <span>当前模式 <b>${chk.mode === 'live' ? '正式' : '模拟'}</b></span>
      </div>` : ''}
      <div class="row2">
        <div class="field"><label>通道模式</label>
          <select id="payMode">
            <option value="mock"${pay.mode !== 'live' ? ' selected' : ''}>模拟（演示用，不产生真实扣款）</option>
            <option value="live"${pay.mode === 'live' ? ' selected' : ''}>正式（需商户审核通过）</option>
          </select>
        </div>
        <div class="field"><label>单笔充值上限（元）</label><input id="payRcMax" type="number" min="100" step="100" value="${Number(pay.rechargeMax || 50000)}"></div>
      </div>
      <div class="field"><label><input type="checkbox" id="payRcOn" style="width:auto;height:auto;margin-right:6px"${pay.rechargeEnabled !== false ? ' checked' : ''}>允许客户自助充值货款金</label></div>
      <div class="field"><label><input type="checkbox" id="payShowMock" style="width:auto;height:auto;margin-right:6px"${pay.showMock !== false ? ' checked' : ''}>前台显示「在线支付（模拟）」通道</label></div>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">内测期建议取消勾选：前台只保留线下转账、货到付款（和已开通的微信/支付宝），客户不会点到不产生真实扣款的模拟支付。</p>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">AppSecret 保存后不再回显；填了 AppID 才视为该通道已开通，未开通时前台支付与绑定走模拟流程并明确标注。真实收款还需在微信支付/支付宝后台配置回调域名。</p>
      <button class="btn btn-primary" onclick="savePay()">保存支付配置</button>
    </div>
    <div class="panel mt16" style="max-width:760px">
      <div class="panel-head"><h3>线下收款</h3><span class="sub">没有商户号也能收钱：对公转账 + 货到付款，后台确认到账后出库</span></div>
      <div class="row2">
        <div class="field"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="opOn" style="width:auto;height:auto;margin:0"${op.enabled !== false ? ' checked' : ''}>启用线下收款</label></div>
        <div class="field"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="opTransfer" style="width:auto;height:auto;margin:0"${op.transfer !== false ? ' checked' : ''}>允许对公转账</label></div>
      </div>
      <div class="field"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="opCod" style="width:auto;height:auto;margin:0"${op.cod !== false ? ' checked' : ''}>允许货到付款（司机现场收款，可先发货）</label></div>
      <div class="row2">
        <div class="field"><label>收款户名</label><input id="opName" value="${esc(op.accountName || '')}" maxlength="40" placeholder="广东华阳药业有限公司"></div>
        <div class="field"><label>开户银行</label><input id="opBank" value="${esc(op.bank || '')}" maxlength="40" placeholder="中国农业银行湛江赤坎支行"></div>
      </div>
      <div class="field"><label>银行账号</label><input id="opAccount" value="${esc(op.account || '')}" maxlength="40" placeholder="44-xxxxxxxxxxxxxxxxx"></div>
      <div class="row2">
        <div class="field"><label>收款码（微信/支付宝合并码，选填）</label>
          <input type="file" id="opQrFile" accept="image/*" onchange="uploadOfflineQr(this)">
          <input type="hidden" id="opQrImg" value="${esc(op.qrImg || '')}">
        </div>
        <div class="field"><label>&nbsp;</label><div id="opQrPrev">${op.qrImg ? `<img src="${esc(op.qrImg)}" style="width:96px;height:96px;object-fit:contain;border:1px solid #e5e9e7;border-radius:8px;background:#fff">` : '<span class="muted" style="font-size:12.5px">未上传，客户结算页只显示账号信息</span>'}</div></div>
      </div>
      <div class="field"><label>给客户的收款说明</label><textarea id="opNote" rows="2" maxlength="120">${esc(op.note || '')}</textarea></div>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">结算页会对客户展示以上信息；客户点「我已转账」后订单进入「待确认收款」，在订单列表点「确认收款」核销，订单才转待发货。</p>
      <button class="btn btn-primary" onclick="saveOfflinePay()">保存线下收款</button>
    </div>
    <div class="panel mt16" style="max-width:760px">
      <div class="panel-head"><h3>订单超时自动取消</h3><span class="sub">待付款订单到点自动取消，释放库存与占用额度</span></div>
      <div class="field"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="acOn" style="width:auto;height:auto;margin:0"${ac.enabled !== false ? ' checked' : ''}>启用自动取消（月结订单不参与，由催收处理）</label></div>
      <div class="row2">
        <div class="field"><label>线上支付订单超时（小时）</label><input id="acOn1" type="number" min="1" max="720" value="${Number(ac.hoursOnline || 24)}"></div>
        <div class="field"><label>线下转账/货到付款超时（小时）</label><input id="acOn2" type="number" min="1" max="720" value="${Number(ac.hoursOffline || 72)}"></div>
      </div>
      <p class="muted" style="font-size:12px;margin:2px 0 10px">取消时自动：退回该单占用的货款金与积分、按批次把库存加回、给客户发站内消息。转账单留 72 小时，避免客户已转账但财务还没核销就被取消。</p>
      <div class="stat-strip" style="margin-bottom:10px">
        <span>待付款待处理 <b class="warn">${acSoon.length}</b> 笔</span>
        <span>最近到期 <b>${acSoon.length ? esc(acSoon[0].orderNo) + ' · 剩余 ' + acSoon[0].leftHours + ' 小时' : '无'}</b></span>
      </div>
      ${acSoon.length ? `<div class="table-wrap" style="max-height:200px;overflow:auto;margin-bottom:10px"><table><thead><tr><th>订单号</th><th>客户</th><th>金额</th><th>方式</th><th>剩余</th></tr></thead><tbody>${acSoon.map(s => `<tr><td>${esc(s.orderNo)}</td><td>${esc(s.customer || '—')}</td><td>${money(s.amount)}</td><td>${s.paymentMethod === 'offline' ? '线下' : '线上'}</td><td class="${s.leftHours <= 6 ? 'warn' : ''}">${s.leftHours} 小时</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-primary" style="width:auto" onclick="saveAutoCancel()">保存规则</button>
        <button class="btn btn-ghost" style="width:auto" onclick="runAutoCancel()">立即执行一次</button>
      </div>
    </div>
    <div class="panel mt16" style="max-width:760px">
      <div class="panel-head"><h3>合规与短信</h3><span class="sub">首营审核、经营范围管控、到货通知短信</span></div>
      <div class="row2">
        <div class="field"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="cmpRequire" style="width:auto;height:auto;margin:0"${comp.requireQual ? ' checked' : ''}>新客下单前必须通过首营审核</label></div>
        <div class="field"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="cmpScope" style="width:auto;height:auto;margin:0"${comp.enforceScope ? ' checked' : ''}>按经营范围过滤可购商品</label></div>
      </div>
      <div class="row2">
        <div class="field"><label>退货申请期限（签收后 N 天）</label><input id="cmpRet" type="number" min="1" max="60" value="${Number(comp.returnDays || 7)}"></div>
        <div class="field"><label>资质到期提前提醒（天）</label><input id="cmpWarn" type="number" min="7" max="180" value="${Number(comp.qualWarnDays || 60)}"></div>
      </div>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">首营开关打开后，未审核客户下单会被拦下并提示提交证照；经营范围未勾选的品类前台不可见、不可下单。存量客户默认已通过，不受影响。</p>
      <button class="btn btn-primary" onclick="saveCompliance()">保存合规设置</button>
      <hr style="border:none;border-top:1px solid #eef2ef;margin:18px 0">
      <div class="row2">
        <div class="field"><label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="smsOn" style="width:auto;height:auto;margin:0"${sms.enabled ? ' checked' : ''}>启用短信通知（缺货到货、发货提醒）</label></div>
        <div class="field"><label>短信签名</label><input id="smsSign" value="${esc(sms.sign || '')}" placeholder="如 华阳药业"></div>
      </div>
      <div class="field"><label>短信网关 Webhook（POST JSON：phone / content）</label><input id="smsHook" value="${esc(sms.webhook || '')}" placeholder="留空则只写站内消息与发件箱"></div>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">未接网关时所有短信进「发件箱」，可在下方查看，不影响站内消息与到货通知。</p>
      <button class="btn btn-primary" onclick="saveSms()">保存短信设置</button>
      <button class="btn btn-ghost" onclick="smsFlush()">立即发送待发短信</button>
    </div>
    ${erp ? `
    <div class="panel mt16" style="max-width:760px">
      <div class="panel-head"><h3>ERP 数据对接</h3><span class="sub">合汇世纪 · 本地程序主动推送</span></div>
      <div class="stat-strip" style="margin-bottom:14px">
        <span>待回传订单 <b>${erp.pending}</b></span>
        <span>未绑定 ERP 编码商品 <b>${erp.noErpCode}</b></span>
        <span>商品同步 <b>${erp.lastSync.products ? new Date(erp.lastSync.products).toLocaleString('zh-CN') : '未同步'}</b></span>
        <span>库存同步 <b>${erp.lastSync.stock ? new Date(erp.lastSync.stock).toLocaleString('zh-CN') : '未同步'}</b></span>
      </div>
      <div class="field"><label>接口地址（本地程序连这个域名）</label><input id="erpBase" value="${esc(erp.baseUrl)}" readonly></div>
      <div class="field"><label>对接密钥（请求头 X-Integration-Key）</label>
        <div style="display:flex;gap:8px">
          <input id="erpKey" value="${esc(erp.key)}" readonly>
          <button class="btn btn-ghost" onclick="copyErpKey()">复制</button>
          <button class="btn btn-danger" onclick="resetErpKey()">重置</button>
        </div>
      </div>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">重置后旧密钥立即失效，需同步更新本地 sync.ps1 的 -Key。接口：/api/integration/health、/products/upsert、/stock/sync、/orders/pending、/orders/:no/ack。</p>
      <table style="font-size:12.5px"><thead><tr><th>时间</th><th>类型</th><th>内容</th><th style="text-align:right">条数</th></tr></thead>
      <tbody>${(erp.log || []).length ? erp.log.map(l => `<tr><td class="muted">${new Date(l.time).toLocaleString('zh-CN')}</td><td><span class="badge b-gray">${l.type}</span></td><td>${esc(l.detail)}</td><td style="text-align:right">${l.count || '-'}</td></tr>`).join('') : '<tr><td colspan="4"><div class="empty">还没有同步记录</div></td></tr>'}</tbody></table>
    </div>` : ''}
    <div class="panel mt16" style="max-width:560px">
      <div class="panel-head"><h3>数据备份</h3><span class="sub">换服务器 / 挂持久卷前后搬数据</span></div>
      <p class="muted" style="font-size:12px;margin:2px 0 12px">整库是一个 JSON 文件，含商品、订单、客户、排班等；图片在 base64 模式下也在这个文件里。恢复会覆盖当前全部数据，系统会先自动存一份 .bak。</p>
      <button class="btn btn-ghost" onclick="downloadBackup()">下载备份</button>
      <div class="row2" style="margin-top:12px">
        <div class="field"><label>选择备份文件</label><input id="restoreFile" type="file" accept=".json,application/json"></div>
        <div class="field"><label>确认口令（输入 RESTORE）</label><input id="restoreKey" placeholder="RESTORE"></div>
      </div>
      <button class="btn btn-primary" onclick="restoreBackup()">覆盖恢复</button>
    </div>
    <div class="panel mt16" style="max-width:560px">
      <div class="panel-head"><h3>管理员密码</h3><span class="sub">公网部署后请立即修改默认密码</span></div>
      <div class="field"><label>原密码</label><input id="pwdOld" type="password" placeholder="当前登录密码"></div>
      <div class="row2">
        <div class="field"><label>新密码</label><input id="pwdNew" type="password" placeholder="至少 6 位"></div>
        <div class="field"><label>确认新密码</label><input id="pwdNew2" type="password" placeholder="再次输入"></div>
      </div>
      <button class="btn btn-primary" onclick="savePassword()">修改密码</button>
    </div>`;
  orgPreview();
  $('#orgName').addEventListener('input', orgPreview);
  $('#orgLicense').addEventListener('input', orgPreview);
  S.cache.bnCats = d.categories || [];
  S.cache.bnProds = (prodRes && prodRes.list) || [];
  bnLoad(d.banners || []);
  sdRender();
}
/* ---------------- 企业证照管理 ---------------- */
function sdRender() {
  const box = $('#sdList');
  if (!box) return;
  api('/api/admin/shop-docs').then(d => {
    S.cache.shopDocs = d.list || [];
    S.cache.shopDocTypes = d.types || [];
    const list = S.cache.shopDocs;
    const today = dayLocal();
    const soon = list.filter(x => x.expireDate && x.expireDate >= today && (new Date(x.expireDate) - new Date(today)) / 864e5 <= 90).length;
    if ($('#sdTotal')) $('#sdTotal').textContent = list.length;
    if ($('#sdPub')) $('#sdPub').textContent = list.filter(x => x.scope === 'public').length;
    if ($('#sdLogin')) $('#sdLogin').textContent = list.filter(x => x.scope !== 'public').length;
    if ($('#sdExp')) $('#sdExp').textContent = soon;
    if (!list.length) { box.innerHTML = '<span class="muted" style="font-size:12.5px">还没有上传证照。点下方「上传证照」逐份添加。</span>'; return; }
    box.innerHTML = `<table class="table"><thead><tr><th style="width:74px">预览</th><th>名称 / 编号</th><th style="width:110px">类型</th><th style="width:110px">有效期至</th><th style="width:110px">可见范围</th><th style="width:160px">操作</th></tr></thead><tbody>
      ${list.map(x => {
        const exp = x.expireDate && x.expireDate < today;
        const warn = x.expireDate && !exp && (new Date(x.expireDate) - new Date(today)) / 864e5 <= 90;
        const cls = exp ? 'color:#c0392b;font-weight:600' : warn ? 'color:#b26a00;font-weight:600' : '';
        return `<tr>
          <td><img src="${esc(x.url)}" style="width:58px;height:42px;object-fit:cover;border-radius:6px;border:1px solid #e6eae8;cursor:pointer" onclick="sdView('${x.id}')"></td>
          <td><b>${esc(x.name)}</b><br><small class="muted">${esc(x.no || '—')}${x.issuer ? ' · ' + esc(x.issuer) : ''}</small></td>
          <td><small>${esc(x.type)}</small></td>
          <td><small style="${cls}">${x.expireDate || '—'}${exp ? ' 已过期' : warn ? ' 临期' : ''}</small></td>
          <td><small>${x.scope === 'public' ? '对外公示' : '登录客户'}</small></td>
          <td class="table-ops"><button class="btn btn-sm btn-ghost" onclick="sdEdit('${x.id}')">编辑</button>
              <button class="btn btn-sm btn-ghost" onclick="sdDel('${x.id}')">删除</button></td>
        </tr>`;
      }).join('')}
    </tbody></table>`;
  }).catch(e => { box.innerHTML = `<span class="muted">加载失败：${esc(e.message)}</span>`; });
}
window.sdRender = sdRender;
window.sdView = id => {
  const d = (S.cache.shopDocs || []).find(x => x.id === id);
  if (!d) return;
  $('#modalMask').classList.add('show');
  const box = $('#modalBox');
  box.style.width = '880px';
  box.innerHTML = `<span class="close" onclick="closeModal()">×</span><h3>${esc(d.name)}</h3>
    <div style="text-align:center;max-height:70vh;overflow:auto;background:#f5f7f6;border-radius:10px;padding:8px">
      <img src="${d.url}" style="max-width:100%"></div>
    <p class="muted" style="font-size:12px;margin-top:8px">${esc(d.no || '')}${d.expireDate ? ' · 有效期至 ' + d.expireDate : ''}</p>`;
};
function sdForm(d) {
  const types = S.cache.shopDocTypes || [];
  const isNew = !d;
  d = d || { name: '', type: '营业执照', no: '', expireDate: '', issuer: '', scope: 'public', sort: 0, url: '', note: '' };
  $('#modalMask').classList.add('show');
  const box = $('#modalBox');
  box.style.width = '560px';
  box.innerHTML = `<span class="close" onclick="closeModal()">×</span>
    <h3>${isNew ? '上传证照' : '编辑证照'}</h3>
    <div class="field"><label>证照图片（jpg/png，1MB 内）</label>
      <input type="file" id="sdFile" accept="image/*" onchange="sdPick(this)">
      <div id="sdPrev" style="margin-top:8px">${d.url ? `<img src="${d.url}" style="max-width:100%;max-height:180px;border:1px solid #e6eae8;border-radius:8px">` : '<span class="muted" style="font-size:12px">未选择图片</span>'}</div>
      <input type="hidden" id="sdUrl" value="${esc(d.url)}">
    </div>
    <div class="field"><label>证照名称</label><input id="sdName" value="${esc(d.name)}" placeholder="如 营业执照（副本）"></div>
    <div class="row2">
      <div class="field"><label>类型</label><select id="sdType">${types.map(t => `<option${t === d.type ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>证照编号（选填）</label><input id="sdNo" value="${esc(d.no)}" placeholder="如 粤AA759000782"></div>
    </div>
    <div class="row2">
      <div class="field"><label>有效期至（选填）</label><input id="sdExp" type="date" value="${esc(d.expireDate)}"></div>
      <div class="field"><label>发证机关（选填）</label><input id="sdIssuer" value="${esc(d.issuer)}" placeholder="如 湛江市市场监督管理局"></div>
    </div>
    <div class="field"><label>可见范围</label>
      <select id="sdScope">
        <option value="public"${d.scope === 'public' ? ' selected' : ''}>对外公示（任何人都能看）</option>
        <option value="login"${d.scope !== 'public' ? ' selected' : ''}>仅登录客户可见（首营资料）</option>
      </select>
    </div>
    <div class="field"><label>排序（小的在前）</label><input id="sdSort" type="number" value="${Number(d.sort || 0)}"></div>
    <button class="btn btn-primary" onclick="sdSave('${isNew ? '' : d.id}')">${isNew ? '上传并保存' : '保存修改'}</button>`;
}
window.sdNew = () => sdForm(null);
window.sdEdit = id => { const d = (S.cache.shopDocs || []).find(x => x.id === id); if (d) sdForm(d); };
window.sdPick = input => {
  const f = input.files && input.files[0];
  if (!f) return;
  if (f.size > 3 * 1024 * 1024) return toast('图片请控制在 3MB 内');
  const fr = new FileReader();
  fr.onload = async () => {
    const prev = $('#sdPrev');
    prev.innerHTML = '<span class="muted" style="font-size:12px">上传中…</span>';
    try {
      const r = await api('/api/admin/upload', { method: 'POST', body: { data: fr.result, name: f.name } });
      $('#sdUrl').value = r.url;
      prev.innerHTML = `<img src="${r.url}" style="max-width:100%;max-height:180px;border:1px solid #e6eae8;border-radius:8px">`;
    } catch (e) { prev.innerHTML = '<span class="muted" style="font-size:12px">上传失败</span>'; toast(e.message); }
  };
  fr.readAsDataURL(f);
};
window.sdSave = async id => {
  const body = {
    url: $('#sdUrl').value.trim(),
    name: $('#sdName').value.trim(),
    type: $('#sdType').value,
    no: $('#sdNo').value.trim(),
    expireDate: $('#sdExp').value,
    issuer: $('#sdIssuer').value.trim(),
    scope: $('#sdScope').value,
    sort: Number($('#sdSort').value || 0)
  };
  if (!body.url) return toast('请先选择并上传证照图片');
  if (!body.name) return toast('请填写证照名称');
  try {
    if (id) await api('/api/admin/shop-docs/' + id, { method: 'PUT', body });
    else await api('/api/admin/shop-docs', { method: 'POST', body });
    closeModal(); toast(id ? '已保存' : '证照已上传');
    sdRender();
  } catch (e) { toast(e.message); }
};
window.sdDel = async id => {
  const d = (S.cache.shopDocs || []).find(x => x.id === id);
  if (!d) return;
  if (!confirm(`删除「${d.name}」？删除后前台不再展示。`)) return;
  try { await api('/api/admin/shop-docs/' + id, { method: 'DELETE' }); toast('已删除'); sdRender(); }
  catch (e) { toast(e.message); }
};
window.copyErpKey = async () => {
  const v = $('#erpKey').value;
  try { await navigator.clipboard.writeText(v); toast('密钥已复制'); }
  catch (e) { $('#erpKey').select(); document.execCommand('copy'); toast('密钥已复制'); }
};
window.resetErpKey = async () => {
  if (!confirm('重置后旧密钥立即失效，本地同步程序会失败，确定继续？')) return;
  try { const r = await api('/api/admin/integration/reset', { method: 'POST' }); $('#erpKey').value = r.key; toast('已生成新密钥'); }
  catch (e) { toast(e.message); }
};
window.savePassword = async () => {
  const oldPassword = $('#pwdOld').value, newPassword = $('#pwdNew').value, again = $('#pwdNew2').value;
  if (newPassword !== again) return toast('两次输入的新密码不一致');
  try {
    await api('/api/auth/password', { method: 'POST', body: { oldPassword, newPassword } });
    $('#pwdOld').value = ''; $('#pwdNew').value = ''; $('#pwdNew2').value = '';
    toast('密码已修改，下次登录请使用新密码');
  } catch (e) { toast(e.message); }
};
/* ---------------- 首页轮播：跳转配置 ---------------- */
const BN_TYPES = [
  ['none', '不跳转'], ['list', '全部商品'], ['cat', '指定分类'], ['product', '指定商品'],
  ['bundles', '组合套餐'], ['expiring', '临期特惠'], ['coupons', '领券中心'], ['mine', '个人中心'], ['custom', '自定义链接']
];
/* 把库里的链接反解成「类型 + 目标」，方便后台用下拉框改 */
function bnParse(link) {
  const s = String(link || '').trim();
  if (!s) return { type: 'none', value: '' };
  if (s === '#/list') return { type: 'list', value: '' };
  let m = /^#\/list\?cat=([\w-]+)$/.exec(s);
  if (m) return { type: 'cat', value: m[1] };
  m = /^#\/product\/([\w-]+)$/.exec(s);
  if (m) return { type: 'product', value: m[1] };
  if (s === '#/bundles') return { type: 'bundles', value: '' };
  if (s === '#/expiring') return { type: 'expiring', value: '' };
  if (s === '#/coupons') return { type: 'coupons', value: '' };
  if (s === '#/mine') return { type: 'mine', value: '' };
  return { type: 'custom', value: s };
}
function bnLink(b) {
  const v = String(b.linkValue || '').trim();
  switch (b.linkType) {
    case 'list': return '#/list';
    case 'cat': return v ? '#/list?cat=' + v : '#/list';
    case 'product': return v ? '#/product/' + v : '';
    case 'bundles': return '#/bundles';
    case 'expiring': return '#/expiring';
    case 'coupons': return '#/coupons';
    case 'mine': return '#/mine';
    case 'custom': return v;
    default: return '';
  }
}
function bnLoad(list) {
  S.cache.bn = (list || []).map(b => {
    const p = bnParse(b.link);
    return { id: b.id, title: b.title || '', sub: b.sub || '', img: b.img || '', cta: b.cta || '立即选购', linkType: p.type, linkValue: p.value, start: b.start || '', end: b.end || '' };
  });
  if (!S.cache.bn.length) S.cache.bn = [{ id: 'b1', title: '', sub: '', img: '/images/banner1.jpg', cta: '立即选购', linkType: 'list', linkValue: '' }];
  renderBanners();
}
function bnTargetHtml(b, i) {
  if (b.linkType === 'cat') {
    return `<select onchange="bnSet(${i},'linkValue',this.value)">${(S.cache.bnCats || []).map(c => `<option value="${c.id}"${c.id === b.linkValue ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
  }
  if (b.linkType === 'product') {
    return `<select onchange="bnSet(${i},'linkValue',this.value)"><option value="">请选择商品</option>${(S.cache.bnProds || []).map(p => `<option value="${p.id}"${p.id === b.linkValue ? ' selected' : ''}>${esc(p.name)}（¥${p.price}）</option>`).join('')}</select>`;
  }
  if (b.linkType === 'custom') {
    return `<input value="${esc(b.linkValue || '')}" placeholder="#/list?q=布洛芬 或 https://…" oninput="bnSet(${i},'linkValue',this.value)">`;
  }
  const map = { none: '整张图只展示，不跳转', list: '全部商品列表页', bundles: '组合套餐页', expiring: '临期特惠页', coupons: '领券中心', mine: '个人中心' };
  return `<div class="bn-static">${map[b.linkType] || '—'}</div>`;
}
function renderBanners() {
  const box = $('#bnList');
  if (!box) return;
  $('#bnCount').textContent = S.cache.bn.length;
  box.innerHTML = S.cache.bn.map((b, i) => {
    const link = bnLink(b);
    return `<div class="bn-row">
      <div class="bn-media">
        <img src="${b.img || '/images/banner1.jpg'}" alt="">
        <label class="bn-up">换图<input type="file" accept="image/png,image/jpeg,image/webp" hidden onchange="bnUpload(${i},this.files[0])"></label>
      </div>
      <div class="bn-main">
        <div class="bn-grid3">
          <div class="field"><label>标题</label><input value="${esc(b.title)}" maxlength="20" placeholder="主标题，≤20 字" oninput="bnSet(${i},'title',this.value)"></div>
          <div class="field"><label>副标题</label><input value="${esc(b.sub)}" maxlength="40" placeholder="一句话卖点，≤40 字" oninput="bnSet(${i},'sub',this.value)"></div>
          <div class="field"><label>按钮文案</label><input value="${esc(b.cta)}" maxlength="10" placeholder="立即选购" oninput="bnSet(${i},'cta',this.value)"></div>
        </div>
        <div class="bn-grid2">
          <div class="field"><label>点击跳转到</label>
            <select onchange="bnType(${i},this.value)">${BN_TYPES.map(([v, t]) => `<option value="${v}"${v === b.linkType ? ' selected' : ''}>${t}</option>`).join('')}</select>
          </div>
          <div class="field"><label>目标页面</label>${bnTargetHtml(b, i)}</div>
        </div>
        <div class="bn-grid2">
          <div class="field"><label>定时上线（留空=常驻）</label><input type="date" value="${esc(b.start || '')}" onchange="bnSet(${i},'start',this.value)"></div>
          <div class="field"><label>定时下线</label><input type="date" value="${esc(b.end || '')}" onchange="bnSet(${i},'end',this.value)"></div>
        </div>
        <div class="bn-foot">
          <span class="bn-link">实际跳转：<b data-bn-link="${i}">${link || '不跳转'}</b></span>
          <span style="flex:1"></span>
          <button class="btn btn-sm btn-ghost" onclick="bnMove(${i},-1)"${i === 0 ? ' disabled' : ''}>↑ 上移</button>
          <button class="btn btn-sm btn-ghost" onclick="bnMove(${i},1)"${i === S.cache.bn.length - 1 ? ' disabled' : ''}>↓ 下移</button>
          <button class="btn btn-sm btn-ghost" onclick="bnDel(${i})">删除</button>
        </div>
      </div>
    </div>`;
  }).join('');
}
window.bnSet = (i, k, v) => {
  const b = S.cache.bn[i];
  if (!b) return;
  b[k] = v;
  if (k === 'linkValue') {
    const el = document.querySelector(`[data-bn-link="${i}"]`);
    if (el) el.textContent = bnLink(b) || '不跳转';
  }
};
window.bnType = (i, v) => {
  const b = S.cache.bn[i];
  if (!b) return;
  b.linkType = v;
  b.linkValue = '';
  renderBanners();
};
window.bnMove = (i, d) => {
  const n = i + d;
  if (n < 0 || n >= S.cache.bn.length) return;
  const arr = S.cache.bn;
  [arr[i], arr[n]] = [arr[n], arr[i]];
  renderBanners();
};
window.bnDel = i => {
  if (S.cache.bn.length <= 1) return toast('至少保留一张轮播');
  S.cache.bn.splice(i, 1);
  renderBanners();
};
window.bnAdd = () => {
  if (S.cache.bn.length >= 8) return toast('首页轮播最多 8 张');
  const img = (S.cache.bn[0] && S.cache.bn[0].img) || '/images/banner1.jpg';
  S.cache.bn.push({ id: 'b' + Date.now().toString(36), title: '新轮播', sub: '', img, cta: '立即选购', linkType: 'list', linkValue: '' });
  renderBanners();
};
window.bnUpload = (i, file) => {
  if (!file) return;
  if (file.size > 3 * 1024 * 1024) return toast('图片不超过 3MB');
  const fr = new FileReader();
  fr.onload = async () => {
    try {
      const r = await api('/api/admin/upload', { method: 'POST', body: { data: fr.result } });
      S.cache.bn[i].img = r.url;
      renderBanners();
      toast('图片已上传，记得点「保存轮播」');
    } catch (e) { toast(e.message); }
  };
  fr.readAsDataURL(file);
};
window.saveBanners = async () => {
  try {
    const list = S.cache.bn.map((b, i) => {
      const link = bnLink(b);
      if (!String(b.title || '').trim()) throw new Error(`第 ${i + 1} 张缺少标题`);
      if (link && !/^(?:#\/|https?:\/\/)/.test(link)) throw new Error(`第 ${i + 1} 张跳转地址需以 #/ 或 http(s):// 开头`);
      return { id: b.id || 'b' + (i + 1), title: b.title.trim(), sub: (b.sub || '').trim(), img: b.img, link, cta: (b.cta || '').trim() || '立即选购', start: b.start || '', end: b.end || '' };
    });
    const r = await api('/api/admin/settings', { method: 'PUT', body: { settings: {}, banners: list } });
    S.cache.bn = (r.banners || list).map(b => { const p = bnParse(b.link); return { id: b.id, title: b.title, sub: b.sub, img: b.img, cta: b.cta, linkType: p.type, linkValue: p.value, start: b.start || '', end: b.end || '' }; });
    renderBanners();
    toast('轮播已保存，前台首页立即生效');
  } catch (e) { toast(e.message); }
};
window.saveSettings = async () => {
  try {
    await api('/api/admin/settings', { method: 'PUT', body: { settings: { shopName: $('#sName').value.trim(), slogan: $('#sSlogan').value.trim(), servicePhone: $('#sPhone').value.trim() } } });
    toast('店铺信息已保存');
  } catch (e) { toast(e.message); }
};
/* 公司主体：改了之后所有单据抬头跟着变 */
function orgPreview() {
  const el = $('#orgPreview');
  if (!el) return;
  const name = ($('#orgName').value || '').trim() || '（公司名称不能为空）';
  const lic = ($('#orgLicense').value || '').trim() || '—';
  el.innerHTML = `<div class="org-line">${esc(name)}</div><div class="org-sub">药品经营许可证号：${esc(lic)}</div>`;
}
window.orgPreview = orgPreview;
window.downloadBackup = async () => {
  try {
    const res = await fetch('/api/admin/backup', { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) throw new Error('导出失败，请重新登录后重试');
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const m = /filename="([^"]+)"/.exec(cd);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = m ? m[1] : 'huayang-db.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('已下载备份文件');
  } catch (e) { toast(e.message); }
};
window.restoreBackup = async () => {
  const f = ($('#restoreFile').files || [])[0];
  if (!f) return toast('请选择备份文件');
  const confirm = $('#restoreKey').value.trim();
  if (confirm !== 'RESTORE') return toast('请在确认口令里输入 RESTORE');
  let data;
  try { data = JSON.parse(await f.text()); } catch (e) { return toast('不是合法的 JSON 文件'); }
  if (!data || !Array.isArray(data.orders) || !Array.isArray(data.products)) return toast('这不是本站的备份文件');
  if (!window.confirm('将覆盖当前全部数据（' + (data.orders || []).length + ' 个订单 / ' + (data.products || []).length + ' 个商品），确定继续？')) return;
  try {
    const r = await api('/api/admin/restore', { method: 'POST', body: { confirm, db: data } });
    toast('已恢复：' + r.orders + ' 单 / ' + r.products + ' 商品，页面即将刷新');
    setTimeout(() => location.reload(), 900);
  } catch (e) { toast(e.message); }
};
window.savePay = async () => {
  const sec = id => ($('#' + id).value.trim() || '***');
  try {
    await api('/api/admin/pay', { method: 'PUT', body: { pay: {
      wechat: { appId: $('#payWxId').value.trim(), mchId: $('#payWxMch').value.trim(), appSecret: sec('payWxSecret'), apiV3Key: sec('payWxV3'), serialNo: $('#payWxSerial').value.trim(), privateKey: sec('payWxKey') },
      alipay: { appId: $('#payAliId').value.trim(), appSecret: sec('payAliSecret'), publicKey: sec('payAliPub') },
      notifyBase: $('#payNotifyBase').value.trim(),
      mode: $('#payMode').value,
      rechargeEnabled: $('#payRcOn').checked,
      rechargeMax: Number($('#payRcMax').value || 50000),
      showMock: $('#payShowMock').checked
    } } });
    toast('支付配置已保存');
    $('#payWxSecret').value = ''; $('#payAliSecret').value = ''; $('#payWxV3').value = ''; $('#payWxKey').value = ''; $('#payAliPub').value = '';
    await renderSettings($('#page'));
  } catch (e) { toast(e.message); }
};
window.uploadOfflineQr = input => {
  const f = input.files && input.files[0];
  if (!f) return;
  if (f.size > 2 * 1024 * 1024) return toast('图片需小于 2MB');
  const r = new FileReader();
  r.onload = () => {
    $('#opQrImg').value = r.result;
    $('#opQrPrev').innerHTML = `<img src="${r.result}" style="width:96px;height:96px;object-fit:contain;border:1px solid #e5e9e7;border-radius:8px;background:#fff">`;
  };
  r.readAsDataURL(f);
};
window.saveOfflinePay = async () => {
  try {
    await api('/api/admin/settings', { method: 'PUT', body: { settings: { offlinePay: {
      enabled: $('#opOn').checked,
      transfer: $('#opTransfer').checked,
      cod: $('#opCod').checked,
      accountName: $('#opName').value.trim(),
      bank: $('#opBank').value.trim(),
      account: $('#opAccount').value.trim(),
      qrImg: $('#opQrImg').value.trim(),
      note: $('#opNote').value.trim()
    } } } });
    toast('线下收款已保存，结算页即时生效');
  } catch (e) { toast(e.message); }
};
window.saveAutoCancel = async () => {
  try {
    await api('/api/admin/auto-cancel', { method: 'PUT', body: { autoCancel: {
      enabled: $('#acOn').checked,
      hoursOnline: Number($('#acOn1').value || 24),
      hoursOffline: Number($('#acOn2').value || 72)
    } } });
    toast('超时取消规则已保存');
    renderPage();
  } catch (e) { toast(e.message); }
};
window.runAutoCancel = async () => {
  try {
    const r = await api('/api/admin/auto-cancel/run', { method: 'POST', body: {} });
    toast(r.cancelled ? `已取消 ${r.cancelled} 笔超时订单` : '当前没有超时未付款的订单');
    renderPage();
  } catch (e) { toast(e.message); }
};
window.saveOrg = async () => {
  const companyName = $('#orgName').value.trim();
  const companyLicense = $('#orgLicense').value.trim();
  const companyInfo = {
    creditCode: ($('#orgCredit') || {}).value ? $('#orgCredit').value.trim() : '',
    legalPerson: ($('#orgLegal') || {}).value ? $('#orgLegal').value.trim() : '',
    address: ($('#orgAddr') || {}).value ? $('#orgAddr').value.trim() : '',
    warehouse: ($('#orgWh') || {}).value ? $('#orgWh').value.trim() : '',
    business: ($('#orgBiz') || {}).value ? $('#orgBiz').value.trim() : '',
    qualityPerson: ($('#orgQP') || {}).value ? $('#orgQP').value.trim() : '',
    fax: ($('#orgFax') || {}).value ? $('#orgFax').value.trim() : ''
  };
  if (!companyName) return toast('公司名称不能为空');
  try {
    await api('/api/admin/settings', { method: 'PUT', body: { settings: { companyName, companyLicense, companyInfo } } });
    ORG.name = companyName;
    ORG.license = companyLicense;
    orgPreview();
    toast('主体信息已保存，单据抬头与资质页已更新');
  } catch (e) { toast(e.message); }
};

/* ---------------- 配送调度 ---------------- */
const DELIVERY_LABEL = {
  unassigned: ['待派单', 'b-gold'], assigned: ['待装车', 'b-blue'],
  delivering: ['配送中', 'b-green'], signed: ['已签收', 'b-gray'], exception: ['异常', 'b-red']
};
function deliveryPill(st) {
  const x = DELIVERY_LABEL[st] || [st, 'b-gray'];
  return `<span class="badge ${x[1]}">${x[0]}</span>`;
}
function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

async function renderDispatch(page) {
  const tab = S.tab.dispatch || 'board';
  if (tab === 'live') return renderLiveLocs(page);
  if (tab === 'drivers') return renderDrivers(page);
  if (tab === 'plan') return renderPlan(page);
  if (tab === 'lines') return renderLines(page);
  const day = S.cache.dDay || todayStr();
  const qs = new URLSearchParams({ date: day });
  if (S.cache.dDriver) qs.set('driverId', S.cache.dDriver);
  const d = await api('/api/admin/dispatch?' + qs.toString());
  const st = d.stats;
  const sel = S.cache.dSel || [];
  page.innerHTML = setTabs('dispatch', DISPATCH_TABS, 'board') + `
    <div class="toolbar">
      <input id="dDay" type="date" value="${day}" style="width:158px" onchange="dispatchDayChange(this.value)">
      <select id="dDriver" onchange="dispatchDriverChange(this.value)">
        <option value="">全部司机</option>
        ${d.drivers.map(x => `<option value="${x.id}"${S.cache.dDriver === x.id ? ' selected' : ''}>${esc(x.name)}（${esc(x.driverCode || '')}）</option>`).join('')}
      </select>
      <button class="btn btn-sm btn-ghost" onclick="renderPage()">刷新</button>
      <span class="grow"></span>
      <button class="btn btn-sm btn-ghost" onclick="autoRoute()">🧭 自动排线</button>
      <button class="btn btn-sm btn-ghost" onclick="optimizeRoute()">📍 按坐标排线</button>
      <button class="btn btn-sm btn-ghost" onclick="openDepot()">🏭 仓库起点</button>
      <button class="btn btn-sm btn-primary" onclick="openAssign(${JSON.stringify(sel).replace(/"/g, '&quot;')})">批量派单${sel.length ? `（${sel.length}）` : ''}</button>
    </div>
    <div class="kpi-grid k5">
      <div class="kpi"><div class="label"><i>📋</i>待派单</div><b>${st.unassigned}</b><small>已付款未派车</small></div>
      <div class="kpi"><div class="label"><i>📦</i>待装车</div><b>${st.assigned}</b><small>已派单未出发</small></div>
      <div class="kpi"><div class="label"><i>🚚</i>配送中</div><b>${st.delivering}</b><small>路上未签收</small></div>
      <div class="kpi"><div class="label"><i>✅</i>已签收</div><b>${st.signed}</b><small>回款 ${money(st.signedAmount)}</small></div>
      <div class="kpi"><div class="label"><i>⚠️</i>异常</div><b>${st.exception}</b><small>待后台处理</small></div>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <div class="panel-head" style="padding:16px 18px 0"><h3>配送任务</h3><span class="sub">${day} · 共 ${d.list.length} 单</span></div>
      <div style="overflow-x:auto"><table class="dp-list"><thead><tr>
        <th style="width:34px"><input type="checkbox" onclick="toggleAllDispatch(this.checked)"></th>
        <th>订单</th><th>客户</th><th>收货地址</th><th>件数 / 金额</th><th>司机</th><th style="width:66px">站序</th><th>配送状态</th><th style="text-align:right">操作</th>
      </tr></thead>
      <tbody>${d.list.map(o => {
        const stt = o.delivery.status;
        const cust = o.customer || {};
        const addr = o.address || {};
        const dv = o.delivery;
        const canPick = stt === 'unassigned' || stt === 'assigned';
        return `<tr>
          <td>${canPick ? `<input type="checkbox" ${sel.includes(o.id) ? 'checked' : ''} onclick="toggleDispatch(${o.id}, this.checked)">` : ''}</td>
          <td><b>${esc(o.orderNo)}</b><br><small class="muted">${esc(o.paymentMethod === 'monthly' ? '月结' : '已付款')}</small></td>
          <td>${esc(cust.company || addr.name || '-')}<br><small class="muted">${esc(addr.name || '')} ${esc(addr.phone || '')}</small></td>
          <td style="min-width:180px"><small class="muted">${esc(addr.region || '')} ${esc(addr.detail || '')}</small></td>
          <td>${o.qty} 件<br><small class="muted">${money(o.pay)}</small></td>
          <td>${dv.driverName ? esc(dv.driverName) : '<span class="muted">未派</span>'}${dv.assignedAt ? `<br><small class="muted">${new Date(dv.assignedAt).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</small>` : ''}</td>
          <td>${dv.seq ? `<span class="seq-chip">${dv.seq}</span>${o.stop && o.stop.total ? `<small class="muted">/${o.stop.total}</small>` : ''}<br><span class="seq-acts"><button title="上移" onclick="moveStop(${o.id},-1)">↑</button><button title="下移" onclick="moveStop(${o.id},1)">↓</button></span>` : '<span class="muted">—</span>'}</td>
          <td>${deliveryPill(stt)}${dv.exception && stt === 'exception' ? `<br><small class="muted" style="color:#c0392b">${esc(dv.exception.typeText)}</small>` : ''}${stt === 'signed' ? `<br><small class="muted">${esc(dv.signName)} · ${new Date(dv.signedAt).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</small>` : ''}</td>
          <td style="text-align:right">
            ${stt === 'unassigned' ? `<button class="btn btn-sm btn-primary" onclick="openAssign([${o.id}])">派单</button>` : ''}
            ${stt === 'assigned' || stt === 'delivering' ? `<button class="btn btn-sm btn-ghost" onclick="openAssign([${o.id}])">改派</button>` : ''}
            ${stt === 'signed' ? `<button class="btn btn-sm btn-ghost" onclick="viewSigning(${o.id})">签收单</button><button class="btn btn-sm btn-ghost" onclick="printReceipt(${o.id})">回单</button>` : ''}
            ${stt === 'exception' ? `<button class="btn btn-sm btn-ghost" onclick="viewSigning(${o.id})">处理</button>` : ''}
            <button class="btn btn-sm btn-ghost" onclick="viewOrder(${o.id})">详情</button>
          </td>
        </tr>`;
      }).join('') || '<tr><td colspan="9"><div class="empty">今日没有配送任务</div></td></tr>'}</tbody></table></div>
    </div>
    <p class="muted" style="font-size:12.5px;margin-top:12px">派单口径：已付款（或月结待发货）订单可派车；司机在手机端「装车出发」后进入配送中，签收后订单自动转为已完成。站序可用 ↑↓ 手工微调，司机端会按站序依次配送。</p>`;
  S.cache.dispatchList = d.list;
}
window.dispatchDayChange = v => { S.cache.dDay = v; renderPage(); };
window.dispatchDriverChange = v => { S.cache.dDriver = v; renderPage(); };
window.toggleDispatch = (id, on) => {
  const sel = S.cache.dSel || [];
  S.cache.dSel = on ? Array.from(new Set(sel.concat(id))) : sel.filter(x => x !== id);
  renderPage();
};
window.toggleAllDispatch = on => {
  const list = S.cache.dispatchList || [];
  S.cache.dSel = on ? list.filter(o => ['unassigned', 'assigned'].includes(o.delivery.status)).map(o => o.id) : [];
  renderPage();
};

window.openAssign = async ids => {
  const orderIds = Array.isArray(ids) ? ids : [];
  const cache = S.cache.dispatchList || [];
  const picks = orderIds.map(x => cache.find(o => o.id === x)).filter(Boolean);
  const d = await api('/api/admin/drivers');
  const active = d.list.filter(x => x.active);
  let lines = [];
  try { lines = (await api('/api/admin/lines')).list || []; } catch (e) { }
  if (!active.length) return openModal(`<h3>派单</h3><p class="muted">还没有可用的司机账号，请先到「司机管理」新增。</p>
    <button class="btn btn-primary" onclick="closeModal();go('dispatch');S.tab.dispatch='drivers';renderPage()">去新增司机</button>`);
  openModal(`<h3>派单给司机</h3>
    <p class="muted">本次派单 ${orderIds.length} 单</p>
    ${picks.length ? `<div class="dp-pick">${picks.map(x => `<div><b>${esc(x.orderNo)}</b> · ${esc((x.customer || {}).company || '')} · ${x.qty} 件 · ${money(x.pay)}</div>`).join('')}</div>` : ''}
    <div class="driver-pick" id="driverPick">
      ${active.map((x, i) => `<label class="driver-item"><input type="radio" name="dpDriver" value="${x.id}" ${i === 0 ? 'checked' : ''}>
        <div><b>${esc(x.name)}</b> <small class="muted">${esc(x.driverCode || '')}</small><br>
        <small class="muted">${esc(x.vehicle || '未登记车辆')} · 手上 ${x.pending} 单</small></div></label>`).join('')}
    </div>
    ${lines.length ? `<div class="field" style="margin-top:14px"><label>线路（不选则按收货地址自动匹配）</label>
      <select id="dpLine"><option value="">自动按地址匹配</option>
        ${lines.filter(l => l.active).map(l => `<option value="${l.id}">${esc(l.name)}${l.driverName ? ' · ' + esc(l.driverName) : ''}</option>`).join('')}
      </select></div>` : ''}
    <div class="field" style="margin-top:12px"><label>客户要求送达时间（选填，填了司机端会算出预计到达并预警晚到）</label>
      <input type="datetime-local" id="dpDue"></div>
    <button class="btn btn-primary" style="width:100%;margin-top:14px" onclick='doAssign(${JSON.stringify(orderIds)})'>确认派单</button>`);
};
window.doAssign = async orderIds => {
  const el = document.querySelector('#driverPick input[name="dpDriver"]:checked');
  if (!el) return toast('请选择司机');
  const driverId = el.value;
  const lineId = ($('#dpLine') || {}).value || '';
  const dueRaw = ($('#dpDue') || {}).value || '';
  /* datetime-local 给的是本地时间字符串，转成 ISO 再传，避免时区错位 */
  const dueAt = dueRaw ? new Date(dueRaw).toISOString() : '';
  try {
    if (orderIds.length === 1) await api('/api/admin/orders/' + orderIds[0] + '/assign', { method: 'POST', body: { driverId, lineId, dueAt } });
    else {
      const r = await api('/api/admin/dispatch/assign', { method: 'POST', body: { orderIds, driverId, lineId, dueAt } });
      if (r.skipped && r.skipped.length) toast(`已派 ${r.assigned} 单，${r.skipped.length} 单状态不符已跳过`);
    }
    S.cache.dSel = [];
    closeModal(); toast('派单成功'); renderPage();
  } catch (e) { toast(e.message); }
};

window.viewSigning = async id => {
  let o = (S.cache.dispatchList || []).find(x => x.id === id);
  if (!o || !o.delivery) {
    try {
      const d = await api('/api/admin/orders?status=all');
      o = d.list.find(x => x.id === id) || o;
    } catch { }
  }
  if (!o || !o.delivery) return toast('该订单还没有配送记录');
  const dv = o.delivery;
  const photos = dv.photos || [];
  const ex = dv.exception;
  openModal(`<h3>${esc(o.orderNo)} 配送记录</h3>
    <p class="muted">${esc((o.customer || {}).company || '')} · ${deliveryPill(dv.status)}</p>
    <table style="font-size:12.5px;margin-top:12px">
      <tr><td>司机</td><td style="text-align:right">${esc(dv.driverName || '—')}</td></tr>
      <tr><td>派单时间</td><td style="text-align:right">${dv.assignedAt ? new Date(dv.assignedAt).toLocaleString('zh-CN', { hour12: false }) : '—'}</td></tr>
      ${dv.signedAt ? `<tr><td>签收时间</td><td style="text-align:right">${new Date(dv.signedAt).toLocaleString('zh-CN', { hour12: false })}</td></tr>
      <tr><td>签收人</td><td style="text-align:right"><b>${esc(dv.signName || '—')}</b></td></tr>` : ''}
      ${dv.signNote ? `<tr><td>签收备注</td><td style="text-align:right">${esc(dv.signNote)}</td></tr>` : ''}
    </table>
    ${ex ? `<div class="credit-note" style="margin-top:12px">异常：${esc(ex.typeText || '')} · ${esc(ex.note || '')}<br><small>${ex.handled ? '已处理' : '待处理'} · ${new Date(ex.at).toLocaleString('zh-CN', { hour12: false })}</small></div>` : ''}
    ${(photos.length || (ex && (ex.photos || []).length)) ? `<div class="ph-grid">${[].concat(photos, (ex && ex.photos) || []).map(p => `<img src="${esc(p)}" onclick="window.open(this.src)">`).join('')}</div>` : '<p class="muted" style="font-size:12.5px;margin-top:12px">没有留证照片</p>'}
    ${dv.status === 'exception' ? `<div style="display:flex;gap:8px;margin-top:14px">
      <button class="btn btn-ghost" style="flex:1" onclick="resolveDispatch(${o.id},'resend')">重新安排配送</button>
      <button class="btn btn-danger" style="flex:1" onclick="resolveDispatch(${o.id},'cancel')">取消订单</button></div>` : ''}
    ${dv.status === 'signed' ? `<button class="btn btn-primary" style="width:100%;margin-top:12px" onclick="printReceipt(${o.id})">打印签收回单（A4）</button>` : ''}`);
};
window.resolveDispatch = async (id, action) => {
  if (action === 'cancel') {
    openModal(`<h3>取消订单</h3>
      <p class="muted">取消后会归还该订单占用的批次库存，订单转为已取消且不可恢复。</p>
      <div style="display:flex;gap:10px;margin-top:16px">
        <button class="btn btn-ghost" style="flex:1" onclick="closeModal()">再想想</button>
        <button class="btn btn-danger" style="flex:1" onclick="doDispatchCancel(${id})">确认取消</button>
      </div>`);
    return;
  }
  try {
    await api('/api/admin/orders/' + id + '/dispatch', { method: 'POST', body: { action } });
    closeModal(); toast('已重新安排'); renderPage();
  } catch (e) { toast(e.message); }
};
window.doDispatchCancel = async id => {
  try {
    await api('/api/admin/orders/' + id + '/dispatch', { method: 'POST', body: { action: 'cancel' } });
    closeModal(); toast('订单已取消'); renderPage();
  } catch (e) { toast(e.message); }
};

/* ---- 线路规划：自动排线 + 手工调站序 ---- */
window.autoRoute = async () => {
  try {
    const body = { date: S.cache.dDay || todayStr() };
    if (S.cache.dDriver) body.driverId = S.cache.dDriver;
    const r = await api('/api/admin/dispatch/route/auto', { method: 'POST', body });
    const n = r.routes.reduce((s, x) => s + x.count, 0);
    toast(`已为 ${r.routes.length} 位司机排出 ${n} 个站点`);
    renderPage();
  } catch (e) { toast(e.message); }
};
/* 按坐标排线：最近邻 + 2-opt，起点仓库，按实际坐标压缩里程 */
window.optimizeRoute = async () => {
  const body = { date: S.cache.dDay || todayStr() };
  if (S.cache.dDriver) body.driverId = S.cache.dDriver;
  try {
    const r = await api('/api/admin/dispatch/route/optimize', { method: 'POST', body });
    S.cache.optRoute = r.routes;
    const tot = r.routes.reduce((s, x) => s + x.after.roadKm, 0);
    toast(`已按坐标排 ${r.routes.length} 位司机，合计约 ${tot} km`);
    openOptResult(r.routes);
    renderPage();
  } catch (e) { toast(e.message); }
};
function openOptResult(routes) {
  const et = m => (m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${m} 分钟`);
  const items = routes.map(x => {
    const save = Math.round((x.before.roadKm - x.after.roadKm) * 10) / 10;
    return `<div class="opt-item">
      <div class="opt-head">
        <b>${esc(x.driverName)}</b>
        ${x.vehicle ? `<span class="muted">${esc(x.vehicle)}</span>` : ''}
        ${x.after.unmapped ? `<span class="badge b-gold">${x.after.unmapped} 站无坐标</span>` : '<span class="badge b-green">全部有坐标</span>'}
      </div>
      <div class="opt-nums">${x.count} 站 · ${x.before.roadKm} km → <b>${x.after.roadKm} km</b>
        ${save > 0 ? `<span style="color:#16325b">省 ${save} km</span>` : '<span class="muted">已是最短</span>'}
        <span class="muted">约 ${et(x.after.etaMin)}</span></div>
      <div class="opt-path">${x.stops.map(s => `${s.seq}. ${esc(s.customer || s.orderNo)}`).join(' → ')}</div>
    </div>`;
  }).join('');
  openModal(`<h3>按坐标排线结果</h3>
    ${items}
    <div class="muted" style="margin-top:12px;font-size:12px;line-height:1.7">里程为直线距离 × 1.35 的估算口径，起点是仓库；司机端「路线图」会按新站序刷新。</div>
    <button class="btn btn-primary" onclick="closeModal()">知道了</button>
  `);
}
/* 仓库起点：司机路线图的默认原点 */
window.openDepot = async () => {
  let d = {};
  try {
    const r = await api('/api/admin/settings');
    d = (r.settings || {}).depot || {};
  } catch (e) { toast(e.message); return; }
  openModal(`<h3>仓库起点</h3>
    <div class="field"><label>仓库名称</label><input id="dpName" value="${esc(d.name || '华阳药业仓库')}" placeholder="例如：华阳药业仓库"></div>
    <div class="field"><label>地址描述（选填）</label><input id="dpAddr" value="${esc(d.address || '')}" placeholder="湛江市赤坎区…"></div>
    <div class="row2">
      <div class="field"><label>纬度</label><input id="dpLat" value="${d.lat != null ? d.lat : 21.2707}"></div>
      <div class="field"><label>经度</label><input id="dpLng" value="${d.lng != null ? d.lng : 110.3590}"></div>
    </div>
    <div class="muted" style="font-size:12px;line-height:1.7">司机端「路线图」从这里出发算里程，选错起点整条线都会偏。</div>
    <div style="display:flex;gap:8px;margin-top:12px">
      <button class="btn btn-ghost" style="width:auto" onclick="depotUseHere()">用我当前位置</button>
      <span style="flex:1"></span>
      <button class="btn btn-primary" style="width:auto" onclick="saveDepot()">保存</button>
    </div>
  `);
};
window.depotUseHere = () => {
  if (!navigator.geolocation) return toast('当前浏览器不支持定位');
  navigator.geolocation.getCurrentPosition(p => {
    const lat = $('#dpLat'), lng = $('#dpLng');
    if (lat && lng) { lat.value = p.coords.latitude.toFixed(6); lng.value = p.coords.longitude.toFixed(6); }
    toast('已填入当前位置');
  }, () => toast('定位失败，检查浏览器权限'), { enableHighAccuracy: true, timeout: 8000 });
};
window.saveDepot = async () => {
  const body = {
    settings: {
      depot: {
        name: ($('#dpName') || {}).value || '',
        address: ($('#dpAddr') || {}).value || '',
        lat: Number(($('#dpLat') || {}).value),
        lng: Number(($('#dpLng') || {}).value)
      }
    }
  };
  try {
    await api('/api/admin/settings', { method: 'PUT', body });
    closeModal(); toast('仓库起点已保存');
    renderPage();
  } catch (e) { toast(e.message); }
};
window.moveStop = async (id, dir) => {
  const list = (S.cache.dispatchList || []).filter(o => o.delivery && o.delivery.driverId && ['assigned', 'delivering', 'exception'].includes(o.delivery.status));
  const cur = list.find(o => o.id === id);
  if (!cur) return;
  const same = list.filter(o => o.delivery.driverId === cur.delivery.driverId)
    .sort((a, b) => (a.delivery.seq || 999) - (b.delivery.seq || 999));
  const i = same.findIndex(o => o.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= same.length) return toast('已经是首站/末站');
  const t = same[i]; same[i] = same[j]; same[j] = t;
  try {
    await api('/api/admin/dispatch/route/save', { method: 'POST', body: { orderIds: same.map(o => o.id), date: S.cache.dDay || todayStr() } });
    renderPage();
  } catch (e) { toast(e.message); }
};

/* ---- 排班 ---- */
async function renderPlan(page) {
  const from = S.cache.pFrom || todayStr();
  const d = await api('/api/admin/schedules?from=' + from + '&days=7');
  const today = d.today;
  page.innerHTML = setTabs('dispatch', DISPATCH_TABS, 'plan') + `
    <div class="toolbar">
      <button class="btn btn-sm btn-ghost" onclick="planWeek(-7)">← 上一周</button>
      <input type="date" value="${from}" style="width:158px" onchange="planFromChange(this.value)">
      <button class="btn btn-sm btn-ghost" onclick="planWeek(7)">下一周 →</button>
      <button class="btn btn-sm btn-ghost" onclick="planToday()">回到本周</button>
      <button class="btn btn-sm btn-primary" onclick="openBulkPlan()">批量排班</button>
      <button class="btn btn-sm btn-ghost" onclick="openFromLines()">按线路生成</button>
      <button class="btn btn-sm btn-ghost" onclick="openHandover()">临时调岗</button>
      <span class="grow"></span>
      <span class="muted" style="font-size:12.5px">点格子改班次和线路，休息日会拦截派单</span>
    </div>
    <div class="panel" style="padding:0;overflow:auto">
      <table class="sc-grid"><thead><tr>
        <th style="width:150px;text-align:left;padding-left:14px">司机</th>
        ${d.dates.map(x => `<th class="${x === today ? 'sc-today' : ''}">${x.slice(5)}<br><small class="muted">${'日一二三四五六'[new Date(x + 'T00:00:00').getDay()]}</small></th>`).join('')}
      </tr></thead>
      <tbody>${d.drivers.map(dr => `<tr>
        <td style="text-align:left;padding-left:14px"><b>${esc(dr.name)}</b><br><small class="muted">${esc(dr.driverCode || '')} · ${esc(dr.vehicle || '未登记车辆')}</small></td>
        ${d.dates.map(x => {
          const c = d.cells[dr.id + '|' + x] || { shift: '', text: '', note: '', load: 0 };
          const cls = c.shift === 'off' ? 'sc-off' : c.shift ? 'sc-on' : 'sc-none';
          return `<td class="sc-cell ${cls}${x === today ? ' sc-today' : ''}" onclick="openShift(${dr.id},'${x}')">
            <b>${c.text || '未排'}</b>
            ${c.lineNames && c.lineNames.length ? `<br><small class="sc-line">${c.lineNames.map(esc).join('、')}</small>` : ''}
            ${c.note ? `<br><small class="muted">${esc(c.note)}</small>` : ''}
            ${c.load ? `<br><small class="sc-load">${c.load} 单</small>` : ''}
          </td>`;
        }).join('')}
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">还没有司机，先到「司机管理」新增</div></td></tr>'}</tbody></table>
    </div>
    <p class="muted" style="font-size:12.5px;margin-top:12px">排班按「日期 + 司机」唯一；休息（off）当天无法派单，司机端首页会显示今明两天的班次。格子下方的小字是当天已派单量，便于看负载。</p>`;
  S.cache.planData = d;
}
window.planFromChange = v => { S.cache.pFrom = v; renderPage(); };
window.planWeek = n => {
  const base = new Date((S.cache.pFrom || todayStr()) + 'T00:00:00');
  base.setDate(base.getDate() + n);
  S.cache.pFrom = base.getFullYear() + '-' + String(base.getMonth() + 1).padStart(2, '0') + '-' + String(base.getDate()).padStart(2, '0');
  renderPage();
};
window.planToday = () => { S.cache.pFrom = ''; renderPage(); };
window.openShift = (driverId, date) => {
  const d = S.cache.planData || { cells: {} };
  const c = d.cells[driverId + '|' + date] || { shift: '', note: '', lineIds: [] };
  const drv = (d.drivers || []).find(x => x.id === driverId) || {};
  const opts = [['full', '全天'], ['am', '上午班'], ['pm', '下午班'], ['off', '休息'], ['', '清除排班']];
  const lines = (d.lines || []);
  const picked = c.lineIds || [];
  openModal(`<h3>${esc(drv.name || '')} · ${date}</h3>
    <p class="muted">${esc((drv.driverCode || '') + ' ' + (drv.vehicle || ''))}，选择当天班次</p>
    <div class="shift-pick" id="shiftPick">
      ${opts.map(o => `<label class="shift-item${o[0] === 'off' ? ' is-off' : ''}"><input type="radio" name="scShift" value="${o[0]}" ${c.shift === o[0] ? 'checked' : ''}> ${o[1]}</label>`).join('')}
    </div>
    ${lines.length ? `<div class="field"><label>当天负责的线路（可多选，司机端会置顶显示）</label>
      <div id="scLines" style="display:flex;flex-wrap:wrap;gap:7px 14px">
        ${lines.map(l => `<label style="font-size:13px"><input type="checkbox" value="${l.id}" ${picked.includes(l.id) ? 'checked' : ''}> ${esc(l.name)}${l.driverId === drv.id ? '<small class="muted">（本线默认）</small>' : ''}</label>`).join('')}
      </div></div>` : '<p class="muted" style="font-size:12.5px">还没有建线路，到「市区线路」建好后再排给司机。</p>'}
    <div class="field"><label>备注（选填，如「上午送霞山」）</label><input id="scNote" maxlength="50" value="${esc(c.note || '')}"></div>
    <button class="btn btn-primary" style="width:100%" onclick="saveShift(${driverId},'${date}')">保存排班</button>`);
};
window.saveShift = async (driverId, date) => {
  const el = document.querySelector('#shiftPick input[name="scShift"]:checked');
  if (!el) return toast('请选择班次');
  const lineIds = Array.from(document.querySelectorAll('#scLines input:checked')).map(x => x.value);
  try {
    await api('/api/admin/schedules', { method: 'POST', body: { driverId, date, shift: el.value, note: ($('#scNote') || {}).value || '', lineIds } });
    closeModal(); toast(el.value ? '排班已保存' : '已清除排班'); renderPage();
  } catch (e) { toast(e.message); }
};

/* ---- 批量排班 / 临时调岗 ---- */
const SHIFT_OPTS = [['', '不动'], ['full', '全天'], ['am', '上午班'], ['pm', '下午班'], ['off', '休息']];
window.openBulkPlan = () => {
  const d = S.cache.planData || { drivers: [] };
  if (!(d.drivers || []).length) return toast('还没有司机，先到「司机管理」新增');
  const week = [['1', '周一'], ['2', '周二'], ['3', '周三'], ['4', '周四'], ['5', '周五'], ['6', '周六'], ['7', '周日']];
  openModal(`<h3>批量排班</h3>
    <p class="muted" style="margin-bottom:10px">按周模板向下套用；留「不动」的星期保持原样，已排的格子会被覆盖。</p>
    <div class="field"><label>司机（可多选）</label>
      <div id="bpDrivers" style="display:flex;flex-wrap:wrap;gap:6px 14px">
        ${d.drivers.map(x => `<label style="font-size:13px"><input type="checkbox" value="${x.id}" checked> ${esc(x.name)}</label>`).join('')}
      </div>
    </div>
    <div class="field"><label>起始日期</label><input id="bpStart" type="date" value="${S.cache.pFrom || todayStr()}"></div>
    <div class="field"><label>套用周数</label>
      <select id="bpWeeks">${[1, 2, 3, 4, 6, 8].map(n => `<option value="${n}">${n} 周</option>`).join('')}</select>
    </div>
    <div class="field"><label>每周班次</label><div id="bpPattern">
      ${week.map(w => `<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">
        <b style="width:40px;font-size:13px">${w[1]}</b>
        <select id="bpD${w[0]}" style="flex:1">${SHIFT_OPTS.map(o => `<option value="${o[0]}"${w[0] !== '7' && o[0] === 'full' ? ' selected' : ''}>${o[1]}</option>`).join('')}</select>
      </div>`).join('')}
    </div></div>
    <div class="field"><label>备注（选填，写入每个格子）</label><input id="bpNote" maxlength="50" placeholder="如「夏季 8:30 出车」"></div>
    ${(d.lines || []).length ? `<div class="field"><label>这几条线归这些司机跑（可多选，休息日不写线路）</label>
      <div id="bpLines" style="display:flex;flex-wrap:wrap;gap:7px 14px">
        ${d.lines.map(l => `<label style="font-size:13px"><input type="checkbox" value="${l.id}"> ${esc(l.name)}${l.driverName ? '<small class="muted">（' + esc(l.driverName) + '）</small>' : ''}</label>`).join('')}
      </div></div>` : ''}
    <button class="btn btn-primary" style="width:100%" onclick="submitBulkPlan()">下发排班</button>`);
};
window.submitBulkPlan = async () => {
  const driverIds = Array.from(document.querySelectorAll('#bpDrivers input:checked')).map(x => x.value);
  if (!driverIds.length) return toast('请选择司机');
  const pickedLines = Array.from(document.querySelectorAll('#bpLines input:checked')).map(x => x.value);
  const pattern = {};
  ['1', '2', '3', '4', '5', '6', '7'].forEach(k => {
    const v = ($('#bpD' + k) || {}).value || '';
    if (!v) return;
    pattern[k] = pickedLines.length ? { shift: v, lines: v === 'off' ? [] : pickedLines } : v;
  });
  if (!Object.keys(pattern).length) return toast('至少给一天选班次');
  try {
    const r = await api('/api/admin/schedules/bulk', {
      method: 'POST',
      body: {
        driverIds, startDate: ($('#bpStart') || {}).value || todayStr(),
        weeks: Number(($('#bpWeeks') || {}).value || 1), pattern,
        note: ($('#bpNote') || {}).value || '', overwrite: true
      }
    });
    closeModal(); toast(`已写入 ${r.written} 条排班`); renderPage();
  } catch (e) { toast(e.message); }
};
window.openHandover = () => {
  const d = S.cache.planData || { drivers: [] };
  const ds = d.drivers || [];
  if (ds.length < 2) return toast('至少需要两名司机才能调岗');
  const opt = () => ds.map(x => `<option value="${x.id}">${esc(x.name)}${x.driverCode ? ' · ' + esc(x.driverCode) : ''}</option>`).join('');
  openModal(`<h3>临时调岗 / 替班</h3>
    <p class="muted" style="margin-bottom:10px">调出司机当天置为休息，接手司机自动设为全天；可把今天的在途订单一起转过去。</p>
    <div class="field"><label>日期</label><input id="hoDate" type="date" value="${todayStr()}"></div>
    <div class="field"><label>调出司机（请假 / 休息）</label><select id="hoFrom">${opt()}</select></div>
    <div class="field"><label>接手司机</label><select id="hoTo">${opt()}</select></div>
    <label style="font-size:13px;display:block;margin:6px 0 8px"><input type="checkbox" id="hoMove" checked> 转移今天的在途订单（已派单未签收）</label>
    <label style="font-size:13px;display:block;margin:0 0 14px"><input type="checkbox" id="hoLines" checked> 把当天负责的线路一起转给接手司机</label>
    <button class="btn btn-primary" style="width:100%" onclick="submitHandover()">确认调岗</button>`);
};
window.submitHandover = async () => {
  const fromDriverId = ($('#hoFrom') || {}).value;
  const toDriverId = ($('#hoTo') || {}).value;
  if (fromDriverId === toDriverId) return toast('调出与接手不能是同一人');
  try {
    const r = await api('/api/admin/schedules/handover', {
      method: 'POST',
      body: {
        date: ($('#hoDate') || {}).value || todayStr(), fromDriverId, toDriverId,
        moveOrders: !!($('#hoMove') || {}).checked, moveLines: !!($('#hoLines') || {}).checked
      }
    });
    closeModal();
    const tip = [];
    if (r.moved) tip.push(`转单 ${r.moved} 笔`);
    if (r.linesMoved) tip.push(`线路 ${r.linesMoved} 条随人转`);
    toast(tip.length ? '已调岗：' + tip.join('，') : '已调整当天班次');
    renderPage();
  } catch (e) { toast(e.message); }
};

/* ---- 按线路默认司机一键铺排班 ---- */
window.openFromLines = () => {
  const d = S.cache.planData || {};
  const lines = (d.lines || []).filter(l => l.driverId);
  if (!lines.length) return toast('还没有线路指定默认司机，先到「市区线路」给线路选司机');
  openModal(`<h3>按线路生成排班</h3>
    <p class="muted" style="margin-bottom:10px">把线路里指定好的司机铺进排班表：工作日记全天并绑上线路，周日默认休息（可勾选照排）。</p>
    <div class="dp-pick">${lines.map(l => `<div><b>${esc(l.name)}</b> · ${esc(l.driverName || '未指定司机')}</div>`).join('')}</div>
    <div class="field"><label>起始日期</label><input id="flStart" type="date" value="${S.cache.pFrom || todayStr()}"></div>
    <div class="field"><label>铺几周</label>
      <select id="flWeeks">${[1, 2, 3, 4, 6, 8].map(n => `<option value="${n}">${n} 周</option>`).join('')}</select></div>
    <label style="font-size:13px;display:block;margin:6px 0 14px"><input type="checkbox" id="flSun"> 周日也排（默认周日休息）</label>
    <button class="btn btn-primary" style="width:100%" onclick="submitFromLines()">生成排班</button>`);
};
window.submitFromLines = async () => {
  try {
    const r = await api('/api/admin/schedules/from-lines', {
      method: 'POST',
      body: {
        startDate: ($('#flStart') || {}).value || todayStr(),
        weeks: Number(($('#flWeeks') || {}).value || 1),
        includeSunday: !!($('#flSun') || {}).checked,
        overwrite: true
      }
    });
    closeModal();
    toast(`已生成 ${r.written} 条排班，涉及 ${r.drivers.length} 名司机`);
    renderPage();
  } catch (e) { toast(e.message); }
};

/* ---- 湛江市区线路 ---- */
async function renderLines(page) {
  const d = await api('/api/admin/lines');
  const list = d.list || [];
  page.innerHTML = setTabs('dispatch', DISPATCH_TABS, 'lines') + `
    <div class="toolbar">
      <button class="btn btn-sm btn-primary" onclick="openLineEdit()">新增线路</button>
      <span class="grow"></span>
      <span class="muted" style="font-size:12.5px">按收货地址里的区县关键词自动归属，派单时自动带上线路</span>
    </div>
    <div class="panel" style="padding:14px">
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px">
        ${list.map(l => `<div style="border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;background:#fff">
          <div style="height:5px;background:${l.color}"></div>
          <div style="padding:10px 12px">
            <div style="display:flex;align-items:center;gap:8px">
              <b style="font-size:14px">${esc(l.name)}</b>
              ${l.active ? '' : '<span class="tag" style="font-size:11px">已停用</span>'}
              <span class="grow"></span>
              <a href="javascript:void 0" onclick="openLineEdit('${l.id}')" style="font-size:12.5px">编辑</a>
            </div>
            <div class="muted" style="font-size:12.5px;margin-top:6px">片区：${l.areas.map(a => esc(a)).join(' / ') || '—'}</div>
            <div class="muted" style="font-size:12.5px;margin-top:2px">司机：${l.driverName ? esc(l.driverName) + (l.driverOnDuty ? '（在岗）' : '（今日休息）') : '未指定'}</div>
            <div style="font-size:12.5px;margin-top:2px">今日 ${l.todayOrders} 单${l.note ? ' · ' + esc(l.note) : ''}</div>
          </div>
        </div>`).join('') || '<div class="empty">还没有线路</div>'}
      </div>
    </div>
    <p class="muted" style="font-size:12.5px;margin-top:12px">片区关键词按收货地址模糊匹配，命中顺序＝列表顺序（如「官渡」要排在「坡头」前面）。派单时可手动指定线路，不指定则自动匹配。</p>`;
  S.cache.linesData = d;
}
window.openLineEdit = id => {
  const d = S.cache.linesData || { list: [], drivers: [] };
  const l = (d.list || []).find(x => x.id === id) || null;
  const opt = sel => '<option value="">未指定</option>' + (d.drivers || []).map(x => `<option value="${x.id}"${x.id === sel ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  openModal(`<h3>${l ? '编辑线路' : '新增线路'}</h3>
    <div class="field"><label>线路名称</label><input id="lnName" maxlength="12" value="${esc(l ? l.name : '')}" placeholder="如 赤坎线"></div>
    <div class="field"><label>片区关键词（逗号分隔，按收货地址匹配）</label><input id="lnAreas" value="${esc(l ? l.areas.join('，') : '')}" placeholder="如 赤坎，南桥"></div>
    <div class="field"><label>默认司机</label><select id="lnDriver">${opt(l ? l.driverId : '')}</select></div>
    <div class="field"><label>颜色</label><input id="lnColor" type="color" value="${l && l.color ? l.color : '#1E3A5F'}" style="width:64px;height:34px;padding:2px"></div>
    <div class="field"><label>备注</label><input id="lnNote" maxlength="40" value="${esc(l ? l.note : '')}" placeholder="如 市区当日达"></div>
    <label style="font-size:13px;display:block;margin:6px 0 14px"><input type="checkbox" id="lnActive" ${!l || l.active ? 'checked' : ''}> 启用该线路</label>
    <div style="display:flex;gap:8px">
      ${l ? `<button class="btn btn-ghost" style="flex:0 0 auto" onclick="deleteLine('${l.id}')">删除</button>` : ''}
      <button class="btn btn-primary" style="flex:1" onclick="saveLine('${l ? l.id : ''}')">保存</button>
    </div>`);
};
window.saveLine = async id => {
  const body = {
    name: ($('#lnName') || {}).value || '', areas: ($('#lnAreas') || {}).value || '',
    driverId: ($('#lnDriver') || {}).value || '', color: ($('#lnColor') || {}).value || '#1E3A5F',
    note: ($('#lnNote') || {}).value || '', active: !!($('#lnActive') || {}).checked
  };
  try {
    await api(id ? '/api/admin/lines/' + id : '/api/admin/lines', { method: id ? 'PUT' : 'POST', body });
    closeModal(); toast('线路已保存'); renderPage();
  } catch (e) { toast(e.message); }
};
window.deleteLine = async id => {
  if (!confirm('删除该线路？已派单记录不受影响。')) return;
  try { await api('/api/admin/lines/' + id, { method: 'DELETE' }); closeModal(); toast('已删除'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* ---- 签收回单（A4 打印 / 另存 PDF） ---- */
window.printReceipt = id => {
  api('/api/admin/orders?status=all').then(async ({ list }) => {
    await loadOrg();
    const o = list.find(x => x.id === id);
    if (!o || !o.delivery) return toast('该订单还没有配送记录');
    const dv = o.delivery;
    const addr = o.address || {};
    const cust = o.customer || {};
    const rows = [];
    o.items.forEach(i => {
      const allocs = (i.allocs && i.allocs.length) ? i.allocs : [{ batchNo: '-', expireDate: '-', qty: i.qty }];
      allocs.forEach((a, ai) => rows.push(`<tr>
        <td>${ai === 0 ? esc(i.name) : ''}</td><td>${esc(i.spec)}</td>
        <td>${esc(a.batchNo || '-')}</td><td>${a.expireDate || '-'}</td>
        <td class="c">${a.qty}</td><td class="r">${ai === 0 ? i.price.toFixed(2) : ''}</td>
        <td class="r">${(i.price * a.qty).toFixed(2)}</td></tr>`));
    });
    const t = x => x ? new Date(x).toLocaleString('zh-CN', { hour12: false }) : '—';
    const photos = (dv.photos || []).slice(0, 4);
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>配送签收回单 ${o.orderNo}</title>
<style>
@page{size:A4;margin:14mm}
body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#222;font-size:12.5px}
h1{font-size:20px;text-align:center;letter-spacing:6px;margin:0 0 4px}
.sub{text-align:center;color:#666;font-size:12px;margin-bottom:14px}
table{width:100%;border-collapse:collapse}
table.info td{border:1px solid #bbb;padding:7px 9px}
table.info td.k{background:#f5f7f6;width:96px;color:#444}
table.items th,table.items td{border:1px solid #bbb;padding:6px 8px}
table.items th{background:#f5f7f6;font-weight:600}
.c{text-align:center}.r{text-align:right}
h2{font-size:13px;margin:16px 0 6px;padding-left:8px;border-left:3px solid #2e7d5b}
.sum{margin-top:10px;text-align:right;font-size:13px}
.sum b{font-size:15px}
.ph{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}
.ph img{width:150px;height:150px;object-fit:cover;border:1px solid #ccc;border-radius:4px}
.sign{margin-top:32px;display:flex;gap:36px;font-size:12.5px}
.sign div{flex:1;border-top:1px solid #999;padding-top:6px;color:#555}
.stamp{margin-top:26px;text-align:right;color:#555;font-size:12.5px}
.tip{margin-top:20px;font-size:11.5px;color:#777;line-height:1.7;border-top:1px dashed #ccc;padding-top:10px}
</style></head><body>
<h1>配送签收回单</h1>
<div class="sub">${ORG.name} · 自营配送 · 回单号 HK·${o.orderNo}</div>
<table class="info">
  <tr><td class="k">购货单位</td><td>${esc(cust.company || addr.name || '')}</td><td class="k">订单号</td><td>${o.orderNo}</td></tr>
  <tr><td class="k">许可证号</td><td>${esc(cust.licenseNo || '—')}</td><td class="k">下单日期</td><td>${new Date(o.createdAt).toLocaleDateString('zh-CN')}</td></tr>
  <tr><td class="k">收货人</td><td>${esc(addr.name || '')} ${esc(addr.phone || '')}</td><td class="k">业务员</td><td>${esc(o.salesName || '—')}</td></tr>
  <tr><td class="k">收货地址</td><td colspan="3">${esc(addr.region || '')} ${esc(addr.detail || '')}</td></tr>
</table>
<h2>配送与签收</h2>
<table class="info">
  <tr><td class="k">配送司机</td><td>${esc(dv.driverName || '—')}</td><td class="k">配送方式</td><td>自营配送${dv.seq ? ` · 第 ${dv.seq} 站` : ''}</td></tr>
  <tr><td class="k">派单时间</td><td>${t(dv.assignedAt)}</td><td class="k">装车出发</td><td>${t(dv.loadedAt)}</td></tr>
  <tr><td class="k">签收时间</td><td>${t(dv.signedAt)}</td><td class="k">签收人</td><td><b>${esc(dv.signName || '—')}</b></td></tr>
  ${dv.signNote ? `<tr><td class="k">签收备注</td><td colspan="3">${esc(dv.signNote)}</td></tr>` : ''}
  ${dv.exception && dv.exception.handled ? `<tr><td class="k">异常处理</td><td colspan="3">${esc(dv.exception.typeText || '')} · ${esc(dv.exception.note || '')}</td></tr>` : ''}
</table>
<h2>商品明细</h2>
<table class="items">
  <thead><tr><th style="width:26%">品名</th><th style="width:16%">规格</th><th style="width:16%">批号</th><th style="width:14%">有效期至</th><th style="width:8%">数量</th><th style="width:9%">单价</th><th style="width:11%">金额</th></tr></thead>
  <tbody>${rows.join('')}</tbody>
</table>
<div class="sum">商品金额 ¥${o.total.toFixed(2)} ｜ 运费 ¥${o.freight.toFixed(2)} ｜ 优惠 -¥${o.discount.toFixed(2)} ｜ <b>合计 ¥${o.pay.toFixed(2)}</b>（${o.paymentMethod === 'monthly' ? '月结' : '已付款'}）</div>
${photos.length ? `<h2>签收留证</h2><div class="ph">${photos.map(p => `<img src="${esc(p)}">`).join('')}</div>` : ''}
<div class="sign"><div>送货人（签字）</div><div>收货人（签字）</div><div>签收日期</div></div>
<div class="stamp">供货单位（盖章）：${ORG.name}　　　　　　　　　</div>
<div class="tip">1. 本回单为货物已送达并由收货人签收的凭证，与随货同行单配套归档；<br>2. 签收留证照片由司机在现场拍摄上传，可在后台「配送调度」中查看原图；<br>3. 如对数量、批号、效期有异议，请在签收后 24 小时内联系业务员。</div>
</body></html>`;
    const w = window.open('', '_blank');
    if (!w) return toast('浏览器拦截了打印窗口，请允许弹出窗口');
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 350);
  });
};

/* ---- 司机管理 ---- */
async function renderDrivers(page) {
  const d = await api('/api/admin/drivers');
  page.innerHTML = setTabs('dispatch', DISPATCH_TABS, 'drivers') + `
    <div class="toolbar">
      <span class="muted" style="font-size:12.5px">共 ${d.list.length} 位司机</span>
      <span class="grow"></span>
      <button class="btn btn-sm btn-primary" onclick="editDriver()">＋ 新增司机</button>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>司机</th><th>手机号</th><th>车辆</th><th>待配送</th><th>今日签收</th><th>累计签收</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(x => `<tr>
        <td><b>${esc(x.name)}</b><br><small class="muted">${esc(x.driverCode || '')}</small></td>
        <td>${esc(x.phone)}</td>
        <td>${esc(x.vehicle || '—')}</td>
        <td>${x.pending} 单${x.current && x.current.length ? `<br><small class="muted">${x.current.map(c => c.orderNo.slice(-5)).join(' / ')}</small>` : ''}</td>
        <td>${x.todaySigned} 单<br><small class="muted">${money(x.todayAmount)}</small></td>
        <td>${x.signed}</td>
        <td><span class="badge ${x.active ? 'b-green' : 'b-gray'}">${x.active ? '在职' : '已停用'}</span></td>
        <td style="text-align:right">
          <button class="btn btn-sm btn-ghost" onclick='editDriver(${JSON.stringify(x).replace(/'/g, "&#39;")})'>编辑</button>
          <button class="btn btn-sm btn-ghost" onclick="toggleDriver('${x.id}',${!x.active})">${x.active ? '停用' : '启用'}</button>
        </td></tr>`).join('') || '<tr><td colspan="8"><div class="empty">还没有司机，先新增一位</div></td></tr>'}</tbody></table>
    </div>
    <p class="muted" style="font-size:12.5px;margin-top:12px">司机用手机号登录 /driver 页面接单，管理端派单后即出现在司机的「待配送」列表。</p>`;
}
window.editDriver = driver => {
  const x = driver || {};
  openModal(`<h3>${x.id ? '编辑司机' : '新增司机'}</h3>
    <div class="field"><label>姓名</label><input id="dvName" value="${esc(x.name || '')}" placeholder="如：司机老王"></div>
    <div class="field"><label>手机号（登录账号）</label><input id="dvPhone" value="${esc(x.phone || '')}" placeholder="11 位手机号"></div>
    <div class="field"><label>车辆</label><input id="dvVehicle" value="${esc(x.vehicle || '')}" placeholder="如：粤G·D8972"></div>
    <div class="field"><label>工号</label><input id="dvCode" value="${esc(x.driverCode || '')}" placeholder="留空自动生成"></div>
    <div class="field"><label>${x.id ? '重置密码（留空不改）' : '初始密码'}</label><input id="dvPwd" value="${x.id ? '' : '123456'}" placeholder="至少 6 位"></div>
    <button class="btn btn-primary" style="width:100%" onclick="saveDriver('${x.id || ''}')">保存</button>`);
};
window.saveDriver = async id => {
  const body = {
    name: $('#dvName').value.trim(), phone: $('#dvPhone').value.trim(),
    vehicle: $('#dvVehicle').value.trim(), driverCode: $('#dvCode').value.trim()
  };
  const pwd = $('#dvPwd').value.trim();
  if (pwd) body.password = pwd;
  try {
    if (id) await api('/api/admin/drivers/' + id, { method: 'PUT', body });
    else await api('/api/admin/drivers', { method: 'POST', body });
    closeModal(); toast('已保存'); renderPage();
  } catch (e) { toast(e.message); }
};
window.toggleDriver = async (id, active) => {
  try { await api('/api/admin/drivers/' + id + '/status', { method: 'POST', body: { active } }); toast(active ? '已启用' : '已停用'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* ---------------- 启动 ---------------- */
(async () => {
  if (!S.token) { $('#loginGate').hidden = false; return; }
  try {
    const d = await api('/api/auth/me');
    if (d.user.role !== 'admin') throw new Error('非管理员');
    S.user = d.user; enterAdmin();
  } catch {
    S.token = ''; localStorage.removeItem('hy_admin_token');
    $('#loginGate').hidden = false;
  }
})();




/* ---------------- 系统管理 ---------------- */
const ACTION_TEXT = {
  'auth.login': '登录后台', 'product.create': '新增商品', 'product.update': '编辑商品', 'product.delete': '删除商品',
  'product.status': '上下架', 'product.batch': '批量改商品', 'product.import': '导入商品',
  'order.ship': '订单发货', 'order.batchShip': '批量发货', 'order.settle': '登记回款', 'funds.adjust': '调整货款金',
  'customer.tier': '调整客户等级', 'settings.update': '改店铺设置', 'account.create': '新增子账号',
  'account.update': '修改子账号', 'account.delete': '删除子账号'
};
const MENU_TEXT = {
  dashboard: '数据看板', products: '商品管理', orders: '订单管理', dispatch: '配送调度', inventory: '库存管理',
  marketing: '营销中心', members: '会员管理', sales: '业务员管理', settings: '店铺设置', system: '系统管理'
};
const SYSTEM_TABS = [['logs', '操作日志'], ['accounts', '子账号'], ['monitor', '运行监控']];
async function renderSystem(page) {
  const tab = S.tab.system || 'logs';
  if (tab === 'accounts') return renderAccounts(page);
  if (tab === 'monitor') return renderMonitor(page);
  const qs = new URLSearchParams();
  if (S.cache.logAction) qs.set('action', S.cache.logAction);
  if (S.cache.logKeyword) qs.set('keyword', S.cache.logKeyword);
  if (S.cache.logFrom) qs.set('from', S.cache.logFrom);
  if (S.cache.logTo) qs.set('to', S.cache.logTo);
  qs.set('limit', '200');
  qs.set('page', String(S.cache.logPage || 1));
  const d = await api('/api/admin/logs?' + qs.toString());
  const actions = ['', 'product', 'product.batch', 'product.import', 'order', 'funds', 'customer', 'settings', 'account', 'auth'];
  page.innerHTML = setTabs('system', SYSTEM_TABS, 'logs') + `
    <div class="toolbar">
      <input id="logKeyword" placeholder="搜索操作内容 / 操作人" value="${esc(S.cache.logKeyword || '')}">
      <select id="logAction">
        <option value="">全部动作</option>
        ${actions.filter(Boolean).map(a => `<option value="${a}" ${S.cache.logAction === a ? 'selected' : ''}>${a === 'auth' ? '登录' : a === 'order' ? '订单' : a === 'product' ? '商品' : a === 'funds' ? '货款金' : a === 'customer' ? '客户' : a === 'settings' ? '设置' : a === 'account' ? '子账号' : a}</option>`).join('')}
      </select>
      <input type="date" id="logFrom" value="${esc(S.cache.logFrom || '')}"><span class="muted sep">至</span><input type="date" id="logTo" value="${esc(S.cache.logTo || '')}">
      <button class="btn btn-sm btn-ghost" onclick="searchLogs()">查询</button>
      <span class="grow"></span><span class="muted" style="font-size:12.5px">共 ${d.total} 条 · 第 ${d.page || 1}/${d.pages || 1} 页</span>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th style="width:160px">时间</th><th style="width:110px">操作人</th><th style="width:110px">动作</th><th>内容</th></tr></thead>
      <tbody>${d.list.map(x => `<tr>
        <td class="muted">${new Date(x.time).toLocaleString('zh-CN', { hour12: false })}</td>
        <td>${esc(x.userName || '系统')}</td>
        <td><span class="badge b-blue">${esc(ACTION_TEXT[x.action] || x.action)}</span></td>
        <td>${esc(x.detail || '')}</td></tr>`).join('') || '<tr><td colspan="4"><div class="empty">暂无操作日志</div></td></tr>'}</tbody></table>
    </div>
    <div class="toolbar" style="margin-top:12px;justify-content:center;gap:10px">
      <button class="btn btn-sm btn-ghost" style="width:auto" onclick="logGoPage(${(d.page || 1) - 1})" ${(d.page || 1) <= 1 ? 'disabled' : ''}>上一页</button>
      <span class="muted" style="font-size:12.5px">第 ${d.page || 1} / ${d.pages || 1} 页</span>
      <button class="btn btn-sm btn-ghost" style="width:auto" onclick="logGoPage(${(d.page || 1) + 1})" ${(d.page || 1) >= (d.pages || 1) ? 'disabled' : ''}>下一页</button>
    </div>`;
  window.searchLogs = () => {
    S.cache.logKeyword = $('#logKeyword').value.trim();
    S.cache.logAction = $('#logAction').value;
    S.cache.logFrom = $('#logFrom').value;
    S.cache.logTo = $('#logTo').value;
    S.cache.logPage = 1;
    renderPage();
  };
  window.logGoPage = n => {
    if (n < 1) return;
    S.cache.logPage = n;
    renderPage();
  };
  page.querySelector('#logKeyword').onkeydown = e => { if (e.key === 'Enter') searchLogs(); };
  page.querySelector('#logAction').onchange = () => searchLogs();
}
async function renderAccounts(page) {
  const d = await api('/api/admin/accounts');
  S.cache.accounts = d.list;
  const me = S.user || {};
  page.innerHTML = setTabs('system', SYSTEM_TABS, 'accounts') + `
    <div class="toolbar">
      <span class="muted" style="font-size:12.5px">超级管理员拥有全部权限；子账号只看到被授权的菜单，后端接口同步校验。</span>
      <span class="grow"></span>
      <button class="btn btn-sm btn-primary" onclick="openAccount()">＋ 新增子账号</button>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>账号</th><th>手机号</th><th>权限范围</th><th>状态</th><th>创建时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(a => `<tr>
        <td><b>${esc(a.name)}</b>${a.id === me.id ? ' <span class="badge b-gold">当前登录</span>' : ''}${a.primary ? ' <span class="badge b-green">超管</span>' : ''}</td>
        <td>${a.phone}</td>
        <td>${a.perms ? a.perms.map(k => `<span class="badge b-gray" style="margin-right:4px">${esc(MENU_TEXT[k] || k)}</span>`).join('') : '<span class="badge b-green">全部菜单</span>'}</td>
        <td><span class="badge ${a.active ? 'b-green' : 'b-red'}">${a.active ? '启用' : '停用'}</span></td>
        <td class="muted">${new Date(a.createdAt).toLocaleDateString('zh-CN')}</td>
        <td style="text-align:right">
          <button class="btn btn-sm btn-ghost" onclick="openAccount('${a.id}')">编辑</button>
          ${a.id === me.id || a.id === 'u1' ? '' : `<button class="btn btn-sm btn-ghost" onclick="toggleAccount('${a.id}', ${a.active})">${a.active ? '停用' : '启用'}</button><button class="btn btn-sm btn-danger" onclick="delAccount('${a.id}')">删除</button>`}
        </td></tr>`).join('')}</tbody></table>
    </div>`;
}
window.openAccount = id => {
  const a = id ? (S.cache.accounts || []).find(x => x.id === id) : { name: '', phone: '', perms: null };
  const primary = !id ? false : (a.perms === null);
  openModal(`<h3>${id ? '编辑子账号' : '新增子账号'}</h3>
    <div class="row2">
      <div class="field"><label>账号名称</label><input id="acName" value="${esc(a.name || '')}" placeholder="如 仓库管理员"></div>
      <div class="field"><label>手机号（登录账号）</label><input id="acPhone" value="${esc(a.phone || '')}" ${id ? 'readonly' : ''} placeholder="11 位手机号"></div>
    </div>
    <div class="field"><label>${id ? '重置密码（留空则不修改）' : '登录密码'}</label><input id="acPwd" type="password" placeholder="至少 6 位"></div>
    <div class="field"><label>菜单权限</label>
      <label class="credit-switch"><input type="checkbox" id="acAll" ${primary ? 'checked' : ''} ${a.id === 'u1' ? 'disabled' : ''}> 全部菜单（超级管理员）</label>
      <div id="acPerms" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px">
        ${Object.keys(MENU_TEXT).map(k => `<label class="credit-switch" style="font-weight:400"><input type="checkbox" class="acPerm" value="${k}" ${(!primary && (a.perms || []).includes(k)) ? 'checked' : ''} ${primary ? 'disabled' : ''}> ${MENU_TEXT[k]}</label>`).join('')}
      </div>
    </div>
    <button class="btn btn-primary" style="margin-top:12px" onclick="saveAccount(${id ? `'${id}'` : 'null'})">保存</button>`);
  $('#acAll').onchange = () => {
    const on = $('#acAll').checked;
    document.querySelectorAll('.acPerm').forEach(c => { c.checked = on; c.disabled = on; });
  };
};
window.saveAccount = async id => {
  const perms = $('#acAll').checked ? null : [...document.querySelectorAll('.acPerm')].filter(c => c.checked).map(c => c.value);
  const body = { name: $('#acName').value.trim(), password: $('#acPwd').value || undefined, perms };
  try {
    if (id) await api('/api/admin/accounts/' + id, { method: 'PUT', body });
    else await api('/api/admin/accounts', { method: 'POST', body: { ...body, phone: $('#acPhone').value.trim() } });
    closeModal(); toast('已保存'); renderPage();
  } catch (e) { toast(e.message); }
};
window.toggleAccount = async (id, active) => {
  try { await api('/api/admin/accounts/' + id, { method: 'PUT', body: { active: !active } }); toast('状态已更新'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.delAccount = async id => {
  if (!confirm('删除后该账号将无法登录，确定删除？')) return;
  try { await api('/api/admin/accounts/' + id, { method: 'DELETE' }); toast('已删除'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* ==================================================================
   运营扩展：售后退货 / 电子发票 / 支付对账 / 首营审核 / 库存盘点 /
   拜访与提成 / 毛利月报 / 合规设置
   ================================================================== */
const RET_TEXT = { pending: '待审核', approved: '待收货', done: '已完成', rejected: '已驳回' };
const RET_BADGE = { pending: 'b-gold', approved: 'b-blue', done: 'b-green', rejected: 'b-red' };
const INV_TEXT = { pending: '待开票', issued: '已开票', rejected: '已驳回' };
const QUAL_TEXT = { approved: '已通过', pending: '待审核', rejected: '已驳回' };
const QUAL_BADGE = { approved: 'b-green', pending: 'b-gold', rejected: 'b-red' };
const SCOPE_NAME = { drug: '药品', device: '医疗器械', food: '食品保健', cosmetic: '化妆品' };

async function renderReturns(page) {
  const tab = S.cache.rStatus || 'pending';
  const d = await api('/api/admin/returns?status=' + tab);
  page.innerHTML = setTabs('orders', ORDER_TABS, 'returns') + `
    <div class="stat-strip">
      <span>待审核 <b class="warn">${d.stat.pending}</b> 笔</span>
      <span>已通过待收货 <b>${d.stat.approved}</b> 笔</span>
      <span>累计退货金额 <b>${money(d.stat.amount)}</b></span>
    </div>
    <div class="toolbar">
      <div class="seg">
        ${['pending', 'approved', 'done', 'rejected', 'all'].map(k => `<button class="${tab === k ? 'on' : ''}" onclick="retTab('${k}')">${k === 'all' ? '全部' : RET_TEXT[k]}</button>`).join('')}
      </div>
      <span class="grow"></span>
      <span class="muted" style="font-size:12.5px">退货规则：签收后 ${(S.settings && S.settings.compliance ? S.settings.compliance.returnDays : 7)} 天内可申请</span>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>售后单</th><th>类型</th><th>原订单</th><th>客户</th><th>商品</th><th>金额</th><th>原因</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(r => `<tr>
        <td><b>${r.no}</b><br><small class="muted">${new Date(r.createdAt).toLocaleString('zh-CN', { hour12: false })}</small></td>
        <td><span class="badge ${r.kind === 'exchange' ? 'b-gold' : 'b-blue'}">${r.kind === 'exchange' ? '换货' : '退货'}</span></td>
        <td>${r.orderNo}</td>
        <td>${esc(r.company || r.userName)}</td>
        <td><small class="muted">${r.items.map(i => esc(i.name) + ' ×' + i.qty).join('<br>')}</small></td>
        <td class="price">${r.kind === 'exchange' ? '<small class="muted">补发</small>' : money(r.amount)}</td>
        <td><small>${esc(r.reason)}</small></td>
        <td><span class="badge ${RET_BADGE[r.status]}">${RET_TEXT[r.status]}</span>${r.refundStatus === 'offline' ? '<br><small class="muted">线下退款</small>' : ''}${r.exchangeOrderNo ? `<br><small class="muted">补发单 ${esc(r.exchangeOrderNo)}</small>` : ''}</td>
        <td style="text-align:right">
          ${r.status === 'pending' ? `<button class="btn btn-sm btn-primary" onclick="retApprove('${r.id}')">通过</button><button class="btn btn-sm btn-ghost" onclick="retReject('${r.id}')">驳回</button>` : ''}
          ${r.status === 'approved' ? `<button class="btn btn-sm btn-primary" onclick="retReceive('${r.id}', '${r.kind || 'refund'}')">${r.kind === 'exchange' ? '收货入库并补发' : '收货入库并退款'}</button>` : ''}
          ${r.status === 'done' ? `<small class="muted">${esc(r.note || '')}</small>` : ''}
        </td></tr>`).join('') || '<tr><td colspan="9"><div class="empty">暂无售后单</div></td></tr>'}</tbody></table>
    </div>`;
}
window.retTab = k => { S.cache.rStatus = k; renderPage(); };
window.retApprove = async id => {
  if (!confirm('确认通过该退货申请？')) return;
  try { await api('/api/admin/returns/' + id + '/approve', { method: 'POST', body: { note: '审核通过，请寄回商品' } }); toast('已通过'); renderPage(); } catch (e) { toast(e.message); }
};
window.retReject = async id => {
  const note = prompt('驳回原因', '不符合退货条件');
  if (note === null) return;
  try { await api('/api/admin/returns/' + id + '/reject', { method: 'POST', body: { note } }); toast('已驳回'); renderPage(); } catch (e) { toast(e.message); }
};
window.retReceive = async (id, kind) => {
  if (!confirm(kind === 'exchange' ? '确认已收到退回商品？将入库并自动生成补发单' : '确认已收到退货？将恢复批次库存并退款')) return;
  try {
    const d = await api('/api/admin/returns/' + id + '/receive', { method: 'POST', body: {} });
    if (d.exchange) toast('已入库，补发单 ' + d.exchange.orderNo + ' 已生成');
    else toast(d.refund && d.refund.status === 'offline' ? '已入库，线下退款待财务处理' : '已入库并原路退款');
    renderPage();
  } catch (e) { toast(e.message); }
};
window.confirmReceipt = async id => {
  if (!confirm('核销后会把该客户当月未结月结订单全部登记为已回款，确认？')) return;
  try {
    const r = await api('/api/admin/statement-receipts/' + id + '/confirm', { method: 'POST', body: {} });
    toast(`已核销 ${r.settledCount} 笔，登记回款 ${money(r.settledAmount)}`);
    renderPage();
  } catch (e) { toast(e.message); }
};
window.rejectReceipt = async id => {
  const note = prompt('驳回原因', '金额与账户流水不符');
  if (note === null) return;
  try { await api('/api/admin/statement-receipts/' + id + '/reject', { method: 'POST', body: { note } }); toast('已驳回'); renderPage(); } catch (e) { toast(e.message); }
};

async function renderInvoices(page) {
  const tab = S.cache.iStatus || 'pending';
  const d = await api('/api/admin/invoices?status=' + tab);
  page.innerHTML = setTabs('orders', ORDER_TABS, 'invoices') + `
    <div class="stat-strip">
      <span>待开票 <b class="warn">${d.stat.pending}</b> 张</span>
      <span>已开票 <b>${d.stat.issued}</b> 张</span>
      <span>待开金额 <b>${money(d.stat.amount)}</b></span>
    </div>
    <div class="toolbar">
      <div class="seg">${['pending', 'issued', 'all'].map(k => `<button class="${tab === k ? 'on' : ''}" onclick="invTab('${k}')">${k === 'all' ? '全部' : INV_TEXT[k]}</button>`).join('')}</div>
      <span class="grow"></span>
      <button class="btn btn-sm btn-ghost" onclick="exportInvoices()">导出开票清单</button>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>申请时间</th><th>抬头</th><th>税号</th><th>订单</th><th>金额</th><th>类型</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(i => `<tr>
        <td><small class="muted">${new Date(i.createdAt).toLocaleString('zh-CN', { hour12: false })}</small></td>
        <td><b>${esc(i.title)}</b><br><small class="muted">${esc(i.userName)}</small></td>
        <td><small>${esc(i.taxNo)}</small></td>
        <td><small class="muted">${i.orderNos.join('<br>')}</small></td>
        <td class="price">${money(i.amount)}</td>
        <td>${i.type === 'special' ? '专票' : '普票'}</td>
        <td><span class="badge ${i.status === 'issued' ? 'b-green' : 'b-gold'}">${INV_TEXT[i.status]}</span>${i.invoiceNo ? `<br><small class="muted">${esc(i.invoiceNo)}</small>` : ''}</td>
        <td style="text-align:right">${i.status === 'pending' ? `<button class="btn btn-sm btn-primary" onclick="invIssue('${i.id}')">登记开票</button>` : '<small class="muted">已完成</small>'}</td>
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">暂无开票申请</div></td></tr>'}</tbody></table>
    </div>`;
}
window.invTab = k => { S.cache.iStatus = k; renderPage(); };
window.invIssue = async id => {
  const no = prompt('填写发票号码');
  if (!no) return;
  try { await api('/api/admin/invoices/' + id + '/issue', { method: 'POST', body: { invoiceNo: no } }); toast('已登记开票'); renderPage(); } catch (e) { toast(e.message); }
};
window.exportInvoices = () => {
  const tab = S.cache.iStatus || 'pending';
  api('/api/admin/invoices?status=' + tab).then(d => {
    const head = ['申请时间', '抬头', '税号', '订单号', '金额', '类型', '状态', '发票号'];
    const lines = [head.join(',')].concat(d.list.map(i => [new Date(i.createdAt).toLocaleString('zh-CN', { hour12: false }), i.title, i.taxNo, i.orderNos.join(' '), i.amount, i.type === 'special' ? '专票' : '普票', INV_TEXT[i.status], i.invoiceNo].map(x => `"${String(x == null ? '' : x).replace(/"/g, '""')}"`).join(',')));
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = '开票清单.csv'; a.click();
  });
};

async function renderReconcile(page) {
  const d = await api('/api/admin/reconcile');
  page.innerHTML = setTabs('orders', ORDER_TABS, 'reconcile') + `
    <div class="panel">
      <div class="panel-head" style="margin-bottom:10px"><h3>导入支付账单</h3><span class="sub">把微信/支付宝后台导出的对账单直接粘贴进来，自动按商城单号匹配</span></div>
      <div class="toolbar">
        <select id="rcChannel"><option value="wechat">微信支付</option><option value="alipay">支付宝</option></select>
        <button class="btn btn-sm btn-primary" onclick="rcImport()">开始对账</button>
        <span class="muted" style="font-size:12.5px">账单里需包含 HY 开头的商城单号与金额</span>
      </div>
      <textarea id="rcText" rows="8" style="width:100%;border:1px solid #e6eae7;border-radius:8px;padding:10px;font-family:Consolas,monospace;font-size:12.5px" placeholder="交易时间,商户订单号,订单金额&#10;2026-12-05 10:00:00,HY2026120500012,108.80"></textarea>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:16px 22px"><h3 style="font-size:15px">对账记录</h3></div>
      <table><thead><tr><th>时间</th><th>渠道</th><th>账单笔数</th><th>一致</th><th>金额不符</th><th>商城无此单</th><th>商城未收款</th><th>操作</th></tr></thead>
      <tbody>${d.list.map(r => `<tr>
        <td class="muted">${new Date(r.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
        <td>${r.channel === 'alipay' ? '支付宝' : '微信支付'}</td>
        <td>${r.total}</td>
        <td><span class="badge b-green">${r.matched}</span></td>
        <td>${r.amountDiff ? `<span class="badge b-red">${r.amountDiff}</span>` : 0}</td>
        <td>${r.missingInMall || 0}</td>
        <td>${r.unpaidInBill || 0}</td>
        <td><button class="btn btn-sm btn-ghost" onclick='rcDetail(${JSON.stringify(JSON.stringify(r.detail || []))})'>明细</button></td>
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">还没有对账记录</div></td></tr>'}</tbody></table>
    </div>`;
}
window.rcImport = async () => {
  const text = $('#rcText').value.trim();
  if (!text) return toast('请先粘贴账单内容');
  try {
    const d = await api('/api/admin/reconcile/import', { method: 'POST', body: { channel: $('#rcChannel').value, text } });
    const s = d.summary;
    toast(`对账完成：${s.total} 行，一致 ${s.matched} 行，异常 ${s.total - s.matched} 行`);
    renderPage();
  } catch (e) { toast(e.message); }
};
window.rcDetail = json => {
  const rows = typeof json === 'string' ? JSON.parse(json) : json;
  if (!rows.length) return toast('没有差异明细');
  const box = document.createElement('div');
  box.className = 'modal-mask';
  box.innerHTML = `<div class="modal" style="max-width:720px"><div class="modal-head"><h3>对账差异明细</h3><button class="modal-x" onclick="this.closest('.modal-mask').remove()">×</button></div>
    <table><thead><tr><th>商城单号</th><th>结果</th><th>账单金额</th><th>商城金额</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${r.orderNo}</td><td>${esc(r.result)}</td><td>${r.bill == null ? '-' : money(r.bill)}</td><td>${r.mall == null ? '-' : money(r.mall)}</td></tr>`).join('')}</tbody></table></div>`;
  document.body.appendChild(box);
};

/* ---------------- 补货提醒：按客户历史购买间隔推算 ---------------- */
async function renderReplenish(page) {
  const horizon = Number(S.cache.repHorizon || 7);
  const d = await api('/api/admin/replenish?horizon=' + horizon);
  const list = d.list || [];
  const totalItems = list.reduce((s, x) => s + x.count, 0);
  const totalAmount = list.reduce((s, x) => s + x.amount, 0);
  page.innerHTML = setTabs('members', MEMBER_TABS, 'replenish') + `
    <div class="stat-strip">
      <span>未来 ${horizon} 天该补货客户 <b class="warn">${d.count}</b></span>
      <span>涉及品种 <b>${totalItems}</b></span>
      <span>预计回补金额 <b class="good">${money(totalAmount)}</b></span>
      <span class="muted" style="font-size:12px">口径：同一品种买过 ≥2 次，按平均间隔推算下次补货日，提前期 ${horizon} 天</span>
    </div>
    <div class="toolbar">
      <select id="repHorizon">
        ${[3, 7, 14, 30].map(h => `<option value="${h}"${h === horizon ? ' selected' : ''}>提前 ${h} 天</option>`).join('')}
      </select>
      <button class="btn btn-sm btn-ghost" onclick="S.cache.repHorizon=Number($('#repHorizon').value);renderPage()">刷新</button>
      <span class="grow"></span>
      <button class="btn btn-sm btn-ghost" onclick="exportReplenish()">导出 CSV</button>
    </div>
    ${list.length ? `<div class="panel" style="padding:18px 20px">
      ${list.map(x => `<div style="padding:14px 0;border-bottom:1px solid #f1f4f2">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
          <b style="font-size:14px">${esc(x.name)}</b>
          <span class="muted" style="font-size:12.5px">${esc(x.phone)}${x.salesName ? ' · 业务员 ' + esc(x.salesName) : ' · 未分配业务员'}</span>
          <span class="badge b-gold">${x.count} 个品种</span>
          <span class="muted" style="font-size:12.5px">预计 ${money(x.amount)}</span>
          <span style="flex:1"></span>
          <button class="btn btn-sm btn-ghost" onclick="copyPhone('${esc(x.phone)}')">复制手机号</button>
          <button class="btn btn-sm btn-ghost" onclick="openPlan('${x.userId}','')">月度用量</button>
        </div>
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
          ${x.items.map(i => `<span class="tag" title="${esc(i.spec)} · ${i.daysLeft <= 0 ? '已到补货日' : i.daysLeft + ' 天后'}">${esc(i.name)} ${i.qty}件 · ${i.daysLeft <= 0 ? '已到期' : i.daysLeft + '天'}</span>`).join('')}
        </div>
      </div>`).join('')}
    </div>` : '<div class="empty card">未来这段时间没有需要补货的客户。数据需要客户同一品种买过至少 2 次才能算出周期。</div>'}`;
}
window.copyPhone = phone => {
  if (!phone) return;
  navigator.clipboard.writeText(phone).then(() => toast('已复制 ' + phone)).catch(() => toast(phone));
};

/* ---------------- 客户月度固定用量：到点自动进补货提醒 ---------------- */
function planTable(list) {
  if (!list.length) return '<div class="empty" style="padding:16px 0">还没有设置月度用量。可点「按历史自动生成」，或搜商品逐个添加。</div>';
  return `<table><thead><tr><th>品种</th><th>规格</th><th>每月用量</th><th>提醒日</th><th>下次提醒</th><th>状态</th><th></th></tr></thead>
  <tbody>${list.map(x => `<tr>
    <td><b>${esc(x.name)}</b>${x.note ? `<br><small class="muted">${esc(x.note)}</small>` : ''}</td>
    <td class="muted">${esc(x.spec)}</td>
    <td><b>${x.qty}</b> 件</td>
    <td>每月 ${x.day} 号</td>
    <td>${x.dueAt}${x.daysLeft <= 0 ? ' <span class="badge b-gold">已到</span>' : ` <small class="muted">${x.daysLeft}天后</small>`}</td>
    <td>${x.available ? '<span class="badge b-green">可下单</span>' : '<span class="badge b-gray">缺货/下架</span>'}</td>
    <td><button class="btn btn-sm btn-ghost" onclick="planDel('${x.id}')">删除</button></td>
  </tr>`).join('')}</tbody></table>`;
}
window.openPlan = async (uid, name) => {
  const d = await api('/api/admin/customers/' + uid + '/monthly-plan');
  window.PLAN = { uid: uid, name: d.user.name || name, list: d.list || [] };
  drawPlan();
};
function drawPlan() {
  const c = window.PLAN;
  openModal(`
    <h3 style="margin-bottom:6px">月度固定用量 · ${esc(c.name)}</h3>
    <p class="muted" style="font-size:12.5px;margin-bottom:12px">给固定品种设好每月用量和提醒日，到点自动出现在客户的「常购复购」和业务员的「该补货了」里，不必等历史单量攒够 2 次。</p>
    <div id="plBody">${planTable(c.list)}</div>
    <div class="toolbar" style="margin-top:14px;flex-wrap:wrap">
      <input id="plKw" placeholder="搜商品名，如 氯化钠" style="flex:1;min-width:180px">
      <button class="btn btn-sm btn-ghost" onclick="planSearch()">搜商品</button>
      <button class="btn btn-sm btn-ghost" onclick="planImport()">按历史自动生成</button>
    </div>
    <div id="plPick" style="margin-top:10px"></div>
  `);
}
window.planSearch = async () => {
  const kw = ($('#plKw').value || '').trim();
  if (!kw) return toast('先输入商品名关键词');
  const d = await api('/api/admin/products?keyword=' + encodeURIComponent(kw) + '&status=on');
  const list = (d.list || []).slice(0, 8);
  window.PLAN.search = list;
  $('#plPick').innerHTML = list.length ? `<div class="panel" style="padding:10px 12px"><b style="font-size:13px">选择品种</b>
    ${list.map((p, i) => `<div style="padding:8px 0;border-bottom:1px dashed #eef0ee;display:flex;align-items:center;gap:10px">
      <span style="flex:1">${esc(p.name)}<br><small class="muted">${esc((p.specs || []).map(s => s.name).join(' / ').slice(0, 60))}</small></span>
      <button class="btn btn-sm btn-primary" onclick="planPick(${i})">选择</button>
    </div>`).join('')}</div>` : '<div class="empty">没搜到在售商品</div>';
};
window.planPick = i => {
  const p = (window.PLAN.search || [])[i];
  if (!p) return;
  window.PLAN.pick = p;
  $('#plPick').innerHTML = `<div class="panel" style="padding:14px 16px">
    <b>${esc(p.name)}</b>
    <div class="field" style="margin-top:10px"><label>规格</label>
      <select id="plSpec">${(p.specs || []).map(s => `<option value="${esc(s.name)}">${esc(s.name)} · ¥${s.price} · 库存 ${s.stock}</option>`).join('')}</select></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">
      <div class="field" style="flex:1;min-width:120px"><label>每月用量（件）</label><input id="plQty" type="number" min="1" value="10"></div>
      <div class="field" style="flex:1;min-width:120px"><label>每月几号提醒（1-28）</label><input id="plDay" type="number" min="1" max="28" value="25"></div>
    </div>
    <div class="field" style="margin-top:10px"><label>备注（选填）</label><input id="plNote" placeholder="如：诊所输液固定用量"></div>
    <div style="margin-top:12px;display:flex;gap:8px"><button class="btn btn-primary btn-sm" onclick="planSave()">保存</button>
      <button class="btn btn-sm btn-ghost" onclick="$('#plPick').innerHTML=''">取消</button></div>
  </div>`;
};
window.planSave = async () => {
  const c = window.PLAN;
  const body = {
    productId: c.pick.id, spec: $('#plSpec').value,
    qty: Number($('#plQty').value), day: Number($('#plDay').value), note: $('#plNote').value
  };
  try {
    const d = await api('/api/admin/customers/' + c.uid + '/monthly-plan', { method: 'POST', body });
    c.list = d.list; drawPlan(); toast('已保存月度用量');
  } catch (e) { toast(e.message); }
};
window.planDel = async (id) => {
  const c = window.PLAN;
  if (!confirm('删除这条月度用量？')) return;
  try {
    const d = await api('/api/admin/customers/' + c.uid + '/monthly-plan/' + id, { method: 'DELETE' });
    c.list = d.list; drawPlan(); toast('已删除');
  } catch (e) { toast(e.message); }
};
window.planImport = async () => {
  const c = window.PLAN;
  try {
    const d = await api('/api/admin/customers/' + c.uid + '/monthly-plan/import', { method: 'POST' });
    c.list = d.list; drawPlan();
    toast(d.added ? '已按历史生成 ' + d.added + ' 项，可按需调整用量与提醒日' : '历史品种都已设置过');
  } catch (e) { toast(e.message); }
};
window.exportReplenish = async () => {
  try {
    const horizon = Number(S.cache.repHorizon || 7);
    const d = await api('/api/admin/replenish?horizon=' + horizon);
    const rows = [['客户', '手机', '业务员', '品种数', '预计金额', '品种明细']];
    d.list.forEach(x => rows.push([x.name, x.phone, x.salesName, x.count, x.amount, x.items.map(i => `${i.name}(${i.spec})×${i.qty}`).join(' / ')]));
    const csv = '\ufeff' + rows.map(r => r.map(v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `补货提醒_${horizon}天.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  } catch (e) { toast(e.message); }
};

async function renderQuals(page) {
  const tab = S.cache.qStatus || 'pending';
  const d = await api('/api/admin/qualifications?status=' + tab);
  const ex = await api('/api/admin/qualifications/expiry').catch(() => ({ list: [], blockExpired: false }));
  const exList = ex.list || [];
  const expiredCount = exList.filter(x => x.expired.length).length;
  const expiryBoard = exList.length ? `<div class="panel" style="margin-bottom:14px;${expiredCount ? 'border-color:#f3c7c7;background:#fffafa' : 'border-color:#f0d9a8;background:#fffdf6'}">
      <div class="panel-head" style="margin-bottom:8px"><h3 style="font-size:15px">证照到期看板</h3><span class="sub">已过期 ${expiredCount} 家 · 临期 ${exList.filter(x => x.expiring.length).length} 家 · ${ex.blockExpired ? '过期后禁止下单' : '过期不拦截'}</span></div>
      ${exList.map(u => `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 0;border-top:1px dashed var(--line)">
        <b style="min-width:150px">${esc(u.company || u.name)}</b>
        <span class="muted" style="font-size:12.5px;flex:1">${esc(u.name)} · ${esc(u.phone)}${u.salesName ? ' · ' + esc(u.salesName) : ''}</span>
        ${u.expired.map(x => `<span class="badge b-red">${esc(x.name)} 已过期 ${-x.days} 天</span>`).join('')}
        ${u.expiring.map(x => `<span class="badge b-gold">${esc(x.name)} 剩 ${x.days} 天</span>`).join('')}
        ${u.blocked ? '<span class="badge b-red">下单已拦截</span>' : ''}
      </div>`).join('')}
      <div style="margin-top:10px"><button class="btn btn-sm btn-ghost" onclick="remindQuals()">立即生成到期提醒</button></div>
    </div>` : '';
  page.innerHTML = setTabs('members', MEMBER_TABS, 'quals') + `
    <div class="stat-strip">
      <span>待审核 <b class="warn">${d.pending}</b> 家</span>
      <span>当前筛选 <b>${d.list.length}</b> 家</span>
      <span>资质将到期 <b>${d.list.filter(x => x.expiring).length}</b> 家</span>
    </div>
    ${expiryBoard}
    <div class="toolbar">
      <div class="seg">${['pending', 'approved', 'rejected', 'all'].map(k => `<button class="${tab === k ? 'on' : ''}" onclick="qTab('${k}')">${k === 'all' ? '全部' : QUAL_TEXT[k]}</button>`).join('')}</div>
      <span class="grow"></span><span class="muted" style="font-size:12.5px">通过后自动开通对应经营范围</span>
    </div>
    ${d.list.map(u => `<div class="panel" style="margin-bottom:12px">
      <div class="panel-head" style="margin-bottom:8px">
        <h3 style="font-size:15px">${esc(u.company || u.name)} <span class="badge ${QUAL_BADGE[u.status]}">${QUAL_TEXT[u.status]}</span></h3>
        <span class="sub">${esc(u.name)} · ${esc(u.phone)}${u.expiring ? ' · <span style="color:#c05b4d">有证照将到期</span>' : ''}</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        ${(u.docs || []).map(doc => `<span class="badge ${doc.status === 'approved' ? 'b-green' : doc.status === 'rejected' ? 'b-red' : 'b-gold'}">${esc(doc.name)}${doc.expireDate ? ' 至 ' + doc.expireDate : ''}</span>`).join('') || '<span class="muted" style="font-size:12.5px">尚未提交任何证照</span>'}
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <span class="muted" style="font-size:12.5px">经营范围</span>
        ${Object.keys(SCOPE_NAME).map(s => `<label style="font-size:12.5px"><input type="checkbox" class="qs-${u.id}" value="${s}" ${(u.scopes || []).includes(s) ? 'checked' : ''}> ${SCOPE_NAME[s]}</label>`).join('')}
        <span class="grow"></span>
        <button class="btn btn-sm btn-ghost" onclick="saveScopes('${u.id}')">保存范围</button>
        <button class="btn btn-sm btn-primary" onclick="qualAudit('${u.id}', true)">通过</button>
        <button class="btn btn-sm btn-ghost" onclick="qualAudit('${u.id}', false)">驳回</button>
      </div>
      ${u.note ? `<div class="muted" style="font-size:12.5px;margin-top:6px">备注：${esc(u.note)}</div>` : ''}
    </div>`).join('') || '<div class="empty">没有符合条件的客户</div>'}`;
}
window.qTab = k => { S.cache.qStatus = k; renderPage(); };
window.remindQuals = async () => {
  try { const r = await api('/api/admin/qualifications/remind', { method: 'POST', body: {} }); toast(`已生成 ${r.created} 条到期提醒`); }
  catch (e) { toast(e.message); }
};
window.qualAudit = async (id, pass) => {
  if (!confirm(pass ? '确认该客户首营资料审核通过？' : '确认驳回？')) return;
  try {
    await api('/api/admin/qualifications/' + id + '/audit', { method: 'POST', body: { pass, note: pass ? '' : '资料不齐或已过期，请重新提交' } });
    toast(pass ? '已通过，可正常下单' : '已驳回');
    renderPage();
  } catch (e) { toast(e.message); }
};
window.saveScopes = async id => {
  const scopes = Array.from(document.querySelectorAll('.qs-' + id)).filter(x => x.checked).map(x => x.value);
  try { await api('/api/admin/qualifications/' + id + '/scopes', { method: 'PUT', body: { scopes } }); toast('经营范围已保存'); } catch (e) { toast(e.message); }
};

async function renderStocktake(body) {
  const d = await api('/api/admin/stocktakes');
  const open = S.cache.stOpen ? d.list.find(x => x.id === S.cache.stOpen) : null;
  body.innerHTML = `
    <div class="toolbar">
      <button class="btn btn-sm btn-primary" onclick="stCreate()">新建盘点单</button>
      <span class="grow"></span>
      <span class="muted" style="font-size:12.5px">盘点提交后按实际数量调整库存，盘亏自动记报损</span>
    </div>
    ${open ? `<div class="panel" style="padding:0;overflow:hidden;margin-bottom:14px">
      <div style="padding:16px 22px" class="panel-head"><h3>${open.no} 盘点录入</h3><span class="sub">${open.items.length} 个批次 · ${open.status === 'draft' ? '草稿' : '已提交'}</span></div>
      <table><thead><tr><th>商品</th><th>批号</th><th>效期</th><th>账面</th><th>实盘</th><th>差异</th></tr></thead>
      <tbody>${open.items.map(it => `<tr>
        <td>${esc(it.productName)}<br><small class="muted">${esc(it.spec)}</small></td>
        <td>${esc(it.batchNo)}</td>
        <td class="muted">${it.expireDate || '-'}</td>
        <td>${it.systemQty}</td>
        <td>${open.status === 'draft' ? `<input class="st-in" data-key="${it.key}" type="number" value="${it.actualQty}" style="width:88px;height:30px;border:1px solid #e6eae7;border-radius:6px;padding:0 6px">` : it.actualQty}</td>
        <td>${it.diff ? `<span class="badge ${it.diff > 0 ? 'b-blue' : 'b-red'}">${it.diff > 0 ? '+' : ''}${it.diff}</span>` : '-'}</td>
      </tr>`).join('')}</tbody></table>
      ${open.status === 'draft' ? `<div style="padding:14px 22px;display:flex;gap:8px"><button class="btn btn-sm btn-ghost" onclick="stSave('${open.id}')">保存录入</button><button class="btn btn-sm btn-primary" onclick="stSubmit('${open.id}')">提交盘点</button></div>` : ''}
    </div>` : ''}
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>盘点单</th><th>状态</th><th>批次数</th><th>盘盈</th><th>盘亏</th><th>操作人</th><th>时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(s => `<tr>
        <td><b>${s.no}</b></td>
        <td><span class="badge ${s.status === 'done' ? 'b-green' : 'b-gold'}">${s.status === 'done' ? '已完成' : '草稿'}</span></td>
        <td>${s.items.length}</td>
        <td>${(s.summary && s.summary.plus) || 0}</td>
        <td>${(s.summary && s.summary.minus) || 0}</td>
        <td>${esc(s.operator || '')}</td>
        <td class="muted">${new Date(s.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="stOpen('${s.id}')">查看</button></td>
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">还没有盘点单</div></td></tr>'}</tbody></table>
    </div>`;
}
window.stCreate = async () => {
  try { const d = await api('/api/admin/stocktakes', { method: 'POST', body: {} }); S.cache.stOpen = d.stocktake.id; toast('已生成盘点单，逐行填实盘数'); renderPage(); } catch (e) { toast(e.message); }
};
window.stOpen = id => { S.cache.stOpen = id; renderPage(); };
window.stSave = async id => {
  const items = Array.from(document.querySelectorAll('.st-in')).map(x => ({ key: x.dataset.key, actualQty: Number(x.value) }));
  try { await api('/api/admin/stocktakes/' + id + '/save', { method: 'POST', body: { items } }); toast('已保存'); renderPage(); } catch (e) { toast(e.message); }
};
window.stSubmit = async id => {
  if (!confirm('提交后按实盘数调整库存，确认？')) return;
  try { const d = await api('/api/admin/stocktakes/' + id + '/submit', { method: 'POST', body: {} }); toast(`盘点完成：盘亏 ${d.stocktake.summary.minus}，盘盈 ${d.stocktake.summary.plus}`); renderPage(); } catch (e) { toast(e.message); }
};

async function renderVisits(body) {
  const d = await api('/api/admin/visits');
  body.innerHTML = `<div class="panel" style="padding:0;overflow:hidden">
    <table><thead><tr><th>时间</th><th>业务员</th><th>客户</th><th>拜访内容</th><th>下次回访</th></tr></thead>
    <tbody>${d.list.map(v => `<tr>
      <td class="muted">${new Date(v.createdAt).toLocaleDateString('zh-CN')}</td>
      <td>${esc(v.salesName)}</td>
      <td>${esc(v.company || v.customerName)}</td>
      <td>${esc(v.content)}</td>
      <td>${esc(v.nextAt || '-')}</td>
    </tr>`).join('') || '<tr><td colspan="5"><div class="empty">还没有拜访记录</div></td></tr>'}</tbody></table></div>`;
}

async function renderCommissions(body) {
  const month = S.cache.cMonth || new Date().toISOString().slice(0, 7);
  const [d, t] = await Promise.all([api('/api/admin/commissions?month=' + month), api('/api/admin/targets?month=' + month)]);
  body.innerHTML = `
    <div class="toolbar">
      <input type="month" id="cMonth" value="${month}">
      <button class="btn btn-sm btn-ghost" onclick="cMonthGo()">查询</button>
      <span class="grow"></span>
      <button class="btn btn-sm btn-primary" onclick="cSettle('${month}')">结算本月提成</button>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>业务员</th><th>编码</th><th>本月回款</th><th>目标</th><th>达成率</th><th>提成率</th><th>提成金额</th><th>状态</th></tr></thead>
      <tbody>${d.list.map(x => {
        const tg = t.list.find(y => y.salesId === x.salesId) || {};
        return `<tr>
          <td><b>${esc(x.name)}</b></td>
          <td>${esc(x.salesCode)}</td>
          <td class="price">${money(x.base)}</td>
          <td>${tg.target ? money(tg.target) : '-'}</td>
          <td>${tg.rate == null ? '-' : `<span class="badge ${tg.rate >= 100 ? 'b-green' : tg.rate >= 60 ? 'b-gold' : 'b-red'}">${tg.rate}%</span>`}</td>
          <td>${Math.round(x.rate * 1000) / 10}%</td>
          <td class="price">${money(x.amount)}</td>
          <td>${x.settled ? '<span class="badge b-green">已结算</span>' : '<span class="badge b-gold">待结算</span>'}</td>
        </tr>`; }).join('') || '<tr><td colspan="8"><div class="empty">暂无数据</div></td></tr>'}</tbody></table>
    </div>
    <div class="panel mt16" style="padding:16px 22px">
      <div class="panel-head" style="margin-bottom:10px"><h3 style="font-size:15px">本月目标</h3><span class="sub">按业务员设置，用于达成率</span></div>
      ${t.list.map(x => `<div style="display:flex;gap:10px;align-items:center;margin-bottom:8px">
        <span style="width:110px">${esc(x.name)}</span>
        <input id="tg-${x.salesId}" type="number" value="${x.target || ''}" placeholder="目标金额" style="width:140px;height:32px;border:1px solid #e6eae7;border-radius:7px;padding:0 8px">
        <button class="btn btn-sm btn-ghost" onclick="tSave('${x.salesId}','${month}')">保存</button>
        <small class="muted">已完成 ${money(x.actual)}</small>
      </div>`).join('')}
    </div>`;
}
window.cMonthGo = () => { S.cache.cMonth = $('#cMonth').value; renderPage(); };
window.tSave = async (id, month) => {
  const target = Number($('#tg-' + id).value || 0);
  try { await api('/api/admin/targets/' + id, { method: 'PUT', body: { month, target } }); toast('目标已保存'); } catch (e) { toast(e.message); }
};
window.cSettle = async month => {
  if (!confirm('确认结算 ' + month + ' 的提成？结算后不能重复结算')) return;
  try { const d = await api('/api/admin/commissions/settle', { method: 'POST', body: { month } }); toast(`已结算 ${d.settlement.total} 元`); renderPage(); } catch (e) { toast(e.message); }
};

async function renderProfit(page) {
  const month = S.cache.pMonth || new Date().toISOString().slice(0, 7);
  const d = await api('/api/admin/profit?month=' + month);
  const c = d.current, p = d.previous;
  page.innerHTML = setTabs('dashboard', [['home', '经营驾驶舱'], ['profit', '毛利月报']], 'profit') + `
    <div class="toolbar">
      <input type="month" id="pMonth" value="${month}">
      <button class="btn btn-sm btn-ghost" onclick="pMonthGo()">查询</button>
      <span class="grow"></span>
      <span class="muted" style="font-size:12.5px">成本口径：下单时点快照，无成本按售价 72% 估</span>
    </div>
    <div class="kpi-grid kpi-4">
      <div class="kpi"><div class="label"><i>💰</i>销售额</div><b>${money(c.sales)}</b><small>环比 ${d.delta.sales >= 0 ? '+' : ''}${money(d.delta.sales)}</small></div>
      <div class="kpi"><div class="label"><i>📈</i>毛利</div><b>${money(c.gross)}</b><small>环比 ${d.delta.gross >= 0 ? '+' : ''}${money(d.delta.gross)}</small></div>
      <div class="kpi"><div class="label"><i>🎯</i>毛利率</div><b>${c.grossRate}%</b><small>上月 ${p.grossRate}%</small></div>
      <div class="kpi"><div class="label"><i>🧾</i>订单 / 件数</div><b>${c.orders} / ${c.qty}</b><small>上月 ${p.orders} / ${p.qty}</small></div>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <div style="padding:16px 22px"><h3 style="font-size:15px">品类毛利</h3></div>
      <table><thead><tr><th>品类</th><th>销售额</th><th>成本</th><th>毛利</th><th>毛利率</th><th>件数</th></tr></thead>
      <tbody>${c.byCat.map(x => `<tr><td>${esc(x.name)}</td><td class="price">${money(x.amount)}</td><td>${money(x.cost)}</td><td class="price">${money(x.gross)}</td><td><span class="badge ${x.rate >= 25 ? 'b-green' : x.rate >= 15 ? 'b-gold' : 'b-red'}">${x.rate}%</span></td><td>${x.qty}</td></tr>`).join('') || '<tr><td colspan="6"><div class="empty">本月暂无成交</div></td></tr>'}</tbody></table>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:16px 22px"><h3 style="font-size:15px">毛利贡献 TOP 10</h3></div>
      <table><thead><tr><th>商品</th><th>销售额</th><th>毛利</th><th>毛利率</th><th>件数</th></tr></thead>
      <tbody>${c.top.map(x => `<tr><td>${esc(x.name)}</td><td class="price">${money(x.amount)}</td><td class="price">${money(x.gross)}</td><td>${x.rate}%</td><td>${x.qty}</td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">本月暂无成交</div></td></tr>'}</tbody></table>
    </div>`;
}
window.pMonthGo = () => { S.cache.pMonth = $('#pMonth').value; renderPage(); };

async function renderTransfers(body) {
  const [d, inv] = await Promise.all([api('/api/admin/transfers'), api('/api/admin/inventory')]);
  const batches = [];
  inv.list.forEach(p => (p.specs || []).forEach(s => (s.batches || []).forEach(b => {
    if (b.qty > 0) batches.push({ id: b.id, label: `${p.name} · ${s.name} · 批号 ${b.batchNo} · ${b.warehouse || '主仓'} 余 ${b.qty}` });
  })));
  body.innerHTML = `
    <div class="panel" style="margin-bottom:14px">
      <div class="panel-head" style="margin-bottom:10px"><h3>新建调拨</h3><span class="sub">按批次从当前仓调到目标仓，数量不得超过批次余量</span></div>
      <div class="toolbar">
        <input id="tfFilter" placeholder="输入商品名或批号筛选" style="width:200px" oninput="tfFilterBatches()">
        <select id="tfBatch" style="min-width:340px">${batches.slice(0, 300).map(b => `<option value="${b.id}">${esc(b.label)}</option>`).join('') || '<option value="">暂无可调拨批次</option>'}</select>
        <input id="tfQty" type="number" placeholder="数量" min="1" style="width:100px">
        <input id="tfTo" placeholder="目标仓库，如 冷库/二分仓" style="width:200px">
        <button class="btn btn-sm btn-primary" onclick="tfGo()">确认调拨</button>
        <span class="muted" style="font-size:12px">在库批次 ${batches.length} 个，列表先显示前 300 个，可输入关键词筛选</span>
      </div>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>时间</th><th>商品</th><th>规格</th><th>批号</th><th>数量</th><th>调出</th><th>调入</th><th>操作人</th></tr></thead>
      <tbody>${d.list.map(t => `<tr>
        <td class="muted">${new Date(t.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
        <td>${esc(t.productName)}</td>
        <td>${esc(t.spec)}</td>
        <td>${esc(t.batchNo)}</td>
        <td>${t.qty}</td>
        <td>${esc(t.from)}</td>
        <td><b>${esc(t.to)}</b></td>
        <td>${esc(t.operator || '')}</td>
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">还没有调拨记录</div></td></tr>'}</tbody></table>
    </div>`;
  /* 批次清单挂到 window 供筛选复用（必须在函数内，batches 是局部变量） */
  window.__tfBatches = batches;
}
window.tfFilterBatches = () => {
  const kw = ($('#tfFilter').value || '').trim().toLowerCase();
  const hit = (window.__tfBatches || []).filter(b => !kw || b.label.toLowerCase().includes(kw)).slice(0, 300);
  $('#tfBatch').innerHTML = hit.map(b => `<option value="${b.id}">${esc(b.label)}</option>`).join('') || '<option value="">没有匹配的批次</option>';
};
window.tfGo = async () => {
  const batchId = $('#tfBatch').value, qty = Number($('#tfQty').value), toWarehouse = $('#tfTo').value.trim();
  if (!batchId) return toast('没有可调拨批次');
  if (!qty) return toast('请填写数量');
  if (!toWarehouse) return toast('请填写目标仓库');
  try { await api('/api/admin/transfers', { method: 'POST', body: { batchId, qty, toWarehouse } }); toast('调拨完成'); renderPage(); } catch (e) { toast(e.message); }
};

window.saveCompliance = async () => {
  try {
    await api('/api/admin/settings', { method: 'PUT', body: { settings: { compliance: {
      requireQual: $('#cmpRequire').checked,
      enforceScope: $('#cmpScope').checked,
      returnDays: Number($('#cmpRet').value || 7),
      qualWarnDays: Number($('#cmpWarn').value || 60)
    } } } });
    toast('合规设置已保存');
  } catch (e) { toast(e.message); }
};
window.saveSms = async () => {
  try {
    await api('/api/admin/settings', { method: 'PUT', body: { settings: { sms: {
      enabled: $('#smsOn').checked,
      webhook: $('#smsHook').value.trim(),
      sign: $('#smsSign').value.trim() || '华阳药业',
      provider: $('#smsHook').value.trim() ? 'webhook' : 'mock'
    } } } });
    toast('短信设置已保存');
  } catch (e) { toast(e.message); }
};
window.smsFlush = async () => {
  try {
    const d = await api('/api/admin/sms/outbox');
    const rows = d.list.slice(0, 20);
    const box = document.createElement('div');
    box.className = 'modal-mask';
    box.innerHTML = `<div class="modal" style="max-width:680px">
      <div class="modal-head"><h3>短信发件箱</h3><button class="modal-x" onclick="this.closest('.modal-mask').remove()">×</button></div>
      <div class="stat-strip" style="margin-bottom:10px"><span>共 <b>${d.stat.total}</b> 条</span><span>待发 <b class="warn">${d.stat.queued}</b></span><span>成功 <b class="good">${d.stat.sent}</b></span><span>失败 <b class="warn">${d.stat.failed}</b></span></div>
      <table><thead><tr><th>时间</th><th>手机号</th><th>内容</th><th>状态</th></tr></thead>
      <tbody>${rows.map(s => `<tr><td class="muted">${new Date(s.createdAt).toLocaleString('zh-CN', { hour12: false })}</td><td>${esc(s.phone)}</td><td><small>${esc(s.text)}</small></td><td><span class="badge ${s.status === 'sent' ? 'b-green' : s.status === 'failed' ? 'b-red' : 'b-gold'}">${s.status === 'sent' ? '已发送' : s.status === 'failed' ? '失败' : '待发送'}</span></td></tr>`).join('') || '<tr><td colspan="4"><div class="empty">还没有短信记录</div></td></tr>'}</tbody></table>
      <div style="margin-top:12px;text-align:right"><button class="btn btn-sm btn-primary" onclick="smsRetry()">补发未发送</button></div>
    </div>`;
    document.body.appendChild(box);
  } catch (e) { toast(e.message); }
};
window.smsRetry = async () => {
  try { const d = await api('/api/admin/sms/flush', { method: 'POST' }); toast(`补发完成 ${d.done}/${d.total}`); document.querySelectorAll('.modal-mask').forEach(x => x.remove()); } catch (e) { toast(e.message); }
};

async function renderMonitor(page) {
  const d = await api('/api/admin/monitor');
  const s = d.server, st = d.storage;
  const mb = n => (n / 1048576).toFixed(2) + ' MB';
  page.innerHTML = setTabs('system', [['logs', '操作日志'], ['accounts', '子账号'], ['monitor', '运行监控']], 'monitor') + `
    <div class="kpi-grid kpi-4">
      <div class="kpi"><div class="label"><i>🟢</i>运行时长</div><b>${s.uptimeHours} 小时</b><small>启动于 ${new Date(s.startedAt).toLocaleString('zh-CN', { hour12: false })}</small></div>
      <div class="kpi"><div class="label"><i>📨</i>累计请求</div><b>${s.requests}</b><small>4xx ${s.err4xx} · 5xx ${s.err5xx}</small></div>
      <div class="kpi"><div class="label"><i>🐢</i>慢请求</div><b>${s.slow.length}</b><small>>1500ms 记一次</small></div>
      <div class="kpi"><div class="label"><i>💾</i>数据库</div><b>${mb(st.dbSize)}</b><small>${st.orders} 单 · 快照 ${st.snapshots} 份</small></div>
    </div>
    <div class="panel mt16">
      <div class="panel-head" style="margin-bottom:10px"><h3>存储与待办</h3><span class="sub">原子写入 + 每日快照保留 14 份 + 损坏自动降级恢复</span></div>
      <div class="stat-strip">
        <span>写盘成功 <b class="good">${st.saveCount || 0}</b> 次</span>
        <span>写盘失败 <b class="${st.saveFails ? 'warn' : ''}">${st.saveFails || 0}</b> 次</span>
        <span>连续失败 <b class="${st.saveStreak ? 'warn' : ''}">${st.saveStreak || 0}</b> 次</span>
        <span>最近写盘 <b>${st.lastSaveAt ? new Date(st.lastSaveAt).toLocaleTimeString('zh-CN', { hour12: false }) : '-'}</b></span>
        <span>最近快照 <b>${st.lastSnapshot || '暂无'}</b></span>
        ${st.disk ? `<span>磁盘剩余 <b class="${st.disk.freeMB < 200 ? 'warn' : 'good'}">${st.disk.freeMB} MB</b> / ${st.disk.totalMB} MB</span>` : ''}
        ${st.uploads ? `<span>商品图片 <b>${mb(st.uploads.bytes)}</b> · ${st.uploads.files} 个文件</span>` : ''}
      </div>
      ${st.disk && st.disk.freeMB < 60 ? `<div class="db-warn" style="margin-top:10px">数据盘只剩 ${st.disk.freeMB} MB，快写满了。写满之后新订单、新图片都存不进去，请尽快扩容数据卷或清理商品图片。</div>` : ''}
      ${(() => {
        const at = d.backup && d.backup.lastAt;
        const days = at ? Math.floor((Date.now() - new Date(at).getTime()) / 86400000) : null;
        if (days === null) return '<div class="db-warn" style="margin-top:10px">还没导出过备份。快照和数据库在同一块盘上，盘出问题会一起丢，建议每周点一次「导出备份」存到电脑或网盘。</div>';
        if (days >= 7) return `<div class="db-warn" style="margin-top:10px">上次导出备份是 ${days} 天前，建议今天再导一份存到本地。</div>`;
        return '';
      })()}
      ${st.lastSaveError ? `<div class="db-warn" style="margin-top:10px">最近一次写盘错误：${esc(st.lastSaveError)}</div>` : ''}
      ${(st.bootWarnings || []).length ? `<div class="db-warn" style="margin-top:10px">本次启动告警：${st.bootWarnings.map(esc).join('；')}</div>` : ''}
      <div class="stat-strip" style="margin-top:10px">
        <span>待审首营 <b class="${d.todo.pendingQual ? 'warn' : ''}">${d.todo.pendingQual}</b></span>
        <span>待审退货 <b class="${d.todo.pendingReturn ? 'warn' : ''}">${d.todo.pendingReturn}</b></span>
        <span>待开票 <b class="${d.todo.pendingInvoice ? 'warn' : ''}">${d.todo.pendingInvoice}</b></span>
        <span>资质将到期 <b>${d.todo.expiringQual}</b></span>
        <span>支付模式 <b>${d.pay.mode === 'live' ? '正式' : '模拟'}</b></span>
      </div>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:16px 22px"><h3 style="font-size:15px">最近错误</h3></div>
      <table><thead><tr><th style="width:170px">时间</th><th style="width:160px">来源</th><th>信息</th></tr></thead>
      <tbody>${(d.errors || []).map(e => `<tr><td class="muted">${new Date(e.time).toLocaleString('zh-CN', { hour12: false })}</td><td>${esc(e.scope || '-')}</td><td><small>${esc(e.message)}</small></td></tr>`).join('') || '<tr><td colspan="3"><div class="empty">没有错误记录</div></td></tr>'}</tbody></table>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:16px 22px"><h3 style="font-size:15px">慢请求 TOP 10</h3></div>
      <table><thead><tr><th style="width:170px">时间</th><th>接口</th><th style="width:110px">耗时</th></tr></thead>
      <tbody>${(s.slow || []).map(x => `<tr><td class="muted">${new Date(x.time).toLocaleString('zh-CN', { hour12: false })}</td><td>${esc(x.path)}</td><td><span class="badge b-gold">${x.ms} ms</span></td></tr>`).join('') || '<tr><td colspan="3"><div class="empty">没有慢请求</div></td></tr>'}</tbody></table>
    </div>`;
}

window.grantCoupons = async () => {
  const d = await api('/api/admin/coupons');
  if (!d.list.length) return toast('请先新建优惠券');
  openModal(`<h3>批量发券</h3>
    <div class="field"><label>选择优惠券</label>
      <select id="gcId">${d.list.map(c => `<option value="${c.id}">${esc(c.name)} · 满${c.min}减${c.amount}</option>`).join('')}</select></div>
    <div class="field"><label>发放对象</label>
      <select id="gcTarget" onchange="gcTargetChange()">
        <option value="all">全部客户</option>
        <option value="level">指定等级</option>
        <option value="inactive">沉默客户</option>
        <option value="users">指定客户</option>
      </select></div>
    <div class="field" id="gcLevelBox" style="display:none"><label>客户等级</label>
      <select id="gcLevel"><option value="A">A 级</option><option value="B">B 级</option><option value="C">C 级</option></select></div>
    <div class="field" id="gcDaysBox" style="display:none"><label>超过 N 天未下单</label><input id="gcDays" type="number" value="30"></div>
    <div class="field" id="gcUsersBox" style="display:none"><label>指定客户（可多选）</label><div id="gcUsers" style="max-height:160px;overflow:auto;border:1px solid #eef2ef;border-radius:8px;padding:8px"></div></div>
    <p class="muted" style="font-size:12px">同一客户已持有同款未使用券时不会重复发放；发券会同时推送站内消息。</p>
    <button class="btn btn-primary" onclick="gcSubmit()">确认发放</button>`);
  const users = (await api('/api/admin/users')).list.filter(u => u.role === 'user');
  const box = document.getElementById('gcUsers');
  if (box) box.innerHTML = users.map(u => `<label style="display:block;font-size:13px;padding:3px 0"><input type="checkbox" class="gc-ck" value="${u.id}" style="width:auto;height:auto;margin-right:6px">${esc(u.company || u.name)} · ${esc(u.phone)}</label>`).join('');
  window.__gcUsers = users;
};
window.gcTargetChange = () => {
  const v = document.getElementById('gcTarget').value;
  document.getElementById('gcLevelBox').style.display = v === 'level' ? '' : 'none';
  document.getElementById('gcDaysBox').style.display = v === 'inactive' ? '' : 'none';
  document.getElementById('gcUsersBox').style.display = v === 'users' ? '' : 'none';
};
window.gcSubmit = async () => {
  const target = document.getElementById('gcTarget').value;
  const body = { couponId: document.getElementById('gcId').value, target };
  if (target === 'level') body.level = document.getElementById('gcLevel').value;
  if (target === 'inactive') body.days = Number(document.getElementById('gcDays').value || 30);
  if (target === 'users') body.userIds = [...document.querySelectorAll('.gc-ck')].filter(x => x.checked).map(x => x.value);
  try {
    const r = await api('/api/admin/coupons/grant', { method: 'POST', body });
    document.querySelectorAll('.modal-mask').forEach(x => x.remove());
    toast(`已向 ${r.granted} 位客户发放`);
  } catch (e) { toast(e.message); }
};

/* ==================== 账期风控 ==================== */
async function renderCredit(page) {
  const d = await api('/api/admin/credit/board');
  const s = d.summary;
  const bar = r => {
    const raw = Number(r.ratio || 0);
    const pct = raw <= 1 ? raw * 100 : raw;
    const p = Math.min(100, Math.round(pct));
    const color = r.over ? '#d9534f' : (r.warn ? '#e0a32e' : '#3b9b6d');
    return `<div style="min-width:120px"><div style="height:6px;background:#eef1ef;border-radius:4px;overflow:hidden"><div style="height:100%;width:${p}%;background:${color}"></div></div><small class="muted">${p}%</small></div>`;
  };
  page.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">授信总额</div><div class="kpi-value">${money(s.limit)}</div><div class="kpi-sub">${s.customers} 家月结客户</div></div>
      <div class="kpi"><div class="kpi-label">已占用额度</div><div class="kpi-value">${money(s.used)}</div><div class="kpi-sub">占总授信 ${s.ratio}%</div></div>
      <div class="kpi"><div class="kpi-label">临近额度</div><div class="kpi-value" style="color:#b8860b">${s.warn} 家</div><div class="kpi-sub">超过 80% 未超额</div></div>
      <div class="kpi"><div class="kpi-label">已超额</div><div class="kpi-value" style="color:#c0392b">${s.over} 家</div><div class="kpi-sub">下单将被拦截</div></div>
      <div class="kpi"><div class="kpi-label">逾期客户</div><div class="kpi-value" style="color:#c0392b">${s.overdueCustomers} 家</div><div class="kpi-sub">逾期金额 ${money(s.overdueAmount)}</div></div>
      <div class="kpi"><div class="kpi-label">7 天内到期</div><div class="kpi-value">${money(s.dueSoonAmount)}</div><div class="kpi-sub">逾期前优先催收</div></div>
    </div>
    <div class="toolbar">
      <button class="btn btn-sm btn-primary" onclick="creditRemind()">生成到期提醒</button>
      <span class="grow"></span>
      <span class="muted" style="font-size:12.5px">逾期或超额度客户下单会被自动拦截，催收记录会同步给客户与业务员</span>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>客户</th><th>授信 / 已用</th><th>额度占用</th><th>待结账单</th><th>最近到期</th><th>逾期</th><th>最近催收</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(r => `<tr>
        <td><b>${esc(r.company || r.name)}</b><br><small class="muted">${esc(r.name)} · ${esc(r.salesName)}${r.monthlyEnabled ? '' : ' · 未开月结'}</small></td>
        <td>${money(r.limit)}<br><small class="muted">已用 ${money(r.used)} / 可用 ${money(r.available)}</small></td>
        <td>${bar(r)}</td>
        <td>${r.orders ? r.orders + ' 笔<br><small class="muted">' + money(r.orders > 0 ? r.bills.reduce((x, b) => x + b.pay, 0) : 0) + '</small>' : '<span class="muted">无</span>'}</td>
        <td>${r.nearestDue ? new Date(r.nearestDue).toLocaleDateString('zh-CN') + (r.nearestOverdueDays > 0 ? `<br><small style="color:#c0392b">逾期 ${r.nearestOverdueDays} 天</small>` : '') : '—'}</td>
        <td>${r.overdueCount ? `<span class="badge b-red">${r.overdueCount} 笔 ${money(r.overdueAmount)}</span>` : (r.dueSoonCount ? `<span class="badge b-gold">${r.dueSoonCount} 笔将到期</span>` : '<span class="badge b-green">正常</span>')}</td>
        <td class="muted">${r.lastDunningAt ? new Date(r.lastDunningAt).toLocaleDateString('zh-CN') : '未催收'}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-primary" onclick="dunning('${r.id}','${esc(r.company || r.name)}')">催收</button></td>
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">还没有开通月结或存在待结账单的客户</div></td></tr>'}</tbody></table>
    </div>`;
}
window.creditRemind = async () => {
  try { const r = await api('/api/admin/credit/remind', { method: 'POST', body: {} }); toast(`已生成 ${r.created} 条账期提醒`); renderPage(); }
  catch (e) { toast(e.message); }
};
window.dunning = (userId, name) => {
  openModal(`催收 · ${name}`, `
    <div class="field"><label>催收方式</label><select id="dnCh"><option value="phone">电话</option><option value="wechat">微信</option><option value="visit">上门</option><option value="sms">短信</option></select></div>
    <div class="field"><label>沟通记录</label><textarea id="dnNote" rows="3" placeholder="例如：已联系财务，本周五前回款 3000 元"></textarea></div>
    <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn btn-ghost" onclick="closeModal()">取消</button><button class="btn btn-primary" onclick="dunningSave('${userId}')">提交并通知</button></div>`);
};
window.dunningSave = async userId => {
  const body = { channel: document.getElementById('dnCh').value, note: document.getElementById('dnNote').value };
  try { await api('/api/admin/credit/' + userId + '/dunning', { method: 'POST', body }); closeModal(); toast('催收已记录'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* ==================== 采购补货 ==================== */
async function renderExpiryTasks(body) {
  const [d, sd] = await Promise.all([api('/api/admin/expiry-tasks?scan=1'), api('/api/admin/sales').catch(() => ({ list: [] }))]);
  S.cache.expirySales = sd.list || [];
  const st = d.stat || {};
  const lv = { expired: ['b-red', '已过期'], urgent: ['b-red', '紧急'], warn: ['b-gold', '预警'], watch: ['b-gray', '关注'] };
  body.innerHTML = `
    <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr)">
      <div class="kpi"><div class="label"><i>📋</i>待处理任务</div><b>${st.open || 0}</b><small>近效期批次催销</small></div>
      <div class="kpi"><div class="label"><i>🔥</i>紧急（≤30天）</div><b>${st.urgent || 0}</b><small>${st.expired ? `另有 ${st.expired} 条已过期` : '优先促销或退货'}</small></div>
      <div class="kpi"><div class="label"><i>💰</i>涉及金额</div><b>${money(st.value || 0)}</b><small>按售价估算</small></div>
      <div class="kpi"><div class="label"><i>✅</i>已处理</div><b>${st.done || 0}</b><small>累计完成</small></div>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div style="padding:18px 22px" class="panel-head"><h3>效期催销任务</h3>
        <div style="display:flex;gap:8px"><button class="btn btn-sm btn-ghost" onclick="scanExpiry()">重新扫描</button></div></div>
      <table><thead><tr><th>商品 / 批次</th><th>剩余</th><th>数量</th><th>金额</th><th>负责人</th><th>状态</th><th style="text-align:right">处理</th></tr></thead>
      <tbody>${(d.list || []).map(t => `<tr>
        <td><b>${esc(t.productName)}</b><br><small class="muted">${esc(t.spec || '')} · 批次 ${esc(t.batchNo || '-')} · 效期 ${t.expireDate ? String(t.expireDate).slice(0, 10) : '-'}</small></td>
        <td><span class="badge ${(lv[t.level] || lv.watch)[0]}">${t.level === 'expired' ? '已过期 ' : ''}${t.days} 天</span></td>
        <td>${t.qty}</td>
        <td>${money(t.value || 0)}</td>
        <td><select onchange="assignExpiry('${t.id}', this.value)" style="height:30px;border:1px solid #e6eae7;border-radius:7px;padding:0 6px">
          <option value="">未指派</option>
          ${(S.cache.expirySales || []).map(s => `<option value="${s.id}" ${t.salesId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
        </select></td>
        <td>${t.status === 'done' ? '<span class="badge b-green">已处理</span>' : '<span class="badge b-gold">待处理</span>'}${t.note ? `<br><small class="muted">${esc(t.note)}</small>` : ''}</td>
        <td style="text-align:right">${t.status === 'done' ? '' : `<select id="ex-${t.id}" style="height:30px;border:1px solid #e6eae7;border-radius:7px;padding:0 6px">
          <option value="促销">促销</option><option value="退货">退货</option><option value="报损">报损</option><option value="已售完">已售完</option><option value="其他">其他</option></select>
          <button class="btn btn-sm btn-primary" onclick="handleExpiry('${t.id}')">确认</button>`}</td>
      </tr>`).join('') || '<tr><td colspan="7" style="text-align:center;padding:30px" class="muted">暂无近效期任务，仓库状态良好</td></tr>'}</tbody></table>
    </div>`;
}
window.scanExpiry = async () => { try { const r = await api('/api/admin/expiry-tasks/scan', { method: 'POST', body: {} }); toast(r.created != null ? `扫描完成，新增 ${r.created} 条` : '扫描完成'); renderPage(); } catch (e) { toast(e.message); } };
window.assignExpiry = async (id, salesId) => { if (!salesId) return; try { await api('/api/admin/expiry-tasks/' + id + '/assign', { method: 'POST', body: { salesId } }); toast('已指派'); renderPage(); } catch (e) { toast(e.message); } };
window.handleExpiry = async id => { const action = ($('#ex-' + id) || {}).value; try { await api('/api/admin/expiry-tasks/' + id + '/handle', { method: 'POST', body: { action } }); toast('已处理：' + action); renderPage(); } catch (e) { toast(e.message); } };

async function renderPurchase(body) {
  const cover = S.cache.poCover || 30;
  const all = S.cache.poAll ? '1' : '0';
  const d = await api(`/api/admin/purchase/suggest?cover=${cover}&all=${all}`);
  const picked = S.cache.poPick || {};
  const sel = d.rows.filter(r => picked[r.productId + '|' + r.spec]);
  const selAmount = sel.reduce((s, r) => s + (picked[r.productId + '|' + r.spec] || 0) * r.cost, 0);
  body.innerHTML = `
    <div class="toolbar">
      <span style="font-size:12.5px">补货覆盖</span>
      <input id="poCover" type="number" min="7" max="120" value="${cover}" style="width:80px">
      <span style="font-size:12.5px">天</span>
      <button class="btn btn-sm" onclick="poApply()">重算</button>
      <label style="font-size:12.5px"><input type="checkbox" ${all === '1' ? 'checked' : ''} onchange="poToggleAll(this.checked)"> 显示全部品种</label>
      <span class="grow"></span>
      <span class="muted" style="font-size:12.5px">建议 ${d.count} 个规格 · 预计金额 ${money(d.amount)}</span>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>商品 / 规格</th><th>当前库存</th><th>日均销量</th><th>可售天数</th><th>30/60 天销量</th><th>建议采购</th><th>采购数量</th><th>进价 / 金额</th></tr></thead>
      <tbody>${d.rows.map(r => {
        const k = r.productId + '|' + r.spec;
        const q = picked[k] != null ? picked[k] : r.suggestQty;
        return `<tr>
        <td><div class="goods-cell"><input type="checkbox" class="po-ck" data-k="${esc(k)}" ${picked[k] != null ? 'checked' : ''} onchange="poCheck(this)" style="margin-right:8px;width:16px;height:16px;flex:none">${r.img ? `<img src="${r.img}">` : ''}<div><b>${esc(r.name)}</b><br><small class="muted">${esc(r.spec)}</small></div></div></td>
        <td>${r.stock}</td><td>${r.daily}</td>
        <td>${r.coverDays == null ? '<span class="muted">无销量</span>' : (r.coverDays < 15 ? `<span class="badge b-red">${r.coverDays} 天</span>` : r.coverDays < 30 ? `<span class="badge b-gold">${r.coverDays} 天</span>` : r.coverDays + ' 天')}</td>
        <td class="muted">${r.sales30} / ${r.sales60}</td>
        <td class="price">${r.suggestQty}</td>
        <td><input class="po-qty" data-k="${esc(k)}" type="number" min="0" value="${q}" style="width:76px;height:30px;border:1px solid #e6eae7;border-radius:6px;padding:0 6px" onchange="poQty(this)"></td>
        <td>${money(r.cost)}<br><small class="muted">${money(q * r.cost)}</small></td>
      </tr>`; }).join('') || '<tr><td colspan="8"><div class="empty">当前覆盖天数下暂无需要补货的品种</div></td></tr>'}</tbody></table>
    </div>
    <div class="panel" style="margin-top:14px">
      <div class="panel-head" style="margin-bottom:10px"><h3 style="font-size:15px">生成采购单</h3><span class="sub">已选 ${sel.length} 项 · 合计 ${money(selAmount)}</span></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="margin:0;flex:1;min-width:180px"><label>供应商</label><input id="poSupplier" placeholder="例如：广东XX医药有限公司"></div>
        <div class="field" style="margin:0;flex:2;min-width:220px"><label>备注</label><input id="poRemark" placeholder="到货要求、结算方式等"></div>
        <button class="btn btn-primary" onclick="poCreate()">生成采购单</button>
      </div>
    </div>
    <div class="panel" style="padding:0;overflow:hidden;margin-top:14px">
      <div style="padding:14px 22px" class="panel-head"><h3 style="font-size:15px">采购单历史</h3><span class="sub">入库后自动回写库存与最新进价</span></div>
      <table><thead><tr><th>单号</th><th>供应商</th><th>明细</th><th>金额</th><th>状态</th><th>时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${(d.history || []).map(o => `<tr>
        <td><b>${esc(o.no)}</b></td><td>${esc(o.supplier || '—')}</td>
        <td class="muted">${o.items.slice(0, 3).map(i => esc(i.name) + ' ' + esc(i.spec) + '×' + i.qty).join('；')}${o.items.length > 3 ? ' 等 ' + o.items.length + ' 项' : ''}</td>
        <td class="price">${money(o.amount)}</td>
        <td><span class="badge ${o.status === 'received' ? 'b-green' : o.status === 'cancelled' ? 'b-gray' : o.status === 'ordered' ? 'b-blue' : 'b-gold'}">${{ draft: '草稿', ordered: '已下单', received: '已入库', cancelled: '已取消' }[o.status] || o.status}</span></td>
        <td class="muted">${new Date(o.createdAt).toLocaleDateString('zh-CN')}</td>
        <td style="text-align:right">${o.status === 'draft' ? `<button class="btn btn-sm" onclick="poStatus('${o.id}','ordered')">标为已下单</button> <button class="btn btn-sm btn-ghost" onclick="poStatus('${o.id}','cancelled')">取消</button>` : o.status === 'ordered' ? `<button class="btn btn-sm btn-primary" onclick="poStatus('${o.id}','received')">确认入库</button>` : '<span class="muted" style="font-size:12.5px">' + (o.receivedBy ? '经手 ' + esc(o.receivedBy) : '—') + '</span>'}</td>
      </tr>`).join('') || '<tr><td colspan="7"><div class="empty">还没有采购单</div></td></tr>'}</tbody></table>
    </div>`;
  body.querySelector('#poCover').onkeydown = e => { if (e.key === 'Enter') poApply(); };
}
window.poApply = () => { S.cache.poCover = Number(document.getElementById('poCover').value || 30); renderPage(); };
window.poToggleAll = v => { S.cache.poAll = v; renderPage(); };
window.poCheck = el => {
  const k = el.dataset.k;
  S.cache.poPick = S.cache.poPick || {};
  if (el.checked) { const q = document.querySelector(`.po-qty[data-k="${CSS.escape(k)}"]`); S.cache.poPick[k] = Number(q.value || 0) || 1; }
  else delete S.cache.poPick[k];
  renderPage();
};
window.poQty = el => {
  const k = el.dataset.k;
  S.cache.poPick = S.cache.poPick || {};
  if (S.cache.poPick[k] != null) S.cache.poPick[k] = Number(el.value || 0);
  const ck = document.querySelector(`.po-ck[data-k="${CSS.escape(k)}"]`);
  if (ck && !ck.checked && Number(el.value) > 0) { S.cache.poPick[k] = Number(el.value); renderPage(); }
};
window.poCreate = async () => {
  const pick = S.cache.poPick || {};
  const rows = (S.cache.poRows || []);
  const items = Object.keys(pick).map(k => { const [productId, spec] = k.split('|'); return { productId, spec, qty: pick[k] }; });
  if (!items.length) return toast('请先勾选要采购的品种');
  const body = { items, supplier: document.getElementById('poSupplier').value, remark: document.getElementById('poRemark').value };
  try { const r = await api('/api/admin/purchase/orders', { method: 'POST', body }); S.cache.poPick = {}; toast('已生成采购单 ' + r.order.no); renderPage(); }
  catch (e) { toast(e.message); }
};
window.poStatus = async (id, status) => {
  const txt = { ordered: '标为已下单？', received: '确认入库？库存与进价会按本单回写', cancelled: '取消该采购单？' }[status];
  if (!confirm(txt)) return;
  try { await api('/api/admin/purchase/orders/' + id + '/status', { method: 'POST', body: { status } }); toast('已更新'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* ==================== 竞品价库 ==================== */
window.cpSearch = () => { const el = document.getElementById('cpKw'); S.cache.cpKeyword = el ? el.value.trim() : ''; renderPage(); };
window.cpDel = async id => {
  if (!confirm('删除这条竞品价记录？')) return;
  try { await api('/api/admin/competitor-prices/' + id, { method: 'DELETE' }); toast('已删除'); renderPage(); } catch (e) { toast(e.message); }
};



/* ================= v6：客服工单 / 司机实时位置 / 阶梯量价 / 找药资料 / 群发消息 ================= */

async function renderTickets(page) {
  const tabs = setTabs('members', MEMBER_TABS, 'tickets');
  const st = S.cache.tkStatus || 'open';
  const kw = S.cache.tkKw || '';
  const d = await api('/api/admin/tickets?status=' + st + (kw ? '&kw=' + encodeURIComponent(kw) : ''));
  const rows = d.list || [];
  page.innerHTML = tabs + `
  <div class="toolbar">
    <select id="tkSt">
      <option value="all" ${st === 'all' ? 'selected' : ''}>全部状态</option>
      <option value="open" ${st === 'open' ? 'selected' : ''}>待处理 (${d.stats.open})</option>
      <option value="replied" ${st === 'replied' ? 'selected' : ''}>已回复 (${d.stats.replied})</option>
      <option value="closed" ${st === 'closed' ? 'selected' : ''}>已关闭 (${d.stats.closed})</option>
    </select>
    <input id="tkKw" placeholder="工单号 / 标题 / 客户姓名或手机" value="${esc(kw)}">
    <button class="btn btn-sm btn-ghost" onclick="tkFilter()">查询</button>
    <span class="grow"></span>
    <button class="btn btn-sm btn-ghost" onclick="openBroadcast()">群发消息</button>
  </div>
  <div class="stat-strip">
    <span>待处理 <b class="bad">${d.stats.open}</b></span>
    <span>已回复 <b>${d.stats.replied}</b></span>
    <span>累计 <b>${d.stats.total}</b></span>
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><table><thead><tr>
    <th>工单</th><th>客户</th><th>类型</th><th>标题 / 最后一条</th><th>时间</th><th>状态</th><th></th>
  </tr></thead><tbody>
  ${rows.map(t => `<tr>
    <td><b>${esc(t.no)}</b>${t.orderNo ? `<br><small class="muted">${esc(t.orderNo)}</small>` : ''}</td>
    <td>${esc(t.customerName)}<br><small class="muted">${esc(t.customerPhone)}</small></td>
    <td>${esc(t.type)}</td>
    <td>${esc(t.title)}<br><small class="muted">${esc(t.lastText)}</small></td>
    <td><small>${new Date(t.lastAt).toLocaleString('zh-CN', { hour12: false })}</small></td>
    <td><span class="badge ${t.status === 'open' ? 'b-gold' : t.status === 'replied' ? 'b-green' : 'b-gray'}">${esc(t.statusText)}</span></td>
    <td style="text-align:right"><button class="btn btn-sm btn-primary" onclick="openTicket('${t.id}')">处理</button></td>
  </tr>`).join('') || '<tr><td colspan="7"><div class="empty">暂无工单</div></td></tr>'}
  </tbody></table></div>`;
}
window.tkFilter = () => {
  S.cache.tkStatus = $('#tkSt').value;
  S.cache.tkKw = $('#tkKw').value.trim();
  renderPage();
};
window.openTicket = async function (id) {
  const { ticket: t } = await api('/api/admin/tickets/' + id);
  openModal(`<h3>${esc(t.no)} · ${esc(t.title)}</h3>
    <p class="muted" style="font-size:12.5px">${esc(t.customerName)} ${esc(t.customerPhone)} · ${esc(t.type)}${t.orderNo ? ' · 订单 ' + esc(t.orderNo) : ''} · ${esc(t.statusText)}</p>
    <div class="ticket-thread">${(t.messages || []).map(m => `<div class="ticket-msg ${m.by === 'admin' ? 'admin' : ''}">
      <div class="who">${m.by === 'admin' ? esc(m.name || '客服') : esc(t.customerName)} · ${new Date(m.at).toLocaleString('zh-CN', { hour12: false })}</div>
      <div class="txt">${esc(m.content)}</div></div>`).join('')}</div>
    ${t.status === 'closed' ? '<p class="muted" style="margin-top:12px">工单已关闭</p>' : `
    <textarea id="tkAdmReply" rows="3" style="width:100%;margin-top:12px;padding:8px;border:1px solid #dfe6ef;border-radius:8px" placeholder="回复客户…"></textarea>
    <div style="margin-top:10px;display:flex;gap:10px"><button class="btn btn-primary" onclick="adminTicketReply('${t.id}')">回复</button>
    <button class="btn btn-ghost" onclick="adminTicketClose('${t.id}')">关闭工单</button></div>`}`);
};
window.adminTicketReply = async function (id) {
  const el = $('#tkAdmReply');
  const content = (((el || {}).value) || '').trim();
  if (content.length < 2) return toast('回复内容太短');
  try {
    await api('/api/admin/tickets/' + id + '/reply', { method: 'POST', body: { content } });
    toast('已回复'); closeModal(); renderPage();
  } catch (e) { toast(e.message); }
};
window.adminTicketClose = async function (id) {
  try {
    await api('/api/admin/tickets/' + id + '/close', { method: 'POST', body: {} });
    toast('工单已关闭'); closeModal(); renderPage();
  } catch (e) { toast(e.message); }
};

async function renderLiveLocs(page) {
  const tabs = setTabs('dispatch', DISPATCH_TABS, 'live');
  const d = await api('/api/admin/drivers/locations');
  const list = d.list || [];
  page.innerHTML = tabs + `
  <div class="stat-strip">
    <span>司机 <b>${list.length}</b></span>
    <span>已上报位置 <b>${list.filter(x => x.loc).length}</b></span>
    <span>在途单 <b>${list.reduce((n, x) => n + x.doing, 0)}</b></span>
    <span>今日已签收 <b>${list.reduce((n, x) => n + x.doneToday, 0)}</b></span>
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><table><thead><tr>
    <th>司机</th><th>车辆</th><th>电话</th><th>最后定位</th><th>更新</th><th>今日已送</th><th>在途</th>
  </tr></thead><tbody>
  ${list.map(x => `<tr>
    <td><b>${esc(x.name)}</b><br><small class="muted">${esc(x.driverCode || '')}</small></td>
    <td>${esc(x.vehicle || '-')}</td>
    <td>${esc(x.phone)}</td>
    <td>${x.loc ? `<a href="https://uri.amap.com/marker?position=${x.loc.lng},${x.loc.lat}&name=${encodeURIComponent(x.name)}" target="_blank" rel="noopener">${x.loc.lat}, ${x.loc.lng}</a>${x.loc.address ? `<br><small class="muted">${esc(x.loc.address)}</small>` : ''}` : '<span class="muted">未上报</span>'}</td>
    <td>${x.ageSec == null ? '-' : (x.ageSec < 60 ? x.ageSec + ' 秒前' : Math.round(x.ageSec / 60) + ' 分钟前')}</td>
    <td>${x.doneToday}</td>
    <td>${x.doing ? `<b class="bad">${x.doing}</b>` : 0}</td>
  </tr>`).join('') || '<tr><td colspan="7"><div class="empty">还没有司机账号</div></td></tr>'}
  </tbody></table></div>
  <p class="muted" style="font-size:12.5px;margin-top:10px">司机在手机端「司机端 → 上报位置」后，这里与客户订单详情的「配送进度」会同步显示最新定位和预计到达分钟数。</p>`;
}

window.openTiers = async function (id) {
  const d = await api('/api/admin/products/' + id + '/tiers');
  openModal(`<h3>阶梯量价 · ${esc(d.name)}</h3>
    <p class="muted" style="font-size:12.5px;line-height:1.8">按购买数量分档定价，下单时自动取最低价（与等级价、整件让利相比取更低者）。格式：<b>数量:单价</b>，多档用逗号分隔，例 <b>10:8.5, 50:7.9</b>；留空即取消阶梯价。</p>
    ${d.specs.map((s, i) => `<div class="field" style="margin-top:12px"><label>${esc(s.spec)}（现价 ¥${s.price}${s.packQty > 1 ? ' · 整件 ' + s.packQty : ''}）</label>
      <input id="tier_${i}" data-spec="${esc(s.spec)}" placeholder="10:8.50, 50:7.90" value="${(s.tiers || []).map(t => t.qty + ':' + t.price).join(', ')}"></div>`).join('')}
    <div style="margin-top:14px"><button class="btn btn-primary" onclick="saveTiers('${id}')">保存阶梯价</button></div>`);
};
window.saveTiers = async function (id) {
  const inputs = [...document.querySelectorAll('[id^="tier_"]')];
  try {
    for (const el of inputs) {
      const tiers = el.value.split(/[,，;；]/).map(x => x.trim()).filter(Boolean).map(x => {
        const [q, p] = x.split(/[:：]/);
        return { qty: Number(q), price: Number(p) };
      }).filter(t => Number(t.qty) > 0 && Number(t.price) > 0);
      await api('/api/admin/products/' + id + '/tiers', { method: 'PUT', body: { spec: el.dataset.spec, tiers } });
    }
    toast('阶梯价已保存'); closeModal(); renderPage();
  } catch (e) { toast(e.message); }
};

window.openMeta = async function (id, name) {
  const d = await api('/api/admin/products?keyword=' + encodeURIComponent(name) + '&status=on');
  const p = (d.list || []).find(x => x.id === id) || { name };
  openModal(`<h3>找药资料 · ${esc(p.name || name)}</h3>
    <p class="muted" style="font-size:12.5px">别名、条码、拼音用于客户搜索命中：客户按条码扫、按别名或拼音首字母都能搜到这个品种。</p>
    <div class="field"><label>别名（多个用空格分隔）</label><input id="mtAlias" value="${esc(p.alias || '')}"></div>
    <div class="field"><label>条形码 / 内部编码</label><input id="mtBarcode" value="${esc(p.barcode || '')}"></div>
    <div class="field"><label>拼音首字母</label><input id="mtPinyin" value="${esc(p.pinyin || '')}" placeholder="例如 amxl"></div>
    <div class="field"><label>生产企业</label><input id="mtMfr" value="${esc(p.manufacturer || '')}"></div>
    <div class="field"><label>批准文号</label><input id="mtAppr" value="${esc(p.approvalNo || '')}"></div>
    <div style="margin-top:14px"><button class="btn btn-primary" onclick="saveMeta('${id}')">保存</button></div>`);
};
window.saveMeta = async function (id) {
  try {
    await api('/api/admin/products/' + id + '/meta', { method: 'PUT', body: {
      alias: $('#mtAlias').value.trim(),
      barcode: $('#mtBarcode').value.trim(),
      pinyin: $('#mtPinyin').value.trim(),
      manufacturer: $('#mtMfr').value.trim(),
      approvalNo: $('#mtAppr').value.trim()
    } });
    toast('已保存'); closeModal(); renderPage();
  } catch (e) { toast(e.message); }
};

function bcFormHtml() {
  return `<div class="field"><label>标题</label><input id="bcTitle" placeholder="例如：明日湛江市区正常配送"></div>
    <div class="field"><label>内容</label><textarea id="bcBody" rows="3" style="width:100%"></textarea></div>
    <div class="field"><label>发送对象</label>
      <select id="bcTarget"><option value="all">全部客户</option><option value="tier">按客户等级</option></select>
      <select id="bcTier" style="margin-left:8px"><option>A</option><option>B</option><option>C</option></select>
    </div>
    <button class="btn btn-primary" onclick="sendBroadcast()">发送</button>`;
}
window.openBroadcast = async function () {
  openModal('<h3>群发消息</h3><p class="muted" style="font-size:12.5px">发到客户站内消息（客户端「我的 → 消息通知」可见）；短信需先配好短信网关。</p>' + bcFormHtml());
};
async function renderBroadcast(page) {
  const tabs = setTabs('marketing', MK_TABS, 'broadcast');
  const d = await api('/api/admin/inbox/stats').catch(() => null);
  page.innerHTML = tabs + `<div class="panel">
    <h3>群发消息</h3>
    <p class="muted" style="font-size:12.5px;line-height:1.8">发到客户站内消息，客户端「我的 → 消息通知」可见；配送、放假、活动、催缴都可用。短信需先在「店铺设置 → 短信」配好网关，配好后同样会下发。</p>
    ${bcFormHtml()}
    ${d ? `<p class="muted" style="margin-top:14px;font-size:12.5px">客户 ${d.customers} 人 · 近 7 天消息 ${d.recent} 条 · 未读 ${d.unread} 条</p>` : ''}
  </div>`;
}
window.sendBroadcast = async function () {
  const title = ((($('#bcTitle') || {}).value) || '').trim();
  const content = ((($('#bcBody') || {}).value) || '').trim();
  if (title.length < 2) return toast('请填写标题');
  if (content.length < 2) return toast('请填写内容');
  const target = $('#bcTarget').value;
  const body = { title, content, target };
  if (target === 'tier') body.tier = $('#bcTier').value;
  try {
    const r = await api('/api/admin/inbox/broadcast', { method: 'POST', body });
    toast('已发送给 ' + r.count + ' 位客户');
    if (S.page === 'marketing') renderPage();
  } catch (e) { toast(e.message); }
};

/* ================= v7：运营中心（客户分层 / 流失唤醒 / 动销 / 日报 / 动作清单） ================= */

const OPS_TABS = [['today', '今日动作'], ['seg', '客户分层'], ['slow', '动销看板'], ['priceband', '价格带'], ['daily', '运营日报'], ['demand', '求购登记']];

async function renderOps(page) {
  const tab = S.tab.ops || 'today';
  if (tab === 'seg') return renderOpsSeg(page);
  if (tab === 'slow') return renderOpsSlow(page);
  if (tab === 'priceband') return renderOpsPriceBand(page);
  if (tab === 'daily') return renderOpsDaily(page);
  if (tab === 'demand') return renderOpsDemand(page);
  return renderOpsToday(page);
}

function opsMom(v, label) {
  if (v == null || !isFinite(v)) return `<small class="muted">无可比基数</small>`;
  const n = Number(v);
  return `<span class="badge ${n >= 0 ? 'b-green' : 'b-gray'}" style="margin-left:6px">${n >= 0 ? '↑' : '↓'}${Math.abs(n).toFixed(1)}%</span><small class="muted">${label || ''}</small>`;
}
const gapText = g => (g == null ? '—' : g + ' 天');

/* ---------------- 今日动作 ---------------- */
async function renderOpsToday(page) {
  const [d, nb] = await Promise.all([
    api('/api/admin/ops/actions'),
    api('/api/admin/ops/newbie').catch(() => ({ pending: [], sent: [], days: 3 }))
  ]);
  const nbp = nb.pending || [];
  const t = d.todayStat || {}, c = d.chase || {};
  const calls = d.calls || [], clear = d.clear || [], over = c.overShip || [];
  page.innerHTML = setTabs('ops', OPS_TABS, 'today') + `
  <div class="kpi-grid kpi-4">
    <div class="kpi"><div class="label"><i>💰</i>今日销售额</div><b>${money(t.gmv)}</b><small>${t.orders || 0} 单 · 客单价 ${money(t.aov)}</small></div>
    <div class="kpi"><div class="label"><i>📅</i>本月累计</div><b>${money((d.month || {}).gmv)}</b><small>${(d.month || {}).orders || 0} 单</small></div>
    <div class="kpi"><div class="label"><i>🚚</i>超 24 小时未发货</div><b>${c.overShipCount || 0}</b><small>月结逾期 ${c.monthlyOverdue || 0} 单</small></div>
    <div class="kpi"><div class="label"><i>🎫</i>待处理工单</div><b>${c.openTickets || 0}</b><small>客服工单</small></div>
  </div>

  <div class="panel">
    <div class="panel-head" style="margin-bottom:10px"><h3>今天该打的电话</h3><span class="sub">${calls.length ? '按影响金额与紧急度排序' : '今天没有必须跟进的客户'}${d.callsMore ? ' · 另有 ' + d.callsMore + ' 位' : ''}</span>
      <span class="grow"></span><button class="btn btn-sm btn-ghost" onclick="pushChurn()">流失客户推给业务员</button></div>
    ${calls.length ? `<table><thead><tr><th>客户</th><th>类型</th><th>原因</th><th>建议动作</th><th>业务员</th><th></th></tr></thead><tbody>
      ${calls.map(x => `<tr>
        <td><b>${esc(x.display)}</b><br><small class="muted">${esc(x.phone || '')}</small></td>
        <td><span class="badge b-gold">${esc(x.type)}</span></td>
        <td>${esc(x.reason)}</td>
        <td><small>${esc(x.action)}</small></td>
        <td><small>${esc(x.salesName || '平台直营')}</small></td>
        <td style="text-align:right;white-space:nowrap"><button class="btn btn-sm btn-ghost" onclick="opsWakeOne('${x.userId}','${esc(x.display)}')">发消息</button></td>
      </tr>`).join('')}
    </tbody></table>` : '<div class="empty">暂无待办</div>'}
  </div>

  <div class="panel">
    <div class="panel-head" style="margin-bottom:10px"><h3>该清的货</h3><span class="sub">近 30 天零动销且占着库存，按库存成本合计 ¥${(d.clearValue || 0).toFixed(0)}</span></div>
    ${clear.length ? `<table><thead><tr><th>品种</th><th>库存</th><th>占用金额</th><th>近 90 天日均</th><th>建议</th></tr></thead><tbody>
      ${clear.map(x => `<tr>
        <td><b>${esc(x.name)}</b>${x.spec ? `<br><small class="muted">${esc(x.spec)}</small>` : ''}</td>
        <td>${x.stock}</td>
        <td><b>${money(x.value)}</b></td>
        <td>${x.day90 || 0}</td>
        <td><small>${x.stock >= 50 ? '整件让利 5% 打包给老客' : '挂临期/清仓专区'}</small></td>
      </tr>`).join('')}
    </tbody></table>` : '<div class="empty">近 30 天没有滞销品种</div>'}
    <p class="muted" style="margin-top:8px;font-size:12.5px">零动销批次可在「营销中心 → 临期特惠」直接挂专区，客户首页能看见。</p>
  </div>

  <div class="panel">
    <div class="panel-head" style="margin-bottom:10px"><h3>该追的单</h3><span class="sub">超时、逾期、工单</span></div>
    <div class="todo-grid">
      <a href="javascript:;" onclick="goTab('orders','paid')"><b>${c.overShipCount || 0}</b><span>超 24h 未发货</span></a>
      <a href="javascript:;" onclick="goTab('orders','monthly')"><b>${c.monthlyOverdue || 0}</b><span>月结逾期</span></a>
      <a href="javascript:;" onclick="goTab('members','tickets')"><b>${c.openTickets || 0}</b><span>待处理工单</span></a>
      <a href="javascript:;" onclick="opsSegPick('risk')"><b>${(d.calls || []).filter(x => x.type === '流失挽回').length}</b><span>流失待挽回</span></a>
    </div>
    ${over.length ? `<table style="margin-top:10px"><thead><tr><th>订单</th><th>金额</th><th>已超时</th></tr></thead><tbody>
      ${over.map(o => `<tr><td><b>${esc(o.orderNo)}</b></td><td>${money(o.pay)}</td><td><span class="badge b-gold">${o.hours} 小时</span></td></tr>`).join('')}
    </tbody></table>` : ''}
  </div>

  <div class="panel">
    <div class="panel-head" style="margin-bottom:10px"><h3>新客待唤醒</h3><span class="sub">注册满 ${nb.days || 3} 天仍未下单，系统每小时自动推一次，推过不再打扰</span></div>
    ${nbp.length ? `<table><thead><tr><th>客户</th><th>手机号</th><th>注册时间</th></tr></thead><tbody>
      ${nbp.map(x => `<tr><td><b>${esc(x.display)}</b></td><td>${esc(x.phone || '')}</td><td><small>${x.createdAt ? new Date(x.createdAt).toLocaleString('zh-CN', { hour12: false }) : ''}</small></td></tr>`).join('')}
    </tbody></table>
    <div style="margin-top:10px;display:flex;gap:10px;align-items:center">
      <button class="btn btn-sm btn-primary" onclick="runNewbie()">立即唤醒 ${nbp.length} 位</button>
      <button class="btn btn-sm btn-ghost" onclick="newbieDays()">改自动天数</button>
      <span class="muted" style="font-size:12.5px">消息内容是「首单帮你配好，登录就能下单」</span>
    </div>` : '<div class="empty">没有待唤醒的新客</div>'}
  </div>`;
}

window.runNewbie = async function () {
  try {
    const r = await api('/api/admin/ops/newbie/run', { method: 'POST', body: {} });
    toast('已唤醒 ' + r.sent + ' 位客户');
    renderPage();
  } catch (e) { toast(e.message); }
};
window.newbieDays = function () {
  openModal(`<h3>新客唤醒天数</h3>
  <p class="muted" style="font-size:12.5px">注册满这么多天还没有任何成交，就自动推一条唤醒消息。</p>
  <input id="nbDays" type="number" min="0" max="60" value="${(S.cache.newbieDays || 3)}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <div style="margin-top:12px"><button class="btn btn-primary" onclick="saveNewbieDays()">保存</button></div>`);
};
window.saveNewbieDays = async function () {
  const v = Number((($('#nbDays') || {}).value) || 0);
  if (!(v >= 0)) return toast('请填 0 到 60 之间');
  try {
    await api('/api/admin/ops/newbie/config', { method: 'PUT', body: { days: v } });
    S.cache.newbieDays = v; toast('已保存'); closeModal(); renderPage();
  } catch (e) { toast(e.message); }
};

/* ================= 老带新（客户侧推荐码） ================= */
window.openReferralCfg = function (inviter, invitee) {
  openModal(`<h3>推荐奖励</h3>
  <p class="muted" style="font-size:12.5px">按积分计，100 分抵 1 元；2000 分 = 20 元。</p>
  <label style="display:block;margin-top:10px">邀请人得积分</label>
  <input id="rfInviter" type="number" min="0" step="500" value="${inviter || 2000}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <label style="display:block;margin-top:10px">被邀请人得积分</label>
  <input id="rfInvitee" type="number" min="0" step="500" value="${invitee || 1000}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <div style="margin-top:12px"><button class="btn btn-primary" onclick="saveReferralCfg()">保存</button></div>`);
};
window.saveReferralCfg = async function () {
  const inviter = Number((($('#rfInviter') || {}).value) || 0);
  const invitee = Number((($('#rfInvitee') || {}).value) || 0);
  try {
    await api('/api/admin/referral/config', { method: 'PUT', body: { inviter, invitee } });
    toast('已保存'); closeModal(); renderPage();
  } catch (e) { toast(e.message); }
};
async function renderReferrals(page) {
  const d = await api('/api/admin/referrals');
  const r = d.reward || {};
  const rows = d.list || [];
  page.innerHTML = setTabs('members', MEMBER_TABS, 'referral') + `
  <div class="stat-strip">
    <span>累计邀请 <b>${d.total || 0}</b> 家</span>
    <span>已下单 <b class="good">${d.orderedCount || 0}</b> 家</span>
    <span>发放积分 <b>${d.pointsIssued || 0}</b>（约 ¥${((d.pointsIssued || 0) / 100).toFixed(0)}）</span>
    <span>邀请人得 <b>${(r.inviter || 0)}</b> 分 · 被邀请人得 <b>${(r.invitee || 0)}</b> 分</span>
    <span class="grow"></span>
  </div>
  <div class="toolbar">
    <span class="muted" style="font-size:12.5px">客户在「我的 → 推荐有礼」里拿自己的推荐码发给同行，对方注册时填码，双方积分自动到账</span>
    <span class="grow"></span>
    <button class="btn btn-sm btn-ghost" onclick="openReferralCfg(${r.inviter || 0},${r.invitee || 0})">改奖励</button>
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><table><thead><tr>
    <th>邀请人</th><th>被邀请客户</th><th>手机号</th><th>注册时间</th><th>状态</th><th>累计消费</th><th>发放积分</th>
  </tr></thead><tbody>
  ${rows.map(x => `<tr>
    <td><b>${esc(x.inviterName || '')}</b></td>
    <td>${esc(x.inviteeDisplay || x.inviteeName || '')}</td>
    <td>${esc(x.inviteePhone || '')}</td>
    <td><small>${x.at ? new Date(x.at).toLocaleString('zh-CN', { hour12: false }) : ''}</small></td>
    <td><span class="badge ${x.ordered ? 'b-green' : 'b-gray'}">${x.ordered ? '已下单' : '已注册'}</span></td>
    <td>${money(x.amount || 0)}</td>
    <td>${x.points || 0}</td>
  </tr>`).join('') || '<tr><td colspan="7"><div class="empty">还没有邀请记录</div></td></tr>'}
  </tbody></table></div>`;
}

/* ================= 求购登记（后台） ================= */
window.dmFilter = function () {
  S.cache.dmStatus = $('#dmSt').value;
  S.cache.dmKw = ($('#dmKw').value || '').trim();
  renderPage();
};
window.openDemandReply = function (id) {
  const row = (S.cache.dmList || []).find(x => x.id === id) || {};
  S.cache.dmOpen = id;
  openModal(`<h3>${esc(row.no || '')} · ${esc(row.productName || '')}</h3>
  <p class="muted" style="font-size:12.5px">${esc(row.company || row.name || '')} ${esc(row.phone || '')}${row.spec ? ' · ' + esc(row.spec) : ''}${row.qty ? ' · 需要 ' + esc(row.qty) : ''}${row.note ? '<br>备注：' + esc(row.note) : ''}</p>
  <label style="display:block;margin-top:10px">处理状态</label>
  <select id="dmNewStatus" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
    <option value="open" ${row.status === 'open' ? 'selected' : ''}>待找货</option>
    <option value="sourcing" ${row.status === 'sourcing' ? 'selected' : ''}>找货中</option>
    <option value="found" ${row.status === 'found' ? 'selected' : ''}>已到货</option>
    <option value="closed" ${row.status === 'closed' ? 'selected' : ''}>已关闭</option>
  </select>
  <label style="display:block;margin-top:10px">回复客户（会推站内消息）</label>
  <textarea id="dmReply" rows="3" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px" placeholder="如：已到货，20 支/盒，整件价 ¥XX，可下单">${esc(row.reply || '')}</textarea>
  <div style="margin-top:12px"><button class="btn btn-primary" onclick="saveDemandReply()">保存并通知</button></div>`);
};
window.saveDemandReply = async function () {
  const id = S.cache.dmOpen;
  const status = $('#dmNewStatus').value;
  const reply = (($('#dmReply') || {}).value || '').trim();
  try {
    await api('/api/admin/demands/' + id + '/reply', { method: 'POST', body: { status, reply } });
    toast('已保存，客户会收到通知'); closeModal(); renderPage();
  } catch (e) { toast(e.message); }
};
async function renderOpsDemand(page) {
  const st = S.cache.dmStatus || 'open';
  const kw = S.cache.dmKw || '';
  const d = await api('/api/admin/demands?status=' + st + (kw ? '&kw=' + encodeURIComponent(kw) : ''));
  S.cache.dmList = d.list || [];
  const s = d.stats || {};
  const rows = d.list || [];
  page.innerHTML = setTabs('ops', OPS_TABS, 'demand') + `
  <div class="toolbar">
    <select id="dmSt" onchange="dmFilter()">
      <option value="open" ${st === 'open' ? 'selected' : ''}>待找货 (${s.open || 0})</option>
      <option value="sourcing" ${st === 'sourcing' ? 'selected' : ''}>找货中 (${s.sourcing || 0})</option>
      <option value="found" ${st === 'found' ? 'selected' : ''}>已到货 (${s.found || 0})</option>
      <option value="closed" ${st === 'closed' ? 'selected' : ''}>已关闭 (${s.closed || 0})</option>
      <option value="all" ${st === 'all' ? 'selected' : ''}>全部 (${s.total || 0})</option>
    </select>
    <input id="dmKw" placeholder="品种 / 客户 / 厂家" value="${esc(kw)}">
    <button class="btn btn-sm btn-ghost" onclick="dmFilter()">查询</button>
    <span class="grow"></span>
    <span class="muted" style="font-size:12.5px">客户搜不到药时可自助登记，回复后自动推站内消息</span>
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><table><thead><tr>
    <th>单号</th><th>客户</th><th>求购品种</th><th>数量</th><th>状态</th><th>登记时间</th><th></th>
  </tr></thead><tbody>
  ${rows.map(x => `<tr>
    <td><b>${esc(x.no)}</b></td>
    <td>${esc(x.company || x.name || '')}<br><small class="muted">${esc(x.phone || '')}</small></td>
    <td>${esc(x.productName)}${x.spec ? `<br><small class="muted">${esc(x.spec)}</small>` : ''}${x.manufacturer ? `<br><small class="muted">${esc(x.manufacturer)}</small>` : ''}</td>
    <td>${esc(x.qty || '—')}</td>
    <td><span class="badge ${x.status === 'found' ? 'b-green' : x.status === 'closed' ? 'b-gray' : 'b-gold'}">${esc(x.statusText)}</span></td>
    <td><small>${new Date(x.createdAt).toLocaleString('zh-CN', { hour12: false })}</small></td>
    <td style="text-align:right"><button class="btn btn-sm btn-primary" onclick="openDemandReply('${x.id}')">处理</button></td>
  </tr>`).join('') || `<tr><td colspan="7"><div class="empty">${st === 'open' ? '暂无待找货的登记，客户在前台「求购登记」提交后会出现在这里' : '暂无该状态的记录'}</div></td></tr>`}
  </tbody></table></div>`;
}

function opsWakeForm(payload, title) {
  S.cache.opsWake = payload;
  openModal(`<h3>${esc(title)}</h3>
  <p class="muted" style="font-size:12.5px">发到客户「我的 → 消息通知」，客户打开就看见</p>
  <label style="display:block;margin-top:10px">标题</label>
  <input id="wkTitle" value="专属补货提醒" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <label style="display:block;margin-top:10px">内容</label>
  <textarea id="wkBody" rows="4" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">最近一批常用品种到货，价格有优势，需要我按你上月用量配一单吗？</textarea>
  <div style="margin-top:12px;display:flex;gap:10px"><button class="btn btn-primary" onclick="opsWakeSend()">发送</button><button class="btn btn-ghost" onclick="closeModal()">取消</button></div>`);
}
window.opsWakeOne = (uid, name) => opsWakeForm({ userIds: [uid] }, '给 ' + name + ' 发消息');
window.opsWakeSegAll = function () {
  const seg = S.cache.opsSeg || '';
  if (!seg) return toast('先在下面点一个分层，再群发该段客户');
  const name = { vip: '大客户', active: '活跃', sleep: '沉睡', risk: '流失风险', lost: '已流失', new0: '新客未开单', never: '从未下单' }[seg] || seg;
  opsWakeForm({ seg }, '唤醒「' + name + '」客户');
};
window.opsWakeSend = async function () {
  const title = ((($('#wkTitle') || {}).value) || '').trim();
  const text = ((($('#wkBody') || {}).value) || '').trim();
  if (title.length < 2) return toast('请填写标题');
  if (text.length < 2) return toast('请填写内容');
  try {
    const r = await api('/api/admin/ops/wake', { method: 'POST', body: Object.assign({}, S.cache.opsWake || {}, { title, text }) });
    toast('已发送给 ' + r.sent + ' 位客户');
    closeModal();
    if (S.page === 'ops') renderPage();
  } catch (e) { toast(e.message); }
};

/* ---------------- 客户分层 ---------------- */
window.opsSegPick = function (key) {
  S.cache.opsSeg = S.cache.opsSeg === key ? '' : key;
  if (S.page !== 'ops') { S.page = 'ops'; }
  S.tab.ops = 'seg';
  buildNav();
  renderPage();
};
window.opsBigAmount = function () {
  openModal(`<h3>大客户门槛</h3>
  <p class="muted" style="font-size:12.5px">累计采购额达到这个数的客户标记为「大客户」，回访优先级最高；不影响价格与权限。</p>
  <input id="opsBig" type="number" min="1" step="500" value="${S.cache.opsBig || 5000}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <div style="margin-top:12px"><button class="btn btn-primary" onclick="opsBigSave()">保存</button></div>`);
};
window.opsBigSave = async function () {
  const v = Number((($('#opsBig') || {}).value) || 0);
  if (!(v > 0)) return toast('请填大于 0 的金额');
  try {
    await api('/api/admin/ops/config', { method: 'PUT', body: { bigAmount: v } });
    S.cache.opsBig = v; toast('已保存'); closeModal(); renderPage();
  } catch (e) { toast(e.message); }
};

async function renderOpsSeg(page) {
  const seg = S.cache.opsSeg || '';
  const d = await api('/api/admin/ops/segments' + (seg ? '?seg=' + encodeURIComponent(seg) : ''));
  S.cache.opsBig = d.bigAmount;
  const rows = d.list || [];
  page.innerHTML = setTabs('ops', OPS_TABS, 'seg') + `
  <div class="toolbar">
    <span class="muted">客户 ${d.total} 家</span>
    <span class="muted">活跃率 <b>${d.activeRate}%</b></span>
    <span class="muted">大客户门槛 ¥${d.bigAmount}</span>
    <span class="grow"></span>
    <button class="btn btn-sm btn-ghost" onclick="opsBigAmount()">改门槛</button>
    <button class="btn btn-sm btn-primary" onclick="opsWakeSegAll()">按当前筛选群发</button>
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:10px;margin:12px 0">
    ${d.segments.map(s => `<a href="javascript:;" onclick="opsSegPick('${s.key}')" style="display:block;background:${seg === s.key ? '#16325b' : '#fff'};color:${seg === s.key ? '#fff' : '#16325b'};border:1px solid ${seg === s.key ? '#16325b' : '#e3e9f2'};border-radius:10px;padding:10px 12px;text-decoration:none">
      <div style="font-size:20px;font-weight:700">${s.count}</div>
      <div style="font-size:12.5px;opacity:.85">${esc(s.name)}</div>
      <div style="font-size:11.5px;opacity:.65">${money(s.amount)}</div></a>`).join('')}
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><table><thead><tr>
    <th>客户</th><th>分层</th><th>业务员</th><th>最近下单</th><th>未下单</th><th>累计</th><th>近 90 天</th><th>订单</th>
  </tr></thead><tbody>
  ${rows.map(x => `<tr>
    <td><b>${esc(x.display)}</b><br><small class="muted">${esc(x.phone || '')}</small></td>
    <td><span class="badge ${x.seg === 'vip' ? 'b-gold' : x.seg === 'lost' || x.seg === 'risk' ? 'b-gray' : 'b-green'}">${esc(x.segText)}</span></td>
    <td><small>${esc(x.salesName || '平台直营')}</small></td>
    <td><small>${x.lastAt ? new Date(x.lastAt).toLocaleDateString('zh-CN') : '—'}</small></td>
    <td>${gapText(x.lastGap)}</td>
    <td>${money(x.amount)}</td>
    <td>${money(x.amt90)}</td>
    <td>${x.orders}</td>
  </tr>`).join('') || '<tr><td colspan="8"><div class="empty">没有符合条件的客户</div></td></tr>'}
  </tbody></table></div>`;
}

/* ---------------- 动销看板 ---------------- */
window.opsSlowDays = function (n) { S.cache.opsSlowDays = n; renderPage(); };
async function renderOpsSlow(page) {
  const days = S.cache.opsSlowDays || 30;
  const d = await api('/api/admin/ops/slow?days=' + days);
  const s = d.summary || {};
  page.innerHTML = setTabs('ops', OPS_TABS, 'slow') + `
  <div class="toolbar">
    <div class="seg">${[7, 30, 60, 90].map(n => `<button class="${days === n ? 'on' : ''}" onclick="opsSlowDays(${n})">近 ${n} 天</button>`).join('')}</div>
    <span class="grow"></span><span class="muted" style="font-size:12.5px">${d.range.from} ~ ${d.range.to}</span>
  </div>
  <div class="kpi-grid kpi-4">
    <div class="kpi"><div class="label"><i>📦</i>在售品种</div><b>${s.onSaleCount}</b><small>区间有动销 ${s.soldCount} 个</small></div>
    <div class="kpi"><div class="label"><i>📈</i>动销率</div><b>${s.moveRate}%</b><small>有销量品种占在售比</small></div>
    <div class="kpi"><div class="label"><i>🧊</i>零动销</div><b>${s.dullCount}</b><small>占库存金额 ${s.dullShare}%</small></div>
    <div class="kpi"><div class="label"><i>💸</i>滞销占用</div><b>${money(s.dullValue)}</b><small>库存总额 ${money(s.stockValue)}</small></div>
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><div class="panel-head" style="padding:12px 14px 0"><h3>零动销品种</h3><span class="sub">按占用金额排序，前 40 个</span></div>
  <table><thead><tr><th>品种</th><th>库存</th><th>占用金额</th><th>近 90 天日均</th><th>周转天数</th></tr></thead><tbody>
  ${(d.dull || []).map(x => `<tr>
    <td><b>${esc(x.name)}</b>${x.spec ? `<br><small class="muted">${esc(x.spec)}</small>` : ''}</td>
    <td>${x.stock}</td><td><b>${money(x.value)}</b></td>
    <td>${x.day90 || 0}</td><td>${x.turnDays == null ? '不动销' : x.turnDays + ' 天'}</td>
  </tr>`).join('') || '<tr><td colspan="5"><div class="empty">区间内没有零动销品种</div></td></tr>'}
  </tbody></table></div>

  <div class="panel" style="padding:0;overflow:hidden"><div class="panel-head" style="padding:12px 14px 0"><h3>卖得最好</h3><span class="sub">按销售额</span></div>
  <table><thead><tr><th>品种</th><th>数量</th><th>销售额</th><th>毛利</th><th>毛利率</th></tr></thead><tbody>
  ${(d.top || []).map(x => `<tr><td>${esc(x.name)}</td><td>${x.qty}</td><td>${money(x.amount)}</td><td>${money(x.gross)}</td><td>${x.rate}%</td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">区间内没有成交</div></td></tr>'}
  </tbody></table></div>

  <div class="panel" style="padding:0;overflow:hidden"><div class="panel-head" style="padding:12px 14px 0"><h3>最赚钱</h3><span class="sub">按毛利额</span></div>
  <table><thead><tr><th>品种</th><th>销售额</th><th>毛利</th><th>毛利率</th></tr></thead><tbody>
  ${(d.topGross || []).map(x => `<tr><td>${esc(x.name)}</td><td>${money(x.amount)}</td><td><b>${money(x.gross)}</b></td><td>${x.rate}%</td></tr>`).join('') || '<tr><td colspan="4"><div class="empty">区间内没有成交</div></td></tr>'}
  </tbody></table></div>

  ${(d.slowTurn || []).length ? `<div class="panel" style="padding:0;overflow:hidden"><div class="panel-head" style="padding:12px 14px 0"><h3>转得最慢</h3><span class="sub">按近 90 天日均估算周转天数</span></div>
  <table><thead><tr><th>品种</th><th>库存</th><th>日均</th><th>预计卖完</th></tr></thead><tbody>
  ${d.slowTurn.map(x => `<tr><td>${esc(x.name)}</td><td>${x.stock}</td><td>${x.day90}</td><td>${x.turnDays == null ? '—' : x.turnDays + ' 天'}</td></tr>`).join('')}
  </tbody></table></div>` : ''}

  ${(d.hotLowMargin || []).length ? `<div class="panel"><div class="panel-head" style="margin-bottom:8px"><h3>卖得多但不赚钱</h3><span class="sub">毛利率低于 10%，看是否要调价或换规格</span></div>
  <table><thead><tr><th>品种</th><th>销售额</th><th>毛利率</th></tr></thead><tbody>
  ${d.hotLowMargin.map(x => `<tr><td>${esc(x.name)}</td><td>${money(x.amount)}</td><td><span class="badge b-gold">${x.rate}%</span></td></tr>`).join('')}
  </tbody></table></div>` : ''}`;
}

/* ---------------- 运营日报 ---------------- */
window.opsDayPick = function (v) { S.cache.opsDay = v; renderPage(); };
async function renderOpsDaily(page) {
  const day = S.cache.opsDay || '';
  const d = await api('/api/admin/ops/daily' + (day ? '?date=' + encodeURIComponent(day) : ''));
  const t = d.today || {}, cp = d.compare || {}, y = cp.yesterday || {}, lw = cp.lastWeek || {}, m = d.month || {}, ab = d.abnormal || {};
  page.innerHTML = setTabs('ops', OPS_TABS, 'daily') + `
  <div class="toolbar">
    <input type="date" value="${d.date}" onchange="opsDayPick(this.value)">
    <span class="muted">与 ${y.day} 比 ${opsMom(y.gmvMom, '销售额')}</span>
    <span class="muted">与上周同日 ${lw.day} 比 ${opsMom(lw.gmvMom, '销售额')}</span>
    <span class="grow"></span><span class="muted" style="font-size:12.5px">按已付款订单计</span>
  </div>
  <div class="kpi-grid kpi-4">
    <div class="kpi"><div class="label"><i>💰</i>销售额</div><b>${money(t.gmv)}</b><small>毛利 ${money(t.gross)} · ${t.grossRate}%</small></div>
    <div class="kpi"><div class="label"><i>🧾</i>订单数</div><b>${t.orders}</b><small>客单价 ${money(t.aov)}</small></div>
    <div class="kpi"><div class="label"><i>👥</i>成交客户</div><b>${t.customers}</b><small>新客 ${t.newCustomers} 家</small></div>
    <div class="kpi"><div class="label"><i>🔁</i>复购单</div><b>${t.repeatOrders}</b><small>占订单 ${t.repeatRate}%</small></div>
  </div>
  <div class="panel">
    <div class="panel-head" style="margin-bottom:10px"><h3>本月进度</h3><span class="sub">${m.start} 起至今</span></div>
    <div class="stat-strip">
      <span>本月 GMV <b>${money(m.gmv)}</b></span>
      <span>订单 <b>${m.orders}</b></span>
      <span>日均 <b>${money(m.avgDaily)}</b></span>
      <span>上月同期 <b>${money(m.prevGmv)}</b> ${opsMom(m.yoy, '')}</span>
    </div>
  </div>
  <div class="panel">
    <div class="panel-head" style="margin-bottom:10px"><h3>异常</h3><span class="sub">每天先看这四项</span></div>
    <div class="todo-grid">
      <a href="javascript:;" onclick="goTab('orders','paid')"><b>${ab.overShip || 0}</b><span>超 24h 未发货（${money(ab.overShipAmount || 0)}）</span></a>
      <a href="javascript:;" onclick="goTab('orders','monthly')"><b>${ab.monthlyOverdue || 0}</b><span>月结逾期（${money(ab.monthlyOverdueAmount || 0)}）</span></a>
      <a href="javascript:;" onclick="goTab('members','tickets')"><b>${ab.openTickets || 0}</b><span>待处理工单</span></a>
      <a href="javascript:;" onclick="goTab('orders','returns')"><b>${(ab.refunds || 0) + (ab.returns || 0)}</b><span>当日退款/退货</span></a>
    </div>
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><div class="panel-head" style="padding:12px 14px 0"><h3>当天卖得最好</h3><span class="sub">按销售额</span></div>
  <table><thead><tr><th>品种</th><th>数量</th><th>销售额</th></tr></thead><tbody>
  ${(t.topProducts || []).map(x => `<tr><td>${esc(x.name)}</td><td>${x.qty}</td><td>${money(x.amount)}</td></tr>`).join('') || '<tr><td colspan="3"><div class="empty">当天没有成交</div></td></tr>'}
  </tbody></table></div>
  <div class="panel" style="padding:0;overflow:hidden"><div class="panel-head" style="padding:12px 14px 0"><h3>业务员贡献</h3><span class="sub">当天</span></div>
  <table><thead><tr><th>业务员</th><th>订单</th><th>金额</th></tr></thead><tbody>
  ${(t.topSales || []).map(x => `<tr><td>${esc(x.name)}</td><td>${x.orders}</td><td>${money(x.amount)}</td></tr>`).join('') || '<tr><td colspan="3"><div class="empty">当天没有成交</div></td></tr>'}
  </tbody></table></div>`;
}

/* ================= 运营加速包 v9：限时秒杀 / 会员日 / 价格带 / 流失推送 ================= */

async function renderFlashAdmin(page, tabs) {
  const d = await api('/api/admin/flash');
  const rows = d.list || [];
  page.innerHTML = tabs + `
  <div class="stat-strip">
    <span>活动 <b>${d.count}</b> 个</span>
    <span>进行中 <b class="good">${d.running}</b> 个</span>
    <span class="grow"></span>
  </div>
  <div class="toolbar">
    <button class="btn btn-sm btn-primary" onclick="openFlashForm()">+ 新建秒杀</button>
    <span class="muted" style="font-size:12.5px">活动时段内客户下单自动按秒杀价结算；活动库存卖完自动置为「已售完」，前台不再露出</span>
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><table><thead><tr>
    <th>商品</th><th>挂牌价</th><th>秒杀价</th><th>让利</th><th>活动库存</th><th>时段</th><th>状态</th><th style="text-align:right">操作</th>
  </tr></thead><tbody>
  ${rows.map(x => {
    const off = x.listPrice > x.price ? (1 - x.price / x.listPrice) * 100 : 0;
    return `<tr>
      <td><b>${esc(x.product)}</b><br><small class="muted">${esc(x.spec || '—')}</small></td>
      <td>${money(x.listPrice)}</td>
      <td class="price">${money(x.price)}</td>
      <td>${off > 0 ? `<span class="badge b-green">-${off.toFixed(1)}%</span>` : '—'}</td>
      <td>${x.quota ? `${x.sold}/${x.quota}` : '不限（按库存）'}</td>
      <td><small>${esc(x.startText || '—')}<br>${esc(x.endText || '—')}</small></td>
      <td><span class="badge ${x.status === 'running' ? 'b-green' : (x.status === 'upcoming' ? 'b-gold' : 'b-gray')}">${esc(x.statusText)}</span></td>
      <td style="text-align:right">
        <button class="btn btn-sm btn-ghost" onclick="openFlashForm('${x.id}')">改</button>
        <button class="btn btn-sm btn-ghost" onclick="flashToggle('${x.id}')">${x.enabled ? '停用' : '启用'}</button>
        <button class="btn btn-sm btn-danger" onclick="flashDel('${x.id}')">删</button>
      </td></tr>`;
  }).join('') || '<tr><td colspan="8"><div class="empty">还没有秒杀活动，点「+ 新建秒杀」配一场</div></td></tr>'}
  </tbody></table></div>`;
}

window.openFlashForm = async function (id) {
  S.cache.fsPick = null;
  const list = id ? await api('/api/admin/flash') : null;
  const cur = id && list ? (list.list || []).find(x => x.id === id) : null;
  if (cur) S.cache.fsPick = { id: cur.productId, name: cur.product, price: cur.listPrice };
  openModal(`<h3>${cur ? '修改秒杀' : '新建秒杀'}</h3>
  <p class="muted" style="font-size:12.5px">秒杀价必须低于挂牌价；活动最长 30 天；客户下单按秒杀价结算</p>
  <label style="display:block;margin-top:10px">商品</label>
  <div style="display:flex;gap:8px"><input id="fsKw" placeholder="输入商品名称搜索" style="flex:1;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
    <button class="btn btn-sm btn-ghost" onclick="fsSearch()">搜索</button></div>
  <div id="fsResult" style="margin-top:8px;max-height:180px;overflow:auto"></div>
  <div id="fsPicked" style="margin-top:6px;font-size:13px">${cur ? `已选：${esc(cur.product)}（挂牌 ¥${Number(cur.listPrice).toFixed(2)}）` : '未选择商品'}</div>
  <label style="display:block;margin-top:10px">秒杀价</label>
  <input id="fsPrice" value="${cur ? cur.price : ''}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <label style="display:block;margin-top:10px">活动库存（留空=按商品库存）</label>
  <input id="fsQuota" value="${cur ? (cur.quota || '') : ''}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <label style="display:block;margin-top:10px">开始时间（北京时间，如 2026-12-16 20:00）</label>
  <input id="fsStart" value="${cur ? cur.startText : ''}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <label style="display:block;margin-top:10px">结束时间</label>
  <input id="fsEnd" value="${cur ? cur.endText : ''}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <label style="display:block;margin-top:10px">备注（可选）</label>
  <input id="fsNote" value="${cur ? esc(cur.note || '') : ''}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">
  <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px">
    <button class="btn btn-ghost" onclick="closeModal()">取消</button>
    <button class="btn btn-primary" onclick="flashSave('${cur ? cur.id : ''}')">保存</button></div>`);
};

window.fsSearch = async function () {
  const kw = ($('#fsKw').value || '').trim();
  if (kw.length < 1) return;
  const d = await api('/api/admin/products?keyword=' + encodeURIComponent(kw) + '&pageSize=20');
  const rows = d.list || d.products || [];
  $('#fsResult').innerHTML = rows.length ? rows.map(p => `<div style="padding:6px 8px;border-bottom:1px solid #f1f4f9;cursor:pointer" onclick="fsPick('${p.id}','${esc(p.name).replace(/'/g, '')}',${Number(p.price) || 0})">
      <b>${esc(p.name)}</b> <small class="muted">${money(p.price)} · 库存 ${p.stock}</small></div>`).join('')
    : '<div class="muted" style="font-size:13px;padding:6px">没有匹配商品</div>';
};

window.fsPick = function (id, name, price) {
  S.cache.fsPick = { id, name, price };
  $('#fsPicked').textContent = `已选：${name}（挂牌 ¥${Number(price).toFixed(2)}）`;
};

window.flashSave = async function (id) {
  const pick = S.cache.fsPick;
  if (!pick) return alert('请先搜索并选择商品');
  const body = {
    id: id || undefined,
    productId: pick.id,
    price: Number($('#fsPrice').value || 0),
    quota: Number($('#fsQuota').value || 0),
    startAt: ($('#fsStart').value || '').trim(),
    endAt: ($('#fsEnd').value || '').trim(),
    note: ($('#fsNote').value || '').trim()
  };
  try {
    await api('/api/admin/flash', { method: 'POST', body });
    closeModal(); toast('已保存'); renderPage();
  } catch (e) { alert(e.message || '保存失败'); }
};

window.flashToggle = async function (id) {
  await api('/api/admin/flash/' + id + '/toggle', { method: 'POST', body: {} });
  renderPage();
};

window.flashDel = async function (id) {
  if (!confirm('确定删除这场秒杀？')) return;
  await api('/api/admin/flash/' + id, { method: 'DELETE' });
  toast('已删除'); renderPage();
};

async function renderPromoDays(page, tabs) {
  const d = await api('/api/admin/promo-days');
  const c = d.config || {};
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const opts = (sel) => wd.map((n, i) => `<option value="${i}"${Number(sel) === i ? ' selected' : ''}>${n}</option>`).join('');
  const catOpts = ['<option value="">不设品类日</option>'].concat((d.cats || []).map(x => `<option value="${x.id}"${c.catId === x.id ? ' selected' : ''}>${esc(x.name)}</option>`)).join('');
  page.innerHTML = tabs + `
  <div class="panel">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="pdOn" ${c.on ? 'checked' : ''}> 开启周期折扣</label>
      <span class="muted" style="font-size:12.5px">今天是${d.weekdayText}（${d.today}）；折扣只影响结算价，客户看到的原价不变，下单自动让利</span>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-top:16px">
      <div><label>会员日</label><select id="pdWeek" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">${opts(c.memberWeekday)}</select></div>
      <div><label>会员日折扣（0.95 = 95 折）</label><input id="pdRate" value="${c.memberRate}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px"></div>
      <div><label>品类日</label><select id="pdCatWeek" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">${opts(c.catWeekday)}</select></div>
      <div><label>品类</label><select id="pdCat" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px">${catOpts}</select></div>
      <div><label>品类折扣（0.9 = 9 折）</label><input id="pdCatRate" value="${c.catRate}" style="width:100%;padding:8px;border:1px solid #dfe6ef;border-radius:8px"></div>
    </div>
    <div style="margin-top:16px"><button class="btn btn-primary" onclick="savePromoDays()">保存</button></div>
    <p class="muted" style="font-size:12.5px;margin-top:12px">规则：会员日与品类日同一天时取更低折扣，不叠加；与协议价、等级价比较后取最低，客户不会因为活动反而变贵。</p>
  </div>`;
}

window.savePromoDays = async function () {
  const body = {
    on: $('#pdOn').checked,
    memberWeekday: Number($('#pdWeek').value),
    memberRate: Number($('#pdRate').value),
    catWeekday: Number($('#pdCatWeek').value),
    catId: $('#pdCat').value,
    catRate: Number($('#pdCatRate').value)
  };
  try {
    await api('/api/admin/promo-days', { method: 'PUT', body });
    toast('已保存'); renderPage();
  } catch (e) { alert(e.message || '保存失败'); }
};

async function renderOpsPriceBand(page) {
  const days = S.cache.pbDays || 90;
  const d = await api('/api/admin/ops/priceband?days=' + days);
  const bands = d.bands || [];
  const maxSku = Math.max(1, ...bands.map(b => b.sku));
  const maxAmt = Math.max(1, ...bands.map(b => b.amount));
  page.innerHTML = setTabs('ops', OPS_TABS, 'priceband') + `
  <div class="toolbar">
    <select id="pbDays" onchange="pbDaysChange()">
      ${[30, 90, 180, 365].map(n => `<option value="${n}"${n === days ? ' selected' : ''}>近 ${n} 天</option>`).join('')}
    </select>
    <span class="muted" style="font-size:12.5px">看在售 SKU 与成交落在哪些价位段，找没覆盖的价格带</span>
  </div>
  <div class="panel" style="padding:0;overflow:hidden"><table><thead><tr>
    <th>价格带</th><th>SKU</th><th>零动销</th><th>库存金额</th><th>销量</th><th>销售额</th><th>毛利率</th><th style="width:26%">销售额分布</th>
  </tr></thead><tbody>
  ${bands.map(b => `<tr>
    <td><b>${esc(b.label)}</b></td>
    <td>${b.sku}<br><small class="muted">在售 ${b.onSale}</small></td>
    <td>${b.zero}${b.zeroRate != null ? `<br><small class="muted">${b.zeroRate}%</small>` : ''}</td>
    <td>${money(b.stockCost)}</td>
    <td>${b.qty}</td>
    <td>${money(b.amount)}</td>
    <td>${b.rate == null ? '<span class="muted">—</span>' : `<span class="badge ${b.rate >= 15 ? 'b-green' : (b.rate >= 5 ? 'b-gold' : 'b-red')}">${b.rate}%</span>`}</td>
    <td><div style="height:8px;background:#eef1f6;border-radius:4px"><i style="display:block;height:8px;width:${Math.round((b.amount / maxAmt) * 100)}%;background:#1b2a4a;border-radius:4px"></i></div>
      <small class="muted">SKU 占 ${Math.round((b.sku / maxSku) * 100)}%</small></td>
  </tr>`).join('')}
  </tbody></table></div>
  <div class="panel" style="margin-top:14px">
    <h3>成交品类结构</h3>
    <div style="margin-top:10px">${(d.cats || []).map(c => `<div style="display:flex;gap:10px;align-items:center;margin-bottom:6px">
      <span style="width:120px">${esc(c.name)}</span>
      <div style="flex:1;height:8px;background:#eef1f6;border-radius:4px"><i style="display:block;height:8px;width:${Math.round((c.amount / Math.max(1, d.cats[0].amount)) * 100)}%;background:#b8860b;border-radius:4px"></i></div>
      <span style="width:110px;text-align:right">${money(c.amount)}</span></div>`).join('') || '<span class="muted">近 ' + days + ' 天没有成交</span>'}</div>
  </div>`;
}

window.pbDaysChange = function () {
  S.cache.pbDays = Number($('#pbDays').value) || 90;
  renderPage();
};

window.pushChurn = async function () {
  if (!confirm('把流失客户按归属业务员推送到他们的站内消息？')) return;
  try {
    const r = await api('/api/admin/ops/churn/push', { method: 'POST', body: { days: 45, minAmount: 3000 } });
    toast(r.customers ? `已推送 ${r.customers} 家客户给 ${r.sent} 名业务员` + (r.unassigned ? `，${r.unassigned} 家未分配业务员` : '') : (r.message || '没有需要推送的客户'));
  } catch (e) { alert(e.message || '推送失败'); }
};
