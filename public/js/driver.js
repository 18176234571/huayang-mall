/* 华阳自营 · 司机配送端 */
const S = {
  token: localStorage.getItem('hy_driver_token') || '',
  user: null, tab: 'todo', audit: {},
  task: null, photos: { sign: [], ex: [] }, photoTarget: ''
};
const $ = (s, r = document) => r.querySelector(s);
const money = n => '¥' + Number(n || 0).toFixed(2);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = v => v ? new Date(v).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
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
const TABS = [['todo', '待配送'], ['doing', '配送中'], ['done', '已签收']];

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
    ${exLine}
    <div class="acts">${acts}</div>
  </div>`;
}

async function loadTasks() {
  renderTabs(); renderStats();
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
    await api('/api/driver/tasks/' + id + '/sign', {
      method: 'POST',
      body: { signName, signNote: noteEl ? noteEl.value.trim() : '', photos: S.photos.sign }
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