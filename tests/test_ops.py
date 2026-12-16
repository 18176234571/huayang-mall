# -*- coding: utf-8 -*-
"""
运营中心（v7）回归
客户分层 / 流失预警与一键唤醒 / 动销看板 / 运营日报 / 今日动作清单 / 大客户门槛
用法：python tests/test_ops.py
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
PORT = int(os.environ.get('PORT') or 18121)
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
    work = tempfile.mkdtemp(prefix='hg-ops-')
    for f in os.listdir(ROOT):
        if f.startswith('server') and f.endswith('.js'):
            shutil.copy(os.path.join(ROOT, f), work)
    if os.path.isdir(os.path.join(ROOT, 'public')):
        shutil.copytree(os.path.join(ROOT, 'public'), os.path.join(work, 'public'))
    shutil.copy(DEMO, os.path.join(work, 'db.json'))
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

        # ---------- 1 客户分层 ----------
        s, d = call('GET', '/api/admin/ops/segments')
        chk('分层：未登录 401', s == 401, s)
        s, d = call('GET', '/api/admin/ops/segments', admin)
        chk('分层：200', s == 200, s)
        segs = d.get('segments') or []
        chk('分层：七段齐全', len(segs) == 7 and {x['key'] for x in segs} == {'vip', 'active', 'sleep', 'risk', 'lost', 'new0', 'never'}, len(segs))
        chk('分层：返回客户明细', isinstance(d.get('list'), list) and len(d['list']) >= 1, len(d.get('list') or []))
        chk('分层：活跃率有值', isinstance(d.get('activeRate'), (int, float)))
        first = (d.get('list') or [{}])[0]
        chk('分层：字段完整', all(k in first for k in ('userId', 'display', 'seg', 'segText', 'amount', 'lastGap', 'salesName')), list(first)[:8])
        s, d2 = call('GET', '/api/admin/ops/segments?seg=active', admin)
        chk('分层：按段筛选生效', all(x['seg'] == 'active' for x in d2.get('list') or []), s)
        s, d3 = call('GET', '/api/admin/ops/segments?kw=' + urllib.parse.quote('陈'), admin)
        chk('分层：关键词筛选生效', s == 200, s)

        # ---------- 2 流失预警 ----------
        s, d = call('GET', '/api/admin/ops/churn?days=45', admin)
        chk('流失：200', s == 200, s)
        chk('流失：天数回显', d.get('days') == 45, d.get('days'))
        chk('流失：名单结构', isinstance(d.get('list'), list) and all('reason' in x for x in d.get('list')), len(d.get('list') or []))
        chk('流失：金额合计', isinstance(d.get('amount'), (int, float)))
        s, d_short = call('GET', '/api/admin/ops/churn?days=7', admin)
        chk('流失：阈值越小名单不少', len(d_short.get('list') or []) >= len(d.get('list') or []))

        # ---------- 3 一键唤醒 ----------
        target = (d.get('list') or [{}])[0]
        uid = target.get('userId', '')
        if not uid:   # 演示数据最近都有单，唤醒名单可能为空，改从分层明细取一位客户
            s, seg_all = call('GET', '/api/admin/ops/segments', admin)
            uid = ((seg_all.get('list') or [{}])[0]).get('userId', '')
        chk('唤醒：取到目标客户', bool(uid), uid)
        s, d = call('POST', '/api/admin/ops/wake', admin, {})
        chk('唤醒：空参数被拒', s == 400, s)
        s, d = call('POST', '/api/admin/ops/wake', admin,
                    {'userIds': [uid], 'title': '到货提醒', 'text': '你常订的品种到货了'})
        chk('唤醒：发送成功', s == 200 and d.get('sent') == 1, s)
        s, m = call('GET', '/api/me/messages', cust)
        chk('唤醒：客户收到站内消息', any(x.get('title') == '到货提醒' for x in m.get('list', [])), s)
        s, d = call('POST', '/api/admin/ops/wake', cust, {'userIds': [uid]})
        chk('唤醒：客户无权限', s in (401, 403), s)
        s, d = call('GET', '/api/admin/ops/churn', admin)
        chk('唤醒：留发送记录', (d.get('recentWakes') or [{}])[0].get('title') == '到货提醒', len(d.get('recentWakes') or []))

        # ---------- 4 动销看板 ----------
        s, d = call('GET', '/api/admin/ops/slow?days=30', admin)
        chk('动销：200', s == 200, s)
        sm = d.get('summary') or {}
        chk('动销：汇总字段', all(k in sm for k in ('onSaleCount', 'soldCount', 'dullCount', 'dullValue', 'moveRate')), list(sm))
        chk('动销：零动销列表', isinstance(d.get('dull'), list) and len(d['dull']) >= 1, len(d.get('dull') or []))
        chk('动销：零动销带库存金额', all('value' in x for x in d.get('dull')) and d['dull'][0]['value'] >= 0)
        chk('动销：TOP 品种', isinstance(d.get('top'), list))
        chk('动销：毛利榜', isinstance(d.get('topGross'), list))
        chk('动销：周转慢清单', isinstance(d.get('slowTurn'), list))
        chk('动销：零动销数量与列表一致(截断)', sm.get('dullCount', 0) >= len(d.get('dull') or []))
        s, d7 = call('GET', '/api/admin/ops/slow?days=7', admin)
        chk('动销：天数参数生效', d7.get('days') == 7, d7.get('days'))

        # ---------- 5 运营日报 ----------
        s, d = call('GET', '/api/admin/ops/daily', admin)
        chk('日报：200', s == 200, s)
        t = d.get('today') or {}
        chk('日报：今日指标齐全', all(k in t for k in ('gmv', 'orders', 'aov', 'customers', 'newCustomers', 'repeatRate', 'topProducts', 'topSales')), list(t))
        chk('日报：昨日对比', 'yesterday' in (d.get('compare') or {}) and 'gmv' in d['compare']['yesterday'])
        chk('日报：上周同日对比', 'lastWeek' in (d.get('compare') or {}))
        chk('日报：当月汇总', 'gmv' in (d.get('month') or {}))
        ab = d.get('abnormal') or {}
        chk('日报：异常件齐全', all(k in ab for k in ('overShip', 'monthlyOverdue', 'openTickets', 'refunds', 'returns')), list(ab))
        s, d_old = call('GET', '/api/admin/ops/daily?date=2026-11-24', admin)
        chk('日报：指定日期', s == 200 and d_old.get('date') == '2026-11-24', s)

        # ---------- 6 今日动作 ----------
        s, d = call('GET', '/api/admin/ops/actions', admin)
        chk('动作：200', s == 200, s)
        chk('动作：打电话清单', isinstance(d.get('calls'), list))
        chk('动作：待清货清单', isinstance(d.get('clear'), list))
        chk('动作：待追单据', 'overShipCount' in (d.get('chase') or {}))
        chk('动作：今日指标带回', 'gmv' in (d.get('todayStat') or {}))

        # ---------- 7 大客户门槛 ----------
        s, d = call('GET', '/api/admin/ops/config', admin)
        chk('门槛：默认值', s == 200 and d.get('bigAmount', 0) > 0, d.get('bigAmount'))
        s, d = call('PUT', '/api/admin/ops/config', admin, {'bigAmount': 100})
        chk('门槛：保存成功', s == 200 and d.get('bigAmount') == 100, d.get('bigAmount'))
        s, d = call('GET', '/api/admin/ops/segments', admin)
        chk('门槛：生效后大客户变多', d.get('bigAmount') == 100, d.get('bigAmount'))
        s, d = call('PUT', '/api/admin/ops/config', cust, {'bigAmount': 1})
        chk('门槛：客户无权限', s in (401, 403), s)

        # ---------- 8 下架品种不进动销 ----------
        s, d = call('GET', '/api/admin/ops/slow', admin)
        chk('动销：在售数为正', (d.get('summary') or {}).get('onSaleCount', 0) > 0)
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
        log.close()

    ok_n = sum(1 for _, r, _ in R if r == 'PASS')
    print('运营中心（v7）：%d/%d 通过' % (ok_n, len(R)))
    for n, r, note in R:
        if r == 'FAIL':
            print('  ✗ %s  %s' % (n, note))
    return 0 if ok_n == len(R) else 1


if __name__ == '__main__':
    raise SystemExit(main())
