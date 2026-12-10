'use strict';
/**
 * 时效通知（v1）
 * - 站内消息：复用 db.messages，手机「消息」里能看到
 * - 微信模板消息：配好公众号 appId / appSecret 和模板 ID 后自动推送；没配或未绑定真实 openid 时只记日志不发
 * - 触发点：下单成功（预计送达）、已发货（承诺送达）、时效赔付到账
 * 由 server.js 在 server-sla 之后 require 安装。
 */

const https = require('https');

module.exports = function install(ctx) {
  const { db, route, ok, fail, save, readBody, adminGuard, audit, HOOKS } = ctx;

  db.notifyLogs = Array.isArray(db.notifyLogs) ? db.notifyLogs : [];

  const str = v => String(v == null ? '' : v).trim();
  function cfg() {
    if (!db.settings) db.settings = {};
    const s = db.settings.notify || {};
    const w = s.wechat || {};
    const t = s.templates || {};
    return {
      enabled: s.enabled !== false,
      wechat: {
        appId: str(w.appId),
        appSecret: str(w.appSecret),
        ready: Boolean(str(w.appId) && str(w.appSecret))
      },
      templates: { ship: str(t.ship), paid: str(t.paid), compensate: str(t.compensate) },
      updatedAt: s.updatedAt || null
    };
  }

  /* ---------- 微信接口 ---------- */
  let tokenCache = { token: '', expireAt: 0 };

  function httpsJson(method, url, body) {
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const data = body ? JSON.stringify(body) : null;
      const req = https.request({
        hostname: u.hostname,
        path: u.pathname + u.search,
        method,
        timeout: 8000,
        headers: Object.assign({ 'Content-Type': 'application/json' }, data ? { 'Content-Length': Buffer.byteLength(data) } : {})
      }, res => {
        let buf = '';
        res.on('data', c => { buf += c; });
        res.on('end', () => {
          try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('返回非 JSON：' + buf.slice(0, 120))); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('请求超时')));
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  async function accessToken() {
    const c = cfg();
    if (!c.wechat.ready) throw new Error('未配置公众号 appId / appSecret');
    if (tokenCache.token && tokenCache.expireAt > Date.now()) return tokenCache.token;
    const d = await httpsJson('GET', `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(c.wechat.appId)}&secret=${encodeURIComponent(c.wechat.appSecret)}`);
    if (!d.access_token) throw new Error(d.errmsg || '获取 access_token 失败');
    tokenCache = { token: d.access_token, expireAt: Date.now() + Math.max(60, Number(d.expires_in || 7200) - 120) * 1000 };
    return tokenCache.token;
  }

  /* ---------- 文案 ---------- */
  function buildText(event, order, extra) {
    const sla = HOOKS.orderSla ? HOOKS.orderSla(order) : null;
    const no = order.orderNo || ('#' + order.id);
    const who = (order.address && order.address.name) || '';
    if (event === 'paid') {
      return {
        title: '订单已付款',
        content: `订单 ${no} 已付款${order.pay != null ? '，金额 ¥' + Number(order.pay).toFixed(2) : ''}。${sla ? '预计 ' + sla.deliverText + '（' + (sla.sameDay ? '当日达' : sla.zoneName) + '）。' : ''}`,
        link: '/#/order/' + order.id,
        wechat: {
          first: '您的订单已付款成功',
          keyword1: no,
          keyword2: order.pay != null ? '¥' + Number(order.pay).toFixed(2) : '',
          keyword3: sla ? sla.deliverText : '',
          remark: sla ? '本单时效：' + sla.shortText : '我们会尽快为您发货'
        }
      };
    }
    if (event === 'ship') {
      const ex = order.express || {};
      return {
        title: '订单已发货',
        content: `订单 ${no} 已发货${ex.company ? '（' + ex.company + ' ' + ex.no + '）' : ''}。${sla ? '承诺 ' + sla.deliverText + '，超时按规则自动赔付。' : ''}`,
        link: '/#/order/' + order.id,
        wechat: {
          first: '您的订单已发货',
          keyword1: no,
          keyword2: ex.company ? ex.company + ' ' + ex.no : '自营配送',
          keyword3: sla ? sla.deliverText : '',
          remark: sla && sla.lateDeliver ? '本单已超承诺时间，我们将按规则赔付' : '请保持电话畅通，司机送达前会联系您'
        }
      };
    }
    /* compensate */
    const amount = extra && extra.amount != null ? Number(extra.amount) : null;
    return {
      title: '时效赔付已到账',
      content: `订单 ${no} ${extra && extra.lateText ? extra.lateText : '送达超时'}，已赔付${amount != null ? ' ¥' + amount.toFixed(2) : ''}到货款金余额，可在下单时直接抵扣。`,
      link: '/#/order/' + order.id,
      wechat: {
        first: '时效赔付已到账',
        keyword1: no,
        keyword2: amount != null ? '¥' + amount.toFixed(2) : '',
        keyword3: '货款金余额',
        remark: '可在结算时抵扣押金，感谢理解'
      }
    };
  }

  function log(entry) {
    db.notifyLogs.unshift(Object.assign({ id: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString() }, entry));
    if (db.notifyLogs.length > 2000) db.notifyLogs.length = 2000;
  }

  function pushInbox(userId, type, title, content, link, key) {
    db.messages = Array.isArray(db.messages) ? db.messages : [];
    if (key && db.messages.some(m => m.key === key)) return null;
    const msg = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), userId, type, title, content: content || '', link: link || '', read: false, createdAt: new Date().toISOString() };
    if (key) msg.key = key;
    db.messages.unshift(msg);
    if (db.messages.length > 5000) db.messages.length = 5000;
    return msg;
  }

  /* ---------- 主入口：给 sla 模块和订单流程调用 ---------- */
  async function notify(event, order, extra) {
    if (!order) return { skipped: 'no-order' };
    const c = cfg();
    const text = buildText(event, order, extra);
    const user = (db.users || []).find(u => u.id === order.userId) || {};
    const key = `${event}:${order.id}`;
    pushInbox(order.userId, 'sla', text.title, text.content, text.link, key);

    if (!c.enabled) { log({ event, orderNo: order.orderNo, userId: order.userId, channel: 'wechat', status: 'skipped', note: '通知总开关关闭' }); save(); return { skipped: 'disabled' }; }
    const tid = c.templates[event] || '';
    if (!tid) { log({ event, orderNo: order.orderNo, userId: order.userId, channel: 'wechat', status: 'skipped', note: '未配置模板 ID' }); save(); return { skipped: 'no-template' }; }
    if (!c.wechat.ready) { log({ event, orderNo: order.orderNo, userId: order.userId, channel: 'wechat', status: 'skipped', note: '未配置公众号 appId / appSecret' }); save(); return { skipped: 'no-app' }; }
    const openid = user.bindings && user.bindings.wechat && user.bindings.wechat.openid;
    if (!openid || String(openid).startsWith('mock_')) {
      log({ event, orderNo: order.orderNo, userId: order.userId, channel: 'wechat', status: 'skipped', note: '客户未绑定真实微信' });
      save();
      return { skipped: 'no-openid' };
    }
    try {
      const token = await accessToken();
      const payload = { touser: openid, template_id: tid, url: text.link, data: {} };
      Object.keys(text.wechat).forEach(k => { payload.data[k] = { value: String(text.wechat[k] == null ? '' : text.wechat[k]).slice(0, 200) }; });
      const r = await httpsJson('POST', `https://api.weixin.qq.com/cgi-bin/message/template/send?access_token=${encodeURIComponent(token)}`, payload);
      if (r.errcode && r.errcode !== 0) throw new Error(`${r.errcode} ${r.errmsg || ''}`);
      log({ event, orderNo: order.orderNo, userId: order.userId, channel: 'wechat', status: 'sent', note: '模板消息已推送' });
      save();
      return { sent: true };
    } catch (e) {
      log({ event, orderNo: order.orderNo, userId: order.userId, channel: 'wechat', status: 'failed', note: String(e.message || e).slice(0, 160) });
      save();
      return { failed: String(e.message || e) };
    }
  }

  const fireAndForget = (event, order, extra) => { notify(event, order, extra).catch(() => { }); };
  HOOKS.notifySla = fireAndForget;
  HOOKS.notifySlaAwait = notify;

  /* ---------- 后台配置 ---------- */
  route('GET', '/api/admin/notify/config', (req, res) => {
    if (!adminGuard(req, res)) return;
    const c = cfg();
    ok(res, {
      config: {
        enabled: c.enabled,
        wechat: { appId: c.wechat.appId, appSecret: c.wechat.appSecret ? '******' : '', ready: c.wechat.ready },
        templates: c.templates,
        updatedAt: c.updatedAt
      },
      logs: db.notifyLogs.slice(0, 30)
    });
  });

  route('PUT', '/api/admin/notify/config', async (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    const b = await readBody(req).catch(() => ({}));
    const cur = cfg();
    const secretIn = str(b.wechat && b.wechat.appSecret);
    const next = {
      enabled: b.enabled == null ? cur.enabled : b.enabled !== false,
      wechat: {
        appId: b.wechat && b.wechat.appId != null ? str(b.wechat.appId) : cur.wechat.appId,
        appSecret: secretIn && secretIn !== '******' ? secretIn : str((db.settings.notify || {}).wechat && (db.settings.notify || {}).wechat.appSecret)
      },
      templates: {
        ship: b.templates && b.templates.ship != null ? str(b.templates.ship) : cur.templates.ship,
        paid: b.templates && b.templates.paid != null ? str(b.templates.paid) : cur.templates.paid,
        compensate: b.templates && b.templates.compensate != null ? str(b.templates.compensate) : cur.templates.compensate
      },
      updatedAt: new Date().toISOString()
    };
    db.settings.notify = next;
    tokenCache = { token: '', expireAt: 0 };
    audit(req, 'notify.config', `时效通知配置更新：${next.enabled ? '开启' : '关闭'}，模板 ${Object.values(next.templates).filter(Boolean).length} 个`, me);
    save();
    ok(res, { config: cfg() });
  });

  /* 发一条测试消息（发给自己绑定的微信） */
  route('POST', '/api/admin/notify/test', async (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    const b = await readBody(req).catch(() => ({}));
    const order = b.orderId
      ? (db.orders || []).find(o => o.id === Number(b.orderId))
      : (db.orders || [])[0];
    if (!order) return fail(res, '没有可用于测试的订单');
    const r = await notify('ship', order);
    ok(res, Object.assign({ orderNo: order.orderNo }, r));
  });

  route('GET', '/api/admin/notify/logs', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const st = query.status || '';
    let list = db.notifyLogs.slice();
    if (st) list = list.filter(x => x.status === st);
    ok(res, { list: list.slice(0, 100) });
  });

  const timer = setInterval(() => { try { save(); } catch (e) { } }, 10 * 60 * 1000);
  if (timer.unref) timer.unref();
};