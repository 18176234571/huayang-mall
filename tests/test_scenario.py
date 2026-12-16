# -*- coding: utf-8 -*-
"""全场景演练：把一天真实经营里会发生的场景按角色串起来跑一遍
   开户 → 限售 → 零售单 → 月结 → 库存价格 → 营销 → 配送 → 售后 → 后台作业 → 安全
"""
import json
import os
import time
import urllib.request
import urllib.error
import urllib.parse
import sys
import _auth

B = 'http://127.0.0.1:' + os.environ.get('PORT', '18097')
PASS, FAIL, SKIP = [], [], []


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
            buf = resp.read()
            return resp.status, (buf.decode('utf-8', 'replace') if raw else json.loads(buf.decode()))
    except urllib.error.HTTPError as e:
        try:
            txt = e.read().decode('utf-8', 'replace')
            return e.code, (txt if raw else json.loads(txt))
        except Exception:
            return e.code, {}
    except Exception as e:
        return 0, {'message': str(e)}


def ok(name, cond, extra=''):
    (PASS if cond else FAIL).append(name)
    print(('  OK   ' if cond else '  FAIL ') + name + (('  → ' + str(extra)[:240]) if not cond else ''))


def skip(name, why):
    SKIP.append(name)
    print('  SKIP ' + name + '（' + why + '）')


def login(phone, pwd):
    _, r = req('/api/auth/login', 'POST', {'phone': phone, 'password': pwd})
    return r.get('token')


A = login('13800000000', 'admin123')
C2 = login('13900000001', '123456')   # u2 陈先生 赤坎诊所 月结 5000
C3 = login('13700000002', '123456')   # u3 霞山惠民药房
S = login('13600000004', '123456')
D = login('13900000005', '123456')
ok('四种角色登录', all([A, C2, C3, S, D]), {'admin': bool(A), 'u2': bool(C2), 'u3': bool(C3), 'sales': bool(S), 'driver': bool(D)})


def addr_of(tok, region, detail, name='康民药房', phone='13700000099'):
    _, r = req('/api/addresses', 'POST', {'name': name, 'phone': phone, 'region': region,
                                          'detail': detail, 'isDefault': False}, tok)
    return (r.get('address') or {}).get('id') or (r.get('list') or [{}])[0].get('id')


# ============ 一、业务员发展新客户并完成开户 ============
print('\n— 场景 1：业务员发展新客户，后台开户 —')
NEW_PHONE = '13700000099'
_, r = req('/api/auth/register', 'POST', {'phone': NEW_PHONE, 'name': '康民药房', 'password': 'jie123456', 'salesCode': 'S001'})
NT = r.get('token')
nid = (r.get('user') or {}).get('id')
ok('客户用业务员邀请码注册', r.get('ok') and NT and nid, r)
_, r = req('/api/auth/me', token=NT)
ok('新客户首营状态为待审', (r.get('user') or {}).get('qualStatus') == 'pending', (r.get('user') or {}).get('qualStatus'))
_, r = req('/api/admin/qualifications/%s/audit' % nid, 'POST', {'pass': True, 'note': '资料齐全'}, A)
ok('后台首营资料审核通过', r.get('ok') and r.get('status') == 'approved', r)
_, r = req('/api/auth/me', token=NT)
ok('新客户归属业务员 u4', (r.get('user') or {}).get('salesId') == 'u4', r.get('user'))
_, r = req('/api/sales/customers', token=S)
mine = [x for x in (r.get('list') or []) if x.get('id') == nid]
ok('业务员客户端能看到新客户', bool(mine), [x.get('id') for x in (r.get('list') or [])][:8])
_, r = req('/api/admin/users/%s/biz-type' % nid, 'PUT', {'bizType': 'terminal'}, A)
ok('后台标记客户类型：第三终端', r.get('ok'), r)
_, r = req('/api/admin/customers/%s/credit' % nid, 'PUT', {'monthlyEnabled': True, 'creditLimit': 3000, 'creditDays': 30}, A)
ok('后台开月结额度 3000 / 30 天', r.get('ok') and (r.get('customer') or {}).get('creditLimit') == 3000, r)
_, r = req('/api/admin/qualifications/u3/audit', 'POST', {'pass': True, 'note': '资质齐全，准予首营'}, A)
ok('首营资料审核通过', r.get('ok'), r)

ADDR_MM = addr_of(NT, '广东省 茂名市 茂南区', '站前路 8 号')
ADDR_ZJ = addr_of(NT, '广东省 湛江市 赤坎区', '康宁路 66 号')
ok('新客户录入两个收货地址', bool(ADDR_MM and ADDR_ZJ), {'zj': ADDR_ZJ, 'mm': ADDR_MM})

# ============ 二、区域限售：湛江专供品种发不了茂名 ============
print('\n— 场景 2：区域限售（湛江专供） —')
_, r = req('/api/admin/products/p1/sale-scope', 'PUT', {'mode': 'allow', 'regions': ['广东省 湛江市'], 'channel': 'all'}, A)
ok('后台把布洛芬设为仅限湛江市', r.get('ok'), r)
_, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p1'}], 'address': {'region': '广东省 湛江市 赤坎区'}, 'customerId': nid}, NT)
ok('湛江地址预校验放行', r.get('ok') is True, r)
_, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p1'}], 'address': {'region': '广东省 茂名市 茂南区'}, 'customerId': nid}, NT)
blocked = (r.get('blocked') or [{}])[0]
ok('茂名地址预校验被拦并给原因', r.get('ok') is False and '仅限' in (blocked.get('reason') or ''), r)
st, r = req('/api/orders', 'POST', {'addressId': ADDR_MM, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p1', 'spec': '0.3g×20粒/盒', 'qty': 1}]}, NT)
ok('跨市下单被服务端拒绝', st == 403 and not r.get('ok'), {'status': st, 'msg': r.get('message')})
req('/api/admin/products/p1/sale-scope', 'PUT', {'mode': 'all', 'channel': 'all'}, A)

# ============ 三、渠道限售：限出商业 / 限出第三终端 ============
print('\n— 场景 3：渠道限售 —')
_, r = req('/api/admin/products/p2/sale-scope', 'PUT', {'mode': 'all', 'channel': 'terminal'}, A)
ok('感冒灵设为仅限第三终端', r.get('ok'), r)
_, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p2'}], 'region': '广东省 湛江市 赤坎区', 'customerId': nid}, NT)
ok('第三终端客户可买', r.get('ok') is True, r)
req('/api/admin/users/u3/biz-type', 'PUT', {'bizType': 'commercial'}, A)
_, r = req('/api/addresses', token=C3)
u3addr = (r.get('list') or [{}])[0].get('id')
if not u3addr:
    u3addr = addr_of(C3, '广东省 湛江市 霞山区', '人民大道 20 号', '李女士', '13700000002')
st, r = req('/api/orders', 'POST', {'addressId': u3addr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 1}]}, C3)
ok('商业公司客户买限第三终端品种被拒', st == 403 and '仅限第三终端' in (r.get('message') or ''), {'status': st, 'msg': r.get('message')})
req('/api/admin/users/u3/biz-type', 'PUT', {'bizType': 'terminal'}, A)
req('/api/admin/products/p2/sale-scope', 'PUT', {'mode': 'all', 'channel': 'all'}, A)

# ============ 四、零售客户完整一单：领券 → 下单 → 转账 → 收款 → 发货 → 签收 → 开票 ============
print('\n— 场景 4：零售客户一单到底（线下转账） —')
_, r = req('/api/coupons/cp1/claim', 'POST', {}, NT)
ok('客户领新人券', r.get('ok'), r)
_, r = req('/api/coupons/cp1/claim', 'POST', {}, NT)
ok('同一张券不能重复领', not r.get('ok'), r)
req('/api/cart', 'POST', {'productId': 'p3', 'spec': '1000mg×20片/管', 'qty': 1}, NT)
req('/api/cart', 'POST', {'productId': 'p6', 'spec': '50只/盒（蓝色）', 'qty': 2}, NT)
_, r = req('/api/cart', token=NT)
ok('购物车两行商品', len(r.get('list') or []) >= 2, r.get('list'))
_, r = req('/api/sla/quote?region=' + urllib.parse.quote('广东省 湛江市 赤坎区'), token=NT)
ok('结算页给出预计送达', r.get('ok') and r.get('text'), r)
st, r = req('/api/orders', 'POST', {'addressId': ADDR_ZJ, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'couponId': 'cp1', 'remark': '演练：门店补货',
                                    'items': [{'productId': 'p3', 'spec': '1000mg×20片/管', 'qty': 1},
                                              {'productId': 'p6', 'spec': '50只/盒（蓝色）', 'qty': 2}]}, NT)
o = r.get('order') or {}
oid = o.get('id')
ok('下单成功且状态待付款', r.get('ok') and oid and o.get('status') == 'pending', r)
ok('新人券抵了 5 元', abs((o.get('discount') or 0) - 5) < 0.01, o.get('discount'))
ok('订单带配送时效', bool(o.get('sla') or o.get('eta') or o.get('deliverText')), {k: o.get(k) for k in ('sla', 'eta', 'deliverText')})
_, r = req('/api/orders/%s/claim-paid' % oid, 'POST', {}, NT)
ok('客户点「我已转账」', r.get('ok'), r)
_, r = req('/api/admin/orders/%s/receive' % oid, 'POST', {'amount': o.get('pay'), 'method': 'transfer', 'note': '银行到账'}, A)
ok('后台确认到账', r.get('ok') and (r.get('order') or {}).get('status') == 'paid', r)
_, r = req('/api/auth/me', token=NT)
want = int((o.get('pay') or 0) * 0.1)
ok('按「10 元 1 分」返积分（本单应付 %.2f 元应得 %d 分）' % (o.get('pay') or 0, want),
   ((r.get('user') or {}).get('points') or 0) == want, {'points': (r.get('user') or {}).get('points'), 'want': want})
_, r = req('/api/admin/orders/%s/ship' % oid, 'POST', {'company': '顺丰速运', 'no': 'SF9911223344'}, A)
ok('后台发货填单号', r.get('ok'), r)
_, r = req('/api/orders/%s' % oid, token=NT)
ok('客户看到物流单号', ((r.get('order') or {}).get('express') or {}).get('no') == 'SF9911223344', r.get('order', {}).get('express'))
_, r = req('/api/orders/%s/confirm' % oid, 'POST', {}, NT)
ok('客户确认收货，订单完成', r.get('ok') and (r.get('order') or {}).get('status') == 'completed', r)
_, r = req('/api/me/invoices', 'POST', {'orderIds': [oid], 'title': '湛江市赤坎区康民药房', 'taxNo': '91440802MA5TEST01X', 'type': 'normal'}, NT)
inv = (r.get('invoice') or {}).get('id')
ok('客户申请开票', r.get('ok') and inv, r)
if inv:
    _, r = req('/api/admin/invoices/%s/issue' % inv, 'POST', {'invoiceNo': 'FP20261212099'}, A)
    ok('后台完成开票', r.get('ok'), r)
    _, r = req('/api/me/invoices', token=NT)
    ok('客户侧可见发票号', any(x.get('invoiceNo') == 'FP20261212099' for x in (r.get('list') or [])), r)

# ============ 五、售后：驳回 → 再申请 → 通过 → 收货退款 ============
print('\n— 场景 5：售后退货 —')
_, r = req('/api/returns', 'POST', {'orderId': oid, 'reason': '外箱压痕，申请退货',
                                    'items': [{'productId': 'p6', 'spec': '50只/盒（蓝色）', 'qty': 1}]}, NT)
rid1 = (r.get('ret') or {}).get('id')
ok('客户提交退货申请', r.get('ok') and rid1, r)
_, r = req('/api/admin/returns/%s/reject' % rid1, 'POST', {'note': '已拆封，不符合退货条件'}, A)
ok('后台驳回并说明原因', r.get('ok'), r)
_, r = req('/api/returns/mine', token=NT)
one = next((x for x in (r.get('list') or []) if x.get('id') == rid1), None)
ok('客户看到驳回结论', one and one.get('status') == 'rejected', one and one.get('status'))
_, r = req('/api/returns', 'POST', {'orderId': oid, 'reason': '整箱未拆，退 1 盒',
                                    'items': [{'productId': 'p6', 'spec': '50只/盒（蓝色）', 'qty': 1}]}, NT)
rid2 = (r.get('ret') or {}).get('id')
ok('客户重新提交申请', r.get('ok') and rid2, r)
_, r = req('/api/admin/returns/%s/approve' % rid2, 'POST', {'note': '同意，请寄回'}, A)
ok('后台审核通过', r.get('ok'), r)
_, r = req('/api/admin/returns/%s/receive' % rid2, 'POST', {}, A)
ok('后台收货入库并触发退款', r.get('ok'), r)
_, r = req('/api/returns/mine', token=NT)
one = next((x for x in (r.get('list') or []) if x.get('id') == rid2), None)
ok('退货单完成', one and one.get('status') == 'done', one and one.get('status'))
_, r = req('/api/orders/%s' % oid, token=NT)
rf = (r.get('order') or {}).get('refundStatus') or ''
ok('订单留下退款结果（原路退/线下退）', rf in ('refunded', 'offline'), rf)

# ============ 六、月结客户：额度内下单 → 超额拦 → 对账 → 回款 ============
print('\n— 场景 6：月结客户与对账单 —')
_, r = req('/api/admin/statements/u2', token=A)
close0 = (r.get('closing') or 0)
ok('月初/当前对账单可查', r.get('ok') and isinstance(close0, (int, float)), {'closing': close0})
_, r = req('/api/orders', 'POST', {'addressId': (req('/api/addresses', token=C2)[1].get('list') or [{}])[0].get('id'),
                                   'paymentMethod': 'monthly',
                                   'items': [{'productId': 'p1', 'spec': '0.3g×20粒/盒', 'qty': 2}]}, C2)
mo = r.get('order') or {}
moid = mo.get('id')
ok('额度内月结下单成功', r.get('ok') and moid, r)
_, r = req('/api/admin/statements/u2', token=A)
ok('对账单期末未结增加', abs((r.get('closing') or 0) - (close0 + (mo.get('pay') or 0))) < 0.02, {'before': close0, 'after': r.get('closing'), 'pay': mo.get('pay')})
st, r = req('/api/orders', 'POST', {'addressId': (req('/api/addresses', token=C2)[1].get('list') or [{}])[0].get('id'),
                                    'paymentMethod': 'monthly',
                                    'items': [{'productId': 'p4', 'spec': '750g/罐（香草味）', 'qty': 40}]}, C2)
ok('超出月结额度被拦', st == 400 and '额度' in (r.get('message') or ''), {'status': st, 'msg': r.get('message')})
_, r = req('/api/admin/orders/%s/settle' % moid, 'POST', {}, A)
ok('后台登记月结回款', r.get('ok'), r)
_, r = req('/api/admin/statements/u2', token=A)
ok('回款后未结归零（回到原值）', abs((r.get('closing') or 0) - close0) < 0.02, {'closing': r.get('closing'), 'before': close0})

# ============ 七、库存、价格、上下架 ============
print('\n— 场景 7：库存与商品状态 —')
adr2 = (req('/api/addresses', token=C2)[1].get('list') or [{}])[0].get('id')
st, r = req('/api/orders', 'POST', {'addressId': adr2, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p1', 'spec': '0.3g×20粒/盒', 'qty': 99999}]}, C2)
ok('库存不足下单被拒', st == 400 and '库存不足' in (r.get('message') or ''), r.get('message'))
req('/api/admin/products/batch', 'POST', {'ids': ['p3'], 'action': 'price', 'value': 41}, A)
_, r = req('/api/products/p3')
ok('后台改价后前台价格同步', abs((r.get('product') or {}).get('price', 0) - 41) < 0.01, r.get('product', {}).get('price'))
_, r = req('/api/orders', 'POST', {'addressId': adr2, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                   'items': [{'productId': 'p3', 'spec': '1000mg×20片/管', 'qty': 1}]}, C2)
ok('下单按新价成交', r.get('ok') and abs((((r.get('order') or {}).get('items') or [{}])[0].get('price', 0)) - 41) < 0.01,
   ((r.get('order') or {}).get('items') or [{}])[0].get('price'))
req('/api/admin/products/batch', 'POST', {'ids': ['p3'], 'action': 'price', 'value': 39}, A)
req('/api/admin/products/p11/status', 'POST', {'status': 'off'}, A)
st, r = req('/api/orders', 'POST', {'addressId': adr2, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p11', 'spec': '500g/罐', 'qty': 1}]}, C2)
ok('下架商品下单被拒', st in (400, 403) and not r.get('ok'), {'status': st, 'msg': r.get('message')})
req('/api/admin/products/p11/status', 'POST', {'status': 'on'}, A)

# ============ 八、营销：满额赠品、积分抵现、组合套餐、券门槛 ============
print('\n— 场景 8：营销玩法 —')
_, r = req('/api/admin/promotions', 'PUT', {'promotions': {'gifts': {'enabled': True, 'rules': [
    {'min': 100, 'qty': 1, 'productId': 'p6', 'spec': '50只/盒（蓝色）'}]}}}, A)
ok('后台配置满 100 赠口罩', r.get('ok'), r)
_, r = req('/api/orders', 'POST', {'addressId': adr2, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                   'items': [{'productId': 'p6', 'spec': '50只/盒（蓝色）', 'qty': 4}]}, C2)
gifts = [i for i in ((r.get('order') or {}).get('items') or []) if i.get('isGift')]
ok('满额自动带赠品且 0 元', r.get('ok') and gifts and gifts[0].get('price') == 0, gifts[:1])
_, r = req('/api/auth/me', token=C2)
pts0 = (r.get('user') or {}).get('points') or 0
_, r = req('/api/orders', 'POST', {'addressId': adr2, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                   'pointsUse': 100,
                                   'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 2}]}, C2)
po = r.get('order') or {}
ok('积分抵现生效（100 分抵 1 元，1 元/100 分）', r.get('ok') and po.get('pointsUsed') == 100 and abs((po.get('pointsValue') or 0) - 1) < 0.01,
   {'used': po.get('pointsUsed'), 'value': po.get('pointsValue')})
_, r = req('/api/auth/me', token=C2)
ok('积分余额扣减', ((r.get('user') or {}).get('points') or 0) == pts0 - 100, {'before': pts0, 'after': (r.get('user') or {}).get('points')})
_, r = req('/api/bundles')
bl = r.get('list') or []
if bl:
    bid = [b for b in bl if b.get('status') != 'off'][0]['id']
    _, r = req('/api/orders', 'POST', {'addressId': adr2, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                       'bundles': [{'id': bid, 'qty': 1}]}, C2)
    bo = r.get('order') or {}
    line_sum = sum((i.get('price') or 0) * (i.get('qty') or 0) for i in (bo.get('items') or []))
    ok('组合套餐下单，行金额合计等于套餐价', r.get('ok') and abs(line_sum - 109) < 0.5, {'sum': round(line_sum, 2)})
else:
    skip('组合套餐下单', '演示库无套餐')
req('/api/coupons/cp2/claim', 'POST', {}, C2)
st, r = req('/api/orders', 'POST', {'addressId': adr2, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'couponId': 'cp2', 'items': [{'productId': 'p6', 'spec': '50只/盒（蓝色）', 'qty': 1}]}, C2)
ok('未达券门槛被拒', st == 400 and '门槛' in (r.get('message') or ''), {'status': st, 'msg': r.get('message')})

# ============ 九、配送：自营发货 → 派单 → 装车 → 签收 / 异常上报 ============
print('\n— 场景 9：自营配送与司机 —')
_, r = req('/api/addresses', token=C2)
adr3 = (r.get('list') or [{}])[0].get('id')
_, r = req('/api/orders', 'POST', {'addressId': adr3, 'paymentMethod': 'offline', 'offlineType': 'cod',
                                   'items': [{'productId': 'p6', 'spec': '50只/盒（蓝色）', 'qty': 1}]}, C2)
d1 = (r.get('order') or {}).get('id')
ok('货到付款下单', r.get('ok') and d1, r)
req('/api/admin/orders/%s/receive' % d1, 'POST', {}, A)
_, r = req('/api/admin/orders/%s/ship' % d1, 'POST', {'company': '自营配送'}, A)
ok('自营配送出库', r.get('ok'), r)
_, r = req('/api/admin/drivers', token=A)
drv = next((x for x in (r.get('list') or []) if x.get('id') == 'u5'), (r.get('list') or [{}])[0])
_, r = req('/api/admin/orders/%s/assign' % d1, 'POST', {'driverId': drv.get('id')}, A)
ok('后台派单给老王', r.get('ok'), r)
_, r = req('/api/driver/tasks', token=D)
ok('司机任务列表收到该单', any(t.get('id') == d1 for t in (r.get('list') or [])), [t.get('id') for t in (r.get('list') or [])])
_, r = req('/api/driver/tasks/%s/load' % d1, 'POST', {}, D)
ok('司机确认装车', r.get('ok'), r)
_, r = req('/api/driver/tasks/%s/geo' % d1, 'POST', {'lat': 21.2707, 'lng': 110.3594}, D)
ok('司机上报位置', r.get('ok'), r)
_, r = req('/api/driver/tasks/%s/sign' % d1, 'POST', {'signName': '陈先生', 'code': '1234'}, D)
ok('司机签收回单', r.get('ok'), r)
_, r = req('/api/orders/%s' % d1, token=C2)
ok('签收后订单自动完成', (r.get('order') or {}).get('status') == 'completed', r.get('order', {}).get('status'))

_, r = req('/api/orders', 'POST', {'addressId': adr3, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                   'items': [{'productId': 'p3', 'spec': '1000mg×20片/管', 'qty': 1}]}, C2)
d2 = (r.get('order') or {}).get('id')
req('/api/admin/orders/%s/receive' % d2, 'POST', {}, A)
req('/api/admin/orders/%s/ship' % d2, 'POST', {'company': '自营配送'}, A)
req('/api/admin/orders/%s/assign' % d2, 'POST', {'driverId': drv.get('id')}, A)
_, r = req('/api/driver/tasks/%s/exception' % d2, 'POST', {'type': 'absent', 'note': '门店关门，电话无人接听'}, D)
ok('司机上报异常（无人收货）', r.get('ok'), r)
_, r = req('/api/driver/tasks/%s' % d2, token=D)
exc = ((r.get('task') or r.get('order') or {}).get('delivery') or {}).get('exception') or {}
ok('异常信息可追溯', exc.get('typeText') == '无人收货', exc)

# ============ 十、后台日常作业 ============
print('\n— 场景 10：后台日常作业 —')
_, r = req('/api/admin/stocktakes', 'POST', {'productIds': ['p1', 'p2']}, A)
stk = r.get('stocktake') or {}
sid = stk.get('id')
ok('生成盘点单', r.get('ok') and sid, r)
if sid:
    items = [{'key': it['key'], 'actualQty': it['systemQty']} for it in (stk.get('items') or [])]
    req('/api/admin/stocktakes/%s/save' % sid, 'POST', {'items': items}, A)
    _, r = req('/api/admin/stocktakes/%s/submit' % sid, 'POST', {}, A)
    ok('盘点提交（账实相符）', r.get('ok'), r)
_, r = req('/api/admin/inventory/p12', 'POST', {'specs': [{'name': '250g/袋', 'stock': 2}]}, A)
ok('把枸杞库存改成 2（模拟临缺）', r.get('ok'), r)
_, r = req('/api/admin/purchase/suggest?all=1', token=A)
rows = r.get('rows') or []
if rows:
    row = rows[0]
    _, r = req('/api/admin/purchase/orders', 'POST', {'items': [{'productId': row.get('productId'), 'spec': row.get('spec'), 'qty': 10}]}, A)
    po = r.get('order') or {}
    ok('按补货建议生成采购单', r.get('ok') and po.get('id'), r)
    if po.get('id'):
        req('/api/admin/purchase/orders/%s/status' % po['id'], 'POST', {'status': 'ordered'}, A)
        _, r = req('/api/admin/purchase/orders/%s/status' % po['id'], 'POST', {'status': 'received'}, A)
        ok('采购到货入库回写', r.get('ok'), r)
else:
    skip('采购补货流程', '当前无低于阈值的品种')
st, txt = req('/api/admin/orders/export', token=A, raw=True)
ok('订单导出 CSV（带 BOM，Excel 不乱码）', st == 200 and txt.startswith('\ufeff'), {'status': st, 'head': txt[:12]})
st, txt = req('/api/admin/backup', token=A, raw=True)
ok('备份可下载且含订单', st == 200 and '"orders"' in txt and len(txt) > 1000, {'status': st, 'len': len(txt)})
_, r = req('/api/admin/monitor', token=A)
ok('运行监控：无 5xx', r.get('ok') and ((r.get('stat') or r).get('err5xx') or 0) == 0, r)
_, r = req('/api/admin/logs', token=A)
ok('操作日志有留痕', isinstance(r.get('list'), list) and len(r.get('list') or []) > 0, len(r.get('list') or []))

# ============ 十一、权限与越权 ============
print('\n— 场景 11：权限与越权 —')
st, r = req('/api/orders', token=_auth.ANON)
ok('未登录访问订单被拒', st == 401, st)
st, r = req('/api/admin/users', token=S)
ok('业务员进后台被拒', st == 401, st)
st, r = req('/api/sales/customers', token=D)
ok('司机进业务员端被拒', st == 401, st)
st, r = req('/api/admin/users', token=C2)
ok('客户进后台被拒', st == 401, st)

print('\n通过 %d 项，失败 %d 项，跳过 %d 项' % (len(PASS), len(FAIL), len(SKIP)))
if FAIL:
    print('失败清单：')
    for f in FAIL:
        print('  - ' + f)
    sys.exit(1)