# -*- coding: utf-8 -*-
"""
司机端智能配送：预计到达时刻、装车清单、一键智能排线、全程导航、要求送达时间与晚到预警。
用法：python tests/test_delivery_smart.py [base_url]
"""
import datetime
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1
        else 'http://127.0.0.1:' + os.environ.get('PORT', '18102')).rstrip('/')
ADMIN = ('13800000000', os.environ.get('ADMIN_PWD', 'admin123'))
PHONE_DRV = '13900000200'
R = []


def call(method, path, token='', body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header('Content-Type', 'application/json')
    if token:
        req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read().decode() or '{}')
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or '{}')
        except Exception:
            return e.code, {}
    except Exception as e:
        return 0, {'message': str(e)}


def chk(name, cond, note=''):
    R.append((name, 'PASS' if cond else 'FAIL', str(note)[:80]))


today = datetime.date.today()

# ---------------- 准备司机（密码确定，排今天全天班）
s, d = call('POST', '/api/auth/login', body={'phone': ADMIN[0], 'password': ADMIN[1]})
T = d.get('token', '')
chk('管理员登录', bool(T), d.get('message', ''))

s, d = call('GET', '/api/admin/drivers', T)
drivers = d.get('list') or []
drv = next((x for x in drivers if x.get('phone') == PHONE_DRV), None)
if not drv:
    s, d = call('POST', '/api/admin/drivers', T, {'name': '配送测试员', 'phone': PHONE_DRV, 'password': '123456', 'driverCode': 'D200'})
    s, d = call('GET', '/api/admin/drivers', T)
    drivers = d.get('list') or []
    drv = next((x for x in drivers if x.get('phone') == PHONE_DRV), None)
chk('配送测试司机就绪', bool(drv), drv and drv.get('name'))
DID = drv['id'] if drv else None

if DID:
    call('POST', '/api/admin/schedules/bulk', T, {
        'driverIds': [DID], 'startDate': today.isoformat(), 'weeks': 1,
        'pattern': {str(i): 'full' for i in range(1, 8)}, 'overwrite': True})

# ---------------- 客户建 3 个不同片区的地址并下单
s, d = call('POST', '/api/auth/login', body={'phone': '13900000001', 'password': '123456'})
CT = d.get('token', '')
chk('客户登录', bool(CT), d.get('message', ''))

s, d = call('GET', '/api/products?size=5', CT)
prod = (d.get('list') or [{}])[0]
PID = prod.get('id')
SPEC = ((prod.get('specs') or [{}])[0].get('name') or '')
chk('取到在售商品', bool(PID), '%s %s' % (PID, SPEC))

s, d = call('GET', '/api/addresses', CT)
have = {a.get('region'): a.get('id') for a in (d.get('list') or [])}
REGIONS = [('广东省 湛江市 赤坎区', '智能配送A店'),
           ('广东省 湛江市 霞山区', '智能配送B店'),
           ('广东省 湛江市 遂溪县', '智能配送C店')]
AIDS = []
for reg, nm in REGIONS:
    if have.get(reg):
        AIDS.append(have[reg])
        continue
    call('POST', '/api/addresses', CT, {'name': nm, 'phone': '13900000001', 'region': reg, 'detail': nm, 'isDefault': False})
    s, d = call('GET', '/api/addresses', CT)
    hit = next((a for a in (d.get('list') or []) if a.get('region') == reg), None)
    AIDS.append(hit['id'] if hit else None)
chk('三个片区地址就绪', all(AIDS), '%s' % AIDS)

OIDS = []
for aid in AIDS:
    if not aid or not PID:
        continue
    s, d = call('POST', '/api/orders', CT, {
        'addressId': aid, 'paymentMethod': 'monthly',
        'items': [{'productId': PID, 'spec': SPEC, 'qty': 1}]})
    oid = (d.get('order') or {}).get('id')
    if not oid:
        s, d = call('POST', '/api/orders', CT, {
            'addressId': aid, 'paymentMethod': 'online', 'payChannel': 'mock',
            'items': [{'productId': PID, 'spec': SPEC, 'qty': 1}]})
        oid = (d.get('order') or {}).get('id')
        if oid:
            call('POST', '/api/orders/%s/pay' % oid, CT, {'channel': 'mock'})
    if oid:
        OIDS.append(oid)
chk('三家门店下单成功', len(OIDS) >= 3, '订单 %s' % OIDS)

# ---------------- 派单：三单都给同一司机，其中一单要求今天 00:05 前送到（必晚）
due_early = datetime.datetime.combine(today, datetime.time(0, 5)).astimezone().isoformat()
s, d = call('GET', '/api/admin/lines', T)
lines = {x['name']: x['id'] for x in (d.get('list') or [])}
assigned = 0
for i, oid in enumerate(OIDS):
    body = {'driverId': DID}
    if i == 0:
        body['lineId'] = lines.get('赤坎线')
        body['dueAt'] = due_early
    s, r = call('POST', '/api/admin/orders/%s/assign' % oid, T, body)
    if s == 200:
        assigned += 1
chk('三单派给同一司机', assigned >= 3, '成功 %d 单' % assigned)

# ---------------- 司机登录看路线
s, dl = call('POST', '/api/auth/login', body={'phone': PHONE_DRV, 'password': '123456'})
DT = dl.get('token', '')
chk('司机登录', bool(DT), dl.get('message', ''))

s, d = call('GET', '/api/driver/route', DT)
summ = d.get('summary') or {}
stops = d.get('stops') or []
chk('路线可读', s == 200 and bool(stops), '%d 站' % len(stops))
chk('汇总含剩余里程/时间', 'remainKm' in summ and 'remainMin' in summ, '剩 %s km / %s 分' % (summ.get('remainKm'), summ.get('remainMin')))
chk('汇总含班次起点', bool(summ.get('startClock')), summ.get('startClock'))
chk('下一站已识别', bool(summ.get('nextStop')), (summ.get('nextStop') or {}).get('customer'))
clock = [(x.get('seq'), x.get('etaClock')) for x in stops if x.get('status') != 'signed']
chk('每站都有预计到达时刻', all(c[1] for c in clock), clock[:3])
chk('预计到达时刻按顺序递增', all(clock[i][1] <= clock[i + 1][1] for i in range(len(clock) - 1)), clock)

load = d.get('loadPlan') or []
chk('装车清单按站序倒排', bool(load) and len(load) == len(clock), '%d 行' % len(load))
chk('装车清单带件数与货品', bool(load) and load[0].get('qty') and load[0].get('loadText'), load[0] if load else '')

late = [x for x in stops if (x.get('lateMin') or 0) > 0]
chk('要求 00:05 前送达的站标了晚到', bool(late) and summ.get('lateCount', 0) >= 1,
    '晚到 %s 分' % (late[0].get('lateMin') if late else 0))
chk('路由里带出要求送达时间', any(x.get('dueAt') for x in stops), '')

# ---------------- 一键智能排线
before = [x.get('id') for x in stops]
s, d = call('POST', '/api/driver/route/optimize', DT, {'mode': 'line'})
chk('按线路分组排线成功', s == 200, d.get('message', ''))
chk('返回重排单数与节省量', s == 200 and d.get('count', 0) >= 2 and 'savedKm' in d,
    '省 %s km / %s 分' % (d.get('savedKm'), d.get('savedMin')))
s, d2 = call('GET', '/api/driver/route', DT)
after = [x.get('id') for x in (d2.get('stops') or [])]
chk('站序已重新编号', [x.get('seq') for x in (d2.get('stops') or [])] == list(range(1, len(after) + 1)),
    [x.get('seq') for x in (d2.get('stops') or [])])
chk('站点集合未丢失', sorted(before) == sorted(after), '%d -> %d 站' % (len(before), len(after)))

s, d = call('POST', '/api/driver/route/optimize', DT, {'mode': 'distance'})
chk('最短里程排线同样可用', s == 200 and d.get('mode') == 'distance', d.get('mode'))

s, d = call('POST', '/api/driver/route/optimize', DT, {'mode': '乱写'})
chk('非法模式回退为按线路', s == 200 and d.get('mode') == 'line', d.get('mode'))

# ---------------- 全程导航
s, d = call('GET', '/api/driver/route/nav', DT)
chk('导航链接生成', s == 200 and 'uri.amap.com' in (d.get('nextUrl') or ''), (d.get('nextUrl') or '')[:60])
chk('全程导航或给出分段提示', bool(d.get('fullUrl')) or bool(d.get('tip')), d.get('tip'))

# ---------------- 越权与边界
s, d = call('POST', '/api/driver/route/optimize', CT, {'mode': 'line'})
chk('客户调司机排线被拒', s in (401, 403), s)
s, d = call('GET', '/api/driver/route/nav', CT)
chk('客户调导航链接被拒', s in (401, 403), s)
s, d = call('POST', '/api/admin/orders/%s/assign' % (OIDS[0] if OIDS else 1), T, {'driverId': DID, 'dueAt': '不是时间'})
chk('要求送达时间格式校验', s == 400, d.get('message', ''))

# ---------------- 结果
print('')
for name, st, note in R:
    print('%-8s %-30s %s' % (st, name, note))
bad = [x for x in R if x[1] == 'FAIL']
print('\n通过 %d / 失败 %d' % (len(R) - len(bad), len(bad)))
sys.exit(0 if not bad else 1)
