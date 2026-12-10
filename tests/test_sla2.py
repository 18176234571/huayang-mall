# -*- coding: utf-8 -*-
"""发货超时原因 + 赔付审批流 + 时效通知 自测，端口 18087"""
import json
import urllib.request
import urllib.error
import time

B = 'http://127.0.0.1:18087'
PASS, FAIL = [], []


def req(path, method='GET', body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(B + path, data=data, method=method)
    r.add_header('Content-Type', 'application/json')
    if token:
        r.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(r) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode())
        except Exception:
            return e.code, {}


def ok(name, cond, extra=''):
    (PASS if cond else FAIL).append(name)
    print(('  OK   ' if cond else '  FAIL ') + name + (('  ' + extra) if extra and not cond else ''))


ADMIN = req('/api/auth/login', 'POST', {'phone': '13800000000', 'password': 'admin123'})[1]['token']
C1 = req('/api/auth/login', 'POST', {'phone': '13900000001', 'password': '123456'})[1]['token']

print('— 发货超时原因 —')
st, r = req('/api/admin/orders/15/ship', 'POST', {'company': '自营配送', 'no': ''}, ADMIN)
ok('超时未填原因 → 400 拦住', st == 400 and '原因' in r.get('message', ''), str(r)[:200])

st, r = req('/api/admin/orders/15/ship', 'POST', {'company': '自营配送', 'no': '', 'reason': '批号待检'}, ADMIN)
ok('填了原因可以发货', st == 200, str(r)[:200])
o15 = r.get('order', {})
ok('订单回填 slaShipReason', o15.get('slaShipReason') == '批号待检', str(o15.get('slaShipReason')))
ok('返回体带时效对象', bool(o15.get('sla') and o15['sla'].get('deliverText')), str(o15.get('sla'))[:200])
ok('时间线记录超时原因', any('超时原因：批号待检' in (t.get('text') or '') for t in o15.get('timeline', [])), '')

st, r = req('/api/orders/15', 'GET', None, C1)
ok('客户订单详情能看到原因', r.get('order', {}).get('slaShipReason') == '批号待检', str(r)[:200])

print('— 赔付审批（等自动扫描，最多 75 秒）—')
claim = None
for i in range(25):
    st, r = req('/api/admin/sla/claims?status=pending', 'GET', None, ADMIN)
    if r.get('summary', {}).get('pending', 0) >= 1:
        claim = [c for c in r['list'] if c['orderId'] == 14][0]
        break
    time.sleep(3)
ok('自动生成待审批赔付申请', claim is not None, str(r)[:200])
if claim:
    ok('审批模式不会自动打款（状态 pending）', claim.get('status') == 'pending', str(claim)[:200])
    ok('金额按 3% 计算（200×3%=6）', claim.get('amount') == 6, str(claim.get('amount')))

st, r = req('/api/admin/sla/board?days=30', 'GET', None, ADMIN)
ok('看板带待审批汇总', r.get('claims', {}).get('pending', 0) >= 1, str(r.get('claims')))

before = req('/api/me/wallet', 'GET', None, C1)[1].get('wallet', {}).get('fund', 0)
st, r = req('/api/admin/sla/claims/%s/approve' % claim['id'], 'POST', {}, ADMIN)
ok('批准赔付成功', st == 200 and r.get('claim', {}).get('status') == 'approved', str(r)[:200])
after = req('/api/me/wallet', 'GET', None, C1)[1].get('wallet', {}).get('fund', 0)
ok('批准后货款金到账 6 元', round(after - before, 2) == 6, '%s -> %s' % (before, after))

st, r = req('/api/admin/sla/claims/%s/approve' % claim['id'], 'POST', {}, ADMIN)
ok('同一申请不能重复批准', st == 400, str(r)[:200])

print('— 通知配置 —')
st, r = req('/api/admin/notify/config', 'GET', None, ADMIN)
ok('读取通知配置', st == 200 and 'config' in r, str(r)[:150])
ok('appSecret 打码', '******' in json.dumps(r.get('config', {})) or r['config'].get('wechat', {}).get('appSecret') == '', str(r['config'].get('wechat'))[:120])

st, r = req('/api/admin/notify/config', 'PUT', {'enabled': True, 'wechat': {'appId': 'wxtest', 'appSecret': 'sec'}, 'templates': {'paid': 't1', 'ship': 't2', 'compensate': 't3'}}, ADMIN)
ok('保存通知配置', st == 200, str(r)[:150])
st, r = req('/api/admin/notify/config', 'GET', None, ADMIN)
ok('配置已落库', r['config'].get('templates', {}).get('ship') == 't2', str(r.get('config'))[:150])

st, r = req('/api/admin/notify/test', 'POST', {}, ADMIN)
ok('测试推送：无真实 openid 时跳过微信', st == 200 and (r.get('skipped') or r.get('sent') is False), str(r)[:200])
st, r = req('/api/admin/notify/logs', 'GET', None, ADMIN)
ok('跳过也写日志', st == 200 and len(r.get('list', [])) >= 1, str(r)[:200])

print('— 开关生效 —')
req('/api/admin/notify/config', 'PUT', {'enabled': False}, ADMIN)
st, r = req('/api/admin/notify/test', 'POST', {}, ADMIN)
ok('关掉通知后直接跳过', st == 200 and r.get('skipped') == 'disabled', str(r)[:200])

print('\n通过 %d 项，失败 %d 项' % (len(PASS), len(FAIL)))
if FAIL:
    print('失败：' + ' / '.join(FAIL))