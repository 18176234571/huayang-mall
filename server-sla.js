'use strict';
/**
 * 发货 / 送达时效（v1）
 * - 区域时效配置存在 db.settings.sla，后台可改，不用改代码
 * - 湛江市内当日达：截单前付款当天 20:00 前送达，截单后顺延次日
 * - 承诺时间按「付款时间 + 收货区域」算，写进订单（order.sla），前台/业务员/司机/后台统一展示
 * - 发货超承诺时间要填原因；送达超时按订单金额比例自动赔付到客户余额
 * 由 server.js 在 server-region 之后 require 安装，共享同一份 db 与 route 表。
 */

const HOUR = 3600e3;
const DAY = 86400e3;
const TZ = 8 * HOUR; // 统一按北京时间计算，避免服务器在 UTC 时算错

const DEFAULT_ZONES = [
  {
    key: 'county', name: '湛江辖县市', sameDay: false, shipHours: 12, deliverDays: 1, deliverHour: 18,
    keywords: ['雷州市', '雷州', '廉江市', '廉江', '遂溪县', '遂溪', '吴川市', '吴川', '徐闻县', '徐闻']
  },
  {
    key: 'city', name: '湛江市内', sameDay: true, shipHours: 4, deliverDays: 0, deliverHour: 20,
    keywords: ['赤坎区', '赤坎', '霞山区', '霞山', '麻章区', '麻章', '坡头区', '坡头', '湛江经济技术开发区', '开发区', '湛江市']
  },
  {
    key: 'gd', name: '广东省内（快递）', sameDay: false, shipHours: 24, deliverDays: 2, deliverHour: 18,
    keywords: ['广东省', '广东']
  },
  {
    key: 'out', name: '省外（快递）', sameDay: false, shipHours: 48, deliverDays: 3, deliverHour: 18,
    keywords: []
  }
];

const DEFAULT_CFG = {
  cutoffHour: 17,          // 当日达截单时间（17:00 前付款当天发）
  sameDayDeliverHour: 20,  // 当日达承诺最晚送达
  zones: DEFAULT_ZONES,
  compensate: { enabled: true, rate: 0.03, min: 5, max: 50, autoDeliver: true },
  holidays: [],
  updatedAt: null
};

module.exports = function install(ctx) {
  const { db, route, ok, fail, save, readBody, adminGuard, currentUser, audit, addFund, HOOKS } = ctx;

  /* ---------------- 配置 ---------------- */
  function cfg() {
    if (!db.settings) db.settings = {};
    const s = db.settings.sla || {};
    const zones = (Array.isArray(s.zones) && s.zones.length ? s.zones : DEFAULT_ZONES).map(z => ({
      key: String(z.key || ''),
      name: String(z.name || ''),
      sameDay: !!z.sameDay,
      shipHours: Math.max(1, Number(z.shipHours) || 24),
      deliverDays: Math.max(0, Number(z.deliverDays) || 0),
      deliverHour: Math.min(23, Math.max(0, Number(z.deliverHour == null ? 18 : z.deliverHour))),
      keywords: Array.isArray(z.keywords) ? z.keywords.map(String).filter(Boolean) : []
    }));
    return {
      cutoffHour: Math.min(23, Math.max(0, Number(s.cutoffHour == null ? 17 : s.cutoffHour))),
      sameDayDeliverHour: Math.min(23, Math.max(0, Number(s.sameDayDeliverHour == null ? 20 : s.sameDayDeliverHour))),
      zones,
      compensate: {
        enabled: s.compensate ? s.compensate.enabled !== false : true,
        rate: Number(s.compensate && s.compensate.rate != null ? s.compensate.rate : 0.03),
        min: Number(s.compensate && s.compensate.min != null ? s.compensate.min : 5),
        max: Number(s.compensate && s.compensate.max != null ? s.compensate.max : 50),
        autoDeliver: s.compensate ? s.compensate.autoDeliver !== false : true,
        since: (s.compensate && s.compensate.since) || null
      },
      holidays: Array.isArray(s.holidays) ? s.holidays.map(String).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)) : [],
      updatedAt: s.updatedAt || null
    };
  }

  /* ---------------- 北京时间工具 ---------------- */
  const parts = d => {
    const t = new Date(new Date(d).getTime() + TZ);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes() };
  };
  const atHour = (p, hour) => new Date(Date.UTC(p.y, p.m, p.d, hour, 0, 0) - TZ);
  const plusDays = (p, n) => {
    const t = new Date(Date.UTC(p.y, p.m, p.d + n, 12, 0, 0));
    return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), h: p.h, mi: p.mi };
  };
  const ymd = p => `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
  function skipHoliday(p, holidays) {
    let cur = p;
    for (let i = 0; i < 15; i++) {
      if (!holidays.includes(ymd(cur))) return cur;
      cur = plusDays(cur, 1);
    }
    return cur;
  }
  const fmt = ts => {
    if (!ts) return '';
    const p = parts(ts);
    return `${p.m + 1}月${p.d}日 ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`;
  };
  const dayText = ts => {
    if (!ts) return '';
    const p = parts(ts);
    return `${p.m + 1}月${p.d}日`;
  };

  /* ---------------- 区域判定 ---------------- */
  function regionOf(order) {
    const a = (order && order.address) || {};
    return [a.region, a.detail].filter(Boolean).join(' ');
  }
  function zoneOf(regionText) {
    const c = cfg();
    const t = String(regionText || '');
    for (const z of c.zones) {
      if (z.keywords.some(k => t.includes(k))) return z;
    }
    return c.zones[c.zones.length - 1] || DEFAULT_ZONES[3];
  }

  /* ---------------- 发货 / 签收时间 ---------------- */
  function shippedTimeOf(o) {
    if (o.shippedAt) return o.shippedAt;
    const hit = (o.timeline || []).find(x => /^已发货/.test(String(x.text || '')));
    return hit ? hit.time : null;
  }
  function deliveredTimeOf(o) {
    if (o.delivery && o.delivery.signedAt) return o.delivery.signedAt;
    if (o.deliveredAt) return o.deliveredAt;
    const hit = (o.timeline || []).find(x => /已签收/.test(String(x.text || '')));
    if (hit) return hit.time;
    return o.status === 'completed' ? (o.completedAt || null) : null;
  }

  /* ---------------- 承诺时间 ---------------- */
  function promiseOf(order, nowTs) {
    const c = cfg();
    const now = nowTs || Date.now();
    const zone = zoneOf(regionOf(order));
    const baseStr = order && (order.paidAt || order.createdAt);
    const base = new Date(baseStr || now);
    const paid = !!order.paidAt;
    const p0 = parts(base);

    let shipAt, deliverAt;
    if (zone.sameDay) {
      const cutoff = atHour(p0, c.cutoffHour);
      let day = (base.getTime() >= cutoff.getTime()) ? plusDays(p0, 1) : p0;
      day = skipHoliday(day, c.holidays);
      deliverAt = atHour(day, c.sameDayDeliverHour || zone.deliverHour);
      shipAt = new Date(Math.min(base.getTime() + zone.shipHours * HOUR, deliverAt.getTime() - 2 * HOUR));
      if (shipAt.getTime() < base.getTime()) shipAt = new Date(base.getTime());
    } else {
      shipAt = new Date(base.getTime() + zone.shipHours * HOUR);
      /* 送达天数从下单/付款日起算，避免“发货 48h + 送达 3 天”重复累加 */
      const day = skipHoliday(plusDays(p0, zone.deliverDays), c.holidays);
      deliverAt = atHour(day, zone.deliverHour);
      if (deliverAt.getTime() < shipAt.getTime()) deliverAt = new Date(deliverAt.getTime() + DAY);
    }

    const shippedAt = shippedTimeOf(order);
    const deliveredAt = deliveredTimeOf(order);
    const closed = order.status === 'cancelled';
    const lateShip = shippedAt ? new Date(shippedAt) > shipAt
      : (!closed && order.status === 'paid' && now > shipAt.getTime());
    const lateDeliver = deliveredAt ? new Date(deliveredAt) > deliverAt
      : (!closed && now > deliverAt.getTime());
    const gapShip = shippedAt ? Math.round((new Date(shippedAt) - base) / 60000) : null;
    const gapDeliver = deliveredAt ? Math.round((new Date(deliveredAt) - base) / 60000) : null;

    let text;
    if (closed) text = '订单已取消';
    else if (deliveredAt) text = lateDeliver ? `已送达（超承诺 ${dayText(deliverAt)} ${String((c.zones.find(z => z.key === zone.key) || zone).deliverHour).padStart(2, '0')}:00）` : '已按承诺送达';
    else if (zone.sameDay) text = `预计 ${dayText(deliverAt)} ${String(zone.deliverHour).padStart(2, '0')}:00 前送达（当日达）`;
    else text = `预计 ${dayText(deliverAt)} 前送达${zone.key === 'county' ? '（次日达）' : `（约 ${zone.deliverDays} 天）`}`;

    return {
      zoneKey: zone.key,
      zoneName: zone.name,
      sameDay: !!zone.sameDay,
      baseAt: base.toISOString(),
      paid,
      shipAt: shipAt.toISOString(),
      deliverAt: deliverAt.toISOString(),
      shipText: `最晚 ${fmt(shipAt)} 前发货`,
      deliverText: `${fmt(deliverAt)} 前送达`,
      shortText: text,
      shippedAt: shippedAt || null,
      deliveredAt: deliveredAt || null,
      lateShip,
      lateDeliver,
      minsToShip: gapShip,
      minsToDeliver: gapDeliver,
      state: closed ? 'cancelled' : (deliveredAt ? (lateDeliver ? 'late_done' : 'done')
        : (lateDeliver ? 'late' : (shippedAt ? 'shipped' : 'waiting')))
    };
  }

  function decorate(order) {
    if (!order || typeof order !== 'object') return order;
    try { order.sla = promiseOf(order); } catch (e) { /* 兜底，不影响主流程 */ }
    return order;
  }
  ctx.HOOKS.decorateOrder = decorate;
  ctx.HOOKS.orderSla = order => { try { return promiseOf(order); } catch (e) { return null; } };

  /* ---------------- 后台：时效看板 ---------------- */
  route('GET', '/api/admin/sla/board', (req, res, p, query) => {
    if (!adminGuard(req, res)) return;
    const days = Math.min(90, Math.max(1, Number(query.days) || 30));
    const now = Date.now();
    const since = now - days * DAY;
    const all = (db.orders || []).filter(o => o.status !== 'cancelled');
    const recent = all.filter(o => new Date(o.paidAt || o.createdAt).getTime() >= since);

    const rows = recent.map(o => {
      const sla = promiseOf(o, now);
      const u = (db.users || []).find(x => x.id === o.userId) || {};
      return {
        id: o.id, orderNo: o.orderNo, status: o.status, pay: o.pay, createdAt: o.createdAt, paidAt: o.paidAt,
        customer: u.company || u.name || (o.address || {}).name || '',
        region: (o.address || {}).region || '',
        sla
      };
    });

    const shippedRows = rows.filter(r => r.sla.shippedAt);
    const doneRows = rows.filter(r => r.sla.deliveredAt);
    const rate = (list, f) => list.length ? Math.round(list.filter(f).length / list.length * 1000) / 10 : 0;

    const todayStr = (() => { const q = parts(now); return ymd(q); })();
    const today = rows.filter(r => String(r.createdAt).slice(0, 10) === todayStr || String(r.paidAt || '').slice(0, 10) === todayStr);

    const byZone = (cfg().zones || []).map(z => {
      const list = rows.filter(r => r.sla.zoneKey === z.key);
      const done = list.filter(r => r.sla.deliveredAt);
      return {
        key: z.key, name: z.name, orders: list.length,
        onTimeShip: rate(list.filter(r => r.sla.shippedAt), r => !r.sla.lateShip),
        onTimeDeliver: rate(done, r => !r.sla.lateDeliver),
        avgDeliverH: done.length ? Math.round(done.reduce((s, r) => s + r.sla.minsToDeliver, 0) / done.length / 60 * 10) / 10 : 0
      };
    });

    const late = rows.filter(r => r.sla.lateShip || r.sla.lateDeliver)
      .sort((a, b) => new Date(a.sla.deliverAt) - new Date(b.sla.deliverAt)).slice(0, 40);

    const comps = (db.fundLogs || []).filter(l => l.type === 'sla' && new Date(l.time).getTime() >= since);
    ok(res, {
      days,
      config: cfg(),
      kpi: {
        todayOrders: today.length,
        waitingShip: rows.filter(r => r.status === 'paid').length,
        lateShip: rows.filter(r => r.sla.lateShip).length,
        lateDeliver: rows.filter(r => r.sla.lateDeliver).length,
        shipOnTime: rate(shippedRows, r => !r.sla.lateShip),
        deliverOnTime: rate(doneRows, r => !r.sla.lateDeliver),
        avgShipH: shippedRows.length ? Math.round(shippedRows.reduce((s, r) => s + r.sla.minsToShip, 0) / shippedRows.length / 60 * 10) / 10 : 0,
        avgDeliverH: doneRows.length ? Math.round(doneRows.reduce((s, r) => s + r.sla.minsToDeliver, 0) / doneRows.length / 60 * 10) / 10 : 0,
        compensateCount: comps.length,
        compensateAmount: Math.round(comps.reduce((s, l) => s + Number(l.amount || 0), 0) * 100) / 100
      },
      byZone,
      late: late.map(r => ({
        id: r.id, orderNo: r.orderNo, customer: r.customer, region: r.region, status: r.status,
        deliverAt: r.sla.deliverAt, delayMin: Math.max(0, Math.round((now - new Date(r.sla.deliverAt).getTime()) / 60000)),
        lateShip: r.sla.lateShip, lateDeliver: r.sla.lateDeliver,
        compensated: !!(db.orders || []).find(o => o.id === r.id && o.slaCompensated)
      }))
    });
  });

  /* 配置保存 */
  route('PUT', '/api/admin/sla/config', async (req, res) => {
    const me = adminGuard(req, res); if (!me) return;
    const b = await readBody(req).catch(() => ({}));
    if (!db.settings) db.settings = {};
    const cur = cfg();
    const next = {
      cutoffHour: b.cutoffHour == null ? cur.cutoffHour : Math.min(23, Math.max(0, Number(b.cutoffHour))),
      sameDayDeliverHour: b.sameDayDeliverHour == null ? cur.sameDayDeliverHour : Math.min(23, Math.max(0, Number(b.sameDayDeliverHour))),
      zones: Array.isArray(b.zones) && b.zones.length ? b.zones : cur.zones,
      compensate: b.compensate ? {
        enabled: b.compensate.enabled !== false,
        rate: Math.min(0.3, Math.max(0, Number(b.compensate.rate == null ? cur.compensate.rate : b.compensate.rate))),
        min: Math.max(0, Number(b.compensate.min == null ? cur.compensate.min : b.compensate.min)),
        max: Math.max(0, Number(b.compensate.max == null ? cur.compensate.max : b.compensate.max)),
        autoDeliver: b.compensate.autoDeliver !== false,
        since: cur.compensate.since || new Date().toISOString()
      } : cur.compensate,
      holidays: Array.isArray(b.holidays) ? b.holidays : cur.holidays,
      updatedAt: new Date().toISOString()
    };
    db.settings.sla = next;
    audit(req, 'sla.config', `时效规则更新：截单 ${next.cutoffHour}:00，当日达 ${next.sameDayDeliverHour}:00，赔付 ${(next.compensate.rate * 100).toFixed(0)}%（${next.compensate.min}–${next.compensate.max} 元）`, me);
    save();
    ok(res, { config: cfg() });
  });

  /* 手动赔付 */
  route('POST', '/api/admin/orders/:id/compensate', async (req, res, p) => {
    const me = adminGuard(req, res); if (!me) return;
    const order = (db.orders || []).find(o => o.id === Number(p.id));
    if (!order) return fail(res, '订单不存在', 404);
    if (order.slaCompensated) return fail(res, '该订单已赔付过');
    const b = await readBody(req).catch(() => ({}));
    const c = cfg().compensate;
    const amount = b.amount != null ? Math.round(Number(b.amount) * 100) / 100
      : Math.min(c.max, Math.max(c.min, Math.round(Number(order.pay || 0) * c.rate * 100) / 100));
    if (!(amount > 0)) return fail(res, '赔付金额异常');
    addFund(order.userId, amount, 'sla', `超时赔付（${order.orderNo}）${b.reason ? '：' + String(b.reason).slice(0, 40) : ''}`, order.id);
    order.slaCompensated = true;
    order.slaCompensatedAt = new Date().toISOString();
    order.slaCompensateAmount = amount;
    order.timeline.push({ time: new Date().toISOString(), text: `超时赔付 ${amount.toFixed(2)} 元已存入货款金余额` });
    audit(req, 'order.sla_compensate', `${order.orderNo} 超时赔付 ${amount.toFixed(2)} 元`, me);
    save();
    ok(res, { amount, order: decorate(order) });
  });

  /* ---------------- 前台：下单前预估 ---------------- */
  route('GET', '/api/sla/quote', (req, res, p, query) => {
    const region = String(query.region || '');
    const fake = { address: { region, detail: '' }, createdAt: new Date().toISOString(), paidAt: new Date().toISOString(), status: 'paid', timeline: [] };
    const sla = promiseOf(fake);
    ok(res, { zoneName: sla.zoneName, sameDay: sla.sameDay, deliverAt: sla.deliverAt, text: sla.shortText, cutoffHour: cfg().cutoffHour });
  });

  /* 待发货超时清单（给仓管/业务员用，轻量） */
  route('GET', '/api/admin/sla/pending', (req, res) => {
    if (!adminGuard(req, res)) return;
    const now = Date.now();
    const list = (db.orders || []).filter(o => o.status === 'paid')
      .map(o => decorate({ ...o }))
      .filter(o => o.sla && (o.sla.lateShip || now > new Date(o.sla.shipAt).getTime() - 2 * HOUR))
      .sort((a, b) => new Date(a.sla.shipAt) - new Date(b.sla.shipAt))
      .map(o => ({
        id: o.id, orderNo: o.orderNo, shipAt: o.sla.shipAt, lateShip: o.sla.lateShip,
        region: (o.address || {}).region || '', customer: (o.address || {}).name || '',
        items: (o.items || []).reduce((s, i) => s + i.qty, 0), pay: o.pay
      }));
    ok(res, { list });
  });

  /* ---------------- 自动赔付：已签收但超承诺送达 ----------------
     每 30 分钟扫一次；只赔一次，赔完打标记 */
  function autoCompensate() {
    try {
      const c = cfg().compensate;
      if (!c.enabled || !c.autoDeliver) return;
      /* 自动赔付只对启用后的订单生效，避免上线时把历史老单一次性全赔掉 */
      if (!db.settings.sla) db.settings.sla = {};
      if (!db.settings.sla.compensate) db.settings.sla.compensate = Object.assign({}, c);
      if (!db.settings.sla.compensate.since) {
        db.settings.sla.compensate.since = new Date().toISOString();
        save();
      }
      const since = new Date(db.settings.sla.compensate.since).getTime();
      const now = Date.now();
      let changed = false;
      for (const o of (db.orders || [])) {
        if (o.status === 'cancelled' || o.slaCompensated) continue;
        if (new Date(o.paidAt || o.createdAt || 0).getTime() < since) continue;
        const sla = promiseOf(o, now);
        if (!sla.lateDeliver) continue;
        const delivered = sla.deliveredAt && new Date(sla.deliveredAt).getTime();
        const overdueLong = now - new Date(sla.deliverAt).getTime() > DAY;
        if (!delivered && !overdueLong) continue;
        const amount = Math.min(c.max, Math.max(c.min, Math.round(Number(o.pay || 0) * c.rate * 100) / 100));
        if (!(amount > 0)) continue;
        addFund(o.userId, amount, 'sla', `送达超时自动赔付（${o.orderNo}）`, o.id);
        o.slaCompensated = true;
        o.slaCompensatedAt = new Date().toISOString();
        o.slaCompensateAmount = amount;
        o.timeline = o.timeline || [];
        o.timeline.push({ time: new Date().toISOString(), text: `送达超时，自动赔付 ${amount.toFixed(2)} 元到货款金余额` });
        changed = true;
      }
      if (changed) save();
    } catch (e) {
      console.error('[sla] 自动赔付异常：', e && e.message);
    }
  }
  ctx.HOOKS.slaAutoCompensate = autoCompensate;
  setTimeout(autoCompensate, 60 * 1000);
  const timer = setInterval(autoCompensate, 30 * 60 * 1000);
  if (timer.unref) timer.unref();
};