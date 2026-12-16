/* 华阳自营商城 · 业务员工作台 */
const S = { token: localStorage.getItem('hy_sales_token') || '', user: null, page: 'dashboard', tab: {}, payMethod: 'online', cache: { customers: [], products: [], adminSales: [] }, cart: [], orderCustomer: '' };
const $ = (s, r = document) => r.querySelector(s);
const money = n => '¥' + Number(n || 0).toFixed(2);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = v => v ? new Date(v).toLocaleDateString('zh-CN') : '-';
const fmtTime = v => v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '-';
const dayLocal = ts => { const d = ts ? new Date(ts) : new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const todayText = () => dayLocal();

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
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 2400);
}
function openModal(html) { $('#modalBox').innerHTML = '<span class="close" onclick="closeModal()">×</span>' + html; $('#modalMask').classList.add('show'); }
function closeModal() { $('#modalMask').classList.remove('show'); }
window.closeModal = closeModal;
$('#modalMask').addEventListener('click', e => { if (e.target.id === 'modalMask') closeModal(); });

const MENU = [
  ['dashboard', '📊', '工作台'],
  ['radar', '📍', '客户雷达'],
  ['customers', '👥', '客户管理'],
  ['place', '🛒', '代客下单'],
  ['orders', '🧾', '我的订单'],
  ['performance', '📈', '业绩提成'],
  ['products', '📦', '商品库存'],
  ['visits', '📝', '拜访记录']
];
const TITLES = {
  dashboard: ['工作台', '我的客户、订单与今日待办'],
  radar: ['客户雷达', '就近找客户，拜访路上不空跑'],
  customers: ['客户管理', '维护客户档案、资质与归属'],
  place: ['代客下单', '帮客户选货、填地址并提交订单'],
  orders: ['我的订单', '跟踪代客订单与收款状态'],
  performance: ['业绩提成', '本月开单、回款与预估提成'],
  products: ['商品库存', '查看可售商品与实时库存'],
  visits: ['拜访记录', '客户回访、问题记录与下次跟进']
};
const STATUS_TEXT = { pending: '待付款', paid: '待发货', shipped: '已发货', completed: '已完成', cancelled: '已取消' };
const STATUS_BADGE = { pending: 'b-gold', paid: 'b-navy1', shipped: 'b-navy2', completed: 'b-navy3', cancelled: 'b-gray' };
function orderStatusText(o) {
  const base = STATUS_TEXT[o.status] || o.status;
  if (o.paymentMethod === 'monthly') {
    if (o.paymentStatus === 'settled') return base + ' · 已结';
    if (o.status === 'paid') return '月结待发货';
    if (o.status === 'shipped') return '已发货 · 未结';
    if (o.status === 'completed') return '已完成 · 未结';
  }
  return base;
}
function orderBadgeClass(o) {
  if (o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status !== 'cancelled') return 'b-gold';
  return STATUS_BADGE[o.status] || 'b-gray';
}

/* ---------------- 登录 ---------------- */
$('#loginBtn').onclick = async () => {
  try {
    const data = await api('/api/auth/login', { method: 'POST', body: { phone: $('#loginPhone').value.trim(), password: $('#loginPwd').value.trim() } });
    if (data.user.role !== 'sales') throw new Error('该账号不是业务员账号');
    S.token = data.token; S.user = data.user; localStorage.setItem('hy_sales_token', data.token);
    enterSales();
  } catch (e) { toast(e.message); }
};
window.logout = () => { S.token = ''; localStorage.removeItem('hy_sales_token'); location.reload(); };

async function boot() {
  if (!S.token) return;
  try {
    const d = await api('/api/sales/profile');
    S.user = d.profile; enterSales();
  } catch { S.token = ''; localStorage.removeItem('hy_sales_token'); }
}
function enterSales() {
  $('#loginGate').hidden = true;
  $('#salesShell').hidden = false;
  $('#salesName').textContent = S.user.name;
  buildNav(); go(S.page);
}
function buildNav() {
  $('#sideNav').innerHTML = MENU.map(([k, ico, name]) => `<a href="javascript:;" data-k="${k}" class="${S.page === k ? 'on' : ''}"><span class="ico">${ico}</span>${name}</a>`).join('');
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
window.go = go;
window.switchTab = (page, k) => { S.tab[page] = k; renderPage(); };

function setTabs(page, tabs, active) {
  return `<div class="tabs">${tabs.map(([k, t]) => `<div class="tab${active === k ? ' on' : ''}" onclick="switchTab('${page}','${k}')">${t}</div>`).join('')}</div>`;
}

/* 渲染序号：快速切换页面时，避免上一次异步渲染的结果覆盖当前页面 */
let renderSeq = 0;

async function renderPage() {
  const page = $('#page');
  const seq = ++renderSeq;
  page.innerHTML = '<div class="empty">加载中…</div>';
  try {
    if (S.page === 'dashboard') await renderDashboard(page);
    else if (S.page === 'radar') await renderRadar(page);
    else if (S.page === 'customers') await renderCustomers(page);
    else if (S.page === 'place') await renderPlace(page);
    else if (S.page === 'orders') await renderOrders(page);
    else if (S.page === 'performance') await renderPerformance(page);
    else if (S.page === 'products') await renderProducts(page);
    else if (S.page === 'visits') await renderVisits(page);
  } catch (e) {
    if (seq === renderSeq) page.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    if (String(e.message).includes('权限') || String(e.message).includes('登录')) {
      S.token = ''; localStorage.removeItem('hy_sales_token'); setTimeout(() => location.reload(), 800);
    }
  }
  decorateTables();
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

/* ---------------- 工作台 ---------------- */
async function renderDashboard(page) {
  const d = await api('/api/sales/overview');
  let rep = { horizon: 7, count: 0, list: [] };
  try { rep = await api('/api/sales/replenish?horizon=7'); } catch (e) { }
  const c = d.cards;
  const max = Math.max(1, ...d.recent.map(o => o.pay));
  page.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi"><div class="label"><i>👥</i>我的客户</div><b>${c.customers}</b><small>已归属我的客户账号</small></div>
      <div class="kpi"><div class="label"><i>💰</i>本月开单</div><b>${money(c.monthAmount)}</b><small>${c.monthOrders} 笔订单</small></div>
      <div class="kpi"><div class="label"><i>💵</i>待收款</div><b>${money(d.stats.pendingAmount)}</b><small>已回款 ${money(d.stats.paidAmount)}</small></div>
      <div class="kpi"><div class="label"><i>🎯</i>预估提成</div><b>${money(c.commission)}</b><small>按已回款 ${d.stats.rate}% 计算</small></div>
    </div>
    <div class="quick-grid">
      <div class="quick-card" onclick="go('radar')"><span class="qico">📍</span><div><b>客户雷达</b><small>看看附近还有哪些诊所</small></div></div>
      <div class="quick-card" onclick="go('place')"><span class="qico">🛒</span><div><b>代客下单</b><small>帮客户快速补货</small></div></div>
      <div class="quick-card" onclick="go('customers')"><span class="qico">👤</span><div><b>新增客户</b><small>建档并分配归属</small></div></div>
      <div class="quick-card" onclick="go('visits')"><span class="qico">📝</span><div><b>登记拜访</b><small>记录问题与下次跟进</small></div></div>
      <div class="quick-card" onclick="go('orders')"><span class="qico">🚚</span><div><b>订单跟踪</b><small>${c.pendingShip} 笔待发货</small></div></div>
    </div>
    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>最近代客订单</h3><span class="sub">最新 5 笔</span></div>
        <table><thead><tr><th>订单</th><th>客户</th><th>金额</th><th>状态</th><th>时间</th></tr></thead>
        <tbody>${d.recent.map(o => `<tr>
          <td><b>${o.orderNo}</b><br><small class="muted">${o.items.reduce((s, i) => s + i.qty, 0)} 件</small></td>
          <td>${esc(o.customerName || (o.address || {}).name || '-')}</td>
          <td class="price">${money(o.pay)}</td>
          <td><span class="badge ${orderBadgeClass(o)}">${orderStatusText(o)}</span></td>
          <td class="muted">${fmtDate(o.createdAt)}</td>
        </tr>`).join('') || '<tr><td colspan="5"><div class="empty-compact">还没有代客订单，去“代客下单”开第一单</div></td></tr>'}</tbody></table>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>7 天内待跟进</h3><span class="sub">共 ${c.pendingVisits} 个</span></div>
        ${d.visits.map(v => `<div class="visit-item">
          <div class="visit-date">${esc(v.nextAt || '待定')}</div>
          <div class="visit-body"><b>${esc(v.customerName)}</b>${v.company ? ` <small class="muted">${esc(v.company)}</small>` : ''}<p>${esc(v.content)}</p></div>
        </div>`).join('') || '<div class="empty-compact">近 7 天没有待跟进客户</div>'}
        <button class="btn btn-sm btn-ghost mt16" style="width:100%" onclick="go('visits')">查看全部拜访记录</button>
      </div>
    </div>
    <div class="panel mt16" style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
      <div style="flex:1;min-width:220px"><b>我的专属分享码</b><p class="muted" style="font-size:12.5px;margin:4px 0 0">客户扫码进店后自动带上你的邀请码，注册即归属你的客户池。</p></div>
      <span class="badge b-green" style="font-size:14px">${esc(S.user.salesCode || '未设置')}</span>
      <button class="btn btn-primary btn-sm" onclick="openShare()">生成分享海报</button>
    </div>
    <div class="panel mt16">
      <div class="panel-head"><h3>我的客户该补货了</h3><span class="sub">未来 ${rep.horizon || 7} 天 · ${rep.count || 0} 家</span></div>
      ${(rep.list || []).length ? `<table><thead><tr><th>客户</th><th>该补品种</th><th>预计金额</th><th></th></tr></thead>
      <tbody>${rep.list.map(x => `<tr>
        <td><b>${esc(x.name)}</b><br><small class="muted">${esc(x.phone)}</small></td>
        <td style="max-width:340px">${x.items.map(i => `<span class="tag" title="${esc(i.spec)}">${esc(i.name)} ${i.qty}件${i.source === 'monthly' ? ' · 月度' : (i.daysLeft <= 0 ? ' · 已到' : ' · ' + i.daysLeft + '天')}</span>`).join(' ')}</td>
        <td class="price">${money(x.amount)}</td>
        <td><button class="btn btn-sm btn-primary" onclick="placeFor('${x.userId}')">代客下单</button></td>
      </tr>`).join('')}</tbody></table>` : '<div class="empty-compact">未来 7 天没有需要补货的客户。客户同一品种买过 2 次、或后台设了月度用量后，这里会自动出现。</div>'}
    </div>`;
}
window.placeFor = id => { S.orderCustomer = id; go('place'); };
window.openShare = () => {
  const code = S.user.salesCode || '';
  if (!code) return toast('账号还没有邀请码，请联系管理员设置');
  const url = location.origin + '/?ref=' + encodeURIComponent(code);
  const cv = document.createElement('canvas');
  const W = 560, H = 780; cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const grad = g.createLinearGradient(0, 0, W, 260);
  grad.addColorStop(0, '#16325b'); grad.addColorStop(1, '#2f6f9e');
  g.fillStyle = grad; g.fillRect(0, 0, W, 260);
  g.fillStyle = '#fff'; g.font = 'bold 34px "Microsoft YaHei",sans-serif';
  g.fillText('华阳自营商城', 36, 78);
  g.font = '20px "Microsoft YaHei",sans-serif'; g.fillStyle = 'rgba(255,255,255,.88)';
  g.fillText('正品直供 · 自营仓直发 · 满 99 包邮', 36, 116);
  g.font = '22px "Microsoft YaHei",sans-serif'; g.fillStyle = '#fff';
  g.fillText('业务员 ' + S.user.name + ' 诚邀您进店选购', 36, 172);
  g.font = '18px "Microsoft YaHei",sans-serif'; g.fillStyle = 'rgba(255,255,255,.8)';
  g.fillText('扫一扫，首次注册即享新人券', 36, 206);
  g.fillStyle = '#fff'; g.beginPath();
  if (g.roundRect) g.roundRect(40, 220, W - 80, 460, 24); else g.rect(40, 220, W - 80, 460);
  g.fill();
  const qrSize = 300, qx = (W - qrSize) / 2, qy = 260;
  try {
    const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
    const n = qr.getModuleCount(), cell = Math.floor(qrSize / (n + 2)), real = cell * n;
    const ox = qx + (qrSize - real) / 2, oy = qy + (qrSize - real) / 2;
    g.fillStyle = '#17212e';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(ox + c * cell, oy + r * cell, cell, cell);
  } catch (e) { }
  g.fillStyle = '#17212e'; g.font = 'bold 26px "Microsoft YaHei",sans-serif'; g.textAlign = 'center';
  g.fillText('邀请码 ' + code, W / 2, 612);
  g.fillStyle = '#6b7a8d'; g.font = '18px "Microsoft YaHei",sans-serif';
  g.fillText('客服 0759-8888888', W / 2, 648);
  g.textAlign = 'left';
  g.fillStyle = '#16325b'; g.font = '18px "Microsoft YaHei",sans-serif';
  g.fillText('保存后发到微信群 / 打印贴店，客户扫码即建档归属', 36, 730);
  const dataUrl = cv.toDataURL('image/png');
  window.__sharePoster = dataUrl;
  openModal(`<h3>我的分享海报</h3>
    <p class="muted" style="font-size:12.5px">邀请码 ${esc(code)} · 客户扫码注册后自动归属你</p>
    <img src="${dataUrl}" style="width:100%;max-width:300px;display:block;margin:10px auto;border:1px solid #e5e9e7;border-radius:10px">
    <div style="display:flex;gap:10px;justify-content:center">
      <button class="btn btn-primary" onclick="downloadShare()">保存图片</button>
      <button class="btn btn-ghost" onclick="navigator.clipboard.writeText('${url}').then(()=>toast('链接已复制')).catch(()=>toast('${url}'))">复制链接</button>
    </div>`);
};
window.downloadShare = () => {
  const a = document.createElement('a');
  a.href = window.__sharePoster;
  a.download = '华阳商城_分享_' + (S.user.salesCode || '') + '.png';
  a.click();
};

/* ---------------- 客户管理 ---------------- */
function licenseTag(c) {
  if (!c.licenseExpiry) return '<small class="license-warn">未登记许可证</small>';
  const days = Math.ceil((new Date(c.licenseExpiry + 'T23:59:59').getTime() - Date.now()) / 864e5);
  if (days < 0) return `<small class="license-warn">许可证已过期</small>`;
  if (days <= 30) return `<small class="license-warn">${days} 天后到期</small>`;
  return `<small class="license-ok">有效期至 ${esc(c.licenseExpiry)}</small>`;
}
/* ---------------- 客户雷达 ---------------- */
const GEO_KEY = 'hy_sales_geo';
function loadGeo() {
  try {
    const g = JSON.parse(localStorage.getItem(GEO_KEY) || 'null');
    if (g && Number.isFinite(g.lat) && Date.now() - (g.at || 0) < 30 * 60000) return g;
  } catch (e) { /* 忽略 */ }
  return null;
}
function getPos(force) {
  return new Promise((resolve, reject) => {
    const cached = loadGeo();
    if (cached && !force) return resolve(cached);
    if (!navigator.geolocation) return reject(new Error('当前浏览器不支持定位，请用手机浏览器打开本页'));
    let done = false;
    /* 兜底计时器：部分浏览器不弹授权框也不回调，不能让页面一直转圈 */
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      if (cached) return resolve({ ...cached, stale: true });
      reject(new Error('定位超时：浏览器可能没弹授权框，或位置信号弱。请在浏览器里允许本站定位后点「重新定位」，也可先到客户门店再试'));
    }, 13000);
    navigator.geolocation.getCurrentPosition(
      pos => {
        if (done) return;
        done = true; clearTimeout(timer);
        const g = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy || 0), at: Date.now() };
        localStorage.setItem(GEO_KEY, JSON.stringify(g));
        resolve(g);
      },
      err => {
        if (done) return;
        done = true; clearTimeout(timer);
        if (cached && err.code !== 1) return resolve({ ...cached, stale: true });
        reject(new Error(err.code === 1 ? '定位权限被拒绝，请在浏览器设置里允许本站获取位置' : '定位失败，请到室外或开阔处重试'));
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  });
}
const kmText = m => (m == null ? '-' : (m < 1000 ? m + ' m' : (m / 1000).toFixed(1) + ' km'));
/* WGS84 → GCJ-02，用于高德导航，避免国内地图偏移 100~500 米 */
function wgs2gcj(lat, lng) {
  const a = 6378245.0, ee = 0.00669342162296594323;
  const outChina = lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
  if (outChina) return { lat, lng };
  const tLat = (x, y) => {
    let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
    r += (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3;
    r += (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
    return r;
  };
  const tLng = (x, y) => {
    let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
    r += (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3;
    r += (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3;
    return r;
  };
  let dLat = tLat(lng - 105, lat - 35), dLng = tLng(lng - 105, lat - 35);
  const radLat = lat / 180 * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sq = Math.sqrt(magic);
  dLat = (dLat * 180) / ((a * (1 - ee)) / (magic * sq) * Math.PI);
  dLng = (dLng * 180) / (a / sq * Math.cos(radLat) * Math.PI);
  return { lat: lat + dLat, lng: lng + dLng };
}

async function renderRadar(page) {
  const radius = S.cache.radarRadius || 3000;
  const scope = S.cache.radarScope || 'all';
  page.innerHTML = `
    <div class="radar-loc" id="radarLoc"><span class="dot off"></span><span id="radarLocTxt">正在获取定位…</span><span class="grow"></span><button class="btn btn-sm btn-ghost" onclick="radarRelocate()">重新定位</button></div>
    <div class="radar-bar">
      <div class="radar-seg">${[1000, 3000, 5000, 10000].map(r => `<button class="${radius === r ? 'on' : ''}" onclick="setRadarRadius(${r})">${r / 1000} km</button>`).join('')}</div>
      <div class="radar-seg"><button class="${scope === 'all' ? 'on' : ''}" onclick="setRadarScope('all')">全部客户</button><button class="${scope === 'mine' ? 'on' : ''}" onclick="setRadarScope('mine')">只看我的</button></div>
      <span class="grow"></span>
      <span class="muted" id="radarStat" style="font-size:12.5px"></span>
    </div>
    <div class="radar-grid">
      <div class="panel radar-canvas" id="radarMap"><div class="empty-compact">雷达图加载中…</div></div>
      <div class="panel radar-list" id="radarList"><div class="empty-compact">加载中…</div></div>
    </div>
    <div class="panel" id="radarSuggest" style="margin-top:14px"></div>`;
  const seq = renderSeq;
  try {
    const geo = await getPos(false);
    if (seq !== renderSeq) return;
    await loadRadar(geo, seq);
  } catch (e) {
    if (seq !== renderSeq) return;
    const locTxt = $('#radarLocTxt');
    if (locTxt) locTxt.innerHTML = `<b>未获取定位</b> · ${esc(e.message)}`;
    const listBox = $('#radarList');
    if (listBox) listBox.innerHTML = `<div class="empty-compact">${esc(e.message)}<div style="margin-top:12px"><button class="btn btn-sm btn-primary" onclick="radarRelocate()">再试一次</button></div></div>`;
    const mapBox = $('#radarMap');
    if (mapBox) mapBox.innerHTML = `<div class="empty-compact">拿到定位后这里会显示客户分布雷达图<br><span style="font-size:12px">也可以在「客户管理」里给客户点「定位」，之后无需现场定位也能看附近客户</span></div>`;
  }
}

async function loadRadar(geo, seq) {
  const radius = S.cache.radarRadius || 3000;
  const scope = S.cache.radarScope || 'all';
  const d = await api(`/api/sales/radar?lat=${geo.lat}&lng=${geo.lng}&radius=${radius}&scope=${scope}`);
  if (seq !== undefined && seq !== renderSeq) return;
  S.cache.radar = d;
  const locTxt = $('#radarLocTxt');
  if (locTxt) locTxt.innerHTML = `<b>已定位</b> · ${d.origin.lat.toFixed(5)}, ${d.origin.lng.toFixed(5)}${geo.accuracy ? ` · 精度 ±${geo.accuracy} 米` : ''} · 缓存 30 分钟`;
  page_dot_on();
  const stat = $('#radarStat');
  if (stat) stat.textContent = `半径 ${radius / 1000} km 内 ${d.stats.count} 家 · 我的 ${d.stats.mine} · 他人 ${d.stats.other} · 最近 ${kmText(d.stats.nearest)}`;
  const map = $('#radarMap');
  if (map) map.innerHTML = radarSvg(d) + `<div class="radar-legend"><span><i style="background:#16325b"></i>我的客户</span><span><i style="background:#c9a35a"></i>他人客户</span><span><i style="background:#fff;border:1px dashed #9fb3ab"></i>坐标估算</span></div>`;
  const list = $('#radarList');
  if (list) {
    list.innerHTML = `<div class="panel-head"><h3>附近客户</h3><span class="sub">按距离由近到远</span></div>` + (d.list.map(r => radarRow(r)).join('') || '<div class="empty-compact">这个范围内没有客户，试试放大半径</div>');
  }
  const sug = $('#radarSuggest');
  if (sug) {
    sug.innerHTML = d.suggest.length
      ? `<div class="panel-head"><h3>顺路推荐</h3><span class="sub">他人负责、久未拜访、距离近</span></div>` + d.suggest.map(s => `<div class="sug-item"><div class="r"><b>${esc(s.name)}${s.company ? ' · ' + esc(s.company) : ''}</b><span>${esc(s.reason)}</span></div><button class="btn btn-sm btn-ghost" onclick="radarNavFor('${s.id}')">导航过去</button></div>`).join('')
      : `<div class="panel-head"><h3>顺路推荐</h3><span class="sub">暂无</span></div><div class="empty-compact">附近没有他人负责的客户${d.stats.unlocatedMine ? `；另有 ${d.stats.unlocatedMine} 家我的客户未定位` : ''}</div>`;
  }
}
function page_dot_on() { const dot = document.querySelector('#radarLoc .dot'); if (dot) dot.classList.remove('off'); }
function radarRow(r) {
  const est = r.precision === 'region';
  const tag = r.mine ? '<em>我的客户</em>' : `<em class="other">${esc(r.salesName)}</em>`;
  const estTag = est ? '<em class="est">坐标估算</em>' : '';
  const visit = r.lastVisitAt ? `${r.visitDays === 0 ? '今天' : r.visitDays + ' 天前'}拜访` : '从未拜访';
  const dTxt = r.precision === 'region' ? (r.distance < 300 ? '同区' : '≈' + kmText(r.distance).replace(' ', '')) : kmText(r.distance);
  return `<div class="row-d">
    <div class="dist"><b>${dTxt}</b><small>${r.precision === 'region' ? '估算' : r.bearing + '°'}</small></div>
    <div class="radar-info">
      <div class="nm">${esc(r.name)}${r.company ? ' · ' + esc(r.company) : ''}${tag}${estTag}</div>
      <p>${esc(r.region || '未填区域')}${r.detail ? ' ' + esc(r.detail) : ''}</p>
      <p>${visit} · ${r.orderCount} 单${r.amount != null ? ' · 累计 ' + money(r.amount) : ''}</p>
    </div>
    <div class="radar-acts">
      <button class="btn btn-sm btn-ghost" onclick="radarNavFor('${r.id}')">导航</button>
      ${r.mine ? `<button class="btn btn-sm btn-ghost" onclick="openVisit('${r.id}')">拜访</button><button class="btn btn-sm btn-primary" onclick="startOrder('${r.id}')">代下单</button>` : ''}
      ${r.mine && r.precision !== 'gps' ? `<button class="btn btn-sm btn-ghost" onclick="radarFix('${r.id}')">校准坐标</button>` : ''}
    </div>
  </div>`;
}
function radarSvg(d) {
  const C = 165, R = 138;
  const rings = [1, 2, 3].map(i => {
    const rr = R * i / 3;
    const km = (d.radius * i / 3) / 1000;
    return `<circle cx="${C}" cy="${C}" r="${rr.toFixed(1)}" fill="none" stroke="#e8efeb" stroke-dasharray="${i === 3 ? '0' : '3 4'}"/>
      <text x="${C + 5}" y="${(C - rr + 11).toFixed(1)}" font-size="9.5" fill="#a8b5af">${km >= 1 ? km.toFixed(km % 1 ? 1 : 0) + 'km' : Math.round(km * 1000) + 'm'}</text>`;
  }).join('');
  const pts = d.list.map(r => {
    const th = Number(r.bearing || 0) * Math.PI / 180;
    const rr = R * Math.min(1, r.distance / d.radius);
    const x = C + rr * Math.sin(th), y = C - rr * Math.cos(th);
    const est = r.precision === 'region';
    const fill = r.mine ? '#16325b' : '#c9a35a';
    const style = est ? `fill="#fff" stroke="${fill}" stroke-dasharray="2 2"` : `fill="${fill}" stroke="#fff" stroke-width="1"`;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.mine ? 5 : 4.2}" ${style}><title>${esc(r.name)} · ${kmText(r.distance)}</title></circle>`;
  }).join('');
  return `<svg viewBox="0 0 330 330" xmlns="http://www.w3.org/2000/svg">
    ${rings}
    <line x1="${C - R}" y1="${C}" x2="${C + R}" y2="${C}" stroke="#f2f6f4"/>
    <line x1="${C}" y1="${C - R}" x2="${C}" y2="${C + R}" stroke="#f2f6f4"/>
    <text x="${C}" y="${C - R - 8}" font-size="10" fill="#b8c4be" text-anchor="middle">北</text>
    <circle cx="${C}" cy="${C}" r="9" fill="rgba(47,154,125,.14)"/>
    <circle cx="${C}" cy="${C}" r="4" fill="#2f6f9e" stroke="#fff" stroke-width="1.5"/>
    ${pts}
  </svg>`;
}
window.setRadarRadius = r => { S.cache.radarRadius = r; renderPage(); };
window.setRadarScope = s => { S.cache.radarScope = s; renderPage(); };
window.radarRelocate = async () => {
  try { const g = await getPos(true); toast('已重新定位'); await loadRadar(g); }
  catch (e) { toast(e.message); }
};
window.radarNavFor = id => {
  const r = ((S.cache.radar || {}).list || []).find(x => x.id === id);
  if (!r || r.lat == null) return toast('该客户还没有坐标');
  const g = wgs2gcj(Number(r.lat), Number(r.lng));
  const nm = encodeURIComponent((r.company || r.name) + (r.precision === 'region' ? '（区级估算，可能不准）' : ''));
  window.open(`https://uri.amap.com/marker?position=${g.lng.toFixed(6)},${g.lat.toFixed(6)}&name=${nm}&coordinate=gaode&callnative=1`, '_blank');
};
window.radarNav = (distance, name) => {
  const near = ((S.cache.radar || {}).list || []).filter(x => Math.abs(x.distance - distance) < 5)[0];
  if (!near) return toast('未找到该客户坐标');
  radarNavFor(near.id);
};
/* 校准：把当前定位写回客户档案 */
window.radarFix = async id => {
  try {
    const g = await getPos(true);
    const d = await api('/api/sales/customers/' + id + '/geo', { method: 'PUT', body: { lat: g.lat, lng: g.lng, accuracy: g.accuracy, src: 'gps' } });
    toast('客户坐标已校准');
    await loadRadar(g);
  } catch (e) { toast(e.message); }
};

async function renderCustomers(page) {
  const d = await api('/api/sales/customers');
  S.cache.customers = d.list;
  page.innerHTML = `
    <div class="toolbar">
      <input id="custKeyword" placeholder="搜索客户名称 / 手机号 / 单位" oninput="filterCustomers(this.value)">
      <span class="grow"></span>
      <span class="muted" style="font-size:12.5px">共 ${d.list.length} 个客户</span>
      <button class="btn btn-sm btn-primary" onclick="openCustomer()">＋ 新增客户</button>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>客户</th><th>手机号</th><th>单位 / 资质</th><th>订单 / 累计</th><th>最近下单</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(c => `<tr data-name="${esc((c.name + ' ' + c.phone + ' ' + c.company).toLowerCase())}">
        <td><b>${esc(c.name)}</b><br><small class="muted">${esc(c.region || '未填写区域')}</small></td>
        <td>${esc(c.phone)}</td>
        <td>${esc(c.company || '-')}<br>${licenseTag(c)}${c.bizType === 'commercial' ? '<br><small class="muted">商业公司</small>' : '<br><small class="muted">第三终端</small>'}${c.monthlyEnabled ? `<br><small class="credit-ok">月结 ${money(c.creditAvailable)} / ${money(c.creditLimit)} · ${c.creditDays}天</small>` : '<br><small class="muted">现款结算</small>'}</td>
        <td>${c.orderCount} 单<br><span class="price">${money(c.amount)}</span></td>
        <td class="muted">${c.lastOrderAt ? fmtDate(c.lastOrderAt) : '暂无'}</td>
        <td style="text-align:right">
          <button class="btn btn-sm btn-primary" onclick="startOrder('${c.id}')">代下单</button>
          <button class="btn btn-sm btn-ghost" onclick="openVisit('${c.id}')">拜访</button>
          <button class="btn btn-sm btn-ghost" onclick="editCustomer('${c.id}')">编辑</button>
        </td>
      </tr>`).join('') || '<tr><td colspan="6"><div class="empty">还没有客户，点击“新增客户”开始建档</div></td></tr>'}</tbody></table>
    </div>`;
}
window.filterCustomers = keyword => {
  const k = String(keyword || '').trim().toLowerCase();
  document.querySelectorAll('tbody tr[data-name]').forEach(tr => { tr.style.display = tr.dataset.name.includes(k) ? '' : 'none'; });
};
function customerForm(c) {
  const v = c || {};
  const hasGeo = v.lat != null && v.lng != null;
  S.cache.formGeo = hasGeo ? { lat: Number(v.lat), lng: Number(v.lng), src: v.geoSrc || 'manual' } : null;
  const geoText = hasGeo ? `${Number(v.lat).toFixed(5)}, ${Number(v.lng).toFixed(5)}${v.geoSrc === 'region' ? '（区级估算）' : ''}` : '';
  openModal(`<h3>${c ? '编辑客户' : '新增客户'}</h3>
    ${c ? `<div class="mini-note">支付方式：${c.monthlyEnabled ? `月结 · 额度 ${money(c.creditLimit)} · 已用 ${money(c.creditUsed)} · 账期 ${c.creditDays} 天` : '现款结算'}（月结由后台授信，业务员不可修改）</div>` : '<div class="mini-note">新客户默认现款结算，如需月结请由管理员在后台授信。</div>'}
    <div class="row2">
      <div class="field"><label>客户名称</label><input id="cuName" value="${esc(v.name || '')}" placeholder="联系人姓名"></div>
      <div class="field"><label>手机号（登录账号）</label><input id="cuPhone" value="${esc(v.phone || '')}" placeholder="11 位手机号"></div>
    </div>
    ${c ? '' : '<div class="field"><label>初始密码（留空默认 123456）</label><input id="cuPwd" placeholder="至少 6 位"></div>'}
    <div class="row2">
      <div class="field"><label>单位名称</label><input id="cuCompany" value="${esc(v.company || '')}" placeholder="诊所 / 药房名称"></div>
      <div class="field"><label>客户类型</label><select id="cuBizType">
        <option value="terminal" ${v.bizType !== 'commercial' ? 'selected' : ''}>第三终端（药店、诊所、卫生站）</option>
        <option value="commercial" ${v.bizType === 'commercial' ? 'selected' : ''}>商业公司（调拨批发）</option>
      </select></div>
    </div>
    <div class="field"><label>许可证号</label><input id="cuLicense" value="${esc(v.licenseNo || '')}" placeholder="药品经营许可证号"></div>
    <div class="row2">
      <div class="field"><label>许可证到期日</label><input id="cuExpiry" type="date" value="${esc(v.licenseExpiry || '')}"></div>
      <div class="field"><label>区域</label><input id="cuRegion" value="${esc(v.region || '')}" placeholder="如 广东省 湛江市 赤坎区"></div>
    </div>
    <div class="field"><label>详细地址</label><input id="cuDetail" value="${esc(v.detail || '')}" placeholder="街道、门牌、楼层"></div>
    <div class="field"><label>坐标（客户雷达就近排序用）</label>
      <div style="display:flex;gap:8px">
        <input id="cuGeo" readonly value="${geoText}" placeholder="到店后点右侧按钮取一次即可">
        <button class="btn btn-sm btn-ghost" style="flex:none" onclick="useMyPos()">取当前位置</button>
      </div>
      <p class="muted" style="font-size:11.5px;margin-top:6px">只填到手会按区域估一个点；在客户店里点「取当前位置」最准，误差 10 米内。</p>
    </div>
    <div class="field"><label>备注</label><textarea id="cuNote" placeholder="经营品类、账期、注意事项等">${esc(v.note || '')}</textarea></div>
    <button class="btn btn-primary" onclick="saveCustomer(${c ? `'${c.id}'` : 'null'})">${c ? '保存修改' : '创建客户'}</button>`);
}
window.openCustomer = () => customerForm(null);
window.editCustomer = id => customerForm((S.cache.customers || []).find(c => c.id === id));
window.useMyPos = async () => {
  try {
    const g = await getPos(true);
    S.cache.formGeo = { lat: g.lat, lng: g.lng, src: 'gps' };
    const el = $('#cuGeo'); if (el) el.value = `${g.lat.toFixed(5)}, ${g.lng.toFixed(5)} · 精度 ±${g.accuracy} 米`;
    toast('已取当前位置');
  } catch (e) { toast(e.message); }
};
window.saveCustomer = async id => {
  const body = {
    name: $('#cuName').value.trim(), phone: $('#cuPhone').value.trim(), company: $('#cuCompany').value.trim(),
    bizType: ($('#cuBizType') || {}).value || 'terminal',
    licenseNo: $('#cuLicense').value.trim(), licenseExpiry: $('#cuExpiry').value,
    region: $('#cuRegion').value.trim(), detail: $('#cuDetail').value.trim(), note: $('#cuNote').value.trim()
  };
  const g = S.cache.formGeo;
  if (g && Number.isFinite(g.lat) && Number.isFinite(g.lng)) { body.lat = g.lat; body.lng = g.lng; body.geoSrc = g.src; }
  if (!id && $('#cuPwd').value.trim()) body.password = $('#cuPwd').value.trim();
  try {
    const d = id ? await api('/api/sales/customers/' + id, { method: 'PUT', body }) : await api('/api/sales/customers', { method: 'POST', body });
    closeModal();
    toast(id ? '客户资料已更新' : `客户已创建${d.initialPassword ? '，初始密码 ' + d.initialPassword : ''}`);
    renderPage();
  } catch (e) { toast(e.message); }
};

/* ---------------- 代客下单 ---------------- */
function captureAddress() {
  if (!$('#poName')) return;
  S.cache.addr = { name: $('#poName').value, phone: $('#poPhone').value, region: $('#poRegion').value, detail: $('#poDetail').value };
}
window.changeOrderCustomer = id => {
  S.orderCustomer = id; S.cache.addr = null; S.payMethod = 'online'; S.cache.orderPhoto = '';
  renderPage();
};
window.startOrder = id => { S.orderCustomer = id; S.cache.addr = null; S.payMethod = 'online'; S.cache.orderPhoto = ''; S.cart = []; go('place'); };
/* 商品选择表按 40 条分页渲染：1500+ 个品种一次性铺开会让手机端卡死 */
const PICK_PAGE_SIZE = 40;
function salesPickRow(p) {
  const hasPack = (p.specs || []).some(s => (s.packQty || 1) > 1 && s.stock >= (s.packQty || 1));
  return `<tr>
    <td><div class="product-pick"><img src="${p.img}"><div class="nm"><b>${esc(p.name)}</b><small>${esc(p.sub || '')}</small></div></div></td>
    <td class="price">${money(p.price)}</td>
    <td>${p.stock < 100 ? `<span class="stock-low">${p.stock}</span>` : p.stock}</td>
    <td><select class="pick-select" id="pickSpec-${p.id}">${(p.specs || []).map(s => `<option value="${esc(s.name)}" data-price="${s.price}" data-stock="${s.stock}" data-pack="${s.packQty || 1}">${esc(s.name)} · ¥${s.price}${(s.packQty || 1) > 1 ? `（${s.packQty}${esc(p.unit || '')}/件）` : ''}</option>`).join('')}</select></td>
    <td><input id="pickQty-${p.id}" type="number" min="1" value="1" style="width:58px;height:30px;border:1px solid #e6eae7;border-radius:7px;text-align:center">${hasPack ? `<select id="pickUnit-${p.id}" style="height:30px;border:1px solid #e6eae7;border-radius:7px;margin-left:4px"><option value="1">散</option><option value="pack">件</option></select>` : ''}</td>
    <td style="text-align:right"><button class="btn btn-sm btn-primary" onclick="addToCart('${p.id}')">加入</button></td>
  </tr>`;
}
function paintSalesPick() {
  const body = document.getElementById('pickBody');
  if (!body) return;
  const k = String(S.cache.pickKw || '').trim().toLowerCase();
  const all = (S.cache.products || []).filter(p => p.status === 'on');
  const list = k ? all.filter(p => (p.name + ' ' + (p.sub || '')).toLowerCase().includes(k)) : all;
  const pages = Math.max(1, Math.ceil(list.length / PICK_PAGE_SIZE));
  const pn = Math.min(Math.max(1, Number(S.cache.pickPage || 1)), pages);
  S.cache.pickPage = pn;
  const view = list.slice((pn - 1) * PICK_PAGE_SIZE, pn * PICK_PAGE_SIZE);
  body.innerHTML = view.map(salesPickRow).join('') || '<tr><td colspan="6"><div class="empty-compact">没有匹配的商品，换个关键字试试</div></td></tr>';
  const info = document.getElementById('pickPageInfo');
  if (info) info.textContent = `第 ${pn}/${pages} 页 · ${list.length} 个可售`;
  const pager = document.getElementById('pickPager');
  if (pager) pager.innerHTML = pages > 1
    ? `<button class="btn btn-sm btn-ghost" onclick="pickGoPage(${pn - 1})" ${pn <= 1 ? 'disabled' : ''}>上一页</button><button class="btn btn-sm btn-ghost" onclick="pickGoPage(${pn + 1})" ${pn >= pages ? 'disabled' : ''}>下一页</button>`
    : '';
}
window.pickGoPage = n => { S.cache.pickPage = n; paintSalesPick(); };
window.startOrderProduct = pid => {
  const p = (S.cache.products || []).find(x => x.id === pid);
  if (!p) return;
  S.cache.addr = null; S.payMethod = 'online';
  S.cart = [{ productId: p.id, name: p.name, spec: p.specs[0].name, price: p.specs[0].price, qty: 1, img: p.img, stock: p.specs[0].stock }];
  go('place');
};
async function renderPlace(page) {
  const [custRes, prodRes, home] = await Promise.all([api('/api/sales/customers'), api('/api/sales/products'), api('/api/home')]);
  S.cache.customers = custRes.list; S.cache.products = prodRes.list;
  S.cache.freeFreight = Number(home.settings.freeFreight || 99); S.cache.freightFee = Number(home.settings.freight || 8);
  S.cache.packDisc = Number(home.settings.packDiscount == null ? 0.02 : home.settings.packDiscount);
  const customers = custRes.list;
  if (!customers.length) {
    page.innerHTML = `<div class="empty card"><span class="ico">👥</span>还没有客户，先新增客户再代客下单<div style="margin-top:16px"><button class="btn btn-primary" onclick="openCustomer()">新增客户</button></div></div>`;
    return;
  }
  if (!S.orderCustomer || !customers.some(c => c.id === S.orderCustomer)) S.orderCustomer = customers[0].id;
  const customer = customers.find(c => c.id === S.orderCustomer);
  if (S.payMethod === 'monthly' && customer.monthlyEnabled !== true) S.payMethod = 'online';
  if (!S.cache.addr) S.cache.addr = { name: customer.name, phone: customer.phone, region: customer.region || '', detail: customer.detail || '' };
  const addr = S.cache.addr;
  const subtotal = S.cart.reduce((s, i) => s + i.price * i.qty, 0);
  const freeFreight = Number(home.settings.freeFreight || 99), freightFee = Number(home.settings.freight || 8);
  const freight = subtotal >= freeFreight ? 0 : freightFee;
  const total = subtotal + freight;
  let slaTxt = '';
  try { const q = await api('/api/sla/quote?region=' + encodeURIComponent(addr.region || '')); slaTxt = `🚚 ${q.text}（${q.zoneName} · ${q.cutoffHour}:00 截单）`; } catch (e) { slaTxt = ''; }
  page.innerHTML = `
    <div class="panel customer-picker">
      <div class="field" style="margin-bottom:10px"><label>选择客户</label>
        <select id="poCustomer" onchange="changeOrderCustomer(this.value)">${customers.map(c => `<option value="${c.id}" ${c.id === customer.id ? 'selected' : ''}>${esc(c.name)}${c.company ? ' · ' + esc(c.company) : ''} · ${esc(c.phone)}</option>`).join('')}</select>
      </div>
      <div class="mini-note">客户归属：${esc(customer.name)} · 累计 ${customer.orderCount} 单 ${money(customer.amount)} · ${customer.bizType === 'commercial' ? '商业公司' : '第三终端'} · ${customer.licenseExpiry ? '许可证到期 ' + customer.licenseExpiry : '未登记许可证'}<br>支付方式：${customer.monthlyEnabled ? `月结 · 可用 ${money(customer.creditAvailable)} / 额度 ${money(customer.creditLimit)} · 账期 ${customer.creditDays} 天` : '现款结算'}</div>
      <div class="address-grid" style="margin-top:14px">
        <div class="field"><label>收货人</label><input id="poName" value="${esc(addr.name || '')}"></div>
        <div class="field"><label>收货手机号</label><input id="poPhone" value="${esc(addr.phone || '')}"></div>
      </div>
      <div class="field"><label>区域</label><input id="poRegion" value="${esc(addr.region || '')}" placeholder="如 广东省 湛江市 赤坎区" oninput="previewSla(this.value)"></div>
      <div id="soSla" class="sla-line">${esc(slaTxt)}</div>
      <div class="field"><label>详细地址</label><input id="poDetail" value="${esc(addr.detail || '')}" placeholder="街道、门牌、楼层"></div>
      <div class="field"><label>支付方式</label>
        <div class="pay-tabs" id="soPay">
          <button type="button" class="pay-tab ${S.payMethod === 'online' ? 'on' : ''}" data-pay="online" onclick="setSalesPay('online')"><b>现款结算</b><small>下单后由业务员登记收款</small></button>
          ${customer.monthlyEnabled ? `<button type="button" class="pay-tab ${S.payMethod === 'monthly' ? 'on' : ''}" data-pay="monthly" onclick="setSalesPay('monthly')"><b>月结</b><small>可用 ${money(customer.creditAvailable)} · 账期 ${customer.creditDays} 天</small></button>` : ''}
        </div>
      </div>
      <p class="pay-hint" id="soPayHint">${S.payMethod === 'monthly' ? '提交后先发货，客户在账期内回款，回款后释放额度' : '客户付款后，在订单页登记收款'}</p>
      <div class="field"><label>订单备注</label><textarea id="poRemark" placeholder="送货时间、拆零要求等（选填）"></textarea></div>
      <div class="field"><label>拍照开单（选填）</label>
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
          <label class="btn btn-sm btn-ghost" style="width:auto">📷 拍客户手写单<input type="file" accept="image/*" capture="environment" hidden onchange="opPick(this)"></label>
          <span class="muted" id="opFileTxt" style="font-size:12px">${S.cache.orderPhoto ? '已上传，随单留档' : '支持现场拍照或相册，随单存证便于对账'}</span>
          ${S.cache.orderPhoto ? `<img src="${S.cache.orderPhoto}" style="width:46px;height:46px;object-fit:cover;border-radius:8px"><button class="btn btn-sm btn-ghost" onclick="opClearPhoto()">移除</button>` : ''}
        </div>
      </div>
    </div>
    <div class="panel mt16" style="padding:0;overflow:hidden">
      <div class="panel-head" style="padding:18px 22px"><h3>选择商品</h3><span class="sub">库存实时同步</span></div>
      <div class="toolbar" style="padding:0 22px"><input id="pickKeyword" placeholder="搜索商品名称" value="${esc(S.cache.pickKw || '')}" oninput="filterProductPick(this.value)"><button class="btn btn-sm btn-ghost" onclick="pullFrequent()">带出常购商品</button><span class="grow"></span><span class="muted" id="pickPageInfo" style="font-size:12px">选择规格和数量后加入清单</span><span id="pickPager" style="display:flex;gap:8px"></span></div>
      <table><thead><tr><th>商品</th><th>价格</th><th>库存</th><th>规格</th><th>数量</th><th style="text-align:right">操作</th></tr></thead>
      <tbody id="pickBody"></tbody></table>
    </div>
    <div class="grid-2" style="grid-template-columns:1.6fr 1fr">
      <div class="panel">
        <div class="panel-head"><h3>本次代客清单</h3><span class="sub">${S.cart.length} 种商品</span></div>
        <table><thead><tr><th>商品</th><th>单价</th><th style="text-align:right">数量 / 小计</th><th></th></tr></thead>
        <tbody>${S.cart.map((i, idx) => `<tr class="cart-line">
          <td><div class="product-pick"><img src="${i.img}"><div class="nm"><b>${esc(i.name)}</b><small>${esc(i.spec)}</small></div></div></td>
          <td>${money(i.price)}</td>
          <td style="text-align:right"><div class="qty"><button class="qty-btn" onclick="changeLine(${idx},-1)">−</button><input value="${i.qty}" onchange="setLineQty(${idx},this.value)"><button class="qty-btn" onclick="changeLine(${idx},1)">＋</button></div><span class="price">${money(i.price * i.qty)}</span></td>
          <td><button class="btn btn-sm btn-ghost" onclick="removeLine(${idx})">删除</button></td>
        </tr>`).join('') || '<tr><td colspan="4"><div class="empty-compact">尚未选择商品</div></td></tr>'}</tbody></table>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>订单汇总</h3></div>
        <div class="order-line"><span>商品合计</span><span>${money(subtotal)}</span></div>
        <div class="order-line"><span>运费</span><span>${freight ? money(freight) : '包邮'}</span></div>
        <div class="order-line"><span>支付方式</span><b id="soPayText">${S.payMethod === 'monthly' ? `月结（${customer.creditDays} 天）` : '现款结算'}</b></div>
        <div class="order-line total"><span id="soTotalLabel">${S.payMethod === 'monthly' ? '本单月结金额' : '应付金额'}</span><b>${money(total)}</b></div>
        <button class="btn btn-primary" style="width:100%;margin-top:16px" onclick="submitSalesOrder()">提交代客订单</button>
        <p class="muted" id="soSubmitHint" style="font-size:11.5px;margin-top:10px;text-align:center">${S.payMethod === 'monthly' ? '提交后进入月结待发货，回款后在订单页登记' : '提交后进入待付款，收款后在订单页登记'}</p>
      </div>
    </div>`;
  paintSalesPick();
}
window.previewSla = async region => {
  const box = document.getElementById('soSla');
  if (!box) return;
  try {
    const q = await api('/api/sla/quote?region=' + encodeURIComponent(region || ''));
    box.textContent = `🚚 ${q.text}（${q.zoneName} · ${q.cutoffHour}:00 截单）`;
  } catch (e) { box.textContent = ''; }
};
window.filterProductPick = keyword => {
  S.cache.pickKw = String(keyword || '');
  S.cache.pickPage = 1;
  paintSalesPick();
};
window.setSalesPay = method => {
  const customer = (S.cache.customers || []).find(c => c.id === S.orderCustomer);
  if (!customer) return;
  captureAddress();
  const subtotal = S.cart.reduce((s, i) => s + i.price * i.qty, 0);
  const freight = subtotal >= (S.cache.freeFreight || 99) ? 0 : (S.cache.freightFee || 8);
  if (method === 'monthly') {
    if (customer.monthlyEnabled !== true) return toast('该客户未开通月结');
    if (subtotal + freight > customer.creditAvailable) return toast(`月结可用额度不足，还差 ${money(subtotal + freight - customer.creditAvailable)}`);
  }
  S.payMethod = method;
  document.querySelectorAll('#soPay .pay-tab').forEach(el => el.classList.toggle('on', el.dataset.pay === method));
  $('#soPayText').textContent = method === 'monthly' ? `月结（${customer.creditDays} 天）` : '现款结算';
  $('#soTotalLabel').textContent = method === 'monthly' ? '本单月结金额' : '应付金额';
  $('#soPayHint').textContent = method === 'monthly' ? '提交后先发货，客户在账期内回款，回款后释放额度' : '客户付款后，在订单页登记收款';
  $('#soSubmitHint').textContent = method === 'monthly' ? '提交后进入月结待发货，回款后在订单页登记' : '提交后进入待付款，收款后在订单页登记';
};
window.addToCart = pid => {
  captureAddress();
  const p = (S.cache.products || []).find(x => x.id === pid);
  if (!p) return;
  const sel = $('#pickSpec-' + pid);
  const opt = sel.options[sel.selectedIndex];
  const spec = sel.value, price = Number(opt.dataset.price), stock = Number(opt.dataset.stock), pack = Math.max(1, Number(opt.dataset.pack) || 1);
  const unitSel = $('#pickUnit-' + pid);
  const byPack = unitSel && unitSel.value === 'pack' && pack > 1;
  /* 整件价与服务端同一口径：满一件后单价再让 packDiscount */
  const linePrice = byPack ? Math.round(price * (1 - Number(S.cache.packDisc || 0)) * 100) / 100 : price;
  let qty = Math.max(1, Math.round(Number($('#pickQty-' + pid).value || 1))) * (byPack ? pack : 1);
  qty = Math.min(stock, qty);
  const exists = S.cart.find(i => i.productId === pid && i.spec === spec);
  if (exists) {
    if (exists.qty + qty > stock) return toast('超过该规格库存');
    exists.qty += qty; exists.price = linePrice;
  } else {
    if (qty > stock) return toast('超过该规格库存');
    S.cart.push({ productId: pid, name: p.name, spec, price: linePrice, qty, img: p.img, stock });
  }
  toast(byPack ? `已加入 ${Math.ceil(qty / pack)} 件（${qty}${p.unit || ''}），整件价 ¥${linePrice}/${p.unit || '件'}` : '已加入代客清单'); renderPage();
};
window.changeLine = (idx, delta) => {
  captureAddress();
  const it = S.cart[idx]; if (!it) return;
  const next = it.qty + delta;
  if (next < 1) return;
  if (next > it.stock) return toast('超过库存');
  it.qty = next; renderPage();
};
window.setLineQty = (idx, val) => {
  captureAddress();
  const it = S.cart[idx]; if (!it) return;
  const q = Math.round(Number(val || 1));
  if (!Number.isInteger(q) || q < 1) return toast('数量必须为大于 0 的整数');
  if (q > it.stock) { toast('超过库存'); it.qty = it.stock; }
  else it.qty = q;
  renderPage();
};
window.removeLine = idx => { captureAddress(); S.cart.splice(idx, 1); renderPage(); };
window.submitSalesOrder = async () => {
  if (!S.cart.length) return toast('请先选择商品');
  const address = { name: $('#poName').value.trim(), phone: $('#poPhone').value.trim(), region: $('#poRegion').value.trim(), detail: $('#poDetail').value.trim() };
  if (!address.name || !address.phone || !address.region || !address.detail) return toast('请填写完整的收货地址');
  try {
    const chk = await api('/api/region/check', { method: 'POST', body: { customerId: S.orderCustomer, items: S.cart.map(i => ({ productId: i.productId, spec: i.spec, qty: i.qty })), address } });
    if (!chk.ok) return toast(chk.blocked[0].reason);
  } catch (e) { /* 预校验失败交给服务端兜底 */ }
  try {
    const d = await api('/api/sales/orders', { method: 'POST', body: { customerId: S.orderCustomer, items: S.cart.map(i => ({ productId: i.productId, spec: i.spec, qty: i.qty })), address, remark: $('#poRemark').value.trim(), paymentMethod: S.payMethod, photoUrl: S.cache.orderPhoto || undefined } });
    const monthly = d.order.paymentMethod === 'monthly';
    S.cart = []; S.cache.addr = null; S.cache.orderPhoto = ''; S.payMethod = 'online';
    toast(monthly ? `月结订单已提交：${d.order.orderNo}` : `订单已提交：${d.order.orderNo}`);
    S.tab.orders = 'all'; go('orders');
  } catch (e) { toast(e.message); }
};

/* ---------------- 我的订单 ---------------- */
function currentMonth() {
  const t = new Date();
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0');
}
window.salesStatementMonth = v => { S.cache.stMonth = v; renderPage(); };

function statementLine(x) {
  const online = x.paymentMethod && x.paymentMethod !== 'monthly';
  return `<tr>
    <td class="muted">${fmtDate(x.createdAt)}</td>
    <td>${x.orderNo}</td>
    <td>${esc(x.summary)}</td>
    <td class="price">${money(x.pay)}</td>
    <td>${online ? '<span class="badge b-blue">在线已付</span>' : (x.paymentStatus === 'settled' ? '<span class="badge b-green">已结清</span>' : '<span class="badge b-gold">未结清</span>')}</td>
  </tr>`;
}

async function renderSalesStatements(page) {
  const month = S.cache.stMonth || currentMonth();
  const d = await api('/api/sales/statements?month=' + month);
  const s = d.summary || {};
  page.innerHTML = setTabs('orders', [['all', '全部'], ['pending', '待付款'], ['paid', '待发货'], ['monthly', '月结未结'], ['statement', '客户对账单'], ['shipped', '已发货'], ['completed', '已完成']], 'statement') + `
    <div class="toolbar">
      <span class="muted" style="font-size:12.5px">账期月份</span>
      <input type="month" value="${month}" style="width:170px" onchange="salesStatementMonth(this.value)">
      <span class="grow"></span><span class="muted" style="font-size:12.5px">${d.label} · 期末未结 ${money(s.closing || 0)}</span>
    </div>
    <div class="panel" style="padding:0;overflow:hidden">
      <div style="overflow-x:auto"><table class="st-list" style="min-width:0"><thead><tr><th>客户</th><th>本期单数</th><th>期初未结</th><th>本期发生</th><th>其中在线支付</th><th>本期回款</th><th>期末未结</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(x => `<tr>
        <td><b>${esc(x.company || x.name)}</b><br><small class="muted">${esc(x.name)} ${esc(x.phone)}</small></td>
        <td>${x.orders}</td>
        <td class="muted">${money(x.opening)}</td>
        <td class="price">${money(x.periodAmount)}</td>
        <td class="muted">${money(x.onlineAmount || 0)}</td>
        <td>${money(x.paidAmount)}</td>
        <td><b style="color:${x.closing > 0 ? '#c0392b' : '#16325b'}">${money(x.closing)}</b></td>
        <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="showSalesStatement('${x.userId}','${month}')">对账单</button></td>
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">本月没有月结客户</div></td></tr>'}</tbody></table></div>
    </div>`;
}

window.showSalesStatement = async (userId, month) => {
  const d = await api('/api/sales/statements/' + userId + '?month=' + month);
  openModal(`<h3>${esc(d.user.company || d.user.name)} · ${d.label}对账单</h3>
    <p class="muted" style="font-size:12.5px">许可证号 ${esc(d.user.licenseNo || '—')} · 账期 ${d.creditDays} 天 · 可用额度 ${money(d.creditAvailable)}</p>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0">
      <div style="background:#f7faf8;border-radius:9px;padding:9px 11px"><small class="muted">期初未结</small><br><b>${money(d.opening)}</b></div>
      <div style="background:#f7faf8;border-radius:9px;padding:9px 11px"><small class="muted">本期发生</small><br><b>${money(d.periodAmount)}</b><br><small style="color:#1f6fb2">含在线 ${money(d.onlineAmount || 0)}</small></div>
      <div style="background:#f7faf8;border-radius:9px;padding:9px 11px"><small class="muted">本期回款</small><br><b>${money(d.paidAmount)}</b></div>
      <div style="background:#f7faf8;border-radius:9px;padding:9px 11px"><small class="muted">期末未结</small><br><b style="color:#c0392b">${money(d.closing)}</b></div>
    </div>
    <div class="st-mini">
    <p style="font-size:12.5px;color:#16325b;font-weight:600;margin:8px 0 0">期初未结</p>
    <table style="font-size:12.5px"><thead><tr><th>日期</th><th>订单号</th><th>商品</th><th>金额</th><th>状态</th></tr></thead>
    <tbody>${d.openingItems.map(statementLine).join('') || '<tr><td colspan="5" class="muted">无</td></tr>'}</tbody></table>
    <p style="font-size:12.5px;color:#16325b;font-weight:600;margin:14px 0 0">本期发生</p>
    <table style="font-size:12.5px"><thead><tr><th>日期</th><th>订单号</th><th>商品</th><th>金额</th><th>状态</th></tr></thead>
    <tbody>${d.items.map(statementLine).join('') || '<tr><td colspan="5" class="muted">无</td></tr>'}</tbody></table>
    </div>
    <p class="muted" style="font-size:12px;margin-top:12px">正式对账单请由公司后台打印盖章后发客户，本页仅供核对。</p>`);
};

async function renderOrders(page) {
  const tab = S.tab.orders || 'all';
  if (tab === 'statement') return renderSalesStatements(page);
  const qs = new URLSearchParams();
  if (tab === 'monthly') qs.set('settle', 'unpaid'); else qs.set('status', tab);
  const d = await api('/api/sales/orders?' + qs.toString());
  page.innerHTML = setTabs('orders', [['all', '全部'], ['pending', '待付款'], ['paid', '待发货'], ['monthly', '月结未结'], ['statement', '客户对账单'], ['shipped', '已发货'], ['completed', '已完成']], tab) + `
    <div class="toolbar"><span class="muted" style="font-size:12.5px">共 ${d.list.length} 笔订单</span><span class="grow"></span><button class="btn btn-sm btn-primary" onclick="go('place')">＋ 代客下单</button></div>
    <div class="panel" style="padding:0;overflow:hidden">
      <table><thead><tr><th>订单号</th><th>客户</th><th>商品</th><th>金额</th><th>状态</th><th>时间</th><th style="text-align:right">操作</th></tr></thead>
      <tbody>${d.list.map(o => `<tr>
        <td><b>${o.orderNo}</b><br><small class="muted">${o.items.reduce((s, i) => s + i.qty, 0)} 件</small></td>
        <td>${esc(o.customerName || (o.address || {}).name || '-')}<br><small class="muted">${esc((o.address || {}).phone || '')}</small></td>
        <td><div class="goods-cell"><img src="${o.items[0].img}"><div>${esc(o.items[0].name)}${o.items.length > 1 ? `<br><small class="muted">等 ${o.items.length} 种</small>` : ''}</div></div></td>
        <td class="price">${money(o.pay)}${o.paymentMethod === 'monthly' ? '<br><small class="credit-ok">月结</small>' : ''}</td>
        <td><span class="badge ${orderBadgeClass(o)}">${orderStatusText(o)}</span></td>
        <td class="muted">${fmtDate(o.createdAt)}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-ghost" onclick="viewSalesOrder(${o.id})">详情</button>${o.status === 'pending' ? `<button class="btn btn-sm btn-primary" onclick="markPaid(${o.id})">登记收款</button>` : ''}${o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status !== 'cancelled' ? `<button class="btn btn-sm btn-primary" onclick="markSettled(${o.id})">登记回款</button>` : ''}</td>
      </tr>`).join('') || '<tr><td colspan="7"><div class="empty">暂无相关订单</div></td></tr>'}</tbody></table>
    </div>`;
}
window.viewSalesOrder = async id => {
  try {
    const { order: o } = await api('/api/sales/orders/' + id);
    openModal(`<h3>订单 ${o.orderNo}</h3>
      <p class="muted">${orderStatusText(o)} · ${fmtTime(o.createdAt)} · 业务员 ${esc(o.salesName || '')}</p>
      <div style="margin:16px 0">${o.items.map(i => `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f1f4f2"><span>${esc(i.name)} <small class="muted">${esc(i.spec)} × ${i.qty}</small></span><span class="price">${money(i.price * i.qty)}</span></div>`).join('')}</div>
      <table style="font-size:12.5px"><tr><td>商品合计</td><td style="text-align:right">${money(o.total)}</td></tr><tr><td>运费</td><td style="text-align:right">${money(o.freight)}</td></tr><tr><td>支付方式</td><td style="text-align:right">${o.paymentMethod === 'monthly' ? '月结' : '现款'}</td></tr><tr><td><b>${o.paymentMethod === 'monthly' ? '月结金额' : '应付'}</b></td><td style="text-align:right" class="price"><b>${money(o.pay)}</b></td></tr></table>
      ${o.paymentMethod === 'monthly' ? `<p class="credit-note">${o.paymentStatus === 'settled' ? `月结已回款（${fmtDate(o.settledAt)}）` : `月结未结 · 应结日期 ${fmtDate(o.settlementDueAt)}`}</p>` : ''}
      <p style="margin-top:14px;font-size:12.5px"><b>收货：</b>${esc((o.address || {}).name || '')} ${esc((o.address || {}).phone || '')}<br><span class="muted">${esc((o.address || {}).region || '')} ${esc((o.address || {}).detail || '')}</span></p>
      ${o.sla ? `<div class="sla-line${o.sla.state === 'late' ? ' late' : ''}" style="margin-top:10px">🚚 ${esc(o.sla.shortText)}<br><small>承诺发货 ${fmtTime(o.sla.shipAt)} · 承诺送达 ${fmtTime(o.sla.deliverAt)}</small></div>` : ''}
      ${o.remark ? `<p style="font-size:12.5px;margin-top:8px"><b>备注：</b>${esc(o.remark)}</p>` : ''}
      ${o.express ? `<p style="font-size:12.5px;margin-top:8px"><b>物流：</b>${esc(o.express.company)} ${esc(o.express.no)}</p>` : ''}
      ${o.status === 'pending' ? `<button class="btn btn-primary" style="width:100%;margin-top:14px" onclick="markPaid(${o.id})">登记收款</button><button class="btn btn-ghost" style="width:100%;margin-top:8px" onclick="cancelSalesOrder(${o.id})">取消订单</button>` : ''}
      ${o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status !== 'cancelled' ? `<button class="btn btn-primary" style="width:100%;margin-top:14px" onclick="markSettled(${o.id})">登记月结回款</button>` : ''}
      ${o.paymentMethod === 'monthly' && o.paymentStatus !== 'settled' && o.status === 'paid' ? `<button class="btn btn-ghost" style="width:100%;margin-top:8px" onclick="cancelSalesOrder(${o.id})">取消订单</button>` : ''}`);
  } catch (e) { toast(e.message); }
};
window.markPaid = async id => {
  if (!confirm('确认已收到该笔货款？')) return;
  try { await api('/api/sales/orders/' + id + '/paid', { method: 'POST' }); closeModal(); toast('已登记收款'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.markSettled = async id => {
  if (!confirm('确认该笔月结账款已回款？')) return;
  try { await api('/api/sales/orders/' + id + '/settle', { method: 'POST' }); closeModal(); toast('月结回款已登记'); renderPage(); }
  catch (e) { toast(e.message); }
};
window.cancelSalesOrder = async id => {
  if (!confirm('确定取消该订单并回补库存？')) return;
  try { await api('/api/sales/orders/' + id + '/cancel', { method: 'POST' }); closeModal(); toast('订单已取消'); renderPage(); }
  catch (e) { toast(e.message); }
};

/* ---------------- 业绩提成 ---------------- */
async function renderPerformance(page) {
  const now = new Date();
  const month = S.cache.month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const d = await api('/api/sales/performance?month=' + month);
  const p = d.performance;
  const maxDay = Math.max(1, ...p.daily.map(x => x.amount));
  page.innerHTML = `
    <div class="toolbar"><input class="month-picker" type="month" id="perMonth" value="${month}" onchange="changeMonth(this.value)"><span class="grow"></span><span class="muted" style="font-size:12.5px">提成比例 ${d.profile.commissionRate}% · 按已回款计算</span></div>
    <div class="kpi-grid">
      <div class="kpi"><div class="label"><i>💰</i>本月开单</div><b>${money(p.amount)}</b><small>${p.orderCount} 笔订单</small></div>
      <div class="kpi"><div class="label"><i>💵</i>已回款</div><b>${money(p.paidAmount)}</b><small>${p.paidCount} 笔已付款</small></div>
      <div class="kpi"><div class="label"><i>⏳</i>待收款</div><b>${money(p.pendingAmount)}</b><small>待付款订单金额</small></div>
      <div class="kpi"><div class="label"><i>🎯</i>预估提成</div><b>${money(p.commission)}</b><small>已回款 × ${p.rate}%</small></div>
    </div>
    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>每日开单趋势</h3><span class="sub">${p.month}</span></div>
        <div class="day-bars">${p.daily.map(x => `<i title="${x.day}日 ${money(x.amount)} / ${x.orders}单" style="height:${Math.max(3, Math.round(x.amount / maxDay * 100))}%"></i>`).join('')}</div>
        <p class="muted" style="font-size:11.5px;margin-top:8px">按自然月统计，含待付款订单金额</p>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>客户开单排行</h3><span class="sub">TOP ${p.topCustomers.length}</span></div>
        <table><thead><tr><th>客户</th><th>订单</th><th style="text-align:right">开单额</th></tr></thead>
        <tbody>${p.topCustomers.map(c => `<tr><td>${esc(c.name)}<br><small class="muted">${esc(c.company || '')}</small></td><td>${c.orders}</td><td style="text-align:right" class="price">${money(c.amount)}</td></tr>`).join('') || '<tr><td colspan="3"><div class="empty-compact">本月还没有开单</div></td></tr>'}</tbody></table>
      </div>
    </div>`;
}
window.changeMonth = v => { S.cache.month = v; renderPage(); };

/* ---------------- 商品库存 ---------------- */
const SALES_PROD_PAGE_SIZE = 50;
function salesProdRow(p) {
  return `<tr>
    <td><div class="goods-cell"><img src="${p.img}"><div><b>${esc(p.name)}</b><br><small class="muted">${esc(p.sub || '')}${p.status !== 'on' ? ' · 已下架' : ''}</small></div></div></td>
    <td class="price">${money(p.price)}</td>
    <td>${p.stock < 100 ? `<span class="stock-low">${p.stock}</span>` : p.stock}</td>
    <td>${p.sales}</td>
    <td>${(p.specs || []).map(s => `<small class="muted">${esc(s.name)}：${s.stock} · ¥${s.price}</small>`).join('<br>')}</td>
    <td style="text-align:right">${p.status === 'on' ? `<button class="btn btn-sm btn-primary" onclick="startOrderProduct('${p.id}')">代下单</button>` : '<span class="muted">已下架</span>'}</td>
  </tr>`;
}
function paintSalesProds() {
  const body = document.getElementById('salesProdBody');
  if (!body) return;
  const k = String(S.cache.pProdKw || '').trim().toLowerCase();
  let list = S.cache.products || [];
  if (k) list = list.filter(p => (p.name + ' ' + (p.sub || '')).toLowerCase().includes(k));
  const pages = Math.max(1, Math.ceil(list.length / SALES_PROD_PAGE_SIZE));
  const pn = Math.min(Math.max(1, Number(S.cache.pProdPage || 1)), pages);
  S.cache.pProdPage = pn;
  const view = list.slice((pn - 1) * SALES_PROD_PAGE_SIZE, pn * SALES_PROD_PAGE_SIZE);
  body.innerHTML = view.map(salesProdRow).join('') || '<tr><td colspan="6"><div class="empty-compact">没有匹配的商品，换个关键字试试</div></td></tr>';
  const info = document.getElementById('salesProdPage');
  if (info) info.textContent = `第 ${pn} / ${pages} 页 · 共 ${list.length} 个品种`;
  const pager = document.getElementById('salesProdPager');
  if (pager) pager.innerHTML = pages > 1
    ? `<button class="btn btn-sm btn-ghost" onclick="salesProdsPage(${pn - 1})" ${pn <= 1 ? 'disabled' : ''}>上一页</button>
       <button class="btn btn-sm btn-ghost" onclick="salesProdsPage(${pn + 1})" ${pn >= pages ? 'disabled' : ''}>下一页</button>`
    : '';
}
window.salesProdsPage = n => { S.cache.pProdPage = n; paintSalesProds(); };
async function renderProducts(page) {
  const d = await api('/api/sales/products');
  S.cache.products = d.list;
  S.cache.pProdKw = '';
  S.cache.pProdPage = 1;
  const onSale = d.list.filter(p => p.status === 'on');
  page.innerHTML = `
    <div class="toolbar"><input id="prodKeyword" placeholder="搜索商品名称" oninput="filterSalesProducts(this.value)"><span class="grow"></span><span class="muted" style="font-size:12.5px">${onSale.length} 个在售商品</span></div>
    <div class="panel" style="padding:0;overflow:hidden">
      <div style="display:flex;align-items:center;gap:10px;padding:10px 16px">
        <span class="muted" id="salesProdPage" style="font-size:12.5px"></span>
        <span class="grow"></span>
        <span id="salesProdPager" style="display:flex;gap:8px"></span>
      </div>
      <table><thead><tr><th>商品</th><th>价格</th><th>总库存</th><th>累计销量</th><th>规格库存</th><th style="text-align:right">操作</th></tr></thead>
      <tbody id="salesProdBody"></tbody></table>
    </div>`;
  paintSalesProds();
}
window.filterSalesProducts = keyword => {
  S.cache.pProdKw = String(keyword || '');
  S.cache.pProdPage = 1;
  paintSalesProds();
};

/* ---------------- 拜访记录 ---------------- */
async function renderVisits(page) {
  const [vres, cres] = await Promise.all([api('/api/sales/visits'), api('/api/sales/customers')]);
  S.cache.customers = cres.list;
  page.innerHTML = `
    <div class="toolbar"><button class="btn btn-sm btn-primary" onclick="openVisit('')">＋ 新增拜访</button><span class="grow"></span><span class="muted" style="font-size:12.5px">共 ${vres.list.length} 条记录</span></div>
    <div class="panel">
      <div class="panel-head"><h3>拜访时间线</h3><span class="sub">按登记时间倒序</span></div>
      ${vres.list.map(v => `<div class="visit-item">
        <div class="visit-date">${fmtDate(v.createdAt)}</div>
        <div class="visit-body"><b>${esc(v.customerName)}</b>${v.company ? ` <small class="muted">${esc(v.company)}</small>` : ''}<p>${esc(v.content)}</p>${v.nextAt ? `<small class="${v.nextAt <= todayText() ? 'license-warn' : 'license-ok'}">下次跟进 ${esc(v.nextAt)}</small>` : ''}</div>
      </div>`).join('') || '<div class="empty">还没有拜访记录</div>'}
    </div>`;
}
window.openVisit = async customerId => {
  if (!S.cache.customers.length) { try { S.cache.customers = (await api('/api/sales/customers')).list; } catch (e) { return toast(e.message); } }
  const options = S.cache.customers.map(c => `<option value="${c.id}" ${c.id === customerId ? 'selected' : ''}>${esc(c.name)}${c.company ? ' · ' + esc(c.company) : ''}</option>`).join('');
  openModal(`<h3>新增拜访记录</h3>
    <div class="field"><label>拜访客户</label><select id="vCustomer"><option value="">不关联客户</option>${options}</select></div>
    <div class="field"><label style="display:flex;align-items:center;gap:8px">拜访内容<span class="grow" style="flex:1"></span><button type="button" class="btn btn-sm btn-ghost" id="vVoice" onclick="voiceVisit()">🎙 语音转文字</button></label><textarea id="vContent" placeholder="点“语音转文字”开口说话，或直接手输：客户反馈、库存情况、政策沟通、需要协调的问题"></textarea></div>
    <div class="field"><label>下次跟进日期</label><input id="vNext" type="date" value="${todayText()}"></div>
    <div class="field"><label>顺带登记竞品价（选填）</label>
      <div class="cp-box">
        <div class="cp-row"><input id="cpName" placeholder="竞品品名，如 复方感冒灵颗粒"><input id="cpSpec" placeholder="规格，如 10袋"></div>
        <div class="cp-row"><input id="cpPrice" type="number" step="0.01" placeholder="竞品售价（元）"><input id="cpShop" placeholder="门店，如 霞山惠民药房"></div>
        <input id="cpNote" placeholder="备注：活动价 / 买赠 / 规格差异">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
          <label class="btn btn-sm btn-ghost" style="cursor:pointer;flex:none">📷 拍价签<input id="cpFile" type="file" accept="image/*" capture="environment" style="display:none" onchange="cpPick(this)"></label>
          <span class="muted" style="font-size:12px" id="cpFileTxt">未选择照片</span>
        </div>
      </div>
    </div>
    <div class="radar-loc" style="margin-bottom:14px"><span class="dot off" id="vDot"></span><span id="vGeoTxt">正在取到店位置…</span><span class="grow"></span><button class="btn btn-sm btn-ghost" onclick="visitGeoTry()">重试</button></div>
    <button class="btn btn-primary" onclick="saveVisit()">保存记录</button>`);
  S.cache.visitGeo = null;
  S.cache.cpPhoto = '';
  visitGeoTry();
};
window.cpPick = async el => {
  const f = el.files && el.files[0];
  if (!f) return;
  const t = $('#cpFileTxt'); if (t) t.textContent = '上传中…';
  try {
    const data = await shrinkImage(f, 1000, 0.78);
    const r = await api('/api/sales/upload', { method: 'POST', body: { data } });
    S.cache.cpPhoto = r.url;
    if (t) t.textContent = '已上传（' + Math.round(r.size / 1024) + 'KB）';
  } catch (e) { if (t) t.textContent = '上传失败：' + e.message; }
};
window.opPick = async el => {
  const f = el.files && el.files[0];
  if (!f) return;
  const t = $('#opFileTxt'); if (t) t.textContent = '上传中…';
  try {
    const data = await shrinkImage(f, 1200, 0.72);
    const r = await api('/api/sales/upload', { method: 'POST', body: { data } });
    S.cache.orderPhoto = r.url;
    toast('手写单已上传'); renderPage();
  } catch (e) { if (t) t.textContent = '上传失败：' + e.message; }
};
window.opClearPhoto = () => { S.cache.orderPhoto = ''; renderPage(); };
function shrinkImage(file, max, quality) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        let w = img.width, h = img.height;
        if (w > max || h > max) { const r = Math.min(max / w, max / h); w = Math.round(w * r); h = Math.round(h * r); }
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
        resolve(cv.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('图片读取失败'));
      img.src = fr.result;
    };
    fr.onerror = () => reject(new Error('图片读取失败'));
    fr.readAsDataURL(file);
  });
}
window.voiceVisit = () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $('#vVoice'), ta = $('#vContent');
  if (!SR) return toast('当前浏览器不支持语音识别，请直接用键盘输入');
  if (S.cache.voiceRec) { try { S.cache.voiceRec.stop(); } catch (e) { } S.cache.voiceRec = null; if (btn) btn.textContent = '🎙 语音转文字'; return; }
  const rec = new SR();
  rec.lang = 'zh-CN'; rec.continuous = true; rec.interimResults = true;
  let base = ta.value;
  rec.onresult = e => {
    let add = '';
    for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) add += e.results[i][0].transcript;
    if (add) ta.value = (base + (base && !/[\s，。]$/.test(base) ? '，' : '') + add).trim();
  };
  rec.onerror = ev => { toast('语音识别出错：' + (ev.error === 'not-allowed' ? '未授权麦克风' : ev.error)); };
  rec.onend = () => { S.cache.voiceRec = null; if (btn) btn.textContent = '🎙 语音转文字'; if (ta) { base = ta.value; } };
  rec.start();
  S.cache.voiceRec = rec;
  if (btn) btn.textContent = '⏹ 停止转写';
};
window.pullFrequent = async () => {
  captureAddress && captureAddress();
  const cid = S.orderCustomer;
  if (!cid) return toast('先选择客户');
  try {
    const d = await api('/api/sales/customers/' + cid + '/frequent');
    const avail = d.list.filter(x => x.available);
    if (!avail.length) return toast('该客户还没有可复购的常购商品');
    let added = 0;
    avail.forEach(x => {
      const ex = S.cart.find(i => i.productId === x.productId && i.spec === x.spec);
      if (ex) { ex.qty = Math.min(ex.stock, ex.qty + x.suggestQty); added++; return; }
      S.cart.push({ productId: x.productId, name: x.name, spec: x.spec, price: x.price, qty: x.suggestQty, img: x.img, stock: x.stock });
      added++;
    });
    toast(`已按常购带出 ${added} 个商品`);
    renderPage();
  } catch (e) { toast(e.message); }
};
window.visitGeoTry = async () => {
  try {
    const g = await getPos(true);
    S.cache.visitGeo = g;
    const dot = $('#vDot'); if (dot) dot.classList.remove('off');
    const t = $('#vGeoTxt'); if (t) t.innerHTML = `<b>已记录到店位置</b> · 精度 ±${g.accuracy} 米，保存时自动校准客户坐标`;
  } catch (e) {
    const t = $('#vGeoTxt'); if (t) t.innerHTML = `未获取位置：${esc(e.message)}（仍可保存拜访，不影响记录）`;
  }
};
window.saveVisit = async () => {
  const body = { customerId: $('#vCustomer').value, content: $('#vContent').value.trim(), nextAt: $('#vNext').value };
  if (!body.content) return toast('请填写拜访内容');
  const g = S.cache.visitGeo;
  if (g) { body.lat = g.lat; body.lng = g.lng; body.accuracy = g.accuracy; }
  try {
    const d = await api('/api/sales/visits', { method: 'POST', body });
    let extra = '';
    const cpName = ($('#cpName') || {}).value ? $('#cpName').value.trim() : '';
    const cpPrice = Number((($('#cpPrice') || {}).value) || 0);
    if (cpName && cpPrice > 0) {
      try {
        await api('/api/sales/competitor-prices', { method: 'POST', body: {
          productName: cpName, spec: ($('#cpSpec') || {}).value || '', price: cpPrice,
          shopName: (($('#cpShop') || {}).value || ''),
          note: ($('#cpNote') || {}).value || '', customerId: body.customerId || '',
          photo: S.cache.cpPhoto || ''
        } });
        extra = '，竞品价已登记';
      } catch (e) { extra = '，竞品价登记失败：' + e.message; }
    } else if (cpName) { extra = '，竞品价缺价格未登记'; }
    closeModal();
    toast((d.geoFixed ? '拜访已保存，客户坐标已一并校准' : '拜访记录已保存') + extra);
    renderPage();
  } catch (e) { toast(e.message); }
};

boot();
