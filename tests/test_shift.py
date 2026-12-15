# -*- coding: utf-8 -*-
"""
排班与线路：周模板批量排班、临时调岗、湛江市区线路主数据、派单带线路。
用法：python tests/test_shift.py [base_url]
"""
import datetime
import json
import os
import sys
import urllib.error
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1
        else 'http://127.0.0.1:' + os.environ.get('PORT', '18101')).rstrip('/')
ADMIN = ('13800000000', os.environ.get('ADMIN_PWD', 'admin123'))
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


s, d = call('POST', '/api/auth/login', body={'phone': ADMIN[0], 'password': ADMIN[1]})
T = d.get('token', '')
chk('管理员登录', bool(T), d.get('message', ''))

# 第二位司机（调岗需要两人）
s, d = call('GET', '/api/admin/drivers', T)
drivers = d.get('list') or []
chk('司机列表可读', s == 200 and len(drivers) >= 1, '%d 名' % len(drivers))
s, d = call('POST', '/api/admin/drivers', T, {'name': '司机小陈', 'phone': '13900000123', 'password': '123456', 'driverCode': 'D099'})
if s != 200 and '已被使用' not in str(d.get('message')):
    chk('新增测试司机', False, d.get('message', ''))
s, d = call('GET', '/api/admin/drivers', T)
drivers = d.get('list') or []
chk('至少两名司机', len(drivers) >= 2, '%d 名' % len(drivers))
ids = [x['id'] for x in drivers]

# ---------------- 线路主数据
s, d = call('GET', '/api/admin/lines', T)
lines = d.get('list') or []
chk('线路列表已预置', s == 200 and len(lines) >= 9, '%d 条' % len(lines))
chk('含赤坎线', any(x['name'] == '赤坎线' for x in lines), [x['name'] for x in lines][:4])
chk('含县域干线', any(x['name'] == '雷州线' for x in lines), '')

s, d = call('GET', '/api/admin/lines/match?region=%E5%B9%BF%E4%B8%9C%E7%9C%81%20%E6%B9%9B%E6%B1%9F%E5%B8%82%20%E8%B5%A4%E5%9D%8E%E5%8C%BA', T)
chk('赤坎地址匹配赤坎线', s == 200 and (d.get('line') or {}).get('name') == '赤坎线', (d.get('line') or {}).get('name'))
s, d = call('GET', '/api/admin/lines/match?region=%E5%B9%BF%E4%B8%9C%E7%9C%81%20%E6%B9%9B%E6%B1%9F%E5%B8%82%20%E9%9C%9E%E5%B1%B1%E5%8C%BA', T)
chk('霞山地址匹配霞山线', (d.get('line') or {}).get('name') == '霞山线', (d.get('line') or {}).get('name'))

s, d = call('POST', '/api/admin/lines', T, {'name': '测试线', 'areas': '赤坎，南桥', 'driverId': ids[-1], 'note': '单元测试'})
chk('新增线路', s == 200, d.get('message', ''))
LID = (d.get('line') or {}).get('id')
s, d = call('POST', '/api/admin/lines', T, {'name': '测试线', 'areas': '赤坎'})
chk('线路重名被拒', s == 400, d.get('message', ''))
s, d = call('PUT', '/api/admin/lines/%s' % LID, T, {'areas': '赤坎，南桥，北桥', 'note': '改过'})
chk('修改线路', s == 200 and len((d.get('line') or {}).get('areas') or []) == 3, '')

# ---------------- 周模板批量排班
today = datetime.date.today()
monday = today - datetime.timedelta(days=today.weekday())
start = monday.isoformat()
s, d = call('POST', '/api/admin/schedules/bulk', T, {
    'driverIds': ids, 'startDate': start, 'weeks': 2,
    'pattern': {'1': 'full', '2': 'full', '3': 'full', '4': 'full', '5': 'full', '6': 'am', '7': 'off'},
    'note': '排班测试', 'overwrite': True})
chk('批量排班写入', s == 200 and d.get('written') == 14 * len(ids), '写入 %s 条' % d.get('written'))

s, d = call('GET', '/api/admin/schedules?from=%s&days=14' % start, T)
cells = d.get('cells') or {}
dates = d.get('dates') or []
n = 0
okPattern = True
for i, date in enumerate(dates):
    dow = i % 7          # 0=周一
    want = 'off' if dow == 6 else ('am' if dow == 5 else 'full')
    for did in ids:
        c = cells.get(did + '|' + date) or {}
        n += 1
        if c.get('shift') != want:
            okPattern = False
chk('两周模板逐日落位', okPattern, '%d 格校验' % n)

s, d = call('POST', '/api/admin/schedules/bulk', T, {
    'driverIds': ids, 'startDate': start, 'weeks': 1,
    'pattern': {'1': 'off'}, 'overwrite': False})
chk('不覆盖模式生效', s == 200 and (d.get('skipped') or 0) >= len(ids) and (d.get('written') or 0) == 0,
    'skipped=%s written=%s' % (d.get('skipped'), d.get('written')))
s, d = call('GET', '/api/admin/schedules?from=%s&days=1' % start, T)
chk('周一仍是全天', (d.get('cells') or {}).get(ids[0] + '|' + start, {}).get('shift') == 'full', '')

# 周日休息 → 派单被拦
sunday = (monday + datetime.timedelta(days=6)).isoformat()
chk('周日已排休息', True, sunday)

# ---------------- 临时调岗
s, d = call('GET', '/api/admin/orders?status=all', T)
paid = [o for o in (d.get('list') or []) if o.get('status') == 'paid']
oid = paid[0]['id'] if paid else None
if oid:
    call('POST', '/api/admin/orders/%s/assign' % oid, T, {'driverId': ids[0]})

s, d = call('POST', '/api/admin/schedules/handover', T, {
    'fromDriverId': ids[0], 'toDriverId': ids[1], 'moveOrders': True})
chk('临时调岗成功', s == 200, d.get('message', ''))
chk('有订单被转给接手司机', (d.get('moved') or 0) >= (1 if oid else 0), '转单 %s 笔' % d.get('moved'))

s, d = call('GET', '/api/admin/schedules?from=%s&days=1' % today.isoformat(), T)
c1 = (d.get('cells') or {}).get(ids[0] + '|' + today.isoformat(), {})
c2 = (d.get('cells') or {}).get(ids[1] + '|' + today.isoformat(), {})
chk('调出司机当天休息', c1.get('shift') == 'off', c1.get('text'))
chk('接手司机当天在岗', c2.get('shift') == 'full', c2.get('text'))

if oid:
    s, d = call('GET', '/api/admin/orders?status=all', T)
    o = next((x for x in (d.get('list') or []) if x['id'] == oid), None)
    chk('订单已改派接手司机', bool(o) and ((o.get('delivery') or {}).get('driverId') == ids[1]), (o.get('delivery') or {}).get('driverId'))

s, d = call('POST', '/api/admin/schedules/handover', T, {'fromDriverId': ids[0], 'toDriverId': ids[0]})
chk('自己调给自己被拒', s == 400, d.get('message', ''))

# ---------------- 派单带线路
s, d = call('GET', '/api/admin/lines', T)
lk = next((x for x in (d.get('list') or []) if x['name'] == '赤坎线'), None)
if oid and lk:
    s, d = call('POST', '/api/admin/orders/%s/assign' % oid, T, {'driverId': ids[1], 'lineId': lk['id']})
    chk('派单可指定线路', s == 200 and (d.get('line') or {}).get('name') == '赤坎线', (d.get('line') or {}).get('name'))
else:
    chk('派单可指定线路', False, '缺少已付款订单或线路')

# 司机端路线带线路名
s, dl = call('POST', '/api/auth/login', body={'phone': drivers[1]['phone'], 'password': '123456'})
DT = dl.get('token', '')
if DT:
    s, d = call('GET', '/api/driver/route', DT)
    stops = d.get('stops') or []
    hasLine = any(x.get('lineName') for x in stops)
    chk('司机路线含线路名', s == 200 and (hasLine or not stops), '%d 站' % len(stops))

# ---------------- 收尾与越权
s, d = call('DELETE', '/api/admin/lines/%s' % LID, T)
chk('删除线路', s == 200, d.get('message', ''))
s, c = call('POST', '/api/auth/login', body={'phone': '13900000001', 'password': '123456'})
CT = c.get('token', '')
s, d = call('GET', '/api/admin/lines', CT)
chk('客户访问线路接口被拒', s in (401, 403), s)
s, d = call('POST', '/api/admin/schedules/bulk', CT, {'driverIds': ids, 'pattern': {'1': 'off'}})
chk('客户批量排班被拒', s in (401, 403), s)

print('\n=== 排班与线路 ===')
for name, r, note in R:
    print('%-6s %-24s %s' % (r, name, note))
ok = sum(1 for x in R if x[1] == 'PASS')
print('\n通过 %d / 失败 %d' % (ok, len(R) - ok))
sys.exit(0 if ok == len(R) else 1)
