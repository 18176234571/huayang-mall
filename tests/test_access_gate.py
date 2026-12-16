# -*- coding: utf-8 -*-
"""
客户准入门槛（合规基线）
1) 未登录不能读取任何商品数据（登录墙）
2) 首营未通过 / 证照全部过期：能看商品与规格，但价格被清空、不能下单
3) 月结货款逾期：价格正常，但不能下单
自起服务，注入 pending / 过期 / 逾期三类客户后逐项断言。
用法：python tests/test_access_gate.py
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO = os.path.join(ROOT, 'tests', 'fixtures', 'demo-db.json')
PORT = int(os.environ.get('PORT') or 18117)
BASE = 'http://127.0.0.1:%d' % PORT
R = []


def hash_pwd(p):
    return hashlib.sha256((p + '::huayang').encode()).hexdigest()


def chk(name, cond, note=''):
    R.append((name, 'PASS' if cond else 'FAIL', str(note)[:100]))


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


def mk_user(uid, phone, name, qual='approved', quals=None, monthly=False, limit=0):
    return {
        'id': uid, 'phone': phone, 'name': name, 'pwd': hash_pwd('123456'), 'role': 'user',
        'points': 0, 'createdAt': '2026-01-01T00:00:00+08:00', 'salesId': '',
        'qualStatus': qual, 'scopes': ['drug', 'device', 'food', 'cosmetic'], 'tier': 'C',
        'monthlyEnabled': monthly, 'creditLimit': limit, 'creditDays': 30,
        'qualifications': quals or []
    }


def prepare(work):
    shutil.copy(DEMO, os.path.join(work, 'db.json'))
    path = os.path.join(work, 'db.json')
    d = json.load(open(path, encoding='utf-8'))
    d['users'] = [u for u in d['users'] if u['phone'] not in ('13900000901', '13900000902', '13900000903')]
    d['users'] += [
        mk_user('u_pending', '13900000901', '待审客户', qual='pending'),
        mk_user('u_expired', '13900000902', '过期客户', qual='approved', quals=[
            {'id': 'q1', 'name': '药品经营许可证', 'type': 'license', 'url': '/d/1.pdf',
             'expireDate': '2026-01-31', 'status': 'approved'},
            {'id': 'q2', 'name': '营业执照', 'type': 'business', 'url': '/d/2.pdf',
             'expireDate': '2026-02-28', 'status': 'approved'},
        ]),
        mk_user('u_overdue', '13900000903', '逾期客户', qual='approved', monthly=True, limit=50000),
    ]
    d['meta'] = dict(d.get('meta') or {}, qualMigrated=True)
    d['orders'] = [o for o in d['orders'] if o.get('id') != 9911]
    d['orders'].append({
        'id': 9911, 'orderNo': 'HYTEST9911', 'userId': 'u_overdue', 'items': [],
        'status': 'completed', 'paymentMethod': 'monthly', 'paymentStatus': 'unsettled', 'pay': 500,
        'createdAt': '2026-10-01T10:00:00+08:00', 'settlementDueAt': '2026-11-01T10:00:00+08:00',
        'timeline': [{'time': '2026-10-01T10:00:00+08:00', 'text': '月结下单'}]
    })
    json.dump(d, open(path, 'w', encoding='utf-8'), ensure_ascii=False)


def any_price(list_):
    for x in list_ or []:
        if x.get('price') not in (None, 0):
            return True
        for sp in x.get('specs') or []:
            if sp.get('price') not in (None, 0):
                return True
    return False


def main():
    work = tempfile.mkdtemp(prefix='hg-gate-')
    for f in os.listdir(ROOT):
        if f.startswith('server') and f.endswith('.js'):
            shutil.copy(os.path.join(ROOT, f), work)
    if os.path.isdir(os.path.join(ROOT, 'public')):
        shutil.copytree(os.path.join(ROOT, 'public'), os.path.join(work, 'public'))
    prepare(work)
    log = open(os.path.join(work, 'server.log'), 'w', encoding='utf-8')
    proc = subprocess.Popen(['node', 'server.js'], cwd=work,
                            env=dict(os.environ, PORT=str(PORT), DATA_DIR=work, TZ='Asia/Shanghai'),
                            stdout=log, stderr=subprocess.STDOUT)
    try:
        if not wait_up():
            chk('服务启动', False, '服务未起来')
            return report()
        chk('服务启动', True, '')

        # ---------- 1. 登录墙 ----------
        for path, name in [('/api/home', '首页'), ('/api/products', '商品列表'),
                           ('/api/products/p6', '商品详情'), ('/api/categories', '分类'),
                           ('/api/bundles', '组合套餐'), ('/api/expiring', '临期特惠')]:
            s, d = call('GET', path)
            chk('未登录拦截' + name, s == 401, '%s %s' % (s, d.get('message', '')))
        s, d = call('GET', '/api/health')
        chk('健康检查仍公开', s == 200, s)
        s, d = call('GET', '/api/public/shop')
        chk('店铺名片公开可读', s == 200 and d.get('shopName') == '华阳自营商城', s)
        chk('店铺名片只给联系方式不含商品', s == 200 and 'products' not in d and 'hot' not in d, list(d)[:6])

        # ---------- 2. 正常客户 ----------
        t = login('13900000001')
        chk('正常客户登录', bool(t), '')
        s, d = call('GET', '/api/products?page=1&size=5', t)
        chk('正常客户可看价格', s == 200 and any_price(d.get('list')), s)
        s, d = call('GET', '/api/home', t)
        chk('正常客户首页有价格', s == 200 and any_price(d.get('hot')), s)
        s, me = call('GET', '/api/auth/me', t)
        chk('正常客户 priceLocked=false', me.get('user', {}).get('priceLocked') is False,
            me.get('user', {}).get('priceLocked'))

        # ---------- 3. 首营待审客户 ----------
        t1 = login('13900000901')
        chk('待审客户登录', bool(t1), '')
        s, me = call('GET', '/api/auth/me', t1)
        u = me.get('user', {})
        chk('待审客户 priceLocked=true', u.get('priceLocked') is True, u.get('priceLocked'))
        chk('待审客户 canOrder=false', u.get('canOrder') is False, u.get('canOrder'))
        s, d = call('GET', '/api/products?page=1&size=5', t1)
        chk('待审客户仍能看到商品', s == 200 and len(d.get('list') or []) > 0, len(d.get('list') or []))
        chk('待审客户能看到商品名', bool((d.get('list') or [{}])[0].get('name')), '')
        chk('待审客户看不到任何价格', s == 200 and not any_price(d.get('list')), '')
        chk('待审客户列表标记 priceLocked', d.get('priceLocked') is True, d.get('priceLocked'))
        s, hd = call('GET', '/api/home', t1)
        chk('待审客户首页无价格', hd.get('priceLocked') is True and not any_price(hd.get('hot')), '')
        pid = (d.get('list') or [{}])[0].get('id')
        s, pd = call('GET', '/api/products/' + str(pid), t1)
        chk('待审客户详情无价格', s == 200 and pd.get('priceLocked') is True and pd['product'].get('price') is None,
            pd.get('product', {}).get('price'))
        chk('待审客户详情规格价清空',
            all(sp.get('price') is None for sp in (pd.get('product', {}).get('specs') or [])), '')
        s, r = call('POST', '/api/orders', t1, {'items': [], 'paymentMethod': 'offline'})
        chk('待审客户下单被拒', s == 403 and '首营' in r.get('message', ''), '%s %s' % (s, r.get('message', '')))

        # ---------- 4. 证照全部过期客户 ----------
        t2 = login('13900000902')
        s, me = call('GET', '/api/auth/me', t2)
        u = me.get('user', {})
        chk('过期客户 qualAllExpired=true', u.get('qualAllExpired') is True, u.get('qualAllExpired'))
        chk('过期客户 priceLocked=true', u.get('priceLocked') is True, '')
        s, d = call('GET', '/api/products?page=1&size=5', t2)
        chk('过期客户看不到价格', not any_price(d.get('list')), '')
        chk('过期客户仍能看到商品', len(d.get('list') or []) > 0, '')
        s, r = call('POST', '/api/orders', t2, {'items': [], 'paymentMethod': 'offline'})
        chk('过期客户下单被拒', s == 403 and '过期' in r.get('message', ''), '%s %s' % (s, r.get('message', '')))

        # ---------- 5. 月结逾期客户 ----------
        t3 = login('13900000903')
        s, me = call('GET', '/api/auth/me', t3)
        u = me.get('user', {})
        od = u.get('creditOverdue') or {}
        chk('逾期客户 me 带逾期信息', od.get('count') == 1 and od.get('amount') == 500,
            '%s / %s' % (od.get('count'), od.get('amount')))
        chk('逾期天数计算', (od.get('maxDays') or 0) >= 1, od.get('maxDays'))
        s, d = call('GET', '/api/products?page=1&size=5', t3)
        chk('逾期客户价格正常显示', any_price(d.get('list')), '')
        s, r = call('POST', '/api/orders', t3, {'items': [], 'paymentMethod': 'offline'})
        chk('逾期客户下单被拒', s == 403 and '逾期' in r.get('message', ''),
            '%s %s' % (s, r.get('message', '')))
        chk('逾期拦截文案给出金额', '500' in r.get('message', ''), r.get('message', ''))

        # ---------- 6. 结清后恢复可下单（用后台月结结算）----------
        ta = login('13800000000', 'admin123')
        chk('管理员登录', bool(ta), '')
        s, r = call('POST', '/api/admin/orders/9911/settle', ta, {})
        if s == 200:
            s, me = call('GET', '/api/auth/me', t3)
            od = (me.get('user') or {}).get('creditOverdue') or {}
            chk('结清后逾期归零', od.get('count') == 0, od.get('count'))
            s, r = call('POST', '/api/orders', t3, {'items': [], 'paymentMethod': 'offline'})
            chk('结清后不再因逾期被拒', not (s == 403 and '逾期' in r.get('message', '')),
                '%s %s' % (s, r.get('message', '')))
        else:
            chk('后台月结结算接口可用', False, '需要手工核对：%s %s' % (s, r.get('message', '')))
        return report()
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=8)
        except Exception:
            proc.kill()
        log.close()
        shutil.rmtree(work, ignore_errors=True)


def report():
    print('\n客户准入门槛：%d 项' % len(R))
    fails = 0
    for name, status, note in R:
        if status != 'PASS':
            fails += 1
        print('%-4s %-28s %s' % (status, name, note))
    print('通过 %d / 失败 %d' % (len(R) - fails, fails))
    return 0 if fails == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
