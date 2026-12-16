# -*- coding: utf-8 -*-
"""
前端脚本启动自检：用 Node vm 在桩环境里执行 public/js/*.js，
确认顶层不抛错、且代码里所有 window.xxx = function 都真的注册上了。

背景：2026-12-16 一次改动把 window.__tfBatches = batches 误写到函数外，
ReferenceError 让 admin.js 后半段所有 window.xxx 全部没注册（按钮点了没反应，
控制台才看得到一行红字）。这个脚本把这类问题挡在推送之前。
用法：python tests/check_front_boot.py
"""
import json
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JS_DIR = os.path.join(ROOT, 'public', 'js')

RUNNER = r"""
const fs = require('fs');
const vm = require('vm');

const file = process.argv[2];
const code = fs.readFileSync(file, 'utf8');
const noop = () => {};
const el = () => ({
  style: {}, dataset: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  appendChild: noop, removeChild: noop, insertBefore: noop, setAttribute: noop,
  getAttribute: () => null, addEventListener: noop, removeEventListener: noop,
  querySelector: () => null, querySelectorAll: () => [], innerHTML: '', textContent: '',
  value: '', click: noop, focus: noop, blur: noop, remove: noop, children: [], options: [],
  getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0 }), closest: () => null,
  scrollIntoView: noop, insertAdjacentHTML: noop
});
const doc = {
  querySelector: () => el(), querySelectorAll: () => [], getElementById: () => el(),
  createElement: () => el(), addEventListener: noop, removeEventListener: noop,
  body: el(), head: el(), documentElement: el(), cookie: '', readyState: 'complete'
};
const store = {};
const ctx = {
  console, setTimeout, clearTimeout, setInterval, clearInterval, Promise, JSON, Math, Date,
  Number, String, Boolean, Array, Object, RegExp, Error, isNaN, parseFloat, parseInt, encodeURIComponent,
  document: doc,
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; }
  },
  sessionStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; }
  },
  location: { hash: '', href: 'http://localhost/', reload: noop, assign: noop, search: '' },
  navigator: { userAgent: 'node', clipboard: { writeText: async () => {} } },
  fetch: async () => ({ ok: true, json: async () => ({}), text: async () => '' }),
  alert: noop, confirm: () => false, prompt: () => null,
  requestAnimationFrame: cb => setTimeout(cb, 0),
  addEventListener: noop,
  matchMedia: () => ({ matches: false, addListener: noop, removeListener: noop })
};
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.self = ctx;

let err = null;
try {
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: file });
} catch (e) {
  err = String(e && e.stack || e).split('\n').slice(0, 3).join(' | ');
}

/* 只统计顶层的 window.xxx = 函数（行首无缩进）；函数体内的赋值不参与，避免误报 */
const assigned = new Map();
const re = /^window\.([A-Za-z_$][\w$]*)\s*=\s*(async\s*)?(function|\(|[A-Za-z_$][\w$]*\s*=>)/gm;
let m;
while ((m = re.exec(code))) assigned.set(m[1], true);
const missing = [];
for (const name of assigned.keys()) {
  if (typeof ctx[name] !== 'function') missing.push(name);
}

console.log(JSON.stringify({
  file, error: err,
  registered: Object.keys(ctx).filter(k => typeof ctx[k] === 'function').length,
  assignedFns: assigned.size,
  missing: missing.slice(0, 20),
  missingCount: missing.length
}));
"""


def main():
    if not os.path.isdir(JS_DIR):
        print('缺少 public/js 目录')
        return 1
    # runner 里含 ${} 等无，直接写临时文件
    fd, runner_path = tempfile.mkstemp(suffix='.js', text=True)
    os.close(fd)
    with open(runner_path, 'w', encoding='utf-8') as f:
        f.write(RUNNER)

    targets = sorted(x for x in os.listdir(JS_DIR) if x.endswith('.js'))
    rows, bad = [], 0
    for name in targets:
        p = os.path.join(JS_DIR, name)
        try:
            out = subprocess.run(['node', runner_path, p], capture_output=True, text=True, encoding='utf-8', timeout=60)
            data = json.loads((out.stdout or '{}').strip().splitlines()[-1] if out.stdout.strip() else '{}')
        except Exception as e:
            data = {'file': p, 'error': 'runner 失败：%s' % e}
        err = data.get('error')
        missing = data.get('missing') or []
        ok = not err and not missing
        if not ok:
            bad += 1
        rows.append((name, 'PASS' if ok else 'FAIL',
                     (err or '') if err else ('未注册：' + ', '.join(missing[:6]) if missing else '注册 %s 个函数' % data.get('registered'))))

    print('前端脚本启动自检（%d 个文件）' % len(rows))
    for name, st, note in rows:
        print('%-4s %-16s %s' % (st, name, str(note)[:110]))
    print('通过 %d / 失败 %d' % (len(rows) - bad, bad))
    os.unlink(runner_path)
    return 0 if bad == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
