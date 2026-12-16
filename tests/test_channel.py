# -*- coding: utf-8 -*-
"""渠道限售（限出商业 / 限出第三终端）自测，端口 18084"""
import json
import urllib.request
import urllib.error
import _auth

B = 'http://127.0.0.1:18084'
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


# 登录
ADMIN = req('/api/auth/login', 'POST', {'phone': '13800000000', 'password': 'admin123'})[1]['token']
SALES = req('/api/auth/login', 'POST', {'phone': '13600000004', 'password': '123456'})[1]['token']
T1 = req('/api/auth/login', 'POST', {'phone': '13900000001', 'password': '123456'})[1]['token']

# p1 规格
_, d = req('/api/products/p1')
spec = d['product']['specs'][0]['name']

# 商业公司客户：业务员新建
st, r = req('/api/sales/customers', 'POST', {'name': '黄经理', 'phone': '13500000009', 'company': '华南医药有限公司',
                                             'bizType': 'commercial', 'region': '广东省 湛江市 赤坎区', 'detail': '海田路 9 号'}, SALES)
ok('业务员可建商业公司客户', st == 200 and r['customer']['bizType'] == 'commercial', str(r)[:200])
CB_ID = r['customer']['id']
CB = req('/api/auth/login', 'POST', {'phone': '13500000009', 'password': '123456'})[1]['token']
req('/api/admin/qualifications/%s/audit' % CB_ID, 'POST', {'pass': True, 'note': '资料齐全'}, ADMIN)

print('— 渠道限售 —')
st, r = req('/api/admin/users/u2/biz-type', 'PUT', {'bizType': 'terminal'}, ADMIN)
ok('后台设置客户类型=第三终端', st == 200 and r['text'] == '第三终端', str(r))
st, r = req('/api/admin/users/u2/biz-type', 'PUT', {'bizType': 'xxx'}, ADMIN)
ok('非法客户类型被拒', st == 400, str(r))

st, r = req('/api/admin/products/p1/sale-scope', 'PUT', {'mode': 'all', 'regions': [], 'channel': 'terminal'}, ADMIN)
ok('商品设为仅第三终端（限出商业）', st == 200 and r['text'] == '仅限第三终端', str(r))

st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}],
                                          'address': {'region': '广东省 湛江市 赤坎区'}}, CB)
ok('商业公司预校验被拦', r['ok'] is False and '仅限第三终端' in r['blocked'][0]['reason'], str(r))

st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}],
                                          'address': {'region': '广东省 湛江市 赤坎区'}}, T1)
ok('第三终端预校验放行', r['ok'] is True and r.get('bizTypeText') == '第三终端', str(r))

# 真实下单：商业公司被拒
st, r = req('/api/addresses', 'POST', {'name': '黄经理', 'phone': '13500000009', 'region': '广东省 湛江市 赤坎区',
                                        'detail': '海田路 9 号', 'isDefault': True}, CB)
addr = r['address']['id']
st, r = req('/api/orders', 'POST', {'addressId': addr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}]}, CB)
ok('商业公司下单被拒（403）', st == 403 and '仅限第三终端' in r['message'], str(r))

st, r = req('/api/addresses', 'POST', {'name': '陈先生', 'phone': '13900000001', 'region': '广东省 湛江市 赤坎区',
                                        'detail': '海田路 88 号', 'isDefault': True}, T1)
addr_t = r['address']['id']
st, r = req('/api/orders', 'POST', {'addressId': addr_t, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}]}, T1)
ok('第三终端客户下单成功', st == 200, str(r)[:200])

# 反向：仅商业公司（限出第三终端）
req('/api/admin/products/p1/sale-scope', 'PUT', {'mode': 'all', 'regions': [], 'channel': 'commercial'}, ADMIN)
st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}],
                                          'address': {'region': '广东省 湛江市 赤坎区'}}, T1)
ok('限商业时第三终端被拦', r['ok'] is False and '仅限商业公司' in r['blocked'][0]['reason'], str(r))
st, r = req('/api/orders', 'POST', {'addressId': addr_t, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p1', 'spec': spec, 'qty': 1}]}, T1)
ok('限商业时第三终端下单被拒', st == 403, str(r))

# 区域 + 渠道叠加
req('/api/admin/products/p2/sale-scope', 'PUT', {'mode': 'allow', 'regions': ['广东省 湛江市'], 'channel': 'terminal'}, ADMIN)
st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 1}],
                                          'address': {'region': '广东省 湛江市 赤坎区'}}, CB)
ok('湛江商业公司买「仅湛江+仅终端」品种被拦', r['ok'] is False and '仅限第三终端' in r['blocked'][0]['reason'], str(r))
st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 1}],
                                          'address': {'region': '湖南省 长沙市 岳麓区'}}, T1)
ok('长沙第三终端买同品种被区域拦', r['ok'] is False and '仅限' in r['blocked'][0]['reason'], str(r))

# 业务员代客下单（商业公司客户）也被拦
_, cl = req('/api/sales/customers', token=SALES)
cb_id = [c['id'] for c in cl['list'] if c['phone'] == '13500000009'][0]
st, r = req('/api/sales/orders', 'POST', {'customerId': cb_id, 'paymentMethod': 'online',
                                          'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 1}],
                                          'address': {'name': '黄经理', 'phone': '13500000009',
                                                      'region': '广东省 湛江市 赤坎区', 'detail': '海田路 9 号'}}, SALES)
ok('代客下单商业公司被拦（403）', st == 403 and '第三终端' in r['message'], str(r))

st, r = req('/api/region/rules')
txt = {x['name']: x['text'] for x in r['list']}
ok('限售规则含渠道说明', '仅限第三终端' in txt.get('感冒灵颗粒', ''), str(txt))

# 还原
req('/api/admin/products/p1/sale-scope', 'PUT', {'mode': 'all', 'regions': [], 'channel': 'all'}, ADMIN)
req('/api/admin/products/p2/sale-scope', 'PUT', {'mode': 'all', 'regions': [], 'channel': 'all'}, ADMIN)

print('\n通过 %d 项，失败 %d 项' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败项: ' + '；'.join(FAIL))