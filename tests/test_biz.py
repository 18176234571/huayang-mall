# -*- coding: utf-8 -*-
"""商务增强四件套：一客一价、自助对账单、品种资质、换货补发"""
import json
import os
import time
import urllib.request
import urllib.error
import urllib.parse
import _auth

B = 'http://127.0.0.1:' + os.environ.get('PORT', '18098')
PASS, FAIL, SKIP = [], [], []
PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='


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
C2 = login('13900000001', '123456')   # u2 月结 5000
C3 = login('13700000002', '123456')   # u3 零售
ok('后台与两个客户登录', all([A, C2, C3]))
MONTH = time.strftime('%Y-%m')
P1S = '0.3g×20粒/盒'
P6S = '50只/盒（蓝色）'


def u2addr():
    return (req('/api/addresses', token=C2)[1].get('list') or [{}])[0].get('id')


# ============ 一、一客一价 ============
print('\n— 一客一价协议价 —')
st, r = req('/api/admin/agreements', token=C2)
ok('客户不能进后台协议价接口', st in (401, 403), st)
st, r = req('/api/me/prices', token=_auth.ANON)
ok('未登录看协议价被拒', st == 401, st)

st, r = req('/api/admin/agreements', 'POST', {'userId': 'u2', 'productId': 'p1', 'spec': P1S, 'price': 15, 'note': '2027 年度协议'}, A)
ag1 = (r.get('agreement') or {}).get('id')
ok('新增客户协议价', st == 200 and ag1 and abs((r.get('agreement') or {}).get('price', 0) - 15) < 0.01, r)
st, r = req('/api/admin/agreements', 'POST', {'userId': 'u2', 'productId': 'p1', 'spec': P1S, 'price': 14.5}, A)
ok('同客户同品种同规格覆盖不重复', r.get('updated') is True, r)
_, r = req('/api/admin/agreements?productId=p1', token=A)
ok('列表只剩一条 p1 协议价', len([x for x in (r.get('list') or []) if x.get('userId') == 'u2']) == 1, r.get('total'))

st, r = req('/api/admin/agreements', 'POST', {'userId': 'u2', 'productId': 'p1', 'spec': '不存在的规格', 'price': 10}, A)
ok('规格不存在被拒', st == 400, r.get('message'))
st, r = req('/api/admin/agreements', 'POST', {'userId': 'u2', 'productId': 'p1', 'price': -3}, A)
ok('协议价必须大于 0', st == 400, r.get('message'))

_, r = req('/api/me/prices', token=C2)
hit = [x for x in (r.get('list') or []) if x.get('productId') == 'p1']
ok('客户自己能看到协议价', len(hit) == 1 and abs(hit[0]['price'] - 14.5) < 0.01, r.get('list'))
_, r = req('/api/me/prices', token=C3)
ok('协议价不串客户', not [x for x in (r.get('list') or []) if x.get('productId') == 'p1'], r.get('list'))

adr = u2addr()
_, r = req('/api/orders', 'POST', {'addressId': adr, 'paymentMethod': 'monthly', 'items': [{'productId': 'p1', 'spec': P1S, 'qty': 2}]}, C2)
o = r.get('order') or {}
ok('月结下单按协议价成交', r.get('ok') and abs((o.get('items') or [{}])[0].get('price', 0) - 14.5) < 0.01,
   {'price': (o.get('items') or [{}])[0].get('price'), 'pay': o.get('pay')})

# 过期协议价不生效
st, r = req('/api/admin/agreements', 'POST', {'userId': 'u2', 'productId': 'p6', 'spec': P6S, 'price': 1, 'start': '2020-01-01', 'end': '2020-12-31'}, A)
ago = (r.get('agreement') or {}).get('id')
_, r = req('/api/admin/agreements', token=A)
row = next((x for x in (r.get('list') or []) if x.get('id') == ago), None)
ok('过期协议价标记失效', row and row.get('status') == 'off', row and row.get('status'))
_, r = req('/api/orders', 'POST', {'addressId': adr, 'paymentMethod': 'monthly', 'items': [{'productId': 'p6', 'spec': P6S, 'qty': 1}]}, C2)
o6 = r.get('order') or {}
ok('过期协议价不参与成交', r.get('ok') and (o6.get('items') or [{}])[0].get('price', 0) > 1,
   (o6.get('items') or [{}])[0].get('price'))

# 停用后立即失效
st, r = req('/api/admin/agreements/' + ag1, 'PUT', {'price': 13}, A)
ok('协议价改价', st == 200 and abs((r.get('agreement') or {}).get('price', 0) - 13) < 0.01, r)
req('/api/admin/agreements/' + ag1, 'PUT', {'status': 'off'}, A)
_, r = req('/api/orders', 'POST', {'addressId': adr, 'paymentMethod': 'monthly', 'items': [{'productId': 'p1', 'spec': P1S, 'qty': 1}]}, C2)
ok('停用后回到等级价', r.get('ok') and (r.get('order') or {}).get('items', [{}])[0].get('price', 0) > 13,
   (r.get('order') or {}).get('items', [{}])[0].get('price'))
req('/api/admin/agreements/' + ag1, 'PUT', {'status': 'on', 'price': 14.5}, A)

st, r = req('/api/admin/agreements/import', 'POST', {'items': [
    {'phone': '13900000001', 'productName': '布洛芬缓释胶囊', 'spec': P1S, 'price': 14.2},
    {'phone': '13900000001', 'productName': '感冒灵颗粒', 'spec': '10g×9袋/盒', 'price': 12},
    {'phone': '13000000000', 'productName': '布洛芬缓释胶囊', 'spec': P1S, 'price': 9}
]}, A)
ok('批量导入 2 条成功 1 条报错', st == 200 and r.get('imported') == 2 and len(r.get('errors') or []) == 1,
   {'imported': r.get('imported'), 'errors': r.get('errors')})

# ============ 二、品种资质档案 ============
print('\n— 品种资质档案 —')
st, r = req('/api/me/upload', 'POST', {'data': PNG}, C2)
url = r.get('url')
ok('客户上传回单图片', st == 200 and url, r)
st, r = req('/api/me/upload', 'POST', {'data': 'data:text/plain;base64,aGk='}, C2)
ok('非图片/PDF 被拒', st == 400, r.get('message'))
st, r = req('/api/admin/products/p1/docs', 'POST', {'name': '布洛芬检验报告', 'type': '检验报告', 'url': url, 'expireDate': '2027-12-31'}, A)
docid = (r.get('doc') or {}).get('id')
ok('后台上传品种资质', st == 200 and docid, r)
st, r = req('/api/admin/products/p1/docs', 'POST', {'name': '无文件', 'type': '检验报告'}, A)
ok('没有文件不能建资质记录', st == 400, r.get('message'))
st, r = req('/api/products/p1/docs')
ok('前台可查资质文件', st == 200 and any(x.get('id') == docid for x in (r.get('list') or [])), r.get('list'))
ok('前台能拿到文件地址', any(x.get('url') == url for x in (r.get('list') or [])), url)
st, r = req('/api/admin/product-docs/' + docid, 'DELETE', None, A)
ok('删除资质文件', st == 200, r)
_, r = req('/api/products/p1/docs')
ok('删除后前台不再显示', not [x for x in (r.get('list') or []) if x.get('id') == docid])

# ============ 三、客户自助对账单 ============
print('\n— 自助对账单与回单核销 —')
_, r = req('/api/me/statements?month=' + MONTH, token=C2)
st1 = r
ok('客户能查本月对账单', r.get('ok') and r.get('closing') is not None, r)
close = r.get('closing') or 0
ok('对账单有本期发生额', (r.get('monthlyAmount') or 0) > 0, r.get('monthlyAmount'))
st, r = req('/api/me/statements?month=2026-13', token=C2)
ok('月份格式校验', st == 400, r.get('message'))
st, r = req('/api/admin/statements', token=C2)
ok('客户不能看全站对账', st in (401, 403), st)

st, r = req('/api/me/statements/receipt', 'POST', {'month': MONTH, 'amount': round(close, 2), 'note': '对公转账 尾号8899', 'url': url}, C2)
rid = (r.get('receipt') or {}).get('id')
ok('客户提交转账回单', st == 200 and rid, r)
_, r = req('/api/me/statements?month=' + MONTH, token=C2)
ok('客户能看到回单待核销', any(x.get('id') == rid and x.get('status') == 'pending' for x in (r.get('receipts') or [])), r.get('receipts'))
_, r = req('/api/admin/statement-receipts?status=pending', token=A)
ok('后台待核销列表有这条', any(x.get('id') == rid for x in (r.get('list') or [])), r.get('total'))
st, r = req('/api/admin/statement-receipts/' + rid + '/confirm', 'POST', {}, A)
ok('后台核销回单并批量登记回款', st == 200 and (r.get('settledCount') or 0) >= 1 and (r.get('settledAmount') or 0) > 0,
   {'count': r.get('settledCount'), 'amount': r.get('settledAmount')})
_, r = req('/api/me/statements?month=' + MONTH, token=C2)
ok('核销后期末未结下降', (r.get('closing') or 0) < close, {'before': close, 'after': r.get('closing')})
_, r = req('/api/orders?status=all', token=C2)
settled = [x for x in (r.get('list') or []) if x.get('paymentMethod') == 'monthly']
ok('月结单标记为已回款', any(x.get('paymentStatus') == 'settled' for x in settled), [x.get('paymentStatus') for x in settled][:5])
st, r = req('/api/admin/statement-receipts/' + rid + '/confirm', 'POST', {}, A)
ok('同一回单不能重复核销', st == 400, r.get('message'))

st, r = req('/api/me/statements/receipt', 'POST', {'month': MONTH, 'amount': 1}, C2)
rid2 = (r.get('receipt') or {}).get('id')
st, r = req('/api/admin/statement-receipts/' + rid2 + '/reject', 'POST', {'note': '金额与流水不符'}, A)
ok('后台驳回回单', st == 200 and (r.get('receipt') or {}).get('status') == 'rejected', r)
_, r = req('/api/me/statements?month=' + MONTH, token=C2)
ok('客户看到驳回', any(x.get('id') == rid2 and x.get('status') == 'rejected' for x in (r.get('receipts') or [])))

# ============ 四、换货补发 ============
print('\n— 换货补发 —')
_, r = req('/api/products/p6')
stock0 = (r.get('product') or {}).get('stock')
_, r = req('/api/orders', 'POST', {'addressId': adr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                   'items': [{'productId': 'p6', 'spec': P6S, 'qty': 2}]}, C2)
oid = (r.get('order') or {}).get('id')
pay = (r.get('order') or {}).get('pay')
ok('换货前先下一单', r.get('ok') and oid, r)
req('/api/admin/orders/%s/receive' % oid, 'POST', {'amount': pay, 'method': 'transfer'}, A)
req('/api/admin/orders/%s/ship' % oid, 'POST', {'company': '顺丰速运', 'no': 'SF7788990011'}, A)
req('/api/orders/%s/confirm' % oid, 'POST', {}, C2)
_, r = req('/api/orders/%s' % oid, token=C2)
ok('原订单已签收', (r.get('order') or {}).get('status') == 'completed', (r.get('order') or {}).get('status'))

_, r = req('/api/returns', 'POST', {'orderId': oid, 'reason': '外包装破损，换货', 'kind': 'exchange',
                                    'items': [{'productId': 'p6', 'spec': P6S, 'qty': 2}]}, C2)
ret = r.get('ret') or {}
rid = ret.get('id')
ok('客户提交换货申请', r.get('ok') and rid and ret.get('kind') == 'exchange', {'kind': ret.get('kind'), 'msg': r.get('message')})
req('/api/admin/returns/%s/approve' % rid, 'POST', {'note': '同意换货，请寄回'}, A)
st, r = req('/api/admin/returns/%s/receive' % rid, 'POST', {}, A)
ex = (r.get('exchange') or {})
ok('收货入库后自动生成补发单', st == 200 and ex.get('id'), r)
ok('补发单 0 元、走售后渠道', ex.get('pay') == 0 and ex.get('paymentMethod') == 'aftersale' and ex.get('status') == 'paid', ex)
ok('补发单商品单价为 0', all(abs((i.get('price') or 0)) < 0.01 for i in (ex.get('items') or [])), ex.get('items'))
ok('补发单关联原订单备注', '售后单' in (ex.get('remark') or ''), ex.get('remark'))
_, r = req('/api/returns/mine', token=C2)
one = next((x for x in (r.get('list') or []) if x.get('id') == rid), None)
ok('售后单完结并回填补发单号', one and one.get('status') == 'done' and one.get('exchangeOrderNo') == ex.get('orderNo'),
   {'status': one and one.get('status'), 'no': one and one.get('exchangeOrderNo')})
_, r = req('/api/orders/%s' % oid, token=C2)
ok('换货不退钱', (r.get('order') or {}).get('refundStatus') in (None, ''), (r.get('order') or {}).get('refundStatus'))
_, r = req('/api/products/p6')
ok('退回入库存再补发扣减（净变化 0）', (r.get('product') or {}).get('stock') == stock0 - 2, {'stock0': stock0, 'after': (r.get('product') or {}).get('stock')})

# 换货库存不足
req('/api/admin/products/p6', 'PUT', {'stock': 0}, A)
st, r = req('/api/admin/returns/%s/receive' % rid, 'POST', {}, A)
ok('已完结售后单不能重复收货', st == 400, r.get('message'))
req('/api/admin/products/p6', 'PUT', {'stock': stock0}, A)

print('\n合计 %d 项通过，%d 项失败' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败项：')
    for x in FAIL:
        print(' - ' + x)
raise SystemExit(1 if FAIL else 0)