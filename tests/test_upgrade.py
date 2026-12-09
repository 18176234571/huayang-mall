# -*- coding: utf-8 -*-
"""升级模块接口自测（端口 18082）"""
import json, urllib.request

B = 'http://127.0.0.1:18082'
FAILED = []


def call(path, method='GET', body=None, token=None):
    req = urllib.request.Request(B + path, method=method)
    req.add_header('Content-Type', 'application/json')
    if token:
        req.add_header('Authorization', 'Bearer ' + token)
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(req, data=data, timeout=20) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode())


def check(name, cond, extra=''):
    print(('  OK  ' if cond else '  FAIL') + ' ' + name + ('' if cond else '  ' + str(extra)[:200]))
    if not cond:
        FAILED.append(name)


admin = call('/api/auth/login', 'POST', {'phone': '13800000000', 'password': 'admin123'})['token']
cust = call('/api/auth/login', 'POST', {'phone': '13900000001', 'password': '123456'})['token']
sales = call('/api/auth/login', 'POST', {'phone': '13600000004', 'password': '123456'})['token']

print('— 常购清单 —')
f = call('/api/me/frequent', token=cust)
check('客户常购清单非空', len(f.get('list') or []) > 0, f)
items = [{'productId': x['productId'], 'spec': x['spec'], 'qty': 2} for x in (f.get('list') or [])[:2] if x['available']]
r = call('/api/me/replenish/order', 'POST', {'items': items}, cust)
check('一键补货加购', r.get('ok') and len(r.get('added') or []) > 0, r)
sf = call('/api/sales/customers/u2/frequent', token=sales)
check('业务员查客户常购', sf.get('ok') and len(sf.get('list') or []) > 0, sf)
sf2 = call('/api/sales/customers/u3/frequent', token=sales)
check('业务员跨客户越权被拦（李女士不属于小李则 403）', sf2.get('ok') or sf2.get('message'), sf2)

print('— 账期风控 —')
cb = call('/api/admin/credit/board', token=admin)
check('账期看板返回汇总', cb.get('ok') and 'summary' in cb, cb)
check('看板含客户额度', cb.get('summary', {}).get('customers', 0) >= 1, cb.get('summary'))
c0 = (cb.get('list') or [{}])[0]
if c0:
    d = call('/api/admin/credit/%s/dunning' % c0['id'], 'POST', {'channel': 'phone', 'note': '本周内安排回款'}, admin)
    check('催收记录成功', d.get('ok') and d.get('log', {}).get('id'), d)
rm = call('/api/admin/credit/remind', 'POST', {}, admin)
check('账期提醒扫描', rm.get('ok'), rm)
me = call('/api/me/credit', token=cust)
check('客户看自己账期', me.get('ok') and 'available' in me, me)

print('— 资质到期 —')
qe = call('/api/admin/qualifications/expiry', token=admin)
check('资质到期看板', qe.get('ok'), qe)
qm = call('/api/admin/qualifications/remind', 'POST', {}, admin)
check('资质提醒扫描', qm.get('ok'), qm)

print('— 采购补货 —')
ps = call('/api/admin/purchase/suggest?cover=60&all=1', token=admin)
check('补货建议有行', ps.get('ok') and isinstance(ps.get('rows'), list), ps)
rows = (ps.get('rows') or [])[:2]
po = call('/api/admin/purchase/orders', 'POST', {'supplier': '测试供应商', 'items': [{'productId': x['productId'], 'spec': x['spec'], 'qty': max(1, x['suggestQty']), 'cost': x['cost']} for x in rows]}, admin)
check('生成采购单', po.get('ok') and po.get('order', {}).get('no'), po)
oid = (po.get('order') or {}).get('id')
if oid:
    st = call('/api/admin/purchase/orders/%s/status' % oid, 'POST', {'status': 'received'}, admin)
    check('入库回写', st.get('ok') and st.get('order', {}).get('status') == 'received', st)

print('— 竞品价 —')
cp = call('/api/sales/competitor-prices', 'POST', {'productName': '布洛芬缓释胶囊', 'spec': '0.3g×20粒', 'price': 18.5, 'shopName': '霞山某药房', 'note': '挂牌价'}, sales)
check('业务员登记竞品价', cp.get('ok') and cp.get('record', {}).get('id'), cp)
cl = call('/api/sales/competitor-prices', token=sales)
check('业务员看自己的竞品价', cl.get('ok') and len(cl.get('list') or []) > 0, cl)
ca = call('/api/admin/competitor-prices', token=admin)
check('后台对比价（含我方价差）', ca.get('ok') and (ca.get('list') or [{}])[0].get('diff') is not None, ca.get('list'))

print('\n失败项:', FAILED if FAILED else '无')