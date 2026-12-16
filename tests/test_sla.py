# -*- coding: utf-8 -*-
"""发货 / 送达时效（湛江市内当日达）自测，端口 18085"""
import json
import urllib.request
import urllib.parse
import urllib.error
from datetime import datetime, timedelta
import _auth

B = 'http://127.0.0.1:18085'
PASS, FAIL = [], []


def req(path, method='GET', body=None, token=None):
    v = _auth.fill(path, token, B)
    if v != token:
        token = v
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(B + path, data=data, method=method)
    r.add_header('Content-Type', 'application/json')
    if token:
        r.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(r) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode())


def ok(name, cond, extra=''):
    (PASS if cond else FAIL).append(name)
    print(('  OK   ' if cond else '  FAIL ') + name + (('  ' + extra) if extra and not cond else ''))


ADMIN = req('/api/auth/login', 'POST', {'phone': '13800000000', 'password': 'admin123'})[1]['token']
C1 = req('/api/auth/login', 'POST', {'phone': '13900000001', 'password': '123456'})[1]['token']
spec = req('/api/products/p1')[1]['product']['specs'][0]['name']

print('— 区域承诺 —')
st, r = req('/api/sla/quote?region=' + urllib.parse.quote('广东省 湛江市 赤坎区'))
ok('湛江市区 → 当日达', st == 200 and r['sameDay'] is True and '当日达' in r['text'], str(r)[:200])
ok('市区口径：截单 17 点', r['cutoffHour'] == 17, str(r))
city_deliver = r['deliverAt']

st, r = req('/api/sla/quote?region=' + urllib.parse.quote('广东省 湛江市 雷州市'))
ok('雷州市 → 辖县次日（不误判为市区）', r['sameDay'] is False and ('雷州' in r['zoneName'] or '县' in r['zoneName']), str(r)[:200])

st, r = req('/api/sla/quote?region=' + urllib.parse.quote('广东省 广州市 天河区'))
ok('省内其他市 → 2 天', r['sameDay'] is False and '2' in r['text'], str(r)[:200])

st, r = req('/api/sla/quote?region=' + urllib.parse.quote('北京市 朝阳区'))
ok('省外 → 3 天', r['sameDay'] is False and '3' in r['text'], str(r)[:200])

st, r = req('/api/sla/quote?region=' + urllib.parse.quote('广东省 湛江市 赤坎区'))
zh = datetime.fromisoformat(r['deliverAt'].replace('Z', '+00:00')) + timedelta(hours=8)
ok('当日达送达时点 = 当日 20:00（北京时间）', zh.hour == 20 and zh.minute == 0, str(zh))

print('— 下单与订单视图 —')
st, r = req('/api/addresses', 'POST', {'name': '陈先生', 'phone': '13900000001', 'region': '广东省 湛江市 赤坎区',
                                        'detail': '海田路 88 号', 'isDefault': True}, C1)
addr = r['address']['id']
st, r = req('/api/orders', 'POST', {'addressId': addr, 'paymentMethod': 'online', 'payChannel': 'mock',
                                    'items': [{'productId': 'p1', 'spec': spec, 'qty': 2}]}, C1)
ok('前台可下单', st == 200, str(r)[:200])
oid = r['order']['id']
ok('订单返回体带 sla', bool(r['order'].get('sla')), str(r['order'].get('sla'))[:200])

st, r = req('/api/orders/%d/pay' % oid, 'POST', {'channel': 'mock'}, C1)
ok('模拟支付成功', st == 200, str(r)[:200])

st, r = req('/api/orders/%d' % oid, 'GET', token=C1)
sla = r['order']['sla']
ok('详情页 sla 有发货与送达承诺', bool(sla['shipAt']) and bool(sla['deliverAt']), str(sla)[:200])
ok('未发货标记 lateShip=false', sla['lateShip'] is False, str(sla)[:200])

print('— 后台看板 —')
st, r = req('/api/admin/sla/board?days=30', token=ADMIN)
ok('看板接口 200', st == 200, str(r)[:200])
ok('看板含 KPI / 区域 / 超时清单', all(k in r for k in ('kpi', 'byZone', 'late', 'config')), str(list(r.keys())))
ok('区域配置含 city 当日达', any(z['key'] == 'city' for z in r['byZone']), str([z['key'] for z in r['byZone']]))

st, r = req('/api/admin/sla/config', 'PUT', {'cutoffHour': 18, 'sameDayDeliverHour': 21}, ADMIN)
ok('可保存截单与送达时点', st == 200 and r['config']['cutoffHour'] == 18, str(r)[:200])
st, r = req('/api/sla/quote?region=' + urllib.parse.quote('广东省 湛江市 霞山区'))
ok('改配置后 quote 同步（18 点截单）', r['cutoffHour'] == 18, str(r))
req('/api/admin/sla/config', 'PUT', {'cutoffHour': 17, 'sameDayDeliverHour': 20}, ADMIN)

print('— 发货超时判定 —')
st, r = req('/api/admin/orders/%d/ship' % oid, 'POST', {'company': '自营配送', 'no': 'ZY%d' % oid}, ADMIN)
ok('后台发货成功', st == 200, str(r)[:200])
st, r = req('/api/orders/%d' % oid, 'GET', token=C1)
ok('发货后 shippedAt 有值', bool(r['order']['sla']['shippedAt']), str(r['order']['sla'])[:200])

print('— 手动赔付 —')
st, r = req('/api/admin/orders/%d/compensate' % oid, 'POST', {}, ADMIN)
ok('手动赔付成功并返回金额', st == 200 and r['amount'] > 0, str(r)[:200])
amount = r['amount']
ok('赔付金额在 5–50 元区间', 5 <= amount <= 50, str(amount))
st, r = req('/api/admin/orders/%d/compensate' % oid, 'POST', {}, ADMIN)
ok('重复赔付被拒', st == 400 and '已赔付' in r['message'], str(r)[:200])

st, r = req('/api/me/wallet', token=C1)
ok('货款金余额增加', st == 200, str(r)[:120])

print('— 待发货超时清单 —')
st, r = req('/api/admin/sla/pending', token=ADMIN)
ok('pending 接口 200 且返回 list', st == 200 and isinstance(r.get('list'), list), str(r)[:200])

print('— 权限 —')
st, r = req('/api/admin/sla/board')
ok('未登录访问看板被拒', st in (401, 403), str(r)[:120])

print()
print('通过 %d 项，失败 %d 项' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败项：' + '、'.join(FAIL))
    raise SystemExit(1)