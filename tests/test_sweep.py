# -*- coding: utf-8 -*-
"""全接口扫测（GET 层）：115 个读接口，逐个校验可访问、权限正确
   跑在 18089 演示库实例上：  python test_sweep.py
"""
import json
import os
import urllib.request
import urllib.error
import urllib.parse
import sys
import time
import _auth

B = os.environ.get('BASE') or ('http://127.0.0.1:' + os.environ.get('PORT', '18089'))
ADMIN = os.environ.get('ADMIN_PHONE', '13800000000')
ADMIN_PWD = os.environ.get('ADMIN_PWD', 'admin123')
PASS, FAIL = [], []


def req(path, method='GET', body=None, token=None, raw=False):
    v = _auth.fill(path, token, B)
    if v != token:
        token = v
    path = urllib.parse.quote(path, safe='/?=&:%')
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(B + path, data=data, method=method)
    r.add_header('Content-Type', 'application/json')
    if token:
        r.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            b = resp.read().decode('utf-8-sig')
            return resp.status, (b if raw else json.loads(b)), resp.headers
    except urllib.error.HTTPError as e:
        b = e.read().decode('utf-8-sig', errors='replace')
        try:
            return e.code, json.loads(b), e.headers
        except Exception:
            return e.code, {'raw': b[:200]}, e.headers
    except Exception as e:
        return 0, {'raw': str(e)}, {}


def ok(name, cond, extra=''):
    (PASS if cond else FAIL).append(name)
    print(('  OK   ' if cond else '  FAIL ') + name + (('  → ' + str(extra)[:200]) if not cond else ''))


def login(phone, pwd):
    return req('/api/auth/login', 'POST', {'phone': phone, 'password': pwd})[1].get('token')


A = login(ADMIN, ADMIN_PWD)
C1 = login('13900000001', '123456')
C2 = login('13700000002', '123456')
S = login('13600000004', '123456')
D = login('13900000005', '123456')

print('— 登录 —')
ok('管理员登录', bool(A))
ok('客户登录（u2/u3）', bool(C1) and bool(C2))
ok('业务员登录', bool(S))
ok('司机登录', bool(D))

orders = req('/api/orders', token=C1)[1].get('list', [])
oid = orders[0]['id'] if orders else 1
tasks = req('/api/driver/tasks', token=D)[1].get('list', [])
tid = tasks[0]['id'] if tasks else None
batches = req('/api/admin/batches', token=A)[1].get('list', [])
bid = batches[0]['id'] if batches else None
integ = req('/api/admin/integration', token=A)[1]
ikey = integ.get('key') or (integ.get('integration') or {}).get('key') or ''

GETS = [
    ('/api/health', None), ('/api/home', None), ('/api/categories', None),
    ('/api/products', None), ('/api/products/p1', None), ('/api/products?keyword=%E5%8F%A3%E7%BD%A9', None),
    ('/api/products?cat=c-cold&page=1&size=6', None),
    ('/api/bundles', None), ('/api/expiring', None), ('/api/promotions', None),
    ('/api/region/rules', None),
    ('/api/sla/quote?region=' + urllib.parse.quote('广东省 湛江市'), None),
    ('/api/auth/me', C1), ('/api/addresses', C1), ('/api/cart', C1), ('/api/coupons', C1),
    ('/api/coupons/mine', C1), ('/api/orders', C1), ('/api/orders/%d' % oid, C1),
    ('/api/me/wallet', C1), ('/api/me/credit', C1), ('/api/me/messages', C1),
    ('/api/me/qualifications', C1), ('/api/me/invoices', C1), ('/api/me/frequent', C1),
    ('/api/me/replenish', C1), ('/api/me/bindings', C1), ('/api/returns/mine', C1),
    ('/api/admin/overview', A), ('/api/admin/insight', A), ('/api/admin/profit', A),
    ('/api/admin/products', A), ('/api/admin/products?status=on', A),
    ('/api/admin/orders', A), ('/api/admin/inventory', A), ('/api/admin/batches', A),
    ('/api/admin/purchase/suggest', A), ('/api/admin/stocktakes', A), ('/api/admin/transfers', A),
    ('/api/admin/losses', A), ('/api/admin/bundles', A), ('/api/admin/coupons', A),
    ('/api/admin/promotions', A), ('/api/admin/users', A), ('/api/admin/sales', A),
    ('/api/admin/drivers', A), ('/api/admin/dispatch', A), ('/api/admin/schedules', A),
    ('/api/admin/commissions', A), ('/api/admin/accounts', A), ('/api/admin/logs', A),
    ('/api/admin/invoices', A), ('/api/admin/returns', A), ('/api/admin/qualifications', A),
    ('/api/admin/qualifications/expiry', A), ('/api/admin/credit/board', A),
    ('/api/admin/reconcile', A), ('/api/admin/funds', A), ('/api/admin/statements', A),
    ('/api/admin/statements/u2', A), ('/api/admin/targets', A), ('/api/admin/visits', A),
    ('/api/admin/competitor-prices', A), ('/api/admin/radar/coverage', A),
    ('/api/admin/sale-regions', A), ('/api/admin/replenish', A), ('/api/admin/settings', A),
    ('/api/admin/pay', A), ('/api/admin/pay/check', A), ('/api/admin/sla/board', A),
    ('/api/admin/sla/claims', A), ('/api/admin/sla/pending', A), ('/api/admin/notify/config', A),
    ('/api/admin/notify/logs', A), ('/api/admin/sms/outbox', A), ('/api/admin/integration', A),
    ('/api/admin/monitor', A),
    ('/api/sales/overview', S), ('/api/sales/customers', S),
    ('/api/sales/customers/u2/frequent', S), ('/api/sales/customers/u2/orders', S),
    ('/api/sales/orders', S), ('/api/sales/orders/%d' % oid, S), ('/api/sales/visits', S),
    ('/api/sales/performance', S), ('/api/sales/profile', S),
    ('/api/sales/radar?lat=21.2707&lng=110.3594', S), ('/api/sales/replenish', S),
    ('/api/sales/statements', S), ('/api/sales/statements/u2', S),
    ('/api/sales/competitor-prices', S), ('/api/sales/products', S),
    ('/api/driver/profile', D), ('/api/driver/tasks', D), ('/api/driver/route', D),
]
if tid:
    GETS.append(('/api/driver/tasks/%d' % tid, D))

print('\n— 读接口扫测（%d 个）—' % len(GETS))
RETRIED = []
for path, tok in GETS:
    st, r, _ = req(path, token=tok)
    # 线上偶发 502/超时（平台冷启动或限流），重试一次再判失败
    if not (st == 200 and r.get('ok') is not False):
        time.sleep(0.6)
        st2, r2, _ = req(path, token=tok)
        if st2 == 200 and r2.get('ok') is not False:
            RETRIED.append(path)
            st, r = st2, r2
    good = st == 200 and r.get('ok') is not False
    ok('GET ' + path, good, 'HTTP %s %s' % (st, json.dumps(r, ensure_ascii=False)[:150]))
    time.sleep(0.08)

print('\n— 导出类（直接返回文件流）—')
for path in ['/api/admin/products/export', '/api/admin/orders/export',
             '/api/admin/users/export', '/api/admin/statements/u2/export']:
    st, txt, hd = req(path, token=A, raw=True)
    ok('导出 ' + path, st == 200 and len(txt) > 20 and ',' in txt[:500], 'HTTP %s len=%s' % (st, len(txt)))

print('\n— 备份下载 —')
st, txt, hd = req('/api/admin/backup', token=A, raw=True)
ok('备份返回数据库快照', st == 200 and '"orders"' in txt, 'HTTP %s' % st)
ok('备份带文件下载头', 'attachment' in (hd.get('Content-Disposition') or ''), hd.get('Content-Disposition'))

print('\n— ERP 对接鉴权 —')
def ireq(path, key):
    r = urllib.request.Request(B + path)
    if key:
        r.add_header('X-Integration-Key', key)
    try:
        with urllib.request.urlopen(r, timeout=15) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode())
        except Exception:
            return e.code, {}

st, r = ireq('/api/integration/health', '')
ok('无密钥访问被拒', st == 401, st)
st, r = ireq('/api/integration/health', ikey)
ok('带密钥健康检查通过', st == 200 and r.get('ok'), r)
st, r = ireq('/api/integration/orders/pending', ikey)
ok('带密钥查待同步订单', st == 200 and r.get('ok'), r)

print('\n— 权限拦截 —')
for path, tok, label in [('/api/admin/overview', None, '未登录访问后台'),
                         ('/api/admin/overview', C1, '客户访问后台'),
                         ('/api/sales/overview', C1, '客户访问业务员端'),
                         ('/api/driver/tasks', C1, '客户访问司机端'),
                         ('/api/admin/sla/board', None, '未登录访问时效看板')]:
    st, r, _ = req(path, token=tok)
    ok(label + '被拒', st in (401, 403), 'HTTP %s' % st)

print('\n通过 %d 项，失败 %d 项' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败清单：')
    for f in FAIL:
        print('  - ' + f)
    sys.exit(1)

