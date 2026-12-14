# -*- coding: utf-8 -*-
"""过期批次看守：过期即不计入可售、待报损清单可导出、提醒去重、手动重扫幂等"""
import json
import os
import urllib.request
import urllib.error
import urllib.parse
from datetime import date, timedelta

B = 'http://127.0.0.1:' + os.environ.get('PORT', '18100')
PASS, FAIL = [], []


def req(path, method='GET', body=None, token=None):
    path = urllib.parse.quote(path, safe='/?=&:%')
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(B + path, data=data, method=method)
    r.add_header('Content-Type', 'application/json')
    if token:
        r.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode())
        except Exception:
            return e.code, {}
    except Exception as e:
        return 0, {'message': str(e)}


def ok(name, cond, extra=''):
    (PASS if cond else FAIL).append(name)
    print(('  OK   ' if cond else '  FAIL ') + name + (('  → ' + str(extra)[:280]) if not cond else ''))


def login(phone, pwd):
    _, r = req('/api/auth/login', 'POST', {'phone': phone, 'password': pwd})
    return r.get('token')


A = login('13800000000', 'admin123')
C = login('13900000001', '123456')
ok('后台/客户登录', all([A, C]))

inv = req('/api/admin/inventory', token=A)[1]
p1 = next(x for x in inv['list'] if x['id'] == 'p1')
spec_name = p1['specs'][0]['name']
stock_before = p1['specs'][0]['stock']
cost = 0
_, pd = req('/api/products/p1')
for sp in (pd.get('product') or {}).get('specs') or []:
    if sp.get('name') == spec_name:
        pass

BATCH = 'EXP-TEST-' + str(int(date.today().strftime('%m%d')))
yest = (date.today() - timedelta(days=1)).isoformat()
prod = (date.today() - timedelta(days=700)).isoformat()

# 先清掉同批号残留（重复跑不报错）
_, b0 = req('/api/admin/batches?status=all', token=A)
for x in b0.get('list') or []:
    if x.get('batchNo') == BATCH:
        req('/api/admin/batches/' + x['id'] + '/scrap', 'POST', {'qty': x['qty'], 'reason': '测试清理'}, A)

st, r = req('/api/admin/batches', 'POST', {
    'productId': 'p1', 'specIndex': 0, 'batchNo': BATCH,
    'prodDate': prod, 'expireDate': yest, 'qty': 5
}, A)
ok('过期批次入台账成功', st == 200 and (r.get('batch') or {}).get('status') == 'expired', r)

inv2 = req('/api/admin/inventory', token=A)[1]
p1b = next(x for x in inv2['list'] if x['id'] == 'p1')
ok('过期批次不计入可售库存', p1b['specs'][0]['stock'] == stock_before,
   '前 %s 后 %s' % (stock_before, p1b['specs'][0]['stock']))
ok('过期件数单独统计', p1b['expiredQty'] >= 5, p1b.get('expiredQty'))

# 待报损清单
st, rep = req('/api/admin/expiry-report', token=A)
line = [x for x in (rep.get('list') or []) if x.get('batchNo') == BATCH]
ok('待报损清单包含该批次', st == 200 and len(line) == 1, rep.get('summary'))
if line:
    x = line[0]
    ok('清单字段完整（类别/数量/损失/货值）',
       x.get('catName') and x.get('qty') == 5 and x.get('loss') is not None
       and x.get('salesValue') is not None and x.get('days', 0) < 0, x)
    ok('清单合计口径 ≥ 本批次', (rep.get('summary') or {}).get('qty', 0) >= 5
       and (rep.get('summary') or {}).get('loss', 0) >= (x.get('loss') or 0), rep.get('summary'))

# 看守任务：首次提醒、二次幂等
st, w1 = req('/api/admin/expiry-watch/run', 'POST', {}, A)
ok('重扫首次发现新过期批次', st == 200 and w1.get('fresh', 0) >= 1, w1)
st, w2 = req('/api/admin/expiry-watch/run', 'POST', {}, A)
ok('同日重扫不重复提醒（幂等）', st == 200 and w2.get('fresh') == 0, w2)

st, al = req('/api/admin/alerts', token=A)
ok('后台收到过期提醒', st == 200 and any(a.get('type') == 'expiry' for a in al.get('list') or []), al.get('unread'))
st, _ = req('/api/admin/alerts/read', 'POST', {}, A)
st, al2 = req('/api/admin/alerts', token=A)
ok('提醒可标记已读', st == 200 and al2.get('unread') == 0, al2.get('unread'))

# 效期催销任务里应出现 expired 级别
st, et = req('/api/admin/expiry-tasks?level=expired', token=A)
ok('逾期批次生成催销/报损任务', st == 200 and any(t.get('batchNo') == BATCH for t in et.get('list') or []),
   [t.get('batchNo') for t in et.get('list') or []])

# 过期批次不能下单：全部规格可售压到 0 后下单应被拒
before_map = {s['name']: s['stock'] for s in p1['specs']}
req('/api/admin/inventory/p1', 'POST', {'specs': [{'name': n, 'stock': 0} for n in before_map]}, A)
adr = (req('/api/addresses', token=C)[1].get('list') or [{}])[0].get('id')
st, r = req('/api/orders', 'POST', {
    'addressId': adr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
    'items': [{'productId': 'p1', 'spec': spec_name, 'qty': 1}]
}, C)
ok('只剩过期批次时不可下单', st == 400 and '库存' in json.dumps(r, ensure_ascii=False), r.get('message'))

# 还原可售库存
req('/api/admin/inventory/p1', 'POST', {'specs': [{'name': n, 'stock': q} for n, q in before_map.items()]}, A)
inv3 = req('/api/admin/inventory', token=A)[1]
p1c = next(x for x in inv3['list'] if x['id'] == 'p1')
after_map = {s['name']: s['stock'] for s in p1c['specs']}
ok('库存可还原', after_map == before_map, '%s → %s' % (before_map, after_map))

# 报损后自动从清单消失（模拟质管部在平台外处理完，平台只登记批次减少）
st, sr = req('/api/admin/batches/' + [x for x in line][0]['batchId'] + '/scrap', 'POST', {'qty': 5, 'reason': '效期报损'}, A) if line else (0, {})
ok('批次报损登记成功（可选步骤）', st == 200, sr)
if line:
    st, rep2 = req('/api/admin/expiry-report', token=A)
    ok('报损后待报损清单不再含该批次',
       not any(x.get('batchNo') == BATCH for x in rep2.get('list') or []), rep2.get('summary'))

print('\n通过 %d / 失败 %d' % (len(PASS), len(FAIL)))
if FAIL:
    print('FAILED: ' + ' / '.join(FAIL))
raise SystemExit(0 if not FAIL else 1)
