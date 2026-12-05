# 首页轮播跳转配置：接口校验 + 前台链接生效
# 用法：先起一个干净库的服务（$env:DATA_DIR 指向空目录），再运行本脚本
param([string]$Base = 'http://127.0.0.1:18081')
$ErrorActionPreference = 'Stop'

function Call($method, $path, $body, $token) {
  $h = @{}
  if ($token) { $h['Authorization'] = 'Bearer ' + $token }
  $args = @{ Uri = $Base + $path; Method = $method; Headers = $h; SkipHttpErrorCheck = $true }
  if ($body -ne $null) { $args['Body'] = ($body | ConvertTo-Json -Depth 12); $args['ContentType'] = 'application/json' }
  $r = Invoke-WebRequest @args
  $obj = $null
  try { $obj = $r.Content | ConvertFrom-Json } catch { }
  return [pscustomobject]@{ code = [int]$r.StatusCode; body = $obj }
}

$pass = 0; $fail = 0
function Check($name, $cond, $extra) {
  if ($cond) { $script:pass++; Write-Host ("  √ " + $name) -ForegroundColor Green }
  else { $script:fail++; Write-Host ("  × " + $name + "  " + $extra) -ForegroundColor Red }
}

# 1. 登录管理员
$r = Call 'POST' '/api/auth/login' @{ phone = '13800000000'; password = 'admin123' }
$adm = $r.body.token
Check '管理员登录' ($r.code -eq 200 -and $adm) ("code=" + $r.code)

$r = Call 'GET' '/api/admin/settings' $null $adm
Check '设置接口返回轮播' ($r.code -eq 200 -and $r.body.banners.Count -ge 1) ("code=" + $r.code)
$orig = $r.body.banners

# 2. 未登录不能改
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = $orig }
Check '未登录被拦截' ($r.code -eq 401) ("code=" + $r.code)

# 3. 正常保存：跳分类
$list = @(
  @{ id = 'b1'; title = '慢病常备'; sub = '血压血糖一站配齐'; img = '/images/banner1.jpg'; link = '#/list?cat=c1'; cta = '去选购' },
  @{ id = 'b2'; title = '组合套餐更省'; sub = '打包价直降'; img = '/images/banner2.jpg'; link = '#/bundles'; cta = '看套餐' }
)
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = $list } $adm
Check '保存两张轮播' ($r.code -eq 200) ("code=" + $r.code + ' ' + ($r.body | ConvertTo-Json -Compress))
$r = Call 'GET' '/api/home'
$hb = $r.body.banners
Check '首页接口拿到分类跳转' ($hb[0].link -eq '#/list?cat=c1') ($hb[0].link)
Check '首页接口拿到套餐跳转' ($hb[1].link -eq '#/bundles') ($hb[1].link)
Check '按钮文案落库' ($hb[0].cta -eq '去选购') ($hb[0].cta)

# 4. 设成不跳转（空 link）
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = @(@{ title = '纯展示'; img = '/images/banner1.jpg'; link = '' }) } $adm
Check '允许不跳转' ($r.code -eq 200 -and $r.body.banners[0].link -eq '') ("code=" + $r.code)

# 5. 外链
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = @(@{ title = '外链'; img = '/images/banner1.jpg'; link = 'https://www.example.com/hy'; cta = '去看看' }) } $adm
Check '允许 https 外链' ($r.code -eq 200) ("code=" + $r.code)

# 6. 非法链接被拒
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = @(@{ title = '坏链接'; img = '/images/banner1.jpg'; link = 'javascript:alert(1)' }) } $adm
Check '拒绝 javascript: 链接' ($r.code -eq 400) ("code=" + $r.code)
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = @(@{ title = '裸域名'; img = '/images/banner1.jpg'; link = 'www.example.com' }) } $adm
Check '拒绝裸域名' ($r.code -eq 400) ("code=" + $r.code)

# 7. 非法图片 / 空标题 / 超量
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = @(@{ title = '坏图'; img = 'javascript:alert(1)'; link = '#/list' }) } $adm
Check '拒绝非法图片地址' ($r.code -eq 400) ("code=" + $r.code)
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = @(@{ title = '  '; img = '/images/banner1.jpg'; link = '#/list' }) } $adm
Check '拒绝空标题' ($r.code -eq 400) ("code=" + $r.code)
$many = @(); for ($i = 0; $i -lt 9; $i++) { $many += @{ title = "第$i张"; img = '/images/banner1.jpg'; link = '#/list' } }
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = $many } $adm
Check '最多 8 张' ($r.code -eq 400) ("code=" + $r.code)
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = 'oops' } $adm
Check '拒绝非数组' ($r.code -eq 400) ("code=" + $r.code)

# 8. 校验失败不能把库里数据改坏
$r = Call 'GET' '/api/home'
Check '失败后轮播保持上一次成功值' ($r.body.banners.Count -eq 1 -and $r.body.banners[0].title -eq '外链') ($r.body.banners | ConvertTo-Json -Compress)

# 9. 标题超长
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = @(@{ title = ('长' * 21); img = '/images/banner1.jpg'; link = '#/list' }) } $adm
Check '标题不超过 20 字' ($r.code -eq 400) ("code=" + $r.code)

# 10. 保存轮播不影响其他设置（店铺名没被清空）
$r = Call 'GET' '/api/admin/settings' $null $adm
Check '店铺名未被清空' ([bool]$r.body.settings.shopName) ($r.body.settings.shopName)

# 恢复原始轮播
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{}; banners = $orig } $adm
Check '恢复原始轮播' ($r.code -eq 200 -and $r.body.banners.Count -eq $orig.Count) ("code=" + $r.code)

Write-Host ""
Write-Host ("通过 " + $pass + " / 失败 " + $fail) -ForegroundColor Cyan
if ($fail -gt 0) { exit 1 }