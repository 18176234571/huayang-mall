# -*- coding: utf-8 -*-
"""
运营加速包（v9）回归
限时秒杀 / 会员日与品类日 / 价格带分析 / 流失客户推送 / 运营位排期
用法：python tests/test_grow3.py
"""
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO = os.path.join(ROOT, 'tests', 'fixtures', 'demo-db.json')
PORT = int(os.environ.get('PORT') or 18123)
BASE = 'http://127.0.0.1:%d' % PORT
R = []
CN = timezone(timedelta(hours=8))


def chk(name, cond, note=''):
    R.append((name, 'PASS' if cond else 'FAIL', str(note)[:120]))


def call(method, path, token='', body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header('Content-Type', 'application/json')
    if token:
        req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read().decode() or '{}')
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or '{}')
        except Exception:
            return e.code, {}
    except Exception as e:
        return 0, {'message': str(e)}


def login(phone, pwd='123456'):
    s, d = call('POST', '/api/auth/login', body={'phone': phone, 'password': pwd})
    return d.get('token', '')


def wait_up(timeout=40):
    for _ in range(timeout * 2):
        try:
            urllib.request.urlopen(BASE + '/api/health', timeout=1)
            return True
        except Exception:
            time.sleep(0.5)
    return False


def cn_now():
    return datetime.now(CN)


def main():
    work = tempfile.mkdtemp(prefix='hg-g9-')
    for f in os.listdir(ROOT):
        if f.startswith('server') and f.endswith('.js'):
            shutil.copy(os.path.join(ROOT, f), work)
    if os.path.isdir(os.path.join(ROOT, 'public')):
        shutil.copytree(os.path.join(ROOT, 'public'), os.path.join(work, 'public'))
    shutil.copy(DEMO, os.path.join(work, 'db.json'))
    seed = json.load(open(DEMO, encoding='utf-8'))
    env = dict(os.environ, PORT=str(PORT), DATA_DIR=work)
    log = open(os.path.join(work, 'server.log'), 'w', encoding='utf-8')
    proc = subprocess.Popen(['node', 'server.js'], cwd=work, env=env, stdout=log, stderr=subprocess.STDOUT)
    try:
        if not wait_up():
            print('服务未起来，见', os.path.join(work, 'server.log'))
            return 1

        admin = login('13800000000', 'admin123')
        cust = login('13900000001')
        chk('管理员登录', bool(admin))
        chk('客户登录', bool(cust))

        products = {p['id']: p for p in seed.get('products', [])}
        # 用一个价格明确、库存充足的商品
        pid, base_price = None, 0
        for p in seed.get('products', []):
            if p.get('status') != 'off' and float(p.get('price') or 0) >= 10 and int(p.get('stock') or 0) > 5:
                pid, base_price = p['id'], float(p['price'])
                break
        chk('取到测试商品', bool(pid), '%s %.2f' % (pid, base_price))
        spec = ((products[pid].get('specs') or [{}])[0]).get('name') or ''

        # ---------- 1 限时秒杀 ----------
        s, d = call('GET', '/api/flash')
        chk('秒杀：初始为空', s == 200 and not (d.get('list') or []), s)
        now = cn_now()
        start = (now - timedelta(minutes=5)).strftime('%Y-%m-%d %H:%M')
        end = (now + timedelta(hours=2)).strftime('%Y-%m-%d %H:%M')
        s, d = call('POST', '/api/admin/flash', admin, {
            'productId': pid, 'price': round(base_price + 1, 2), 'startAt': start, 'endAt': end})
        chk('秒杀：高于挂牌价被拒', s == 400 and '低于' in (d.get('message') or ''), (s, d.get('message')))
        p_cost = float(products[pid].get('cost') or 0)
        if p_cost > 0:
            s, d = call('POST', '/api/admin/flash', admin, {
                'productId': pid, 'price': round(p_cost * 0.5, 2), 'startAt': start, 'endAt': end})
            chk('秒杀：低于成本被拒', s == 400 and '成本' in (d.get('message') or ''), (s, d.get('message')))
        s, d = call('POST', '/api/admin/flash', admin, {
            'productId': pid, 'price': round(base_price * 0.8, 2), 'startAt': start, 'endAt': end, 'quota': 10, 'note': '测试场'})
        chk('秒杀：创建成功', s == 200 and d.get('id'), (s, d))
        fid = d.get('id')
        s, d = call('POST', '/api/admin/flash', admin, {
            'productId': pid, 'price': 1, 'startAt': end, 'endAt': start})
        chk('秒杀：结束早于开始被拒', s == 400, s)
        s, d = call('GET', '/api/admin/flash', admin)
        chk('后台列表有这场', s == 200 and any(x['id'] == fid for x in d.get('list') or []), s)
        chk('后台列表标进行中', any(x['id'] == fid and x['status'] == 'running' for x in d.get('list') or []))

        s, d = call('GET', '/api/flash', cust)
        row = next((x for x in d.get('list') or [] if x['productId'] == pid), None)
        chk('前台秒杀可见', s == 200 and row is not None, s)
        chk('前台秒杀价正确', row and abs(row['price'] - round(base_price * 0.8, 2)) < 0.02, row and row.get('price'))
        chk('前台带原价与省下金额', row and row.get('original') == base_price and row.get('save') > 0)
        chk('前台有倒计时字段', row and row.get('remainMs', 0) > 0)
        s, d2 = call('GET', '/api/flash')
        chk('未登录不给秒杀价', all(x['price'] is None and x['priceVisible'] is False for x in d2.get('list') or []), s)

        # 下单验证结算价
        s, d = call('POST', '/api/addresses', cust, {'name': '康民药房', 'phone': '13700000099',
                                                     'region': '广东省 湛江市 赤坎区', 'detail': '海田路 1 号', 'isDefault': False})
        addr = (d.get('address') or {}).get('id') or ((d.get('list') or [{}])[0]).get('id')
        chk('客户地址可用', bool(addr), (s, d.get('message')))
        s, d = call('POST', '/api/orders', cust, {
            'addressId': addr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
            'items': [{'productId': pid, 'spec': spec, 'qty': 1}]})
        order = d.get('order') or {}
        chk('秒杀场次内下单成功', s == 200 and order.get('orderNo'), (s, d.get('message')))
        item = (order.get('items') or [{}])[0]
        chk('结算按秒杀价', abs(float(item.get('price') or 0) - round(base_price * 0.8, 2)) < 0.02, item.get('price'))

        s, d = call('POST', '/api/admin/flash/%s/toggle' % fid, admin, {})
        chk('秒杀：可停用', s == 200 and d.get('enabled') is False, s)
        s, d = call('GET', '/api/flash', cust)
        chk('停用后前台不露出', not any(x['productId'] == pid for x in d.get('list') or []))
        s, d = call('POST', '/api/admin/flash/%s/toggle' % fid, admin, {})
        chk('秒杀：可再启用', s == 200 and d.get('enabled') is True)

        # ---------- 2 会员日 ----------
        s, d = call('GET', '/api/promo-days')
        chk('会员日：默认关闭', s == 200 and d.get('on') is False, s)
        wd = cn_now().isoweekday() % 7   # python: 周一1 → 0=周日
        s, d = call('PUT', '/api/admin/promo-days', admin, {'on': True, 'memberWeekday': wd, 'memberRate': 0.95})
        chk('会员日：保存成功', s == 200 and d.get('config', {}).get('on') is True, (s, d.get('message')))
        s, d = call('PUT', '/api/admin/promo-days', admin, {'memberRate': 0.3})
        chk('会员日：折扣越界被拒', s == 400, s)
        s, d = call('GET', '/api/promo-days')
        chk('会员日：今天生效', any(x['kind'] == 'member' for x in d.get('active') or []), d.get('active'))
        s, d = call('POST', '/api/orders', cust, {
            'addressId': addr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
            'items': [{'productId': pid, 'spec': spec, 'qty': 1}]})
        o2 = d.get('order') or {}
        it2 = (o2.get('items') or [{}])[0]
        # 秒杀仍在进行中，取更低者；停掉秒杀后再验证纯会员日价
        call('POST', '/api/admin/flash/%s/toggle' % fid, admin, {})
        s, d = call('POST', '/api/orders', cust, {
            'addressId': addr, 'paymentMethod': 'offline', 'offlineType': 'transfer',
            'items': [{'productId': pid, 'spec': spec, 'qty': 1}]})
        o3 = d.get('order') or {}
        it3 = (o3.get('items') or [{}])[0]
        chk('会员日：结算价按 95 折', abs(float(it3.get('price') or 0) - round(base_price * 0.95, 2)) < 0.02,
            (it3.get('price'), round(base_price * 0.95, 2)))
        s, d = call('PUT', '/api/admin/promo-days', admin, {'on': False})
        chk('会员日：可关闭', s == 200 and d.get('config', {}).get('on') is False)

        # ---------- 3 价格带 ----------
        s, d = call('GET', '/api/admin/ops/priceband?days=90', admin)
        chk('价格带：200', s == 200, s)
        bands = d.get('bands') or []
        chk('价格带：7 个区间', len(bands) == 7, len(bands))
        chk('价格带：SKU 合计等于商品总数', sum(b['sku'] for b in bands) == d.get('totalSku'), (sum(b['sku'] for b in bands), d.get('totalSku')))
        chk('价格带：结构完整', all(k in bands[0] for k in ('label', 'sku', 'stockCost', 'amount', 'rate', 'zero')), bands[0].keys())
        s, d = call('GET', '/api/admin/ops/priceband', cust)
        chk('价格带：客户无权限', s in (401, 403), s)

        # ---------- 4 流失客户推送 ----------
        s, d = call('POST', '/api/admin/ops/churn/push', cust, {})
        chk('流失推送：客户无权限', s in (401, 403), s)
        s, d = call('POST', '/api/admin/ops/churn/push', admin, {'days': 45, 'minAmount': 3000})
        chk('流失推送：执行成功', s == 200 and 'customers' in d, (s, d.get('message')))

        # ---------- 5 运营位排期 ----------
        s, d = call('GET', '/api/admin/settings', admin)
        banners = d.get('banners') or []
        chk('设置：能读到轮播', s == 200 and isinstance(banners, list), s)
        today = cn_now().strftime('%Y-%m-%d')
        future = (cn_now() + timedelta(days=10)).strftime('%Y-%m-%d')
        test_bn = dict(banners[0]) if banners else {'id': 'b1', 'title': '测试', 'sub': '', 'img': '/images/banner1.jpg', 'cta': '立即选购', 'link': '#/list'}
        expired = dict(test_bn, id='bExp', title='过期轮播', start='2020-01-01', end='2020-12-31')
        lived = dict(test_bn, id='bLive', title='在期轮播', start='2020-01-01', end=future)
        s, d = call('PUT', '/api/admin/settings', admin, {'settings': {}, 'banners': [expired, lived]})
        chk('排期：保存成功', s == 200, (s, d.get('message')))
        s, d = call('GET', '/api/home', cust)
        titles = [b.get('title') for b in d.get('banners') or []]
        chk('排期：过期轮播不下发', '过期轮播' not in titles, titles)
        chk('排期：在期轮播下发', '在期轮播' in titles, titles)
        call('PUT', '/api/admin/settings', admin, {'settings': {}, 'banners': banners})

        # ---------- 收尾 ----------
        s, d = call('DELETE', '/api/admin/flash/%s' % fid, admin)
        chk('秒杀：删除成功', s == 200, s)
        s, d = call('DELETE', '/api/admin/flash/%s' % fid, admin)
        chk('秒杀：重复删除 404', s == 404, s)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
        log.close()

    okn = sum(1 for x in R if x[1] == 'PASS')
    print('\n运营加速包（v9）：%d/%d 通过' % (okn, len(R)))
    for name, st, note in R:
        if st != 'PASS':
            print('  FAIL %s  %s' % (name, note))
    return 0 if okn == len(R) else 1


if __name__ == '__main__':
    raise SystemExit(main())
