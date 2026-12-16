# -*- coding: utf-8 -*-
"""
体验增强（v6）回归
商品证件 / 客服工单 / 司机实时位置 / 找药增强 / 阶梯量价 / 库存可视化 / 群发消息
用法：python tests/test_plus.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO = os.path.join(ROOT, 'tests', 'fixtures', 'demo-db.json')
PORT = int(os.environ.get('PORT') or 18120)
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
    work = tempfile.mkdtemp(prefix='hg-plus-')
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
        driver = login('13900000005')
        chk('管理员登录', bool(admin))
        chk('客户登录', bool(cust))
        chk('司机登录', bool(driver))

        # 取一个可下单商品
        s, d = call('GET', '/api/products?pageSize=200', cust)
        prods = [p for p in d.get('list', []) if p.get('specs')]
        prod = None
        for p in prods:
            for sp in p['specs']:
                if float(sp.get('price') or 0) > 0 and float(sp.get('stock') or 0) >= 20:
                    prod = (p, sp)
                    break
            if prod:
                break
        chk('取到可售商品', bool(prod))
        pid, sname = (prod[0]['id'], prod[1]['name']) if prod else ('', '')

        # ---------- 1 品种资质档案（已有功能，本轮补登录墙） ----------
        s, d = call('GET', '/api/products/%s/docs' % pid)
        chk('证件：未登录 401', s == 401, s)
        s, d = call('GET', '/api/products/%s/docs' % pid, cust)
        chk('证件：客户可见', s == 200 and isinstance(d.get('list'), list), s)
        s, d = call('POST', '/api/admin/products/%s/docs' % pid, admin,
                    {'type': '检验报告', 'name': '2026年检验报告', 'url': '/uploads/report.pdf', 'expireDate': '2027-12-31'})
        doc_id = (d.get('doc') or {}).get('id', '')
        chk('证件：后台新增成功', s == 200 and bool(doc_id), s)
        s, d = call('GET', '/api/products/%s/docs' % pid, cust)
        chk('证件：新增后客户可见', any(x['id'] == doc_id for x in d.get('list', [])), s)
        s, d = call('POST', '/api/admin/products/%s/docs' % pid, cust,
                    {'type': '检验报告', 'name': 'x', 'url': '/uploads/x.pdf'})
        chk('证件：客户无维护权', s in (401, 403), s)
        s, d = call('DELETE', '/api/admin/product-docs/%s' % doc_id, admin)
        chk('证件：删除成功', s == 200, s)
        s, d = call('GET', '/api/products/%s/docs' % pid, cust)
        chk('证件：删除后不可见', all(x['id'] != doc_id for x in d.get('list', [])))

        # ---------- 2 客服工单 ----------
        s, d = call('POST', '/api/me/tickets', cust, {'type': '咨询', 'title': '问批号', 'content': '短'})
        chk('工单：内容过短被拒', s == 400, d.get('message'))
        s, d = call('POST', '/api/me/tickets', cust,
                    {'type': '售后', 'title': '外包装破损', 'content': '收到的两盒外包装压扁了，申请换货'})
        tk = (d.get('ticket') or {}).get('id', '')
        tno = (d.get('ticket') or {}).get('no', '')
        chk('工单：提交成功', s == 200 and bool(tk) and tno.startswith('TK'), tno)
        s, d = call('GET', '/api/me/tickets', cust)
        chk('工单：客户列表可见', s == 200 and any(x['id'] == tk for x in d.get('list', [])), s)
        s, d = call('GET', '/api/admin/tickets/count', admin)
        chk('工单：后台待处理计数', s == 200 and d.get('open', 0) >= 1, s)
        s, d = call('GET', '/api/admin/tickets?status=open', admin)
        chk('工单：后台列表可见', s == 200 and any(x['id'] == tk for x in d.get('list', [])), s)
        s, d = call('POST', '/api/admin/tickets/%s/reply' % tk, admin, {'content': '已安排补发，请拍照留证'})
        chk('工单：后台回复', s == 200 and d.get('ticket', {}).get('status') == 'replied', s)
        s, d = call('GET', '/api/me/tickets/%s' % tk, cust)
        chk('工单：客户看到回复', s == 200 and len(d.get('ticket', {}).get('messages', [])) == 2, s)
        s, d = call('GET', '/api/me/messages', cust)
        chk('工单：客户收到站内消息', s == 200 and any('客服回复' in (m.get('title') or '') for m in d.get('list', [])), s)
        s, d = call('POST', '/api/me/tickets/%s/reply' % tk, cust, {'content': '好的，照片已上传'})
        chk('工单：客户追问后转待处理', s == 200 and d.get('ticket', {}).get('status') == 'open', s)
        s, d = call('POST', '/api/admin/tickets/%s/close' % tk, admin, {'content': '已补发并签收'})
        chk('工单：关闭', s == 200 and d.get('ticket', {}).get('status') == 'closed', s)
        s, d = call('POST', '/api/me/tickets/%s/reply' % tk, cust, {'content': '再问一句'})
        chk('工单：关闭后不能再追加', s == 400, d.get('message'))

        # ---------- 3 司机实时位置 ----------
        s, d = call('POST', '/api/driver/location', cust, {'lat': 21.27, 'lng': 110.35})
        chk('位置：客户无上报权', s in (401, 403), s)
        s, d = call('POST', '/api/driver/location', driver, {'lat': 999, 'lng': 110.35})
        chk('位置：非法坐标被拒', s == 400, d.get('message'))
        s, d = call('POST', '/api/driver/location', driver, {'lat': 21.2705, 'lng': 110.3592, 'speed': 32})
        chk('位置：上报成功', s == 200 and d.get('loc', {}).get('lat') == 21.2705, s)
        s, d = call('GET', '/api/admin/drivers/locations', admin)
        locs = d.get('list', [])
        chk('位置：后台能看到司机', s == 200 and any(x.get('loc') for x in locs), s)
        s, d = call('GET', '/api/admin/drivers/locations', cust)
        chk('位置：客户看不了司机总览', s in (401, 403), s)
        # ---------- 4 找药增强 ----------
        s, d = call('GET', '/api/search/suggest?q=%E9%98%BF' )
        chk('找药：未登录 401', s == 401, s)
        kw = (prod[0]['name'][:2] if prod else '片')
        s, d = call('GET', '/api/search/suggest?q=' + urllib.parse.quote(kw), cust)
        chk('找药：按名称能搜到', s == 200 and d.get('total', 0) >= 1, (s, d.get('total')))
        s, d = call('PUT', '/api/admin/products/%s/meta' % pid, admin, {'alias': '测试别名药', 'barcode': '6900000000012'})
        chk('找药：后台维护别名条码', s == 200, s)
        s, d = call('GET', '/api/search/suggest?q=' + urllib.parse.quote('测试别名药'), cust)
        chk('找药：别名能搜到', s == 200 and d.get('total', 0) >= 1, d.get('total'))
        s, d = call('GET', '/api/search/suggest?q=6900000000012', cust)
        chk('找药：条码能搜到', s == 200 and d.get('total', 0) >= 1, d.get('total'))
        s, d = call('GET', '/api/products/%s/alternatives' % pid, cust)
        chk('找药：替代品推荐返回列表', s == 200 and isinstance(d.get('list'), list), s)

        # ---------- 5 阶梯量价 ----------
        base_price = float(prod[1]['price']) if prod else 10
        s, d = call('PUT', '/api/admin/products/%s/tiers' % pid, admin,
                    {'spec': sname, 'tiers': [{'qty': 10, 'price': base_price * 2}]})
        chk('阶梯价：高于售价被拒', s == 400, d.get('message'))
        tier_price = round(base_price * 0.5, 2)
        s, d = call('PUT', '/api/admin/products/%s/tiers' % pid, admin,
                    {'spec': sname, 'tiers': [{'qty': 20, 'price': round(base_price * 0.8, 2)},
                                              {'qty': 10, 'price': tier_price}]})
        chk('阶梯价：保存成功', s == 200 and len(d.get('tiers', [])) == 2, s)
        s, d = call('GET', '/api/admin/products/%s/tiers' % pid, admin)
        chk('阶梯价：读回有序', s == 200 and d['specs'][0]['tiers'][0]['qty'] == 10, s)
        if not call('GET', '/api/addresses', cust)[1].get('list'):
            call('POST', '/api/addresses', cust, {'name': '陈先生', 'phone': '13900000001',
                                                 'region': '广东省湛江市赤坎区', 'detail': '测试路 1 号'})
        s, d = call('POST', '/api/orders', cust, {'items': [{'productId': pid, 'spec': sname, 'qty': 10}]})
        unit10 = (d.get('order', {}).get('items') or [{}])[0].get('price')
        chk('阶梯价：买 10 件按阶梯价', s == 200 and abs(float(unit10) - tier_price) < 0.02, (s, unit10, tier_price))
        s, d = call('POST', '/api/orders', cust, {'items': [{'productId': pid, 'spec': sname, 'qty': 1}]})
        unit1 = (d.get('order', {}).get('items') or [{}])[0].get('price')
        chk('阶梯价：买 1 件不享阶梯', s == 200 and float(unit1) > tier_price, (s, unit1))
        order_id = (d.get('order') or {}).get('id', '')
        s, d = call('GET', '/api/me/orders/%s/track' % order_id, cust)
        chk('跟踪：客户可查自己订单', s == 200 and 'statusText' in d, s)
        s, d = call('GET', '/api/me/orders/%s/track' % order_id, driver)
        chk('跟踪：他人订单不可查', s in (400, 401, 403), s)

        # ---------- 6 库存可视化 ----------
        s, d = call('GET', '/api/products/%s/stock' % pid)
        chk('库存：未登录 401', s == 401, s)
        s, d = call('GET', '/api/products/%s/stock' % pid, cust)
        chk('库存：返回总量与箱规', s == 200 and 'total' in d and 'packQty' in d, s)
        chk('库存：资质客户可见批号效期', s == 200 and isinstance(d.get('batches'), list), s)
        s, d = call('GET', '/api/stock/board?ids=%s' % pid, cust)
        chk('库存：批量查询', s == 200 and pid in d.get('map', {}), s)

        # ---------- 7 群发消息 ----------
        s, d = call('POST', '/api/admin/inbox/broadcast', cust, {'title': 'x', 'content': 'y'})
        chk('群发：非管理员被拒', s in (401, 403), s)
        s, d = call('POST', '/api/admin/inbox/broadcast', admin, {'title': '', 'content': 'y'})
        chk('群发：缺标题被拒', s == 400, d.get('message'))
        s, d = call('POST', '/api/admin/inbox/broadcast', admin,
                    {'title': '配送提醒', 'content': '明日湛江市区正常配送，17:00 前下单当日达'})
        chk('群发：发送成功', s == 200 and d.get('count', 0) >= 1, s)
        s, d = call('GET', '/api/me/messages', cust)
        chk('群发：客户收到', s == 200 and any(m.get('title') == '配送提醒' for m in d.get('list', [])), s)

        ok = sum(1 for x in R if x[1] == 'PASS')
        for name, st, note in R:
            if st == 'FAIL':
                print('FAIL', name, note)
        print('\n体验增强（v6）：%d/%d 通过' % (ok, len(R)))
        return 0 if ok == len(R) else 1
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except Exception:
            proc.kill()
        log.close()
        shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
