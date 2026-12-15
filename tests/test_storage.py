# -*- coding: utf-8 -*-
"""
存储可靠性：主库损坏不清空、.bak 与快照逐级恢复、写盘失败兜底、健康与监控暴露存储指标。
自起 5 个场景的服务，互不干扰。
用法：python tests/test_storage.py
"""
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
R = []
BASE = ''


def chk(name, cond, note=''):
    R.append((name, 'PASS' if cond else 'FAIL', str(note)[:90]))


def call(method, path, token='', body=None, base=None):
    b = base or BASE
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(b + path, data=data, method=method)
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


def wait_up(port, timeout=30):
    for _ in range(timeout * 2):
        try:
            urllib.request.urlopen('http://127.0.0.1:%d/api/health' % port, timeout=1)
            return True
        except Exception:
            time.sleep(0.5)
    return False


def boot(work, data_dir, port):
    """起一个服务，返回 (proc, log_path)"""
    env = dict(os.environ, PORT=str(port), DATA_DIR=data_dir, TZ='Asia/Shanghai')
    log = os.path.join(data_dir, 'server.log')
    f = open(log, 'w', encoding='utf-8')
    proc = subprocess.Popen(['node', 'server.js'], cwd=work, env=env, stdout=f, stderr=subprocess.STDOUT)
    proc._log = f
    return proc, log, wait_up(port)


def stop(proc):
    try:
        proc.terminate()
        proc.wait(timeout=8)
    except Exception:
        proc.kill()
    try:
        proc._log.close()
    except Exception:
        pass


def snapshot_files(d):
    p = os.path.join(d, 'snapshots')
    return sorted(os.listdir(p)) if os.path.isdir(p) else []


def main():
    global BASE
    if not os.path.exists(DEMO):
        print('缺少演示库 tests/fixtures/demo-db.json')
        return 1
    demo = json.load(open(DEMO, encoding='utf-8'))
    n_orders = len(demo.get('orders') or [])
    chk('演示库可用（含订单可区分种子）', n_orders > 0, '订单 %d 单' % n_orders)

    work = tempfile.mkdtemp(prefix='hg-storage-')
    for f in os.listdir(ROOT):
        if f.startswith('server') and f.endswith('.js'):
            shutil.copy(os.path.join(ROOT, f), work)
    if os.path.isdir(os.path.join(ROOT, 'public')):
        shutil.copytree(os.path.join(ROOT, 'public'), os.path.join(work, 'public'))

    # ---------- 场景 1：正常启动 ----------
    d1 = os.path.join(work, 'd1'); os.makedirs(d1)
    shutil.copy(DEMO, os.path.join(d1, 'db.json'))
    p1, log1, up1 = boot(work, d1, 18110)
    chk('S1 正常启动', up1)
    if up1:
        BASE = 'http://127.0.0.1:18110'
        s, h = call('GET', '/api/health')
        st = h.get('storage') or {}
        chk('S1 健康接口暴露写盘统计', 'saveCount' in st and 'saveFails' in st, json.dumps(st)[:70])
        chk('S1 启动无告警', not (h.get('bootWarnings') or []), h.get('bootWarnings'))
        chk('S1 磁盘余量可读', isinstance(st.get('freeMB'), int) and st.get('freeMB', 0) > 0, st.get('freeMB'))
        chk('S1 启动即生成当天快照', len(snapshot_files(d1)) >= 1, snapshot_files(d1))
        s, lg = call('POST', '/api/auth/login', body={'phone': '13800000000', 'password': 'admin123'})
        T = lg.get('token', '')
        s, m = call('GET', '/api/admin/monitor', T)
        chk('S1 监控含存储健康', (m.get('storage') or {}).get('orders') == n_orders,
            (m.get('storage') or {}).get('orders'))
        mst = m.get('storage') or {}
        chk('S1 监控暴露磁盘与快照', (mst.get('disk') or {}).get('freeMB', 0) > 0 and mst.get('snapshots', 0) >= 1,
            '磁盘 %s / 快照 %s' % ((mst.get('disk') or {}).get('freeMB'), mst.get('snapshots')))
        chk('S1 监控统计图片占用', isinstance((mst.get('uploads') or {}).get('bytes'), int),
            mst.get('uploads'))
        chk('S1 未导出过备份时无记录', not (m.get('backup') or {}).get('lastAt'), m.get('backup'))
        rq = urllib.request.Request(BASE + '/api/admin/backup')
        rq.add_header('Authorization', 'Bearer ' + T)
        with urllib.request.urlopen(rq, timeout=30) as r:
            raw = r.read()
        chk('S1 备份导出可用', raw[:1] == b'{' and len(raw) > 1000, '%d 字节' % len(raw))
        time.sleep(0.4)
        s, m2 = call('GET', '/api/admin/monitor', T)
        chk('S1 导出动作被记账', bool((m2.get('backup') or {}).get('lastAt')),
            (m2.get('backup') or {}).get('lastAt'))
    stop(p1)

    # ---------- 场景 2：主库损坏 + 有 .bak ----------
    d2 = os.path.join(work, 'd2'); os.makedirs(d2)
    with open(os.path.join(d2, 'db.json'), 'w', encoding='utf-8') as f:
        f.write('{"users":[{"id":"x"')            # 截断的坏 JSON
    shutil.copy(DEMO, os.path.join(d2, 'db.json.bak'))
    p2, log2, up2 = boot(work, d2, 18111)
    chk('S2 主库损坏仍能启动', up2)
    if up2:
        BASE = 'http://127.0.0.1:18111'
        s, h = call('GET', '/api/health')
        warn = ' '.join(h.get('bootWarnings') or [])
        chk('S2 告警说明已从 .bak 恢复', 'bak' in warn.lower(), warn)
        s, lg = call('POST', '/api/auth/login', body={'phone': '13800000000', 'password': 'admin123'})
        T = lg.get('token', '')
        s, m = call('GET', '/api/admin/monitor', T)
        chk('S2 恢复的是真实数据而非空种子', (m.get('storage') or {}).get('orders') == n_orders,
            '订单 %s' % (m.get('storage') or {}).get('orders'))
        corrupt = [f for f in os.listdir(d2) if '.corrupt-' in f]
        chk('S2 坏文件留证未丢弃', len(corrupt) == 1, corrupt)
    stop(p2)

    # ---------- 场景 3：主库损坏 + 无 .bak + 有快照 ----------
    d3 = os.path.join(work, 'd3'); os.makedirs(d3)
    os.makedirs(os.path.join(d3, 'snapshots'))
    with open(os.path.join(d3, 'db.json'), 'w', encoding='utf-8') as f:
        f.write('not a json at all')
    shutil.copy(DEMO, os.path.join(d3, 'snapshots', 'db-2026-12-14.json'))
    p3, log3, up3 = boot(work, d3, 18112)
    chk('S3 仅靠快照仍能启动', up3)
    if up3:
        BASE = 'http://127.0.0.1:18112'
        s, h = call('GET', '/api/health')
        warn = ' '.join(h.get('bootWarnings') or [])
        chk('S3 告警说明来自快照', '快照' in warn, warn)
        s, lg = call('POST', '/api/auth/login', body={'phone': '13800000000', 'password': 'admin123'})
        T = lg.get('token', '')
        s, m = call('GET', '/api/admin/monitor', T)
        chk('S3 快照数据完整可用', (m.get('storage') or {}).get('orders') == n_orders,
            '订单 %s' % (m.get('storage') or {}).get('orders'))
    stop(p3)

    # ---------- 场景 4：什么都没有 ----------
    d4 = os.path.join(work, 'd4'); os.makedirs(d4)
    p4, log4, up4 = boot(work, d4, 18113)
    chk('S4 空目录给出种子启动', up4)
    if up4:
        BASE = 'http://127.0.0.1:18113'
        s, h = call('GET', '/api/health')
        warn = ' '.join(h.get('bootWarnings') or [])
        chk('S4 明确告警用的是种子', '种子' in warn, warn)
    stop(p4)

    # ---------- 场景 5：写盘失败要有兜底 ----------
    d5 = os.path.join(work, 'd5'); os.makedirs(d5)
    shutil.copy(DEMO, os.path.join(d5, 'db.json'))
    p5, log5, up5 = boot(work, d5, 18114)
    chk('S5 正常启动', up5)
    if up5:
        BASE = 'http://127.0.0.1:18114'
        s, lg = call('POST', '/api/auth/login', body={'phone': '13800000000', 'password': 'admin123'})
        T = lg.get('token', '')
        # 用同名目录占位主库，让 rename 必定失败
        dbp = os.path.join(d5, 'db.json')
        os.remove(dbp); os.makedirs(dbp)
        s, r = call('PUT', '/api/admin/settings', T, {'servicePhone': '0759-3126078'})
        time.sleep(0.6)
        s, h = call('GET', '/api/health')
        st = h.get('storage') or {}
        chk('S5 写盘失败被计数', st.get('saveFails', 0) >= 1, '失败 %s 次' % st.get('saveFails'))
        chk('S5 连续失败可见', st.get('saveStreak', 0) >= 1, st.get('saveStreak'))
        chk('S5 兜底文件已落盘', os.path.isfile(os.path.join(d5, 'db.failsafe.json')),
            os.listdir(d5)[:6])
    stop(p5)

    print('\n存储可靠性：%d 项' % len(R))
    fails = 0
    for name, status, note in R:
        if status != 'PASS':
            fails += 1
        print('%-4s %-38s %s' % (status, name, note))
    print('通过 %d / 失败 %d' % (len(R) - fails, fails))
    shutil.rmtree(work, ignore_errors=True)
    return 0 if fails == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
