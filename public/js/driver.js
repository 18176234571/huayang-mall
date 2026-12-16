/* 华阳自营 · 司机配送端 */
const S = {
  token: localStorage.getItem('hy_driver_token') || '',
  user: null, tab: 'route', audit: {},
  task: null, photos: { sign: [], ex: [] }, photoTarget: '', route: null, routeGeo: null
};
const $ = (s, r = document) => r.querySelector(s);
const money = n => '¥' + Number(n || 0).toFixed(2);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = v => v ? new Date(v).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
const fmtSlaClock = v => {
  if (!v) return '-';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '-';
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const todayText = () => { const d = new Date(); return `${d.getMonth() + 1} 月 ${d.getDate()} 日`; };

const STATUS = {
  assigned: ['待装车', 'assigned'],
  delivering: ['配送中', 'delivering'],
  signed: ['已签收', 'signed'],
  exception: ['异常', 'exception']
};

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
function openSheet(html) { $('#sheetBox').innerHTML = '<span class="close" onclick="closeSheet()">×</span>' + html; $('#sheetMask').classList.add('show'); }
function closeSheet() { $('#sheetMask').classList.remove('show'); $('#sheetMask').scrollTop = 0; }
window.closeSheet = closeSheet;
$('#sheetMask').addEventListener('click', e => { if (e.target.id === 'sheetMask') closeSheet(); });

/* ---------------- 登录 ---------------- */
$('#loginBtn').onclick = async () => {
  const phone = $('#loginPhone').value.trim();
  const pwd = $('#loginPwd').value.trim();
  if (!phone || !pwd) return toast('请输入手机号和密码');
  try {
    const data = await api('/api/auth/login', { method: 'POST', body: { phone, password: pwd } });
    if (data.user.role !== 'driver') throw new Error('该账号不是司机账号');
    S.token = data.token; S.user = data.user;
    localStorage.setItem('hy_driver_token', data.token);
    enter();
  } catch (e) { toast(e.message); }
};
window.logout = () => { S.token = ''; localStorage.removeItem('hy_driver_token'); location.reload(); };

function enter() {
  $('#loginGate').hidden = true;
  $('#app').hidden = false;
  $('#driverName').textContent = (S.user && S.user.name) || '司机';
  $('#driverVehicle').textContent = (S.user && S.user.vehicle) || '未绑定车辆';
  $('#todayText').textContent = todayText();
  renderShift();
  loadTasks();
  if (!S.schedule) {
    api('/api/driver/profile').then(d => { S.schedule = d.schedule || {}; renderShift(); }).catch(() => { });
  }
  setTimeout(() => reportLoc(true), 1200);
}

function renderShift() {
  const s = S.schedule || {};
  const pick = x => x
    ? (x.shift === 'off' ? '<b class="off">休息</b>' : `<b>${esc(x.text)}</b>${x.note ? `<small>${esc(x.note)}</small>` : ''}`)
    : '<b class="none">未排班</b>';
  $('#shiftBar').innerHTML = `<span><i>今天</i>${pick(s.today)}</span><span><i>明天</i>${pick(s.tomorrow)}</span>`;
}

async function boot() {
  if (!S.token) return;
  try {
    const d = await api('/api/driver/profile');
    S.user = d.profile;
    S.audit = d.stats || {};
    S.schedule = d.schedule || {};
    enter();
  } catch {
    S.token = ''; localStorage.removeItem('hy_driver_token');
  }
}

/* ---------------- 任务列表 ---------------- */
const TABS = [['route', '路线图'], ['todo', '待配送'], ['doing', '配送中'], ['done', '已签收']];

function renderStats() {
  const a = S.audit || {};
  $('#stats').innerHTML = `
    <div class="stat"><b>${a.todo || 0}</b><span>待配送</span></div>
    <div class="stat"><b>${a.doing || 0}</b><span>配送中</span></div>
    <div class="stat"><b>${a.done || 0}</b><span>已签收</span></div>
    <div class="stat ${a.exception ? 'warn' : ''}"><b>${a.exception || 0}</b><span>待处理</span></div>`;
}
function renderTabs() {
  $('#tabs').innerHTML = TABS.map(([k, t]) => `<div class="tab${S.tab === k ? ' on' : ''}" onclick="switchTab('${k}')">${t}</div>`).join('');
}
window.switchTab = k => { S.tab = k; loadTasks(); };

function taskCard(t) {
  const st = STATUS[t.delivery.status] || ['—', ''];
  const addr = t.address || {};
  const ex = t.delivery.exception;
  const exLine = ex && t.delivery.status === 'exception'
    ? `<div class="ex-note"><b>${esc(ex.typeText || '异常')}</b>：${esc(ex.note || '')}<br><span style="opacity:.75">${fmtTime(ex.at)}${ex.handled ? ' · 后台已处理' : ' · 等待后台处理'}</span></div>`
    : '';
  let acts = '';
  if (t.delivery.status === 'assigned') {
    acts = `<button class="btn btn-primary" onclick="loadTask(${t.id})">装车出发</button>
            <button class="btn btn-ghost small" onclick="openTask(${t.id})">详情</button>`;
  } else if (t.delivery.status === 'delivering') {
    acts = `<button class="btn btn-primary" onclick="openTask(${t.id})">签收</button>
            <button class="btn btn-ghost small" onclick="navTo(${t.id})">导航</button>`;
  } else if (t.delivery.status === 'signed') {
    acts = `<button class="btn btn-ghost" onclick="openTask(${t.id})">查看签收单</button>`;
  } else {
    acts = `<button class="btn btn-ghost" onclick="openTask(${t.id})">查看详情</button>`;
  }
  return `<div class="card">
    <div class="card-head">
      <span class="card-no">${esc(t.orderNo)}</span>
      ${t.stop && t.stop.seq ? `<span class="stop-chip">第 ${t.stop.seq} 站${t.stop.total ? `<i>/${t.stop.total}</i>` : ''}</span>` : ''}
      <span class="pill ${st[1]}">${st[0]}</span>
    </div>
    <div class="cust">${esc(t.customer.company || t.customer.name || '客户')}</div>
    <div class="addr">${esc(addr.region || '')} ${esc(addr.detail || '')}<br>${esc(addr.name || '')} ${esc(addr.phone || '')}</div>
    <div class="meta"><span><i>件数</i> ${t.qty} 件</span><span><i>金额</i> ${money(t.pay)}${t.paymentMethod === 'monthly' ? '（月结）' : ''}</span><span><i>派单</i> ${fmtTime(t.delivery.assignedAt)}</span></div>
    ${t.sla ? `<div class="sla-chip${t.sla.lateDeliver ? ' late' : ''}">${t.sla.lateDeliver ? '⏰ 已超承诺送达' : (t.sla.sameDay ? '⚡ 当日达' : '🚚')} · 需在 ${fmtSlaClock(t.sla.deliverAt)} 前送达${t.delivery.status === 'signed' ? '（已签收）' : ''}</div>` : ''}
    ${exLine}
    <div class="acts">${acts}</div>
  </div>`;
}

async function loadTasks() {
  renderTabs();
  if (S.tab === 'route') return fetchRoute();
  renderStats();
  $('#list').innerHTML = '<div class="empty">加载中…</div>';
  try {
    const d = await api('/api/driver/tasks?status=' + S.tab);
    S.audit = d.summary;
    S.listCache = d.list;
    renderStats();
    $('#list').innerHTML = d.list.length
      ? d.list.map(taskCard).join('')
      : `<div class="empty"><span class="big">📦</span>${S.tab === 'done' ? '还没有已签收的订单' : '暂时没有配送任务'}</div>`;
  } catch (e) {
    $('#list').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    if (String(e.message).includes('权限') || String(e.message).includes('登录')) {
      S.token = ''; localStorage.removeItem('hy_driver_token'); setTimeout(() => location.reload(), 900);
    }
  }
}

/* ---------------- 路线图 ---------------- */
const GEO_KEY = 'hy_driver_geo';
let geoAsk = null;
/* 取当前位置；12 分钟内在同城范围内复用，避免每次切 tab 都弹授权 */
function getMyPos() {
  if (geoAsk) return geoAsk;
  try {
    const c = JSON.parse(localStorage.getItem(GEO_KEY) || 'null');
    if (c && Date.now() - c.at < 12 * 60 * 1000) return Promise.resolve({ lat: c.lat, lng: c.lng });
  } catch {}
  if (!navigator.geolocation) return Promise.resolve(null);
  geoAsk = new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(
      p => {
        const v = { lat: p.coords.latitude, lng: p.coords.longitude };
        try { localStorage.setItem(GEO_KEY, JSON.stringify({ ...v, at: Date.now() })); } catch {}
        geoAsk = null; resolve(v);
      },
      () => { geoAsk = null; resolve(null); },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });
  return geoAsk;
}
/* WGS-84 → GCJ-02，高德、腾讯底图都需要这一步 */
function wgs2gcj(lat, lng) {
  const a = 6378245.0, ee = 0.00669342162296594323;
  const outChina = lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
  if (outChina) return { lat, lng };
  const tf = (x, y) => {
    let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
    r += (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3;
    r += (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
    return r;
  };
  const tl = (x, y) => {
    let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
    r += (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3;
    r += (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3;
    return r;
  };
  let dLat = tf(lng - 105, lat - 35), dLng = tl(lng - 105, lat - 35);
  const rad = lat / 180 * Math.PI, magic = 1 - ee * Math.sin(rad) * Math.sin(rad);
  const sq = Math.sqrt(magic);
  dLat = (dLat * 180) / ((a * (1 - ee)) / (magic * sq) * Math.PI);
  dLng = (dLng * 180) / (a / sq * Math.cos(rad) * Math.PI);
  return { lat: lat + dLat, lng: lng + dLng };
}
const etaText = m => (m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${m} 分钟`);
const clockOf = t => {
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? '—' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};
const PRECISION_TEXT = { gps: '精确', manual: '手工', region: '区级估算', none: '无坐标' };

function routeMapSvg(d) {
  const W = 340, H = 280, P = 30;
  const pts = [{ lat: d.origin.lat, lng: d.origin.lng, origin: true, seq: 0 }]
    .concat(d.stops.filter(s => s.lat != null && s.lng != null).map(s => ({ lat: s.lat, lng: s.lng, seq: s.seq, status: s.status, id: s.id })));
  if (pts.length === 1) {
    return `<div class="route-empty-map">仓库位置已设置，今天还没有带坐标的配送站</div>`;
  }
  const lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length;
  const k = Math.cos(lat0 * Math.PI / 180);
  const xs = pts.map(p => p.lng * k), ys = pts.map(p => p.lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = Math.max(maxX - minX, 0.006), spanY = Math.max(maxY - minY, 0.006);
  const sc = Math.min((W - 2 * P) / spanX, (H - 2 * P) / spanY);
  /* 等比缩放后居中，四周留 P 的边距，编号圆圈不会被裁掉 */
  const offX = P + ((W - 2 * P) - spanX * sc) / 2;
  const offY = P + ((H - 2 * P) - spanY * sc) / 2;
  const px = lng => offX + (lng * k - minX) * sc;
  const py = lat => H - offY - (lat - minY) * sc;
  const mapped = d.stops.filter(s => s.lat != null && s.lng != null);
  const pathPts = [pts[0]].concat(mapped.map(s => pts.find(p => p.id === s.id)));
  const poly = pathPts.map(p => `${px(p.lng).toFixed(1)},${py(p.lat).toFixed(1)}`).join(' ');
  /* 每段中点写里程 */
  const legs = mapped.map((s, i) => {
    const prev = i === 0 ? pts[0] : mapped[i - 1];
    return { x: (px(prev.lng) + px(s.lng)) / 2, y: (py(prev.lat) + py(s.lat)) / 2, km: s.legM != null ? (s.legM / 1000).toFixed(1) : '' };
  }).filter(l => l.km && l.km !== '0.0');
  /* 同一客户多单时坐标会重合，编号按扇形错开，避免两个圈叠在一起 */
  const placed = [];
  const dots = mapped.map(s => {
    let x = px(s.lng), y = py(s.lat), k = 0;
    while (k < 6 && placed.some(p => Math.hypot(p.x - x, p.y - y) < 13)) {
      k++;
      const a = (Math.PI / 3) * k - Math.PI / 2;
      x = px(s.lng) + Math.cos(a) * 16;
      y = py(s.lat) + Math.sin(a) * 16;
    }
    placed.push({ x, y });
    const cls = s.status === 'signed' ? 'ok' : (s.status === 'delivering' ? 'go' : '');
    return `<g class="rm-dot ${cls}" onclick="navGeo(${s.id})">
      <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11"></circle>
      <text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}">${s.seq}</text>
      <title>${esc(s.customer || '')}</title>
    </g>`;
  }).join('');
  /* 起点与首站贴得太近时把「仓」标挪开一点，避免盖住编号 */
  let ox = px(pts[0].lng), oy = py(pts[0].lat);
  const near = placed.some(p => Math.hypot(p.x - ox, p.y - oy) < 24);
  if (near) { ox -= 17; oy -= 15; }
  return `<svg class="route-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${W}" height="${H}" rx="14" class="rm-bg"></rect>
    <polyline points="${poly}" class="rm-line"></polyline>
    ${legs.map(l => `<text x="${l.x.toFixed(1)}" y="${l.y.toFixed(1)}" class="rm-leg">${l.km}</text>`).join('')}
    ${dots}
    ${near ? `<line x1="${ox.toFixed(1)}" y1="${oy.toFixed(1)}" x2="${px(pts[0].lng).toFixed(1)}" y2="${py(pts[0].lat).toFixed(1)}" class="rm-tie"></line>` : ''}
    <g class="rm-origin">
      <circle cx="${ox.toFixed(1)}" cy="${oy.toFixed(1)}" r="12"></circle>
      <text x="${ox.toFixed(1)}" y="${(oy + 4).toFixed(1)}">仓</text>
    </g>
  </svg>`;
}

function stopRow(s) {
  const leg = s.legM != null ? `上一站 ${(s.legM / 1000).toFixed(1)} km` : '无坐标，未计入里程';
  const st = (STATUS[s.status] || ['—', ''])[0];
  const signed = s.status === 'signed';
  const eta = signed ? '' : (s.etaClock ? `<span class="eta-chip ${s.lateMin > 0 ? 'late' : ''}">预计 ${s.etaClock}${s.lateMin > 0 ? ' · 晚 ' + s.lateMin + ' 分' : ''}</span>` : '');
  const due = s.dueAt ? `<span class="due-chip">${clockOf(s.dueAt)} 前送达</span>` : '';
  return `<div class="rrow ${signed ? 'done' : ''}">
    <div class="rnum ${s.status}">${s.seq}</div>
    <div class="rmain">
      <div class="rname">${esc(s.customer || s.company || '客户')}<span class="pill ${s.status}">${st}</span></div>
      <div class="raddr">${esc(s.region || '')} ${esc(s.detail || '')}${s.lineName ? ' · ' + esc(s.lineName) : ''}</div>
      <div class="rmeta" style="margin-top:3px">${eta}${due}</div>
      <div class="rmeta">${leg} · 累计 ${(s.cumM / 1000).toFixed(1)} km · <i class="geobadge ${s.precision}">${PRECISION_TEXT[s.precision] || '—'}</i></div>
    </div>
    <div class="racts">
      <button class="btn btn-primary small" ${s.lat == null ? 'disabled' : ''} onclick="navGeo(${s.id})">导航</button>
      <button class="btn btn-ghost small" onclick="markGeo(${s.id})">校正</button>
    </div>
  </div>`;
}

function renderRoute(d) {
  const sum = d.summary || {};
  const originTip = S.routeGeo ? '起点：我的位置' : `起点：${esc(d.origin.name || '仓库')}`;
  const warn = sum.unmapped ? `<div class="route-warn">${sum.unmapped} 站没有坐标，未画在图上、也没算进里程；到店点「校正」可补上。</div>` : '';
  const nx = sum.nextStop;
  const nextCard = nx ? `<div class="next-card">
      <div class="nc-top"><span class="nc-tag">下一站 · 第 ${nx.seq} 站</span>
        <span class="nc-eta">预计 ${esc(nx.etaClock || '—')} 到</span>
        ${nx.lateMin > 0 ? `<span class="nc-late">晚 ${nx.lateMin} 分</span>` : ''}</div>
      <div class="nc-name">${esc(nx.customer || '客户')}${nx.lineName ? ' · ' + esc(nx.lineName) : ''}</div>
      <div class="nc-addr">${esc(nx.region || '')} ${esc(nx.detail || '')}</div>
      <div class="nc-acts">
        <button class="btn small" onclick="navNext()">导航去这站</button>
        ${nx.phone ? `<a class="btn btn-ghost small" href="tel:${esc(nx.phone)}">打电话</a>` : ''}
        <button class="btn btn-ghost small" onclick="openTask(${nx.id})">详情 / 签收</button>
      </div>
    </div>` : `<div class="next-card"><div class="nc-name">今天的单都送完了</div><div class="nc-addr">收工前确认有没有异常件、有没有待收款</div></div>`;
  const load = (d.loadPlan || []).length ? `<div class="load-box">
      <div class="load-head"><b>装车清单</b><span>${d.loadPlan.length} 单 · 按此顺序装，越上面越后送</span></div>
      ${d.loadPlan.map(it => `<div class="load-row"><span class="lr-no">${it.order}</span>
        <span class="lr-main"><b>第 ${it.seq} 站 ${esc(it.customer)}</b><small>${esc(it.loadText || '')}</small></span>
        <span class="lr-qty">${it.qty} 件</span></div>`).join('')}
    </div>` : '';
  const prog = sum.stops ? `已送 ${sum.done || 0} / ${sum.stops}` : '';
  return `<div class="route-card">
    <div class="rh">
      <div class="rh-title">今日路线 <b>${sum.stops || 0}</b> 站 <small style="font-size:12px;color:var(--muted);font-weight:400">${prog}</small></div>
      <div class="rh-nums">
        <span>全程 ≈ <b>${sum.roadKm || 0}</b> km</span>
        <span>剩余 <b>${sum.remainKm || 0}</b> km · 约 <b>${etaText(sum.remainMin || 0)}</b></span>
      </div>
      <div class="rh-sub">${sum.shift === 'pm' ? '下午班' : '全天班'} 起 ${esc(sum.startClock || '08:00')} · ${originTip} · 车速 ${sum.speed || 22} km/h、每站 ${sum.perStopMin || 8} 分钟${sum.lateCount ? ` · <b style="color:#b03030">${sum.lateCount} 站可能超时</b>` : ''}</div>
      ${(sum.todayLines || []).length ? `<div class="today-lines">${sum.todayLines.map(l => `<span class="tl-chip">${esc(l.name)}${l.stops ? '<b>' + l.stops + ' 单</b>' : ''}</span>`).join('')}<span class="tl-tip">今天归你跑的线</span></div>` : ''}
      <div class="rh-acts">
        <button class="btn btn-primary small" onclick="smartPlan()">一键智能排线</button>
        <button class="btn btn-ghost small" onclick="reportLoc()">上报位置</button>
        <button class="btn btn-ghost small" onclick="navAll()">全程导航</button>
        <button class="btn btn-ghost small" onclick="routeUseMyPos()">用我的位置</button>
        <button class="btn btn-ghost small" onclick="loadRoute()">刷新</button>
      </div>
    </div>
    ${nextCard}
    ${routeMapSvg(d)}
    ${warn}
    ${load}
    <div class="route-list">${(d.stops || []).map(stopRow).join('') || '<div class="empty">今天没有待配送站点</div>'}</div>
    <div class="route-tip">里程为估算（直线 × 1.35），接入高德/腾讯地图 key 后可换成真实底图与路网里程。点站点圆圈可直接导航。</div>
  </div>`;
}

async function fetchRoute(useMyPos) {
  renderTabs(); renderStats();
  /* 顺手刷新顶部计数，路线页也能看到待配送/配送中数量 */
  api('/api/driver/tasks?status=todo').then(d => { S.audit = d.summary; S.listCache = d.list; renderStats(); }).catch(() => { });
  $('#list').innerHTML = '<div class="empty">路线计算中…</div>';
  try {
    let q = '';
    if (useMyPos !== false) {
      const g = await getMyPos();
      if (g) { S.routeGeo = g; q = `?lat=${g.lat}&lng=${g.lng}`; }
    }
    const d = await api('/api/driver/route' + q);
    S.route = d;
    $('#list').innerHTML = renderRoute(d);
  } catch (e) {
    $('#list').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}
window.loadRoute = () => fetchRoute();
window.routeUseMyPos = async () => {
  const g = await getMyPos();
  if (!g) return toast('没能拿到定位，检查浏览器的定位权限');
  toast('已按当前位置重算');
  fetchRoute(true);
};

/* ---------------- 智能配送 ---------------- */
function askChoice(msg, opts) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'ask-mask show';
    wrap.innerHTML = `<div class="ask-box"><p>${esc(msg)}</p><div class="ask-acts">
      <button class="btn btn-ghost" data-no>再想想</button>
      ${opts.map((o, i) => `<button class="btn ${o.primary ? 'btn-primary' : 'btn-ghost'}" data-i="${i}">${esc(o.text)}</button>`).join('')}
    </div></div>`;
    document.body.appendChild(wrap);
    const done = v => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', e => {
      const b = e.target.closest('button[data-i]');
      if (b) return done(opts[Number(b.dataset.i)].value);
      if (e.target.closest('[data-no]') || e.target === wrap) done(null);
    });
  });
}
window.smartPlan = async () => {
  const mode = await askChoice('按哪种方式重排今天剩下的站点？', [
    { text: '按线路分组', value: 'line', primary: true },
    { text: '最短里程', value: 'distance' }
  ]);
  if (!mode) return;
  try {
    const r = await api('/api/driver/route/optimize', { method: 'POST', body: { mode } });
    const tip = (r.savedKm > 0 || r.savedMin > 0)
      ? `已重排 ${r.count} 单：省 ${r.savedKm} km、约 ${r.savedMin} 分钟`
      : `已重排 ${r.count} 单，当前顺序已接近最优`;
    toast(tip);
    await fetchRoute(false);
  } catch (e) { toast(e.message); }
};
function openMap(url) {
  const w = window.open(url, '_blank');
  if (!w) location.href = url;
}
window.navNext = async () => {
  try {
    const r = await api('/api/driver/route/nav');
    openMap(r.nextUrl);
  } catch (e) { toast(e.message); }
};
window.navAll = async () => {
  try {
    const r = await api('/api/driver/route/nav');
    if (!r.fullUrl) return toast(r.tip);
    openMap(r.fullUrl);
  } catch (e) { toast(e.message); }
};

window.navGeo = id => {
  const s = (S.route && S.route.stops || []).find(x => x.id === id);
  if (!s || s.lat == null) return toast('该站还没有坐标，先点「校正」记录一下');
  const g = wgs2gcj(Number(s.lat), Number(s.lng));
  const name = encodeURIComponent((s.customer || '') + ' ' + (s.region || '') + (s.detail || ''));
  window.open(`https://uri.amap.com/marker?position=${g.lng.toFixed(6)},${g.lat.toFixed(6)}&name=${name}&src=huayang-mall&callnative=1`, '_blank');
};
window.markGeo = async id => {
  const s = (S.route && S.route.stops || []).find(x => x.id === id);
  if (!s) return;
  if (!(await askConfirm(`在客户门口记录收货点坐标？记录后下次排线会自动用上。`, '记录坐标'))) return;
  const g = await getMyPos();
  if (!g) return toast('没能拿到定位，检查浏览器的定位权限');
  try {
    await api('/api/driver/tasks/' + id + '/geo', { method: 'POST', body: { lat: g.lat, lng: g.lng } });
    toast('已记录，正在重算路线');
    await fetchRoute(false);
  } catch (e) { toast(e.message); }
};

/* 页面内确认框：司机在手机上手势操作更顺手，也避免系统弹窗被浏览器拦截 */
function askConfirm(msg, okText = '确认', danger = false) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'ask-mask show';
    wrap.innerHTML = `<div class="ask-box">
      <p>${esc(msg)}</p>
      <div class="ask-acts">
        <button class="btn btn-ghost" data-no>再想想</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${esc(okText)}</button>
      </div></div>`;
    document.body.appendChild(wrap);
    const done = v => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', e => {
      if (e.target.closest('[data-yes]')) done(true);
      else if (e.target.closest('[data-no]') || e.target === wrap) done(false);
    });
  });
}

/* ---------------- 装车 ---------------- */
window.loadTask = async id => {
  if (!(await askConfirm('确认已装车，开始配送？', '装车出发'))) return;
  try {
    await api('/api/driver/tasks/' + id + '/load', { method: 'POST' });
    toast('已装车，路上注意安全');
    S.tab = 'doing';
    await loadTasks();
  } catch (e) { toast(e.message); }
};

/* ---------------- 任务详情 ---------------- */
window.navTo = id => {
  const s = (S.route && S.route.stops || []).find(x => x.id === id);
  if (s && s.lat != null) return navGeo(id);
  const t = (S.listCache || []).find(x => x.id === id) || S.task;
  if (!t) return toast('暂无地址信息');
  const addr = t.address || {};
  const q = encodeURIComponent((addr.region || '') + (addr.detail || ''));
  if (!q) return toast('该订单没有收货地址');
  window.open('https://uri.amap.com/search?keyword=' + q + '&src=huayang-mall&callnative=1', '_blank');
};

window.openTask = async id => {
  try {
    const d = await api('/api/driver/tasks/' + id);
    S.task = d.task;
    S.photos = { sign: [], ex: [] };
    const t = d.task;
    const addr = t.address || {};
    const st = STATUS[t.delivery.status] || ['—', ''];
    const lines = (t.lines || []).map(l => `<div class="line">
      <span>${esc(l.name)} <small>${esc(l.spec)}</small><br><small>批号 ${esc(l.batchNo || '—')} · 效期 ${esc(l.expireDate || '—')}</small></span>
      <span>${l.qty} 件<br><small>${money(l.amount)}</small></span></div>`).join('');
    const signInfo = t.delivery.status === 'signed' ? `
      <div class="sec">
        <div class="sec-t">签收信息</div>
        <div class="note-box">
          签收人：<b>${esc(t.delivery.signName || '—')}</b> · ${fmtTime(t.delivery.signedAt)}<br>
          ${t.delivery.signNote ? '备注：' + esc(t.delivery.signNote) : '无备注'}
        </div>
        ${t.delivery.photos && t.delivery.photos.length ? `<div class="photos">${t.delivery.photos.map(p => `<img src="${esc(p)}" onclick="window.open(this.src)">`).join('')}</div>` : '<div class="tip-line">本次签收未拍照留证</div>'}
      </div>` : '';
    const exInfo = t.delivery.exception ? `
      <div class="sec">
        <div class="sec-t">异常记录</div>
        <div class="ex-note"><b>${esc(t.delivery.exception.typeText || '异常')}</b>：${esc(t.delivery.exception.note || '')}<br>
        <span style="opacity:.75">${fmtTime(t.delivery.exception.at)} · ${t.delivery.exception.handled ? '后台已处理' : '等待后台处理'}</span></div>
        ${(t.delivery.exception.photos || []).length ? `<div class="photos">${t.delivery.exception.photos.map(p => `<img src="${esc(p)}" onclick="window.open(this.src)">`).join('')}</div>` : ''}
      </div>` : '';
    let ops = '';
    if (t.delivery.status === 'assigned') {
      ops = `<div class="sheet-acts"><button class="btn btn-primary" onclick="closeSheet();loadTask(${t.id})">装车出发</button><button class="btn btn-ghost" onclick="pickPhoto('ex');renderPhotoBox('ex')">上报异常</button></div>`;
    } else if (t.delivery.status === 'delivering') {
      ops = `<div class="sec">
        <div class="sec-t">客户签收</div>
        <div class="field"><label>签收人</label><input id="signName" value="${esc(addr.name || '')}" placeholder="请填写签收人姓名"></div>
        <div class="field"><label>签收备注（选填）</label><textarea id="signNote" placeholder="如：已核对批号与效期，包装完好"></textarea></div>
        <div class="field"><label>签收照片（选填，最多 3 张）</label>
          <div class="photos" id="signPhotoBox"><div class="photo-add" onclick="pickPhoto('sign')">＋ 拍照</div></div>
          <div class="tip-line">建议拍：门头 + 货物 + 签收单据，便于事后核对</div>
        </div>
        <div class="sheet-acts">
          <button class="btn btn-primary" onclick="doSign(${t.id})">确认签收</button>
          <button class="btn btn-danger" onclick="showExceptionForm(${t.id})">上报异常</button>
        </div>
      </div>`;
    } else if (t.delivery.status === 'exception') {
      ops = `<div class="sheet-acts"><button class="btn btn-ghost" onclick="showExceptionForm(${t.id})">更新异常说明</button><button class="btn btn-primary" onclick="doSign(${t.id})">已解决并签收</button></div>`;
    }
    openSheet(`
      <h3>${esc(t.customer.company || t.customer.name || '客户')}</h3>
      <div class="sub">${esc(t.orderNo)} · <span class="pill ${st[1]}">${st[0]}</span></div>
      <div class="sec">
        <div class="sec-t">收货信息${t.stop && t.stop.seq ? `（第 ${t.stop.seq} 站${t.stop.total ? ' / 共 ' + t.stop.total + ' 站' : ''}）` : ''}</div>
        ${t.sla ? `<div class="sla-chip${t.sla.lateDeliver ? ' late' : ''}" style="margin:0 0 8px">${t.sla.lateDeliver ? '⏰ 已超承诺送达' : (t.sla.sameDay ? '⚡ 当日达' : '🚚 承诺时效')} · 送达截止 ${fmtSlaClock(t.sla.deliverAt)}（发货截止 ${fmtSlaClock(t.sla.shipAt)}）</div>` : ''}
        <div class="kv">
          ${esc(addr.name || '')} ${esc(addr.phone || '')}<br>
          <span class="muted">${esc(addr.region || '')} ${esc(addr.detail || '')}</span>
        </div>
        <div class="sheet-acts" style="margin-top:10px">
          <a class="btn btn-ghost" href="tel:${esc(addr.phone || '')}" style="text-decoration:none">📞 打电话</a>
          <button class="btn btn-ghost" onclick="navTo(${t.id})">🧭 导航过去</button>
        </div>
      </div>
      <div class="sec">
        <div class="sec-t">随货明细（${t.qty} 件）</div>
        <div class="line"><span>合计金额</span><span><b>${money(t.pay)}</b><br><small>${t.paymentMethod === 'monthly' ? '月结（无需收款）' : '在线已付'}</small></span></div>
        ${lines}
      </div>
      ${t.remark ? `<div class="sec"><div class="sec-t">客户备注</div><div class="note-box">${esc(t.remark)}</div></div>` : ''}
      ${exInfo}
      ${signInfo}
      ${ops}
    `);
  } catch (e) { toast(e.message); }
};

/* ---------------- 拍照 ---------------- */
window.pickPhoto = target => { S.photoTarget = target; $('#photoInput').value = ''; $('#photoInput').click(); };
$('#photoInput').onchange = async e => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const target = S.photoTarget || 'sign';
  toast('正在上传照片…');
  try {
    const data = await compress(file);
    const d = await api('/api/driver/upload', { method: 'POST', body: { data } });
    if (S.photos[target].length >= 3) return toast('最多上传 3 张');
    S.photos[target].push(d.url);
    renderPhotoBox(target);
    toast('照片已添加');
  } catch (err) { toast(err.message); }
};
function renderPhotoBox(target) {
  const box = $(target === 'sign' ? '#signPhotoBox' : '#exPhotoBox');
  if (!box) return;
  box.innerHTML = S.photos[target].map(u => `<img src="${esc(u)}" onclick="removePhoto('${target}','${esc(u)}')">`).join('')
    + (S.photos[target].length < 3 ? `<div class="photo-add" onclick="pickPhoto('${target}')">＋ 拍照</div>` : '');
}
window.renderPhotoBox = renderPhotoBox;
window.removePhoto = (target, url) => {
  S.photos[target] = S.photos[target].filter(x => x !== url);
  renderPhotoBox(target);
};
function compress(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1280;
      let w = img.width, h = img.height;
      if (Math.max(w, h) > max) { const k = max / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败，请重新拍照')); };
    img.src = url;
  });
}

/* ---------------- 签收 / 异常 ---------------- */
window.doSign = async id => {
  const nameEl = $('#signName');
  const signName = nameEl ? nameEl.value.trim() : (S.task && S.task.address ? S.task.address.name : '');
  if (!signName) return toast('请填写签收人姓名');
  if (!(await askConfirm('确认已由「' + signName + '」签收？', '确认签收'))) return;
  try {
    const noteEl = $('#signNote');
    const g = await getMyPos();   // 签收顺手打卡，坐标会用来校准收货点
    await api('/api/driver/tasks/' + id + '/sign', {
      method: 'POST',
      body: { signName, signNote: noteEl ? noteEl.value.trim() : '', photos: S.photos.sign, lat: g ? g.lat : null, lng: g ? g.lng : null }
    });
    closeSheet(); toast('签收完成，辛苦了');
    S.tab = 'done';
    await loadTasks();
  } catch (e) { toast(e.message); }
};

window.showExceptionForm = id => {
  const t = S.task || {};
  openSheet(`
    <h3>上报配送异常</h3>
    <div class="sub">${esc(t.orderNo || '')} · ${esc((t.customer || {}).company || '')}</div>
    <div class="sec">
      <div class="field"><label>异常类型</label>
        <select id="exType">
          <option value="refused">客户拒收</option>
          <option value="absent">无人收货</option>
          <option value="address">地址/联系不上</option>
          <option value="damage">包装破损</option>
          <option value="short">数量短少</option>
          <option value="other">其他情况</option>
        </select>
      </div>
      <div class="field"><label>异常说明</label><textarea id="exNote" placeholder="写清楚现场情况，方便后台处理"></textarea></div>
      <div class="field"><label>现场照片（选填，最多 3 张）</label>
        <div class="photos" id="exPhotoBox"><div class="photo-add" onclick="pickPhoto('ex')">＋ 拍照</div></div>
      </div>
      <div class="sheet-acts">
        <button class="btn btn-ghost" onclick="closeSheet()">取消</button>
        <button class="btn btn-primary" onclick="doException(${id})">提交异常</button>
      </div>
    </div>`);
  renderPhotoBox('ex');
};
window.doException = async id => {
  const type = $('#exType').value;
  const note = $('#exNote').value.trim();
  if (!note) return toast('请填写异常说明');
  try {
    await api('/api/driver/tasks/' + id + '/exception', { method: 'POST', body: { type, note, photos: S.photos.ex } });
    closeSheet(); toast('异常已上报，等后台处理');
    await loadTasks();
  } catch (e) { toast(e.message); }
};

boot();

/* v6：当前位置上报，客户订单详情里能看「司机在哪、还有几分钟到」 */
window.reportLoc = async function (silent) {
  try {
    const pos = await getMyPos();
    if (!pos) { if (!silent) toast('没拿到定位，请在手机设置里允许定位权限'); return; }
    const g = wgs2gcj(pos.lat, pos.lng);
    await api('/api/driver/location', { method: 'POST', body: { lat: g.lat, lng: g.lng } });
    if (!silent) toast('位置已上报，客户能看到预计到达时间');
  } catch (e) { if (!silent) toast(e.message || '上报失败'); }
};
