# -*- coding: utf-8 -*-
"""增长四件套：缺货预售、门店自提集单、效期催销、拍照开单留档"""
import json
import os
import time
import urllib.request
import urllib.error
import urllib.parse

B = 'http://127.0.0.1:' + os.environ.get('PORT', '18099')
PASS, FAIL = [], []
PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='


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
C2 = login('13900000001', '123456')   # u2 月结
S4 = login('13600000004', '123456')   # u4 业务员
ok('后台/客户/业务员三方登录', all([A, C2, S4]))

P1S = '0.3g×20粒/盒'
P2S = '10g×9袋/盒'
P6S = '50只/盒（蓝色）'
adr = (req('/api/addresses', token=C2)[1].get('list') or [{}])[0].get('id')


def set_spec(pid, specs, allow_presell=None):
    body = {'specs': specs}
    if allow_presell is not None:
        body['allowPresell'] = allow_presell
    return req('/api/admin/products/' + pid, 'PUT', body, A)


# ============ 一、缺货预售 ============
print('\n— 缺货预售与到货自动配货 —')
set_spec('p1', [{'name': P1S, 'price': 19.9, 'stock': 0}], False)
st, r = req('/api/orders', 'POST', {'addressId': adr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p1', 'spec': P1S, 'qty': 3}]}, C2)
ok('未开预订的缺货品种下单被拒', st == 400 and '库存' in json.dumps(r, ensure_ascii=False), r.get('message'))

set_spec('p1', [{'name': P1S, 'price': 19.9, 'stock': 0}], True)
st, r = req('/api/products/p1')
ok('前台商品暴露 allowPresell 标记', (r.get('product') or {}).get('allowPresell') is True, r.get('product', {}))

st, r = req('/api/orders', 'POST', {'addressId': adr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                    'items': [{'productId': 'p1', 'spec': P1S, 'qty': 3}]}, C2)
o = r.get('order') or {}
oid = o.get('id')
ok('缺货预订单可下单', st == 200 and oid and o.get('presale') is True, {'st': st, 'msg': r.get('message')})
ok('预订行打 presale 标记', any(i.get('presale') for i in (o.get('items') or [])), o.get('items'))
st, r = req('/api/products/p1')
ok('预订不扣库存', (r.get('product') or {}).get('stock') == 0, (r.get('product') or {}).get('stock'))

_, r = req('/api/admin/presales', token=A)
row = next((x for x in (r.get('list') or []) if x.get('id') == oid), None)
ok('后台预订待发列表可见', row is not None and row.get('lines'), r.get('total'))
ok('未到货时行不可配', row and row['lines'][0].get('ready') is False, row and row['lines'])

req('/api/admin/orders/%s/receive' % oid, 'POST', {'amount': (o.get('pay') or 0), 'method': 'transfer'}, A)
st, r = req('/api/admin/orders/%s/ship' % oid, 'POST', {'company': '顺丰速运', 'no': 'SF1'}, A)
ok('预订单未配货前不能发货', st == 400 and '预订' in (r.get('message') or ''), r.get('message'))

set_spec('p1', [{'name': P1S, 'price': 19.9, 'stock': 20}], True)
st, r = req('/api/admin/presales/allocate', 'POST', {}, A)
ok('到货后一键配货', st == 200 and (r.get('allocated') or 0) >= 1, r)
_, r = req('/api/orders/%s' % oid, token=C2)
o2 = r.get('order') or {}
ok('配齐后订单转待发货', o2.get('presale') is False and o2.get('status') == 'paid', {'presale': o2.get('presale'), 'status': o2.get('status')})
ok('配货写入时间线', any('配货' in (t.get('text') or '') for t in (o2.get('timeline') or [])))
st, r = req('/api/products/p1')
ok('配货扣减库存 3 件', (r.get('product') or {}).get('stock') == 17, (r.get('product') or {}).get('stock'))
st, r = req('/api/admin/orders/%s/ship' % oid, 'POST', {'company': '顺丰速运', 'no': 'SF2'}, A)
ok('配货后可正常发货', st == 200, r.get('message'))
st, r = req('/api/admin/products/p1/presell', 'POST', {'allow': False}, A)
ok('预售开关可关闭', st == 200, r.get('message'))

# 部分到货：两行只配一行
set_spec('p1', [{'name': P1S, 'price': 19.9, 'stock': 0}], True)
set_spec('p2', [{'name': P2S, 'price': 16.5, 'stock': 0}], True)
_, r = req('/api/orders', 'POST', {'addressId': adr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
                                   'items': [{'productId': 'p1', 'spec': P1S, 'qty': 2}, {'productId': 'p2', 'spec': P2S, 'qty': 2}]}, C2)
o3 = (r.get('order') or {})
oid3 = o3.get('id')
set_spec('p1', [{'name': P1S, 'price': 19.9, 'stock': 10}], True)
req('/api/admin/presales/allocate', 'POST', {}, A)
_, r = req('/api/orders/%s' % oid3, token=C2)
o4 = r.get('order') or {}
ok('部分到货只配已到行、整单仍预订', o4.get('presale') is True and
   len([i for i in (o4.get('items') or []) if i.get('presale')]) == 1, o4.get('items'))

# ============ 二、门店自提 ============
print('\n— 门店自提与集单 —')
_, r = req('/api/pickup/stores')
ok('未配置时自提点为空', (r.get('list') or []) == [], r)

st, r = req('/api/admin/pickup/stores', 'PUT', {'list': [
    {'name': '华阳赤坎自提点', 'address': '湛江市赤坎区康顺路 1 号', 'phone': '0759-3330001'},
    {'name': '华阳霞山自提点', 'address': '湛江市霞山区人民大道 8 号', 'phone': '0759-3330002'}],
    'cfg': {'enabled': True, 'note': '当日 17:00 前下单，次日上午可自提'}}, A)
stores = r.get('list') or []
ok('后台保存两个自提点', st == 200 and len(stores) == 2 and all(s.get('id') for s in stores), r)
sid = stores[0]['id']
sid2 = stores[1]['id']

_, r = req('/api/pickup/stores')
ok('前台只读启用自提点并带说明', len(r.get('list') or []) == 2 and '17:00' in (r.get('note') or ''), r)

st, r = req('/api/orders', 'POST', {'delivery': 'pickup', 'storeId': sid, 'paymentMethod': 'monthly',
                                    'items': [{'productId': 'p6', 'spec': P6S, 'qty': 2}]}, C2)
po = r.get('order') or {}
pid = po.get('id')
ok('自提单免填地址即可下单', st == 200 and pid, {'st': st, 'msg': r.get('message')})
ok('自提单运费为 0', po.get('freight') == 0 and po.get('fulfillment') == 'pickup', {'freight': po.get('freight'), 'fv': po.get('fulfillment')})
ok('自提单应付金额不重复计运费', abs(float(po.get('pay') or 0) - float(po.get('total') or 0)) < 0.01, {'pay': po.get('pay'), 'total': po.get('total')})
ok('自提单不带配送时效承诺', po.get('sla') in (None, {}), po.get('sla'))
ok('自提单生成 6 位取货码', len(str((po.get('pickup') or {}).get('code') or '')) == 6, po.get('pickup'))
ok('自提单状态为待备货', (po.get('pickup') or {}).get('status') == 'waiting', po.get('pickup'))

st, r = req('/api/orders', 'POST', {'addressId': adr, 'paymentMethod': 'monthly',
                                    'items': [{'productId': 'p6', 'spec': P6S, 'qty': 1}]}, C2)
pid_express = (r.get('order') or {}).get('id')
st, r = req('/api/orders', 'POST', {'delivery': 'pickup', 'storeId': sid, 'paymentMethod': 'monthly',
                                    'items': [{'productId': 'p6', 'spec': P6S, 'qty': 2}]}, C2)
pid2 = (r.get('order') or {}).get('id')

st, r = req('/api/orders', 'POST', {'delivery': 'pickup', 'storeId': 'ps_not_exist', 'paymentMethod': 'monthly',
                                    'items': [{'productId': 'p6', 'spec': P6S, 'qty': 1}]}, C2)
ok('无效自提点被拒', st == 400, r.get('message'))

st, r = req('/api/admin/orders/%s/ship' % pid, 'POST', {'company': '顺丰速运', 'no': 'SF3'}, A)
ok('自提单不能走快递发货', st == 400 and '自提' in (r.get('message') or ''), r.get('message'))

_, r = req('/api/admin/pickup/orders?storeId=' + sid, token=A)
ok('后台按门店筛自提单', len([x for x in (r.get('list') or []) if x.get('id') == pid]) == 1, r.get('total'))
ok('快递单不出现在自提列表', all(x.get('id') != pid_express for x in (r.get('list') or [])))

_, r = req('/api/admin/pickup/summary', token=A)
g = next((x for x in (r.get('list') or []) if x.get('storeId') == sid), None)
ok('集单按门店汇总数量', g and g.get('orders') == 2 and
   any(i.get('qty') == 4 for i in g.get('items') or []), g)

st, r = req('/api/admin/orders/%s/pickup-done' % pid, 'POST', {'code': '000000'}, A)
ok('备货未完成不能核销', st == 400, r.get('message'))

st, r = req('/api/admin/orders/%s/pickup-ready' % pid, 'POST', {}, A)
ok('后台标记备货完成', st == 200 and (r.get('order') or {}).get('pickup', {}).get('status') == 'ready', r.get('message'))
st, r = req('/api/admin/orders/%s/pickup-done' % pid, 'POST', {'code': '999999'}, A)
ok('取货码错误核销被拒', st == 400, r.get('message'))
code = (req('/api/orders/%s' % pid, token=C2)[1].get('order') or {}).get('pickup', {}).get('code')
st, r = req('/api/admin/orders/%s/pickup-done' % pid, 'POST', {'code': code}, A)
ok('正确取货码核销成功', st == 200 and (r.get('order') or {}).get('status') == 'completed', r.get('message'))
_, r = req('/api/orders/%s' % pid, token=C2)
ok('客户侧看到已提货', (r.get('order') or {}).get('pickup', {}).get('status') == 'picked', (r.get('order') or {}).get('pickup'))

req('/api/admin/orders/%s/pickup-ready' % pid2, 'POST', {}, A)
st, r = req('/api/orders/%s/pickup-confirm' % pid2, 'POST', {}, C2)
ok('客户自助确认提货', st == 200 and (r.get('order') or {}).get('status') == 'completed', r.get('message'))
st, r = req('/api/orders/%s/pickup-confirm' % pid2, 'POST', {}, C2)
ok('重复确认被拦', st == 400, r.get('message'))

st, r = req('/api/orders/%s/pickup-confirm' % pid_express, 'POST', {}, C2)
ok('快递单不能走自提确认', st == 400, r.get('message'))

st, r = req('/api/admin/pickup/stores', 'PUT', {'cfg': {'enabled': False, 'note': '暂停自提'}}, A)
_, r = req('/api/pickup/stores')
ok('关闭自提后前台读到 enabled=false', r.get('enabled') is False, r)
req('/api/admin/pickup/stores', 'PUT', {'cfg': {'enabled': True, 'note': '恢复'}}, A)

# ============ 三、效期催销 ============
print('\n— 效期催销任务 —')
soon = time.strftime('%Y-%m-%d', time.localtime(time.time() + 18 * 86400))
later = time.strftime('%Y-%m-%d', time.localtime(time.time() + 45 * 86400))
st, r = req('/api/admin/batches', 'POST', {'productId': 'p2', 'specIndex': 0, 'batchNo': 'EXP-A1',
                                           'expireDate': soon, 'qty': 6}, A)
ok('登记 18 天后到期的批次', st == 200, r.get('message'))
st, r = req('/api/admin/batches', 'POST', {'productId': 'p2', 'specIndex': 0, 'batchNo': 'EXP-B1',
                                           'expireDate': later, 'qty': 8}, A)
ok('登记 45 天后到期的批次', st == 200, r.get('message'))
past = time.strftime('%Y-%m-%d', time.localtime(time.time() - 10 * 86400))
st, r = req('/api/admin/batches', 'POST', {'productId': 'p2', 'specIndex': 0, 'batchNo': 'EXP-C0',
                                           'expireDate': past, 'qty': 3}, A)
ok('登记已过期批次', st == 200, r.get('message'))

st, r = req('/api/admin/expiry-tasks/scan', 'POST', {}, A)
ok('扫描生成催销任务', st == 200 and (r.get('created') or 0) >= 2, r)
_, r = req('/api/admin/expiry-tasks', token=A)
tasks = r.get('list') or []
t_urgent = next((x for x in tasks if x.get('batchNo') == 'EXP-A1'), None)
t_warn = next((x for x in tasks if x.get('batchNo') == 'EXP-B1'), None)
t_exp = next((x for x in tasks if x.get('batchNo') == 'EXP-C0'), None)
ok('18 天批次判为紧急', t_urgent and t_urgent.get('level') == 'urgent' and t_urgent.get('days') <= 30, t_urgent)
ok('45 天批次判为预警', t_warn and t_warn.get('level') == 'warn', t_warn)
ok('已过期批次单列 expired', t_exp and t_exp.get('level') == 'expired' and t_exp.get('days') < 0, t_exp)
ok('任务带数量与金额', t_urgent and t_urgent.get('qty') == 6 and t_urgent.get('value', 0) > 0, t_urgent)
stat = r.get('stat') or {}
ok('统计口径正确', stat.get('open', 0) >= 2 and stat.get('urgent', 0) >= 1 and stat.get('value', 0) > 0, stat)

req('/api/admin/expiry-tasks/scan', 'POST', {}, A)
_, r = req('/api/admin/expiry-tasks', token=A)
dups = [x for x in (r.get('list') or []) if x.get('batchNo') == 'EXP-A1']
ok('重复扫描不重复建任务', len(dups) == 1, len(dups))

st, r = req('/api/admin/expiry-tasks/%s/assign' % t_urgent['id'], 'POST', {'salesId': 'u4'}, A)
ok('指派给业务员', st == 200 and (r.get('task') or {}).get('salesName'), r)
st, r = req('/api/admin/expiry-tasks/%s/assign' % t_urgent['id'], 'POST', {'salesId': 'nobody'}, A)
ok('指派不存在业务员被拒', st == 400, r.get('message'))
st, r = req('/api/admin/expiry-tasks/%s/handle' % t_urgent['id'], 'POST', {'action': '乱填'}, A)
ok('非法处理方式被拒', st == 400, r.get('message'))
st, r = req('/api/admin/expiry-tasks/%s/handle' % t_urgent['id'], 'POST', {'action': '促销', 'note': '门店买二送一'}, A)
ok('处理为促销并留备注', st == 200 and (r.get('task') or {}).get('status') == 'done', r)
_, r = req('/api/admin/expiry-tasks?status=open', token=A)
ok('已处理任务不留在待办', all(x.get('id') != t_urgent['id'] for x in (r.get('list') or [])))

# ============ 四、拍照开单留档 ============
print('\n— 业务员拍照开单 —')
st, r = req('/api/sales/upload', 'POST', {'data': PNG}, S4)
photo = r.get('url')
ok('业务员上传手写单照片', st == 200 and photo and photo.startswith('/images/uploads/'), r)

_, r = req('/api/sales/customers', token=S4)
cust = (r.get('list') or [{}])[0]
st, r = req('/api/sales/orders', 'POST', {'customerId': cust.get('id'), 'items': [{'productId': 'p6', 'spec': P6S, 'qty': 1}],
                                          'address': {'name': cust.get('name'), 'phone': cust.get('phone'),
                                                      'region': cust.get('region') or '广东省 湛江市 赤坎区',
                                                      'detail': cust.get('detail') or '测试地址'},
                                          'paymentMethod': 'online', 'photoUrl': photo}, S4)
so = r.get('order') or {}
ok('代客下单带照片留档', st == 200 and so.get('photoUrl') == photo, {'st': st, 'photo': so.get('photoUrl'), 'msg': r.get('message')})
st, r = req('/api/sales/orders', 'POST', {'customerId': cust.get('id'), 'items': [{'productId': 'p6', 'spec': P6S, 'qty': 1}],
                                          'address': {'name': cust.get('name'), 'phone': cust.get('phone'),
                                                      'region': cust.get('region') or '广东省 湛江市 赤坎区',
                                                      'detail': cust.get('detail') or '测试地址'},
                                          'paymentMethod': 'online', 'photoUrl': 'https://evil.example.com/x.png'}, S4)
ok('外链照片被拒（只收站内上传）', st == 200 and not (r.get('order') or {}).get('photoUrl'), {'st': st, 'photo': (r.get('order') or {}).get('photoUrl'), 'msg': r.get('message')})

print('\n合计 %d 项通过，%d 项失败' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败项：')
    for x in FAIL:
        print(' - ' + x)
raise SystemExit(1 if FAIL else 0)