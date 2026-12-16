# -*- coding: utf-8 -*-
"""
首页推荐位（手工置顶）：后台指定商品固定排到首页热销榜单与综合列表最前；
顺序可控、最多 8 个、非法/下架商品自动失效、only 模式只展示置顶这些。
用法：python tests/test_home_pin.py [base_url]
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import _auth

BASE = (sys.argv[1] if len(sys.argv) > 1
        else 'http://127.0.0.1:' + os.environ.get('PORT', '18116')).rstrip('/')
ADMIN = ('13800000000', os.environ.get('ADMIN_PWD', 'admin123'))
R = []


def call(method, path, token='', body=None):
    v = _auth.fill(path, token, BASE)
    if v != token:
        token = v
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


def chk(name, cond, note=''):
    R.append((name, 'PASS' if cond else 'FAIL', str(note)[:90]))


def set_pin(T, cfg):
    return call('PUT', '/api/admin/settings', T, {'settings': {'homePin': cfg}})


def home_hot():
    s, d = call('GET', '/api/home')
    return [p['id'] for p in (d.get('hot') or [])], d


def list_ids(qs=''):
    s, d = call('GET', '/api/products?' + qs)
    return [p['id'] for p in (d.get('list') or [])]


def main():
    s, d = call('POST', '/api/auth/login', body={'phone': ADMIN[0], 'password': ADMIN[1]})
    T = d.get('token', '')
    chk('管理员登录', bool(T), d.get('message', ''))
    if not T:
        return report()

    s, pd = call('GET', '/api/admin/products', T)
    onsale = [p for p in (pd.get('list') or []) if p.get('status') == 'on']
    chk('在售商品可用', len(onsale) >= 4, '%d 个在售' % len(onsale))
    if len(onsale) < 4:
        return report()
    A, B, C = onsale[0]['id'], onsale[1]['id'], onsale[2]['id']

    # 基线：清空置顶
    s, r = set_pin(T, {'enabled': False, 'only': False, 'ids': []})
    chk('清空置顶可保存', s == 200 and (r.get('settings') or {}).get('homePin', {}).get('ids') == [], s)
    base_hot, _ = home_hot()
    chk('基线热销 8 个', len(base_hot) == 8, len(base_hot))

    # 置顶两个，顺序 B 在前
    s, r = set_pin(T, {'enabled': True, 'only': False, 'ids': [B, A]})
    chk('置顶保存成功', s == 200, r.get('message'))
    hot, hd = home_hot()
    chk('首页热销前两位按设定顺序', hot[:2] == [B, A], hot[:3])
    chk('接口回传 pinned', hd.get('pinned') == [B, A], hd.get('pinned'))
    chk('置顶不重复占用名额', len(hot) == len(set(hot)) == 8, len(hot))
    lids = list_ids()
    chk('综合列表同样置顶', lids[:2] == [B, A], lids[:3])

    # 搜索与分类不受置顶影响
    s, src = call('GET', '/api/admin/products', T)
    name = next(p['name'] for p in onsale if p['id'] == A)[:2]
    s, sd = call('GET', '/api/products?keyword=' + urllib.parse.quote(name))
    kw_ids = [p['id'] for p in (sd.get('list') or [])]
    chk('关键词搜索不受置顶干扰', A in kw_ids or len(kw_ids) == 0, kw_ids[:3])

    # 顺序可调
    set_pin(T, {'enabled': True, 'only': False, 'ids': [A, B]})
    hot, _ = home_hot()
    chk('调换顺序后台生效', hot[:2] == [A, B], hot[:2])

    # 加入第三个
    set_pin(T, {'enabled': True, 'only': False, 'ids': [A, B, C]})
    hot, _ = home_hot()
    chk('三个置顶依次在前', hot[:3] == [A, B, C], hot[:3])

    # only 模式
    set_pin(T, {'enabled': True, 'only': True, 'ids': [A, B]})
    hot, _ = home_hot()
    chk('only 模式只展示置顶两个', hot == [A, B], hot)
    lids = list_ids()
    chk('only 模式不影响全部商品列表', len(lids) > 2, len(lids))
    set_pin(T, {'enabled': True, 'only': False, 'ids': [A, B]})

    # 关闭置顶
    set_pin(T, {'enabled': False, 'only': False, 'ids': [A, B]})
    hot, _ = home_hot()
    chk('关闭后回到销量排序', hot[:2] != [A, B] or hot == base_hot, 'hot=%s base=%s' % (hot[:2], base_hot[:2]))

    # 参数校验
    s, r = set_pin(T, {'enabled': True, 'ids': [A, B, C] + [onsale[3]['id']] + ['p1', 'p2', 'p3', 'p4', 'p5']})
    chk('超过 8 个被拒', s == 400, r.get('message'))
    s, r = set_pin(T, {'enabled': True, 'ids': [A, A, B]})
    chk('重复 id 自动去重', s == 200 and (r.get('settings') or {}).get('homePin', {}).get('ids') == [A, B],
        (r.get('settings') or {}).get('homePin', {}).get('ids'))
    s, r = set_pin(T, {'enabled': True, 'ids': [A, 'no-such-product', B]})
    chk('不存在的商品被丢弃', s == 200 and (r.get('settings') or {}).get('homePin', {}).get('ids') == [A, B],
        (r.get('settings') or {}).get('homePin', {}).get('ids'))

    # 下架置顶商品：不应出现在首页
    set_pin(T, {'enabled': True, 'only': False, 'ids': [A, B]})
    s, pr = call('GET', '/api/admin/products/' + A, T)
    prod = pr.get('product') or {}
    if prod:
        body = {k: prod.get(k) for k in ('name', 'sub', 'catId', 'price', 'cost', 'stock', 'img', 'barcode', 'tags', 'specs', 'desc')}
        body['status'] = 'off'
        s2, _ = call('PUT', '/api/admin/products/' + A, T, body)
        hot, _ = home_hot()
        chk('置顶商品下架后首页不再展示', A not in hot, 'hot=%s' % hot[:3])
        body['status'] = 'on'
        call('PUT', '/api/admin/products/' + A, T, body)

    # 收尾：恢复关闭状态，避免影响其他测试
    set_pin(T, {'enabled': False, 'only': False, 'ids': []})
    return report()


def report():
    print('\n首页推荐位：%d 项' % len(R))
    fails = 0
    for name, status, note in R:
        if status != 'PASS':
            fails += 1
        print('%-4s %-34s %s' % (status, name, note))
    print('通过 %d / 失败 %d' % (len(R) - fails, fails))
    return 0 if fails == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
