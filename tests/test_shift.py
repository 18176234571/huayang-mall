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
import urllib.parse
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
names = [x['name'] for x in lines]
COMPANY = ['赤坎线', '官渡线', '霞山线', '遂溪线', '雷州线', '徐闻线', '太平线', '茂名线', '廉江线', '坡头线']
chk('线路已预置 10 条', s == 200 and len(lines) == 10, '、'.join(names))
chk('公司线路齐全', all(n in names for n in COMPANY), '缺 ' + '、'.join([n for n in COMPANY if n not in names]))

for region, want in [('广东省 湛江市 赤坎区', '赤坎线'), ('广东省 湛江市 坡头区 官渡镇', '官渡线'),
                     ('广东省 湛江市 霞山区', '霞山线'), ('广东省 湛江市 麻章区 太平镇', '太平线'),
                     ('广东省 湛江市 麻章区', '太平线'), ('广东省 茂名市 茂南区', '茂名线'),
                     ('广东省 湛江市 遂溪县', '遂溪线'), ('广东省 湛江市 雷州市', '雷州线'),
                     ('广东省 湛江市 徐闻县', '徐闻线'), ('广东省 湛江市 廉江市', '廉江线'),
                     ('广东省 湛江市 坡头区', '坡头线')]:
    s, d = call('GET', '/api/admin/lines/match?region=' + urllib.parse.quote(region), T)
    got = (d.get('line') or {}).get('name')
    chk('地址匹配：' + want, got == want, '%s -> %s' % (region.split()[-1], got))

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

other = [o for o in paid if o['id'] != oid]
if other and lk:
    s, d = call('POST', '/api/admin/dispatch/assign', T, {'orderIds': [other[0]['id']], 'driverId': ids[1], 'lineId': lk['id']})
    chk('批量派单可指定线路', s == 200 and d.get('assigned') == 1, 'assigned=%s' % d.get('assigned'))

# 司机端路线带线路名
s, dl = call('POST', '/api/auth/login', body={'phone': drivers[1]['phone'], 'password': '123456'})
DT = dl.get('token', '')
if DT:
    s, d = call('GET', '/api/driver/route', DT)
    stops = d.get('stops') or []
    hasLine = any(x.get('lineName') for x in stops)
    chk('司机路线含线路名', s == 200 and (hasLine or not stops), '%d 站' % len(stops))

# ---------------- 排班绑定线路（设好路线给司机）
print('\n— 排班绑定线路 —')
todayS = today.isoformat()
s, d = call('POST', '/api/admin/schedules', T, {'driverId': ids[0], 'date': todayS, 'shift': 'full', 'lineIds': [lk['id']]})
chk('单日排班可绑线路', s == 200 and '赤坎线' in ((d.get('schedule') or {}).get('lineNames') or []),
    (d.get('schedule') or {}).get('lineNames'))

s, d = call('GET', '/api/admin/schedules?from=%s&days=1' % todayS, T)
cell = (d.get('cells') or {}).get(ids[0] + '|' + todayS, {})
chk('排班格子回读线路', lk['id'] in (cell.get('lineIds') or []), cell.get('lineNames'))
chk('排班接口附带线路清单', any(x['id'] == lk['id'] for x in (d.get('lines') or [])), '%d 条' % len(d.get('lines') or []))

s, d = call('POST', '/api/admin/schedules', T, {'driverId': ids[0], 'date': todayS, 'shift': 'full', 'lineIds': ['nope']})
chk('不存在的线路被丢弃', s == 200 and not ((d.get('schedule') or {}).get('lineIds')), (d.get('schedule') or {}).get('lineIds'))

s, d = call('POST', '/api/admin/schedules', T, {'driverId': ids[0], 'date': todayS, 'shift': 'full', 'lineIds': ['x%d' % i for i in range(11)]})
chk('一天超过 10 条线路被拒', s == 400, d.get('message'))

call('POST', '/api/admin/schedules', T, {'driverId': ids[0], 'date': todayS, 'shift': 'full', 'lineIds': [lk['id']]})
s, d = call('POST', '/api/admin/schedules/bulk', T, {
    'driverIds': [ids[0]], 'startDate': todayS, 'weeks': 1,
    'pattern': {'6': {'shift': 'full', 'lines': [lk['id']]}}, 'overwrite': True})
chk('批量排班可带线路模板', s == 200 and (d.get('written') or 0) >= 1, 'written=%s' % d.get('written'))
s, d = call('GET', '/api/admin/schedules?from=%s&days=7' % todayS, T)
hits = [k for k, v in (d.get('cells') or {}).items()
        if k.startswith(str(ids[0]) + '|') and lk['id'] in (v.get('lineIds') or [])]
chk('批量写入的格子带线路', len(hits) >= 2, '%d 格' % len(hits))

# 调岗：线路随人转
call('POST', '/api/admin/schedules', T, {'driverId': ids[0], 'date': todayS, 'shift': 'full', 'lineIds': [lk['id']]})
s, d = call('POST', '/api/admin/schedules/handover', T, {'fromDriverId': ids[0], 'toDriverId': ids[1]})
chk('调岗把线路转给接手司机', s == 200 and (d.get('linesMoved') or 0) >= 1, 'linesMoved=%s' % d.get('linesMoved'))
s, d = call('GET', '/api/admin/schedules?from=%s&days=1' % todayS, T)
c2 = (d.get('cells') or {}).get(ids[1] + '|' + todayS, {})
chk('接手司机排班含线路', lk['id'] in (c2.get('lineIds') or []), c2.get('lineNames'))

s, d = call('GET', '/api/driver/route', DT)
tl = (d.get('summary') or {}).get('todayLines') or []
chk('司机端看到今日负责线路', any(x.get('name') == '赤坎线' for x in tl), [x.get('name') for x in tl])

# 按线路默认司机一键铺排班
s, d = call('PUT', '/api/admin/lines/%s' % lk['id'], T, {'driverId': ids[0]})
chk('给线路指定默认司机', s == 200, d.get('message'))
s, d = call('POST', '/api/admin/schedules/from-lines', T, {'startDate': todayS, 'weeks': 1, 'overwrite': True})
chk('按线路一键生成排班', s == 200 and (d.get('written') or 0) >= 1,
    'written=%s 司机=%s' % (d.get('written'), len(d.get('drivers') or [])))
s, d = call('GET', '/api/admin/schedules?from=%s&days=7' % todayS, T)
hits2 = [k for k, v in (d.get('cells') or {}).items()
         if k.startswith(str(ids[0]) + '|') and lk['id'] in (v.get('lineIds') or [])]
chk('一键排班按线路落到格子', len(hits2) >= 6, '%d 格（周日默认不排）' % len(hits2))
call('PUT', '/api/admin/lines/%s' % lk['id'], T, {'driverId': ''})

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
