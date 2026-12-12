# -*- coding: utf-8 -*-
"""数据一致性体检（只读）：拉取 /api/admin/backup 快照，检查业务数据是否自洽
用法：BASE=https://... ADMIN_PWD=... python test_health.py
"""
import json, os, sys, urllib.request, collections, datetime

B = os.environ.get('BASE') or ('http://127.0.0.1:' + os.environ.get('PORT', '18089'))
PHONE = os.environ.get('ADMIN_PHONE', '13800000000')
PWD = os.environ.get('ADMIN_PWD', 'admin123')


def post(path, body):
    r = urllib.request.Request(B + path, data=json.dumps(body).encode(), method='POST')
    r.add_header('Content-Type', 'application/json')
    with urllib.request.urlopen(r, timeout=40) as x:
        return json.loads(x.read() or b'{}')


def get(path, token):
    r = urllib.request.Request(B + path)
    r.add_header('Authorization', 'Bearer ' + token)
    with urllib.request.urlopen(r, timeout=60) as x:
        return x.read()


tok = post('/api/auth/login', {'phone': PHONE, 'password': PWD})['token']
db = json.loads(get('/api/admin/backup', tok).decode('utf-8-sig'))

ISSUE, WARN, INFO = [], [], []
P = {p['id']: p for p in db.get('products', [])}
U = {u['id']: u for u in db.get('users', [])}

# 商品售价、库存、规格库存合计
for p in db.get('products', []):
    if not (p.get('price') or 0) > 0: ISSUE.append('商品 %s 售价非正：%s' % (p.get('name'), p.get('price')))
    if (p.get('marketPrice') or 0) and p['marketPrice'] < p['price']: WARN.append('商品 %s 划线价低于售价' % p.get('name'))
    if (p.get('stock') or 0) < 0: ISSUE.append('商品 %s 库存为负' % p.get('name'))
    if (p.get('cost') or 0) >= p['price'] and p.get('status') == 'on': WARN.append('商品 %s 成本不低于售价（毛利≤0）' % p.get('name'))
    sp = p.get('specs') or []
    if sp:
        s = sum(x.get('stock') or 0 for x in sp)
        if s != (p.get('stock') or 0): WARN.append('商品 %s 规格库存合计 %s ≠ 商品库存 %s' % (p.get('name'), s, p.get('stock')))
    if p.get('status') == 'on' and not p.get('img'): WARN.append('在售商品 %s 没有主图' % p.get('name'))

# 手机号唯一
for ph, n in collections.Counter(u.get('phone') for u in db.get('users', []) if u.get('phone')).items():
    if n > 1: ISSUE.append('手机号 %s 重复 %d 条' % (ph, n))

# 订单金额、明细、状态与时间线是否自洽
for o in db.get('orders', []):
    no = o.get('orderNo') or ('#' + str(o.get('id')))
    items = o.get('items') or []
    if not items: WARN.append('订单 %s 无商品明细' % no)
    s = 0
    for it in items:
        q = it.get('qty') or 0
        if q <= 0: ISSUE.append('订单 %s 条目数量非正' % no)
        s += (it.get('price') or 0) * q
        if it.get('productId') and it['productId'] not in P: WARN.append('订单 %s 引用已删除商品 %s' % (no, it['productId']))
    if not (o.get('total') or 0) > 0: ISSUE.append('订单 %s 总额非正' % no)
    if abs(s - (o.get('total') or 0)) > 0.01: WARN.append('订单 %s 明细合计 %.2f ≠ 总额 %.2f（可能有券/运费调整）' % (no, s, o['total']))
    if o.get('status') in ('shipped', 'completed'):
        has = o.get('shippedAt') or any('已发货' in (t.get('text') or '') for t in (o.get('timeline') or []))
        if not has and o.get('express'):
            WARN.append('订单 %s 有快递单号但缺少发货时间（历史数据）' % no)
        elif not has:
            WARN.append('订单 %s 状态=%s 但没有发货记录（可能后台手动改状态）' % (no, o['status']))
    if o.get('userId') and o['userId'] not in U: WARN.append('订单 %s 归属用户不存在' % no)

# 钱包余额 = 货款金流水合计
for u in db.get('users', []):
    if 'wallet' not in u: continue
    flow = [w for w in db.get('walletLogs', []) if w.get('userId') == u['id']]
    if flow:
        s = round(sum(w.get('amount') or 0 for w in flow), 2)
        if abs(s - (u.get('wallet') or 0)) > 0.01:
            WARN.append('用户 %s 钱包 %.2f ≠ 流水合计 %.2f' % (u.get('name') or u.get('phone'), u.get('wallet') or 0, s))

# 账期额度
for u in db.get('users', []):
    lim = u.get('creditLimit') or 0
    if lim and (u.get('creditUsed') or 0) > lim + 0.01:
        ISSUE.append('用户 %s 已用账期 %.2f 超额度 %.2f' % (u.get('name') or u.get('phone'), u['creditUsed'], lim))

# 券超发
for cp in db.get('coupons', []):
    total = cp.get('total')
    if total is not None and (cp.get('used') or 0) > total:
        ISSUE.append('优惠券 %s 已领 %s 超总量 %s' % (cp.get('name'), cp.get('used'), total))

# 批次效期
today = datetime.date.today()
for p in db.get('products', []):
    for sp in p.get('specs') or []:
        for b in sp.get('batches') or []:
            exp = (b.get('exp') or '')[:10]
            if not exp: continue
            try: d = datetime.date.fromisoformat(exp)
            except Exception: continue
            if d < today and (b.get('qty') or 0) > 0: WARN.append('批次 %s（%s）已过期仍有 %s 件库存' % (b.get('batchNo'), exp, b.get('qty')))
            elif (d - today).days <= 90 and (b.get('qty') or 0) > 0: INFO.append('批次 %s 90 天内到期，剩 %s 件' % (b.get('batchNo'), b.get('qty')))

# 限售地区引用
areas = []
for r in (db.get('settings', {}).get('region') or {}).get('areas', []) or []:
    areas.append(r if isinstance(r, str) else r.get('name'))
for p in db.get('products', []):
    for a in p.get('blockedAreas') or []:
        if areas and a not in areas: WARN.append('商品 %s 限售地区「%s」不在可售区域表里' % (p.get('name'), a))

# 退货单关联订单
oids = {o['id'] for o in db.get('orders', [])}
for r in db.get('returns', []) or []:
    if r.get('orderId') and r['orderId'] not in oids: WARN.append('退货单引用了不存在的订单 %s' % r['orderId'])

print('数据体检：商品 %d / 订单 %d / 用户 %d' % (len(db.get('products', [])), len(db.get('orders', [])), len(db.get('users', []))))
for t, lst in (('严重', ISSUE), ('注意', WARN), ('提示', INFO)):
    print('\n【%s】%d 条' % (t, len(lst)))
    for x in lst[:40]: print('  - ' + x)
sys.exit(1 if ISSUE else 0)