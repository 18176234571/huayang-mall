# -*- coding: utf-8 -*-
"""发货超时原因 + 赔付审批 + 通知配置 回归测试
   数据自适应：从「待发货超时清单」里挑真实超时订单验证，不写死订单号
   用法：先以独立库启动服务（PORT=18087），再 python test_sla2.py
   注意：自动赔付扫描在服务启动 60 秒后跑第一次，所以本脚本会最多等 90 秒
"""
import json
import os
import time
import urllib.request
import urllib.error

B = 'http://127.0.0.1:' + os.environ.get('PORT', '18087')
PASS, FAIL = [], []


def req(path, method='GET', body=None, token=None):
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


def ok(name, cond, extra=''):
    (PASS if cond else FAIL).append(name)
    print(('  OK   ' if cond else '  FAIL ') + name + (('  ' + str(extra)[:200]) if extra and not cond else ''))


ADMIN = req('/api/auth/login', 'POST', {'phone': '13800000000', 'password': 'admin123'})[1]['token']
C1 = req('/api/auth/login', 'POST', {'phone': '13900000001', 'password': '123456'})[1]['token']

print('— 发货超时原因 —')
st, pend = req('/api/admin/sla/pending', token=ADMIN)
late = [o for o in pend.get('list', []) if o.get('lateShip')]
if not late:
    print('  SKIP 当前库里没有「已付款且已超承诺发货时间」的订单，跳过发货拦截检查')
    target = None
else:
    target = late[0]['id']
    st, r = req('/api/admin/orders/%d/ship' % target, 'POST', {'company': '自营配送', 'no': ''}, ADMIN)
    ok('超时未填原因 → 400 拦住', st == 400 and '原因' in r.get('message', ''), r)
    st, r = req('/api/admin/orders/%d/ship' % target, 'POST',
                {'company': '自营配送', 'no': 'ZY%d' % target, 'reason': '批号待检'}, ADMIN)
    ok('填了原因可以发货', st == 200, r)
    o = r.get('order', {})
    ok('订单回填 slaShipReason', o.get('slaShipReason') == '批号待检', o.get('slaShipReason'))
    ok('超时标记 slaShipLate=true', o.get('slaShipLate') is True, o.get('slaShipLate'))
    ok('返回体带时效对象', bool(o.get('sla') and o['sla'].get('deliverText')), str(o.get('sla'))[:160])
    ok('时间线记录超时原因', any('超时原因：批号待检' in (t.get('text') or '') for t in o.get('timeline', [])))
    st, r = req('/api/orders/%d' % target, token=C1)
    ok('客户订单详情能看到原因', r.get('order', {}).get('slaShipReason') == '批号待检', str(r)[:160])

print('— 赔付审批（等启动后的自动扫描，最多 90 秒）—')
claim = None
for i in range(30):
    st, r = req('/api/admin/sla/claims?status=pending', token=ADMIN)
    if r.get('list'):
        claim = r['list'][0]
        break
    time.sleep(3)
if not claim:
    print('  SKIP 当前库没有可自动生成的赔付申请（订单付款时间早于赔付生效时间）')
else:
    ok('存在待审批赔付申请', True)
    ok('审批模式不会自动打款（状态 pending）', claim.get('status') == 'pending', claim.get('status'))
    st, r = req('/api/admin/sla/board?days=30', token=ADMIN)
    ok('看板带待审批汇总', r.get('claims', {}).get('pending', 0) >= 1, r.get('claims'))
    uid = claim.get('userId')
    users = req('/api/admin/users', token=ADMIN)[1].get('list', [])
    cu = next((u for u in users if u.get('id') == uid), {})
    ct = req('/api/auth/login', 'POST', {'phone': cu.get('phone', ''), 'password': '123456'})[1].get('token') if cu.get('phone') else None
    before = req('/api/me/wallet', token=ct)[1].get('wallet', {}).get('fund', 0) if ct else 0
    st, r = req('/api/admin/sla/claims/%s/approve' % claim['id'], 'POST', {}, ADMIN)
    ok('批准赔付成功', st == 200 and r.get('claim', {}).get('status') == 'approved', r)
    after = req('/api/me/wallet', token=ct)[1].get('wallet', {}).get('fund', 0) if ct else 0
    ok('批准后货款金到账对应金额', round(after - before, 2) == round(claim.get('amount', 0), 2),
       '%s -> %s（应赔付 %s）' % (before, after, claim.get('amount')))
    st, r = req('/api/admin/sla/claims/%s/approve' % claim['id'], 'POST', {}, ADMIN)
    ok('同一申请不能重复批准', st == 400, r)

print('— 通知配置 —')
st, r = req('/api/admin/notify/config', token=ADMIN)
ok('读取通知配置', st == 200 and 'config' in r, str(r)[:150])
ok('appSecret 打码', '******' in json.dumps(r.get('config', {})) or
   r['config'].get('wechat', {}).get('appSecret') == '', str(r['config'].get('wechat'))[:120])
st, r = req('/api/admin/notify/config', 'PUT', {'enabled': True,
                                                'wechat': {'appId': 'wxtest', 'appSecret': 'sec'},
                                                'templates': {'paid': 't1', 'ship': 't2', 'compensate': 't3'}}, ADMIN)
ok('保存通知配置', st == 200, str(r)[:150])
st, r = req('/api/admin/notify/config', token=ADMIN)
ok('配置已落库', r['config'].get('templates', {}).get('ship') == 't2', str(r.get('config'))[:150])
st, r = req('/api/admin/notify/test', 'POST', {}, ADMIN)
ok('测试推送：无真实 openid 时跳过微信', st == 200 and (r.get('skipped') or r.get('sent') is False), str(r)[:200])
st, r = req('/api/admin/notify/logs', token=ADMIN)
ok('跳过也写日志', st == 200 and len(r.get('list', [])) >= 1, str(r)[:200])

print('— 通知开关 —')
req('/api/admin/notify/config', 'PUT', {'enabled': False}, ADMIN)
st, r = req('/api/admin/notify/test', 'POST', {}, ADMIN)
ok('关掉通知后直接跳过', st == 200 and r.get('skipped') == 'disabled', str(r)[:200])
req('/api/admin/notify/config', 'PUT', {'enabled': True}, ADMIN)

print('\n通过 %d 项，失败 %d 项' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败：' + ' / '.join(FAIL))
    raise SystemExit(1)