# -*- coding: utf-8 -*-
"""
月度固定用量（补货提醒的兜底口径）
给客户设固定品种的每月用量后，不依赖历史单量也能进补货提醒；
后台/业务员/客户三端同步显示，删除即消失。
用法：python tests/test_monthly_plan.py
"""
import datetime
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
PORT = int(os.environ.get('PORT') or 18118)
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
    work = tempfile.mkdtemp(prefix='hg-plan-')
    for f in os.listdir(ROOT):
        if f.startswith('server') and f.endswith('.js'):
            shutil.copy(os.path.join(ROOT, f), work)
    if os.path.isdir(os.path.join(ROOT, 'public')):
        shutil.copytree(os.path.join(ROOT, 'public'), os.path.join(work, 'public'))
    shutil.copy(DEMO, os.path.join(work, 'db.json'))
    # 清掉可能残留的月度用量，保证可重复跑
    p = os.path.join(work, 'db.json')
    d = json.load(open(p, encoding='utf-8'))
    for u in d['users']:
        u.pop('monthlyPlan', None)
    # 挑一个 u2 从没买过的在售品种，专门验证「没有历史单量也能进补货提醒」
    bought = set()
    for o in d['orders']:
        if o.get('userId') == 'u2' and o.get('status') != 'cancelled':
            for it in o.get('items') or []:
                bought.add((it.get('productId'), it.get('spec')))
    fresh = None
    for prod in d['products']:
        if prod.get('status') != 'on':
            continue
        for sp in prod.get('specs') or []:
            if sp.get('stock', 0) > 0 and (prod['id'], sp['name']) not in bought:
                fresh = (prod['id'], sp['name'], sp.get('price'), prod['name'])
                break
        if fresh:
            break
    json.dump(d, open(p, 'w', encoding='utf-8'), ensure_ascii=False)
    if not fresh:
        chk('准备未买过品种', False, 'demo 库里找不到候选')
        return report()

    log = open(os.path.join(work, 'server.log'), 'w', encoding='utf-8')
    proc = subprocess.Popen(['node', 'server.js'], cwd=work,
                            env=dict(os.environ, PORT=str(PORT), DATA_DIR=work, TZ='Asia/Shanghai'),
                            stdout=log, stderr=subprocess.STDOUT)
    try:
        if not wait_up():
            chk('服务启动', False, '服务未起来')
            return report()
        chk('服务启动', True, '')

        A = login('13800000000', 'admin123')
        C2 = login('13900000001')
        C3 = login('13700000002')
        S = login('13600000004')
        chk('三端登录', all([A, C2, C3, S]), '')

        # ---------- 权限 ----------
        s, _ = call('GET', '/api/admin/customers/u2/monthly-plan')
        chk('未登录读用量被拒', s == 401, s)
        s, _ = call('GET', '/api/admin/customers/u2/monthly-plan', C2)
        chk('客户读后台用量被拒', s in (401, 403), s)
        s, _ = call('POST', '/api/admin/customers/u2/monthly-plan', S, {'productId': 'p1', 'spec': 'x', 'qty': 1})
        chk('业务员不能改用量', s in (401, 403), s)

        # ---------- 设一条月度用量：提醒日就是今天 → 立刻该补货 ----------
        today = datetime.date.today()
        day = min(today.day, 28)
        fpid, fspec = fresh[0], fresh[1]
        s, d1 = call('POST', '/api/admin/customers/u2/monthly-plan', A,
                     {'productId': fpid, 'spec': fspec, 'qty': 20, 'day': day, 'note': '诊所月固定'})
        plan = d1.get('plan') or {}
        chk('新增月度用量', s == 200 and plan.get('qty') == 20, '%s %s' % (s, d1.get('message', '')))
        chk('用量带下次提醒日', bool(plan.get('dueAt')), plan.get('dueAt'))
        chk('提醒日归一到 28 以内', plan.get('day') <= 28, plan.get('day'))

        s, d2 = call('GET', '/api/admin/customers/u2/monthly-plan', A)
        chk('后台读到 1 条用量', s == 200 and len(d2.get('list') or []) == 1, len(d2.get('list') or []))
        row = (d2.get('list') or [{}])[0]
        chk('用量行带商品名与可下单标记', bool(row.get('name')) and 'available' in row, row.get('name'))

        # ---------- 客户侧补货提醒立刻出现（月度来源，且没有历史单量） ----------
        s, rp = call('GET', '/api/me/replenish?horizon=30', C2)
        rows = [x for x in (rp.get('list') or []) if x.get('productId') == fpid and x.get('spec') == fspec]
        chk('客户补货提醒出现该品种', len(rows) == 1, len(rows))
        chk('标记为月度固定来源', rows and rows[0].get('source') == 'monthly', rows and rows[0].get('source'))
        chk('建议数量取月度用量', rows and rows[0].get('qty') == 20, rows and rows[0].get('qty'))
        chk('同品种不重复出现', len(rows) == 1, len(rows))

        # ---------- 后台 & 业务员看板 ----------
        s, ab = call('GET', '/api/admin/replenish?horizon=30', A)
        hit = [x for x in (ab.get('list') or []) if x.get('userId') == 'u2']
        chk('后台看板含该客户', bool(hit), len(ab.get('list') or []))
        chk('后台看板含月度行', hit and any(i.get('source') == 'monthly' for i in hit[0].get('items') or []), '')
        s, sb = call('GET', '/api/sales/replenish?horizon=30', S)
        chk('业务员看板只看自己客户', s == 200 and all(x.get('userId') in ('u2', 'u3') for x in (sb.get('list') or [])),
            [x.get('userId') for x in (sb.get('list') or [])])
        chk('业务员看板含该客户', any(x.get('userId') == 'u2' for x in (sb.get('list') or [])), '')

        # ---------- 历史行与月度行同品种只出现一次 ----------
        spec1 = '0.3g×20粒/盒'
        s, hx = call('POST', '/api/admin/customers/u2/monthly-plan', A,
                     {'productId': 'p1', 'spec': spec1, 'qty': 30, 'day': day})
        s, rph = call('GET', '/api/me/replenish?horizon=30', C2)
        hrows = [x for x in (rph.get('list') or []) if x.get('productId') == 'p1' and x.get('spec') == spec1]
        chk('历史+月度同品种只出现一次', len(hrows) == 1, len(hrows))
        chk('同品种取更早的提醒日', bool(hrows) and hrows[0].get('daysLeft') <= 0, hrows and hrows[0].get('daysLeft'))

        # ---------- 参数校验 ----------
        s, e1 = call('POST', '/api/admin/customers/u2/monthly-plan', A, {'productId': 'nope', 'spec': 'x', 'qty': 1})
        chk('商品不存在被拒', s == 400, '%s %s' % (s, e1.get('message', '')))
        s, e2 = call('POST', '/api/admin/customers/u2/monthly-plan', A, {'productId': 'p1', 'spec': '不存在规格', 'qty': 1})
        chk('规格不存在被拒', s == 400, '%s %s' % (s, e2.get('message', '')))
        s, e3 = call('POST', '/api/admin/customers/u2/monthly-plan', A,
                     {'productId': 'p1', 'spec': spec1, 'qty': 0, 'day': 99})
        chk('用量与日期越界被归一', s == 200 and e3['plan']['qty'] == 1 and e3['plan']['day'] == 28,
            '%s/%s' % (e3.get('plan', {}).get('qty'), e3.get('plan', {}).get('day')))
        s, d3 = call('GET', '/api/admin/customers/u2/monthly-plan', A)
        chk('同品种重复提交是更新不是新增',
            len([x for x in (d3.get('list') or []) if x.get('productId') == 'p1' and x.get('spec') == spec1]) == 1,
            len(d3.get('list') or []))

        # ---------- 按历史自动生成 ----------
        s, im = call('POST', '/api/admin/customers/u2/monthly-plan/import', A)
        chk('按历史自动生成', s == 200 and im.get('added', 0) >= 1, '%s 条' % im.get('added'))
        chk('生成后不覆盖已有品种', len([x for x in (im.get('list') or []) if x.get('productId') == 'p1' and x.get('spec') == spec1]) == 1, '')
        s, im2 = call('POST', '/api/admin/customers/u2/monthly-plan/import', A)
        chk('重复导入不重复生成', im2.get('added') == 0, im2.get('added'))

        # ---------- 不影响其他客户 ----------
        s, rp3 = call('GET', '/api/me/replenish?horizon=30', C3)
        chk('未设用量的客户不受影响',
            not any(x.get('source') == 'monthly' for x in (rp3.get('list') or [])), '')

        # ---------- 删除 ----------
        pid = d1['plan']['id']
        s, dl = call('DELETE', '/api/admin/customers/u2/monthly-plan/' + pid, A)
        chk('删除用量', s == 200 and all(x.get('id') != pid for x in (dl.get('list') or [])), len(dl.get('list') or []))
        s, rp4 = call('GET', '/api/me/replenish?horizon=30', C2)
        chk('删除后客户端不再显示该月度行',
            not any(x.get('source') == 'monthly' and x.get('productId') == fpid and x.get('spec') == fspec
                    for x in (rp4.get('list') or [])), '')
        s, e4 = call('DELETE', '/api/admin/customers/u2/monthly-plan/notexist', A)
        chk('删除不存在的用量报 404', s == 404, s)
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
    print('\n月度固定用量：%d 项' % len(R))
    fails = 0
    for name, status, note in R:
        if status != 'PASS':
            fails += 1
        print('%-4s %-30s %s' % (status, name, note))
    print('通过 %d / 失败 %d' % (len(R) - fails, fails))
    return 0 if fails == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
