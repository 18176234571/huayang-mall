# -*- coding: utf-8 -*-
"""
增长四件套（v8）回归
常一起买 / 注册未下单唤醒 / 客户侧老带新 / 求购登记
用法：python tests/test_grow2.py
"""
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO = os.path.join(ROOT, 'tests', 'fixtures', 'demo-db.json')
PORT = int(os.environ.get('PORT') or 18122)
BASE = 'http://127.0.0.1:%d' % PORT
R = []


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


def main():
    work = tempfile.mkdtemp(prefix='hg-g8-')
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

        # ---------- 1 常一起买 ----------
        oid = ''
        for o in seed.get('orders', []):
            if o.get('status') in ('paid', 'shipped', 'completed') and len(o.get('items') or []) >= 2:
                oid = o['items'][0]['productId']
                break
        chk('取到有同单共现的商品', bool(oid), oid)
        s, d = call('GET', '/api/products/%s/fbt' % oid, cust)
        chk('常一起买：200', s == 200, s)
        chk('常一起买：有推荐', len(d.get('list') or []) >= 1, len(d.get('list') or []))
        chk('常一起买：带来源标记', d.get('source') in ('basket', 'mixed', 'hot'), d.get('source'))
        chk('常一起买：同单次数', all('together' in x for x in d.get('list') or []))
        chk('常一起买：客户可看价', d.get('priceVisible') is True)
        s, d2 = call('GET', '/api/products/%s/fbt' % oid)
        chk('常一起买：未登录不给价', s == 200 and d2.get('priceVisible') is False and all(x['price'] is None for x in d2.get('list') or []), s)
        s, d3 = call('GET', '/api/products/not-exist/fbt', cust)
        chk('常一起买：商品不存在 404', s == 404, s)

        # ---------- 2 注册未下单唤醒 ----------
        phone_new = '18900001111'
        s, d = call('POST', '/api/auth/register', body={'phone': phone_new, 'password': '123456', 'name': '新客测试'})
        chk('新客注册成功', s == 200, s)
        newbie = login(phone_new)
        s, d = call('GET', '/api/admin/ops/newbie', admin)
        chk('唤醒：名单可读', s == 200 and isinstance(d.get('pending'), list), s)
        chk('唤醒：新客在待唤醒名单', any(x['phone'] == phone_new for x in d.get('pending') or []))
        s, d = call('POST', '/api/admin/ops/newbie/run', cust, {})
        chk('唤醒：客户无权限', s in (401, 403), s)
        s, d = call('POST', '/api/admin/ops/newbie/run', admin, {})
        chk('唤醒：执行成功', s == 200 and d.get('sent', 0) >= 1, s)
        s, d = call('GET', '/api/admin/ops/newbie', admin)
        chk('唤醒：不重复打扰', not any(x['phone'] == phone_new for x in d.get('pending') or []))
        chk('唤醒：已发记录留痕', any(x['phone'] == phone_new for x in d.get('sent') or []))
        s, m = call('GET', '/api/me/messages', newbie)
        chk('唤醒：新客收到消息', any('首单' in (x.get('title') or '') for x in m.get('list', [])), s)
        s, d = call('PUT', '/api/admin/ops/newbie/config', admin, {'days': 7})
        chk('唤醒：天数可配置', s == 200 and d.get('days') == 7, d.get('days'))
        s, d = call('PUT', '/api/admin/ops/newbie/config', admin, {'days': 3})
        chk('唤醒：改回 3 天', s == 200 and d.get('days') == 3)

        # ---------- 3 客户侧老带新 ----------
        s, d = call('GET', '/api/me/invite', cust)
        chk('推荐码：生成成功', s == 200 and str(d.get('code', '')).startswith('HY'), d.get('code'))
        code = d.get('code')
        chk('推荐码：奖励说明', (d.get('reward') or {}).get('inviter', 0) > 0)
        s, before = call('GET', '/api/auth/me', cust)
        pts_before = before.get('user', {}).get('points', 0)
        s, d = call('POST', '/api/auth/register', body={'phone': '18900002222', 'password': '123456', 'name': '被推荐人', 'referralCode': code})
        chk('推荐码：被推荐人注册成功', s == 200, s)
        s, after = call('GET', '/api/auth/me', cust)
        chk('推荐码：邀请人得积分', after.get('user', {}).get('points', 0) > pts_before, '%s -> %s' % (pts_before, after.get('user', {}).get('points')))
        s, inv = call('GET', '/api/me/invite', cust)
        chk('推荐码：邀请记录 +1', inv.get('invitedCount', 0) >= 1, inv.get('invitedCount'))
        chk('推荐码：记录脱敏手机号', '****' in ((inv.get('list') or [{}])[0].get('phone') or ''))
        s, d = call('POST', '/api/auth/register', body={'phone': '18900003333', 'password': '123456', 'referralCode': 'HY000000'})
        chk('推荐码：无效码拒绝', s == 400, s)
        s, d = call('GET', '/api/admin/referrals', admin)
        chk('推荐码：后台可查', s == 200 and d.get('total', 0) >= 1, d.get('total'))
        chk('推荐码：后台发积分合计', d.get('pointsIssued', 0) >= 2000, d.get('pointsIssued'))
        s, d = call('GET', '/api/admin/referrals', cust)
        chk('推荐码：客户查不到后台', s in (401, 403), s)

        # ---------- 4 求购登记 ----------
        s, d = call('POST', '/api/me/demands', body={'name': '未登录测试'})
        chk('求购：未登录 401', s == 401, s)
        s, d = call('POST', '/api/me/demands', cust, {'productName': '人血白蛋白 10g', 'spec': '10g*50ml', 'manufacturer': '某某生物', 'qty': '5 瓶', 'note': '要近期效期'})
        chk('求购：提交成功', s == 200, s)
        no = (d.get('demand') or {}).get('no', '')
        chk('求购：单号规则', no.startswith('QG') and len(no) >= 12, no)
        did = (d.get('demand') or {}).get('id', '')
        s, d = call('POST', '/api/me/demands', cust, {'productName': 'x'})
        chk('求购：名称太短被拒', s == 400, s)
        s, d = call('GET', '/api/me/demands', cust)
        chk('求购：我的列表可见', any(x['id'] == did for x in d.get('list') or []))
        chk('求购：状态文案', (d.get('list') or [{}])[0].get('statusText') == '待找货')
        s, d = call('GET', '/api/admin/demands', admin)
        chk('求购：后台列表', s == 200 and d.get('stats', {}).get('open', 0) >= 1, s)
        s, d = call('GET', '/api/admin/demands?status=found', admin)
        chk('求购：按状态筛选', s == 200 and all(x['status'] == 'found' for x in d.get('list') or []))
        s, d = call('POST', '/api/admin/demands/%s/reply' % did, cust, {'status': 'found'})
        chk('求购：客户无处理权', s in (401, 403), s)
        s, d = call('POST', '/api/admin/demands/%s/reply' % did, admin, {'status': 'found', 'reply': '已到货，可下单'})
        chk('求购：后台回填成功', s == 200 and d.get('statusText') == '已到货', d.get('statusText'))
        s, m = call('GET', '/api/me/messages', cust)
        chk('求购：客户收到到货通知', any('已到货' in (x.get('title') or '') for x in m.get('list', [])), s)
        s, d = call('POST', '/api/admin/demands/not-exist/reply', admin, {'status': 'found'})
        chk('求购：不存在 404', s == 404, s)
        s, d = call('GET', '/api/me/demands', cust)
        chk('求购：客户侧状态同步', (d.get('list') or [{}])[0].get('statusText') == '已到货')
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
        log.close()

    ok_n = sum(1 for _, r, _ in R if r == 'PASS')
    print('增长四件套（v8）：%d/%d 通过' % (ok_n, len(R)))
    for n, r, note in R:
        if r == 'FAIL':
            print('  ✗ %s  %s' % (n, note))
    return 0 if ok_n == len(R) else 1


if __name__ == '__main__':
    raise SystemExit(main())
