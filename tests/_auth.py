# -*- coding: utf-8 -*-
"""测试辅助：拿一个已开户客户的登录态，供需要登录墙的业务接口复用。"""
import json
import os
import urllib.request

_CACHE = {}
ANON = '-anon-'      # 显式匿名：需要验证"未登录被拒"的用例传这个


def token(base=None):
    b = base or ('http://127.0.0.1:' + os.environ.get('PORT', '18082'))
    if b in _CACHE:
        return _CACHE[b]
    data = json.dumps({'phone': '13900000001', 'password': '123456'}).encode()
    r = urllib.request.Request(b + '/api/auth/login', data=data, method='POST')
    r.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            _CACHE[b] = (json.loads(resp.read().decode()) or {}).get('token', '')
    except Exception:
        _CACHE[b] = ''
    return _CACHE[b]


def fill(path, tok, base=None):
    """没传 token 且打的是业务接口时，自动补上已登录客户 token。"""
    if tok == ANON:
        return ''
    if tok:
        return tok
    p = str(path)
    if not p.startswith('/api/') or '/api/auth/login' in p or '/api/health' in p:
        return tok
    return token(base)
