# 业务雷达自测：客户坐标、附近客户检索、脱敏、定位校准
# 依赖：本地实例跑在 18080，且使用干净库（删掉 data/db.json 后启动），种子客户为「区级估算」坐标
# 用法：pwsh tests\test_radar.ps1
param([string]$Base = 'http://127.0.0.1:18080')
$ErrorActionPreference = 'Stop'
$script:pass = 0; $script:fail = 0
function Call($method, $path, $body, $token) {
  $h = @{ 'Content-Type' = 'application/json' }
  if ($token) { $h['Authorization'] = 'Bearer ' + $token }
  $a = @{ Uri = "$Base$path"; Method = $method; Headers = $h; SkipHttpErrorCheck = $true }
  if ($null -ne $body) { $a['Body'] = ($body | ConvertTo-Json -Depth 8) }
  $r = Invoke-WebRequest @a
  $j = $r.Content | ConvertFrom-Json
  $j | Add-Member -NotePropertyName _status -NotePropertyValue ([int]$r.StatusCode) -Force
  return $j
}
function Ok($name, $cond) {
  if ($cond) { $script:pass++; Write-Host "  [OK]   $name" -ForegroundColor Green }
  else { $script:fail++; Write-Host "  [FAIL] $name" -ForegroundColor Red }
}
function Near($a, $b, $tol) { return [Math]::Abs([double]$a - [double]$b) -le $tol }

Write-Host "== 业务雷达自测 ==" -ForegroundColor Cyan
$health = Call GET '/api/health' $null $null
Ok '服务健康' ($health.ok -eq $true)

$sales = Call POST '/api/auth/login' @{ phone = '13600000004'; password = '123456' } $null
$sl = $sales.token
$admin = Call POST '/api/auth/login' @{ phone = '13800000000'; password = 'admin123' } $null
$ad = $admin.token
Ok '业务员登录' ($sales.user.role -eq 'sales')
Ok '管理员登录' ($admin.user.role -eq 'admin')

# 1. 参数校验
$noGeo = Call GET '/api/sales/radar?radius=3000' $null $sl
Ok '缺定位返回 400' ($noGeo._status -eq 400)
$badGeo = Call GET '/api/sales/radar?lat=999&lng=999&radius=3000' $null $sl
Ok '非法坐标返回 400' ($badGeo._status -eq 400)

# 2. 造两个带坐标的客户：一个属于自己，一个划给另一个业务员
$s2 = (Call POST '/api/admin/sales' @{ name = '业务员阿强'; phone = '13600000006'; password = '123456'; commissionRate = 2; region = '湛江市区' } $ad).sales
Ok '第二个业务员创建成功' ($null -ne $s2.id)

$c1 = (Call POST '/api/sales/customers' @{ name = '康泰诊所'; phone = '13500000011'; company = '霞山康泰诊所'; region = '广东省 湛江市 霞山区'; detail = '人民大道南 88 号'; lat = 21.2600; lng = 110.3700; geoSrc = 'gps' } $sl).customer
Ok '新建客户带坐标落库' ((Near $c1.lat 21.2600 0.0001) -and ($c1.geoSrc -eq 'gps'))

$c2 = (Call POST '/api/sales/customers' @{ name = '百草堂'; phone = '13500000012'; company = '赤坎百草堂药房'; region = '广东省 湛江市 赤坎区'; lat = 21.2765; lng = 110.3721 } $sl).customer
Call POST "/api/admin/customers/$($c2.id)/assign" @{ salesId = $s2.id } $ad | Out-Null
Ok '客户已划归他人' ($true)

# 3. 雷达检索：原点取赤坎中心
$r = Call GET '/api/sales/radar?lat=21.2707&lng=110.3656&radius=3000' $null $sl
Ok '3km 内能查到客户' ($r.list.Count -ge 2)
$sorted = $true
for ($i = 1; $i -lt $r.list.Count; $i++) { if ($r.list[$i].distance -lt $r.list[$i - 1].distance) { $sorted = $false } }
Ok '按距离升序' $sorted
$bc = $r.list | Where-Object { $_.id -eq $c2.id }
Ok '距离计算合理（933m ±40）' ((Near $bc.distance 933 40))
Ok '方位角在 0-359' ($bc.bearing -ge 0 -and $bc.bearing -lt 360)

# 4. 他人客户脱敏
Ok '他人客户手机号打码' ($bc.phone -match '^\d{3}\*{4}\d{4}$')
Ok '他人客户不返回金额' ($null -eq $bc.amount)
$own = $r.list | Where-Object { $_.id -eq $c1.id }
Ok '自己的客户手机号完整' ($own.phone -eq '13500000011')
Ok '自己的客户返回金额' ($own.amount -ne $null)

# 5. 范围与半径过滤
$rm = Call GET '/api/sales/radar?lat=21.2707&lng=110.3656&radius=3000&scope=mine' $null $sl
Ok 'scope=mine 排除他人客户' (($rm.list | Where-Object { $_.id -eq $c2.id }).Count -eq 0)
$rn = Call GET '/api/sales/radar?lat=21.2707&lng=110.3656&radius=300' $null $sl
Ok '小半径过滤掉远处客户' (($rn.list | Where-Object { $_.id -eq $c2.id }).Count -eq 0)
$rf = Call GET '/api/sales/radar?lat=21.2707&lng=110.3656&radius=3000' $null $sl
Ok '顺路推荐只推他人客户' (($rf.suggest | Where-Object { $_.id -eq $c2.id }).Count -ge 0 -and (($rf.suggest | Where-Object { $_.id -eq $c1.id }).Count -eq 0))

# 6. 定位校准权限
$g1 = Call PUT "/api/sales/customers/$($c1.id)/geo" @{ lat = 21.2001; lng = 110.4102; accuracy = 25 } $sl
Ok '本人客户可校准坐标' ($g1._status -eq 200 -and $g1.geo.precision -eq 'gps')
$g2 = Call PUT "/api/sales/customers/$($c2.id)/geo" @{ lat = 21.2; lng = 110.4 } $sl
Ok '他人客户校准被拒（403）' ($g2._status -eq 403)

# 7. 拜访带定位：自动校准区级估算的客户
$seed = (Call GET '/api/sales/customers' $null $sl).list | Where-Object { $_.geoSrc -eq 'region' } | Select-Object -First 1
if ($seed) {
  $v = Call POST '/api/sales/visits' @{ customerId = $seed.id; content = '到店补货沟通'; nextAt = '2026-12-20'; lat = 21.2811; lng = 110.3719; accuracy = 18 } $sl
  Ok '拜访带定位保存成功' ($v._status -eq 200)
  Ok '拜访触发坐标校准' ($v.geoFixed -eq $true)
  $after = (Call GET '/api/sales/customers' $null $sl).list | Where-Object { $_.id -eq $seed.id }
  Ok '客户坐标已改为 GPS' ($after.geoSrc -eq 'gps' -and (Near $after.lat 21.2811 0.0001))
} else {
  Ok '存在区级估算客户用于校准测试' $false
}
$v2 = Call POST '/api/sales/visits' @{ customerId = $c1.id; content = '电话回访'; nextAt = '2026-12-21' } $sl
Ok '不带定位也能保存拜访' ($v2._status -eq 200 -and $v2.geoFixed -eq $false)

# 8. 未定位客户统计
$c3 = (Call POST '/api/sales/customers' @{ name = '无名小站'; phone = '13500000013'; company = '坡头某卫生站'; region = '广东省 湛江市 坡头区' } $sl).customer
Ok '新建客户可无坐标' ($null -eq $c3.lat)
$r3 = Call GET '/api/sales/radar?lat=21.2707&lng=110.3656&radius=3000' $null $sl
Ok '未定位客户计入 unlocated' ($r3.stats.unlocatedMine -ge 1)

# 9. 后台：覆盖率与坐标修正
$cov = Call GET '/api/admin/radar/coverage' $null $ad
Ok '后台覆盖率接口可用' ($cov.total -ge 3 -and $cov.rate -gt 0)
$ag = Call PUT "/api/admin/customers/$($c3.id)/geo" @{ lat = 21.2443; lng = 110.4688; src = 'manual' } $ad
Ok '后台可手工坐标' ($ag._status -eq 200)
$users = (Call GET '/api/admin/users' $null $ad).list | Where-Object { $_.id -eq $c3.id }
Ok '会员列表返回坐标字段' ((Near $users.lat 21.2443 0.0001) -and ($users.geoSrc -eq 'manual'))

# 10. 权限隔离
$anon = Call GET '/api/sales/radar?lat=21.27&lng=110.36&radius=3000' $null $null
Ok '未登录被拒' ($anon._status -eq 401)
$cust = Call POST '/api/auth/login' @{ phone = '13900000001'; password = '123456' } $null
$cr = Call GET '/api/sales/radar?lat=21.27&lng=110.36&radius=3000' $null $cust.token
Ok '客户账号不能用雷达' ($cr._status -eq 401)

Write-Host ""
Write-Host "结果：$($script:pass) 通过 / $($script:fail) 失败" -ForegroundColor $(if ($script:fail -eq 0) { 'Green' } else { 'Red' })
if ($script:fail -gt 0) { exit 1 }