# -*- coding: utf-8 -*-
"""品种区域限售自测（端口 18083）"""
import json
import urllib.request
import urllib.error

B = 'http://127.0.0.1:18083'
PASS, FAIL = [], []


def req(path, method='GET', body=None, token=None):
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


_, r = req('/api/auth/login', 'POST', {'phone': '13800000000', 'password': 'admin123'})
ADMIN = r['token']
_, r = req('/api/auth/login', 'POST', {'phone': '13900000001', 'password': '123456'})
CUST = r['token']
_, r = req('/api/auth/login', 'POST', {'phone': '13600000004', 'password': '123456'})
SALES = r['token']

print('— 区域限售 —')
st, r = req('/api/admin/products/p2/sale-scope', 'PUT', {'mode': 'allow', 'regions': ['广东省 湛江市']}, ADMIN)
ok('后台设置仅限湛江', st == 200 and r['product']['saleScope']['mode'] == 'allow', str(r))
st, r = req('/api/admin/products/p3/sale-scope', 'PUT', {'mode': 'deny', 'regions': ['海南省']}, ADMIN)
ok('后台设置海南禁售', st == 200 and r['product']['saleScope']['mode'] == 'deny')

st, r = req('/api/admin/products/p2/sale-scope', 'PUT', {'mode': 'allow', 'regions': []}, ADMIN)
ok('白名单但空地区被拒', st == 400, str(r))

st, r = req('/api/admin/products/p2/sale-scope', 'PUT', {'mode': 'allow', 'regions': ['广东省 湛江市']}, SALES)
ok('业务员无权改限售（403）', st == 401 or st == 403, str(r))

st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 1}],
                                          'address': {'region': '湖南省 长沙市 岳麓区'}})
ok('长沙买限区品种被拦', r['ok'] is False and '仅限' in r['blocked'][0]['reason'], str(r))

st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 1}],
                                          'address': {'region': '广东省 湛江市 赤坎区'}})
ok('湛江买限区品种放行', r['ok'] is True)

st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p3', 'spec': '1000mg×20片/管', 'qty': 1}],
                                          'address': {'region': '海南省 海口市 龙华区'}})
ok('海口买禁售品种被拦', r['ok'] is False and '禁售' in r['blocked'][0]['reason'], str(r))

st, r = req('/api/region/check', 'POST', {'items': [{'productId': 'p1', 'spec': '0.3g×20粒/盒', 'qty': 1}],
                                          'address': {'region': '湖南省 长沙市 岳麓区'}})
ok('不限售品种任意地区可买', r['ok'] is True)

st, r = req('/api/region/rules')
names = [x['name'] for x in r['list']]
ok('限售规则列表可读', '感冒灵颗粒' in names and '维生素C泡腾片' in names, str(names))

# 真实下单拦截（自营商城）
st, r = req('/api/addresses', 'POST', {'name': '陈先生', 'phone': '13900000001',
                                       'region': '湖南省 长沙市 岳麓区', 'detail': '麓山南路 1 号',
                                       'isDefault': False}, CUST)
addr_id = r['address']['id']
st, r = req('/api/orders', 'POST', {'addressId': addr_id, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 2}]}, CUST)
ok('自营下单命中限售被拒（403）', st == 403 and '仅限' in r['message'], str(r))

# 业务员代客下单拦截
st, r = req('/api/sales/orders', 'POST', {'customerId': 'u2', 'paymentMethod': 'online',
                                          'items': [{'productId': 'p2', 'spec': '10g×9袋/盒', 'qty': 1}],
                                          'address': {'name': '陈先生', 'phone': '13900000001',
                                                      'region': '海南省 海口市 龙华区', 'detail': '滨海大道 2 号'}}, SALES)
ok('代客下单命中限售被拒（403）', st == 403, str(r))

# 还原为全国可售
req('/api/admin/products/p2/sale-scope', 'PUT', {'mode': 'allow', 'regions': ['广东省 湛江市']}, ADMIN)

print('\n通过 %d 项，失败 %d 项' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败项: ' + '；'.join(FAIL))