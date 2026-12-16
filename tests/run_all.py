# -*- coding: utf-8 -*-
"""一键回归：为每套测试准备独立临时库，起服务、跑测试、收结果
   用法：python tests/run_all.py
"""
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEED = os.path.join(ROOT, 'data', 'db.json')          # 干净库
DEMO = os.path.join(ROOT, 'tests', 'fixtures', 'demo-db.json')   # 演示库（有客户/订单/商品）

SUITES = [
    ('test_upgrade.py', 18082, DEMO),
    ('test_region.py', 18083, DEMO),
    ('test_channel.py', 18084, DEMO),
    ('test_sla.py', 18085, DEMO),
    ('test_sla2.py', 18087, DEMO),
    ('test_sweep.py', 18088, DEMO),
    ('test_journey.py', 18089, DEMO),
    ('test_dedupe.py', 18119, DEMO),
    ('test_health.py', 18092, DEMO),
    ('test_scenario.py', 18097, DEMO),
    ('test_biz.py', 18098, DEMO),
    ('test_grow.py', 18099, DEMO),
    ('test_expiry_watch.py', 18100, DEMO),
    ('test_shift.py', 18101, DEMO),
    ('test_delivery_smart.py', 18102, DEMO),
    ('test_storage.py', 18115, DEMO),
    ('test_home_pin.py', 18116, DEMO),
    ('test_access_gate.py', 18117, DEMO),
    ('test_monthly_plan.py', 18118, DEMO),
    ('test_plus.py', 18120, DEMO),
    ('test_ops.py', 18121, DEMO),
    ('test_grow2.py', 18122, DEMO),
    ('test_grow3.py', 18123, DEMO),
    ('check_front_boot.py', 0, DEMO),
]

# 这些套件自己建库、自己起服务，run_all 不再预起，只透传端口
SELF_BOOT = {'test_access_gate.py', 'test_monthly_plan.py', 'test_plus.py', 'test_ops.py', 'test_grow2.py', 'test_grow3.py'}


def wait_up(port, timeout=25):
    for _ in range(timeout * 2):
        try:
            urllib.request.urlopen('http://127.0.0.1:%d/api/health' % port, timeout=1)
            return True
        except Exception:
            time.sleep(0.5)
    return False


def main():
    results = []
    for name, port, seed in SUITES:
        # check_ 开头的是纯静态自检，不需要起服务
        if name.startswith('check_'):
            p = subprocess.run([sys.executable, os.path.join(ROOT, 'tests', name)],
                               capture_output=True, text=True, encoding='utf-8', errors='replace')
            tail = [l for l in (p.stdout or '').split('\n') if '通过' in l]
            results.append((name, 'PASS' if p.returncode == 0 else 'FAIL', tail[-1] if tail else ''))
            continue
        if name in SELF_BOOT:
            p = subprocess.run([sys.executable, os.path.join(ROOT, 'tests', name)],
                               env=dict(os.environ, PORT=str(port)),
                               capture_output=True, text=True, encoding='utf-8', errors='replace')
            tail = [l for l in (p.stdout or '').split('\n') if '通过' in l]
            fails = [l.strip() for l in (p.stdout or '').split('\n') if l.strip().startswith('FAIL')]
            results.append((name, 'PASS' if p.returncode == 0 else 'FAIL',
                            (tail[-1] if tail else '') + ('；' + ' / '.join(fails[:3]) if fails else '')))
            continue
        if not os.path.exists(seed):
            results.append((name, 'SKIP', '缺少种子库 %s' % seed))
            continue
        work = tempfile.mkdtemp(prefix='hg-%s-' % name.split('.')[0])
        for f in os.listdir(ROOT):
            if f.startswith('server') and f.endswith('.js'):
                shutil.copy(os.path.join(ROOT, f), work)
        if os.path.isdir(os.path.join(ROOT, 'public')):
            shutil.copytree(os.path.join(ROOT, 'public'), os.path.join(work, 'public'))
        shutil.copy(seed, os.path.join(work, 'db.json'))
        env = dict(os.environ, PORT=str(port), DATA_DIR=work)
        log = open(os.path.join(work, 'server.log'), 'w', encoding='utf-8')
        proc = subprocess.Popen(['node', 'server.js'], cwd=work, env=env,
                                stdout=log, stderr=subprocess.STDOUT)
        try:
            if not wait_up(port):
                results.append((name, 'FAIL', '服务未起来'))
                continue
            p = subprocess.run([sys.executable, os.path.join(ROOT, 'tests', name)],
                               env=dict(os.environ, PORT=str(port)),
                               capture_output=True, text=True, encoding='utf-8', errors='replace')
            tail = [l for l in (p.stdout or '').split('\n') if '通过' in l or '失败' in l]
            fails = [l.strip() for l in (p.stdout or '').split('\n') if l.strip().startswith('FAIL')]
            results.append((name, 'PASS' if p.returncode == 0 else 'FAIL',
                            (tail[-1] if tail else '') + ('；' + ' / '.join(fails[:3]) if fails else '')))
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except Exception:
                proc.kill()
            log.close()
            shutil.rmtree(work, ignore_errors=True)

    print('\n' + '=' * 62)
    print('%-20s %-6s %s' % ('测试套件', '结果', '摘要'))
    print('-' * 62)
    bad = 0
    for name, status, note in results:
        if status != 'PASS':
            bad += 1
        print('%-20s %-6s %s' % (name, status, note.strip()[:80]))
    print('=' * 62)
    print('全绿' if bad == 0 else '%d 套未通过' % bad)
    return 0 if bad == 0 else 1


if __name__ == '__main__':
    sys.exit(main())

