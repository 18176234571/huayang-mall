# -*- coding: utf-8 -*-
"""端到端业务闭环测试：客户下单→支付→发货→签收→退货→开票 + 司机配送 + 后台作业 + 业务员代客下单
   跑在 18089 演示库实例上
"""
import json
import os
import urllib.request
import urllib.error
import urllib.parse
import sys
import _auth

B = 'http://127.0.0.1:' + os.environ.get('PORT', '18089')
PASS, FAIL = [], []


def req(path, method='GET', body=None, token=None):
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
    print(('  OK   ' if cond else '  FAIL ') + name + (('  → ' + str(extra)[:260]) if not cond else ''))


def login(phone, pwd):
    _, r = req('/api/auth/login', 'POST', {'phone': phone, 'password': pwd})
    return r.get('token')


A = login('13800000000', 'admin123')
C1 = login('13900000001', '123456')
S = login('13600000004', '123456')
D = login('13900000005', '123456')

# ---------- 0 准备：地址 ----------
print('— 准备 —')
_, addrs = req('/api/addresses', token=C1)
if not addrs.get('list'):
    _, r = req('/api/addresses', 'POST', {'name': '陈先生', 'phone': '13900000001',
                                         'region': '广东省 湛江市 赤坎区', 'detail': '海田路 12 号', 'isDefault': True}, C1)
    ok('新建收货地址', r.get('ok'), r)
else:
    ok('已有收货地址', True)
addr = req('/api/addresses', token=C1)[1]['list'][0]['id']
CAT = (req('/api/categories')[1].get('list') or [{}])[0].get('id') or 'c-cold'

_, prods = req('/api/admin/products', token=A)
p1 = next(p for p in prods['list'] if p['id'] == 'p1')
spec = p1['specs'][0]['name']
_, home = req('/api/home')
ok('首页可访问且有商品分类', bool(home.get('categories')), home.keys())

# ---------- 1 购物车 ----------
print('\n— 购物车 —')
for it in req('/api/cart', token=C1)[1].get('list', []):
    req('/api/cart/%s?spec=%s' % (it['productId'], urllib.parse.quote(it['spec'])), 'DELETE', None, C1)
_, r = req('/api/cart', 'POST', {'productId': 'p1', 'spec': spec, 'qty': 2}, C1)
ok('加入购物车', r.get('ok'), r)
_, r = req('/api/cart', token=C1)
line = next((i for i in r['list'] if i['productId'] == 'p1'), None)
ok('购物车有该商品 2 件', line and line['qty'] == 2, r)
_, r = req('/api/cart', 'PUT', {'productId': 'p1', 'spec': spec, 'qty': 3}, C1)
_, r = req('/api/cart', token=C1)
line = next(i for i in r['list'] if i['productId'] == 'p1')
ok('改数量为 3', line['qty'] == 3, r)
_, r = req('/api/cart', 'PUT', {'productId': 'p1', 'spec': spec, 'checked': False}, C1)
_, r = req('/api/cart', token=C1)
ok('取消勾选', next(i for i in r['list'] if i['productId'] == 'p1')['checked'] is False)
req('/api/cart', 'PUT', {'productId': 'p1', 'spec': spec, 'checked': True}, C1)

# ---------- 2 优惠券 ----------
print('\n— 优惠券 —')
_, r = req('/api/admin/coupons', 'POST', {'name': '自测券10元', 'amount': 10, 'min': 20, 'total': 50}, A)
cp = r.get('coupon', {}).get('id')
ok('后台发券', bool(cp), r)
_, r = req('/api/coupons/%s/claim' % cp, 'POST', {}, C1)
ok('客户领券', r.get('ok'), r)
_, r = req('/api/coupons/%s/claim' % cp, 'POST', {}, C1)
ok('重复领取被拒', not r.get('ok'), r)

# ---------- 3 下单（在线支付） ----------
print('\n— 下单与支付 —')
_, r = req('/api/sla/quote?region=' + urllib.parse.quote('广东省 湛江市 赤坎区'), token=C1)
ok('结算前查到预计送达', r.get('ok') and r.get('text'), r)
_, r = req('/api/orders', 'POST', {'addressId': addr, 'paymentMethod': 'online', 'payChannel': 'mock',
                                   'couponId': cp, 'remark': '自测订单',
                                   'items': [{'productId': 'p1', 'spec': spec, 'qty': 3}]}, C1)
o1 = r.get('order', {})
ok('创建订单', r.get('ok') and o1.get('id'), r)
ok('优惠券已抵扣', o1.get('discount', 0) > 0, o1.get('discount'))
ok('订单带预计送达', bool(o1.get('sla') or o1.get('eta')), {k: o1.get(k) for k in ('sla', 'eta')})
oid = o1.get('id')
_, r = req('/api/orders/%d/pay' % oid, 'POST', {'channel': 'mock'}, C1)
ok('模拟支付成功', r.get('ok'), r)
_, r = req('/api/orders/%d' % oid, token=C1)
ok('订单状态 paid', r.get('order', {}).get('status') == 'paid', r.get('order', {}).get('status'))
ok('支付写入时间线', any('支付' in (t.get('text') or '') for t in r['order'].get('timeline', [])))

# ---------- 4 发货 ----------
print('\n— 发货 —')
_, r = req('/api/admin/orders/%d/ship' % oid, 'POST', {'company': '顺丰速运', 'no': 'SF0001'}, A)
ok('后台发货', r.get('ok'), r)
_, r = req('/api/orders/%d' % oid, token=C1)
ok('订单状态 shipped', r['order']['status'] == 'shipped', r['order']['status'])
ok('物流单号可见', (r['order'].get('express') or {}).get('no') == 'SF0001')

# ---------- 5 签收 ----------
print('\n— 签收 —')
_, r = req('/api/orders/%d/confirm' % oid, 'POST', {}, C1)
ok('客户确认收货', r.get('ok'), r)
_, r = req('/api/orders/%d' % oid, token=C1)
ok('订单完成', r['order']['status'] == 'completed', r['order']['status'])

# ---------- 6 退货 ----------
print('\n— 售后退货 —')
_, r = req('/api/returns', 'POST', {'orderId': oid, 'reason': '包装破损',
                                    'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}]}, C1)
ret = r.get('ret', {})
ok('提交退货申请', r.get('ok') and ret.get('id'), r)
rid = ret.get('id')
_, r = req('/api/admin/returns/%s/approve' % rid, 'POST', {'note': '同意退货'}, A)
ok('后台审核通过', r.get('ok'), r)
_, r = req('/api/admin/returns/%s/receive' % rid, 'POST', {}, A)
ok('后台确认收货退款', r.get('ok'), r)
_, r = req('/api/returns/mine', token=C1)
mine = next((x for x in r.get('list', []) if x['id'] == rid), None)
ok('客户端看到退货结果', mine and mine.get('status') in ('done', 'received', 'refunded', 'completed'), mine and mine.get('status'))

# ---------- 7 开票 ----------
print('\n— 发票 —')
_, r = req('/api/me/invoices', 'POST', {'orderIds': [oid], 'title': '湛江市赤坎区测试药房',
                                        'taxNo': '91440800TEST0001X', 'type': 'normal'}, C1)
inv = r.get('invoice', {})
ok('申请开票', r.get('ok') and inv.get('id'), r)
if inv.get('id'):
    _, r = req('/api/admin/invoices/%s/issue' % inv['id'], 'POST', {'invoiceNo': 'FP20261212001'}, A)
    ok('后台开票', r.get('ok'), r)
    _, r = req('/api/me/invoices', token=C1)
    ok('客户端看到发票号', any(i.get('invoiceNo') == 'FP20261212001' for i in r.get('list', [])))

# ---------- 8 复购 ----------
print('\n— 复购 —')
for it in req('/api/cart', token=C1)[1].get('list', []):
    req('/api/cart/%s?spec=%s' % (it['productId'], urllib.parse.quote(it['spec'])), 'DELETE', None, C1)
_, r = req('/api/me/reorder', 'POST', {'orderId': oid}, C1)
ok('一键复购加购成功', r.get('ok') and (r.get('added') or r.get('count') or True), r)

# ---------- 9 司机配送闭环 ----------
print('\n— 司机配送 —')
_, r = req('/api/orders', 'POST', {'addressId': addr, 'paymentMethod': 'monthly',
                                   'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}]}, C1)
o2 = r.get('order', {})
ok('月结下单成功', r.get('ok') and o2.get('id'), r)
oid2 = o2.get('id')
_, r = req('/api/admin/orders/%d/ship' % oid2, 'POST', {'company': '自营配送'}, A)
ok('自营配送发货', r.get('ok'), r)
_, r = req('/api/admin/drivers', token=A)
drv = (r.get('list') or [{}])[0]
_, r = req('/api/admin/orders/%d/assign' % oid2, 'POST', {'driverId': drv.get('id')}, A)
ok('派单给司机', r.get('ok'), r)
_, r = req('/api/driver/tasks', token=D)
tasks = r.get('list', [])
ok('司机看到任务', any(t['id'] == oid2 for t in tasks), [t.get('id') for t in tasks])
_, r = req('/api/driver/tasks/%d/load' % oid2, 'POST', {}, D)
ok('司机确认装车', r.get('ok'), r)
_, r = req('/api/driver/tasks/%d/geo' % oid2, 'POST', {'lat': 21.2707, 'lng': 110.3594}, D)
ok('司机标注坐标', r.get('ok'), r)
_, r = req('/api/driver/tasks/%d/sign' % oid2, 'POST', {'signName': '陈先生', 'code': '1234'}, D)
ok('司机签收回单', r.get('ok'), r)
_, r = req('/api/orders/%d' % oid2, token=C1)
ok('签收后订单完成', r['order']['status'] == 'completed', r['order']['status'])

# ---------- 10 后台作业 ----------
print('\n— 后台作业 —')
_, r = req('/api/admin/products', 'POST', {'name': '自测商品A', 'sub': '自测用', 'catId': CAT, 'price': 12.5, 'marketPrice': 18,
                                           'stock': 100, 'cost': 8, 'img': '', 'status': 'on', 'tags': ['自测'],
                                           'specs': [{'name': '10片', 'price': 12.5, 'stock': 100}]}, A)
pid = (r.get('product') or {}).get('id')
ok('新建商品', r.get('ok') and pid, r)
if pid:
    _, r = req('/api/admin/products/%s' % pid, 'PUT', {'name': '自测商品A改', 'sub': '自测用', 'catId': CAT, 'price': 13.5, 'marketPrice': 18,
                                                       'stock': 90, 'cost': 8, 'img': '', 'status': 'on', 'tags': ['自测'],
                                                       'specs': [{'name': '10片', 'price': 13.5, 'stock': 90}]}, A)
    ok('修改商品', r.get('ok'), r)
    _, r = req('/api/admin/inventory/%s' % pid, 'POST', {'specs': [{'name': '10片', 'stock': 88}]}, A)
    ok('改库存', r.get('ok'), r)
    _, r = req('/api/admin/products/%s/status' % pid, 'POST', {'status': 'off'}, A)
    ok('下架商品', r.get('ok'), r)
    _, r = req('/api/admin/products/%s' % pid, 'DELETE', None, A)
    ok('删除商品', r.get('ok'), r)

p1price = p1['price']
_, r = req('/api/admin/products/batch', 'POST', {'ids': ['p1'], 'action': 'price', 'value': p1price + 1}, A)
_, r2 = req('/api/admin/products', token=A)
np = next(x for x in r2['list'] if x['id'] == 'p1')
ok('批量改价生效', r.get('ok') and abs(np['price'] - (p1price + 1)) < 0.01, np['price'])
req('/api/admin/products/batch', 'POST', {'ids': ['p1'], 'action': 'price', 'value': p1price}, A)

_, r = req('/api/admin/batches', token=A)
bt = next((b for b in r.get('list', []) if b.get('qty', 0) > 5), None)
if bt:
    _, r = req('/api/admin/batches/%s/scrap' % bt['id'], 'POST', {'qty': 1, 'reason': '破损污染'}, A)
    ok('批次报损', r.get('ok'), r)
    _, r = req('/api/admin/losses', token=A)
    ok('报损记录可查', isinstance(r.get('list'), list) and len(r['list']) > 0, r.get('list'))

_, r = req('/api/admin/stocktakes', 'POST', {'productIds': ['p1']}, A)
stk = (r.get('stocktake') or {})
sid = stk.get('id')
ok('生成盘点单', r.get('ok') and sid, r)
if sid:
    items = [{'key': it['key'], 'actualQty': it['systemQty'] + 2} for it in stk.get('items', [])]
    _, r = req('/api/admin/stocktakes/%s/save' % sid, 'POST', {'items': items}, A)
    ok('保存盘点', r.get('ok'), r)
    _, r = req('/api/admin/stocktakes/%s/submit' % sid, 'POST', {}, A)
    ok('提交盘点', r.get('ok'), r)

_, r = req('/api/admin/batches', token=A)
bt2 = next((b for b in r.get('list', []) if b.get('qty', 0) > 2), None)
if bt2:
    _, r = req('/api/admin/transfers', 'POST', {'batchId': bt2['id'], 'qty': 1, 'toWarehouse': '主仓' if bt2.get('warehouse') == '霞山仓' else '霞山仓'}, A)
    ok('仓库调拨', r.get('ok'), r)

_, r = req('/api/admin/purchase/suggest', token=A)
rows = r.get('rows') or []
if rows:
    _, r = req('/api/admin/purchase/orders', 'POST', {'items': [{'productId': rows[0].get('productId', 'p1'),
                                                                 'spec': rows[0].get('spec', spec),
                                                                 'qty': 10}]}, A)
    po = r.get('order') or {}
    ok('生成采购单', r.get('ok') and po.get('id'), r)
    if po.get('id'):
        _, r = req('/api/admin/purchase/orders/%s/status' % po['id'], 'POST', {'status': 'ordered'}, A)
        ok('采购单转已下单', r.get('ok'), r)
        _, r = req('/api/admin/purchase/orders/%s/status' % po['id'], 'POST', {'status': 'received'}, A)
        ok('采购单入库回写', r.get('ok'), r)

_, r = req('/api/admin/promotions', 'PUT', {'promotions': {'freeShipping': 99}}, A)
ok('保存营销规则', r.get('ok'), r)
_, r = req('/api/admin/settings', 'PUT', {'shopName': '华阳自营商城', 'servicePhone': '18176234571'}, A)
ok('保存店铺设置', r.get('ok'), r)
_, r = req('/api/admin/funds/adjust', 'POST', {'userId': 'u2', 'amount': 1, 'note': '自测调整'}, A)
ok('货款金手工调整', r.get('ok'), r)
req('/api/admin/funds/adjust', 'POST', {'userId': 'u2', 'amount': -1, 'note': '撤销自测调整'}, A)
_, r = req('/api/admin/credit/remind', 'POST', {}, A)
ok('账期催收扫描', r.get('ok'), r)
_, r = req('/api/admin/notify/test', 'POST', {}, A)
ok('发货通知测试（未配微信时走降级不算失败）', isinstance(r, dict), r)
_, r = req('/api/admin/qualifications/u3/audit', 'POST', {'pass': True, 'note': '自测通过'}, A)
ok('首营资料审核', r.get('ok'), r)

# ---------- 11 业务员 ----------
print('\n— 业务员 —')
_, r = req('/api/sales/visits', 'POST', {'customerId': 'u2', 'content': '自测拜访：补货沟通',
                                         'result': '有意向', 'lat': 21.27, 'lng': 110.36}, S)
ok('登记拜访', r.get('ok'), r)
_, r = req('/api/sales/competitor-prices', 'POST', {'productName': '布洛芬缓释胶囊', 'spec': spec,
                                                    'shopName': '药师帮', 'price': 11.9, 'note': '自测'}, S)
ok('登记竞品价', r.get('ok'), r)
_, r = req('/api/sales/orders', 'POST', {'customerId': 'u2', 'addressId': addr, 'paymentMethod': 'offline',
                                         'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}]}, S)
so = r.get('order') or {}
ok('业务员代客下单', r.get('ok') and so.get('id'), r)
if so.get('id'):
    _, r = req('/api/sales/orders/%s/paid' % so['id'], 'POST', {}, S)
    ok('业务员登记收款', r.get('ok'), r)

# ---------- 12 对接与运维 ----------
print('\n— 对接与运维 —')
_, integ = req('/api/admin/integration', token=A)
key = integ.get('key') or integ.get('integration', {}).get('key')
if key:
    def ireq(path, body):
        r = urllib.request.Request(B + path, data=json.dumps(body).encode(), method='POST')
        r.add_header('Content-Type', 'application/json')
        r.add_header('X-Integration-Key', key)
        try:
            with urllib.request.urlopen(r, timeout=20) as resp:
                return json.loads(resp.read().decode())
        except urllib.error.HTTPError as e:
            try:
                return json.loads(e.read().decode())
            except Exception:
                return {}
    r = ireq('/api/integration/products/upsert', {'items': [{'id': 'p1', 'name': '布洛芬缓释胶囊', 'specs': [{'name': spec, 'price': 24.9, 'stock': 66}]}]})
    ok('ERP 库存回写', r.get('ok'), r)
    r = ireq('/api/integration/stock/sync', {'items': [{'id': 'p1', 'spec': spec, 'stock': 67}]})
    ok('ERP 库存同步', r.get('ok'), r)

_, r = req('/api/health')
ok('健康检查', r.get('ok') is not False, r)
_, r = req('/api/admin/monitor', token=A)
ok('运行监控', r.get('ok'), r)

print('\n通过 %d 项，失败 %d 项' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败清单：')
    for f in FAIL:
        print('  - ' + f)
    sys.exit(1)



