# -*- coding: utf-8 -*-
"""连点下单只生成一笔订单（客户端按钮锁 + 服务端 8 秒去重）"""
import json, os, urllib.request, urllib.error

B = os.environ.get('BASE') or ('http://127.0.0.1:' + os.environ.get('PORT', '18089'))
PASS, FAIL = [], []


def req(path, method='GET', body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(B + path, data=data, method=method)
    r.add_header('Content-Type', 'application/json')
    if token: r.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(r, timeout=30) as x:
            return x.status, json.loads(x.read() or b'{}')
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b'{}')
        except Exception: return e.code, {}


def check(name, cond, extra=''):
    (PASS if cond else FAIL).append(name)
    print(('  OK   ' if cond else '  FAIL ') + name + ('' if cond else '  ← ' + str(extra)[:160]))


tok = req('/api/auth/login', 'POST', {'phone': '13900000001', 'password': '123456'})[1].get('token')
if not tok:
    print('无法登录测试客户，跳过'); raise SystemExit(0)

st, before = req('/api/orders?status=all', token=tok)
n0 = len(before.get('list', []))
# 用「立即购买」的商品明细下单，避免依赖购物车状态
st, prods = req('/api/products?pageSize=1', token=tok)
plist = prods.get('list') or []
if not plist:
    print('测试库没有可售商品，跳过'); raise SystemExit(0)
p = plist[0]
spec = (p.get('specs') or [{}])[0]
line = [{'productId': p['id'], 'spec': spec.get('name') or '', 'qty': 1}]
body = {'_cid': 'testcid-' + str(os.getpid()) + '-' + str(int(__import__('time').time())),
        'items': line, 'paymentMethod': 'offline', 'offlineType': 'transfer', 'remark': '连点测试'}
st1, r1 = req('/api/orders', 'POST', body, tok)
st2, r2 = req('/api/orders', 'POST', body, tok)
id1 = (r1.get('order') or {}).get('id')
id2 = (r2.get('order') or {}).get('id')
check('第一次下单成功', st1 == 200 and id1, r1)
check('第二次相同请求返回同一笔', id1 == id2, (id1, id2, (r2 or {}).get('dedupe')))
check('返回体带 dedupe 标记', r2.get('dedupe') is True, r2.get('dedupe'))
st, after = req('/api/orders?status=all', token=tok)
check('订单数量只增加 1 笔', len(after.get('list', [])) == n0 + 1, (n0, len(after.get('list', []))))

# 换幂等键视为用户真的又想下一单
st3, r3 = req('/api/orders', 'POST', dict(body, _cid=body['_cid'] + '-b', remark='第二单'), tok)
check('换幂等键可正常建新单', st3 == 200 and (r3.get('order') or {}).get('id') != id1, r3.get('order', {}).get('id'))

print('\n通过 %d 项，失败 %d 项' % (len(PASS), len(FAIL)))
if FAIL: print('失败：' + '、'.join(FAIL))
raise SystemExit(1 if FAIL else 0)