# 司机路线图自测：坐标取值、里程估算、到店校准、后台按坐标排线
# 依赖：本地实例跑在 18080，干净库（种子订单 11/13 已付款，客户 u2/u3 带区县中心坐标）
# 用法：pwsh tests\test_route.ps1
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

Write-Host "== 司机路线图自测 ==" -ForegroundColor Cyan
Ok '服务健康' ((Call GET '/api/health' $null $null).ok -eq $true)

$admin = Call POST '/api/auth/login' @{ phone = '13800000000'; password = 'admin123' } $null
$ad = $admin.token
$drv = Call POST '/api/auth/login' @{ phone = '13900000005'; password = '123456' } $null
$dt = $drv.token
$cus = Call POST '/api/auth/login' @{ phone = '13900000001'; password = '123456' } $null
$ct = $cus.token
Ok '管理员登录' ($admin.user.role -eq 'admin')
Ok '司机登录' ($drv.user.role -eq 'driver')
Ok '客户登录' ($cus.user.role -eq 'user')

# 1. 权限边界
$noAuth = Call GET '/api/driver/route' $null $null
Ok '未登录取路线 401' ($noAuth._status -eq 401)
$byCus = Call GET '/api/driver/route' $null $ct
Ok '客户取司机路线 401' ($byCus._status -eq 401)
$optByCus = Call POST '/api/admin/dispatch/route/optimize' @{} $ct
Ok '客户调排线接口 401' ($optByCus._status -eq 401)

# 2. 空线路：没有派单时也能返回结构
$empty = Call GET '/api/driver/route' $null $dt
Ok '空线路 200' ($empty._status -eq 200)
Ok '空线路站点数为 0' ($empty.summary.stops -eq 0)
Ok '仓库默认坐标' (([Math]::Abs([double]$empty.origin.lat - 21.2707) -lt 0.01) -and ([Math]::Abs([double]$empty.origin.lng - 110.359) -lt 0.01))

# 3. 派两单到司机
$olist = (Call GET '/api/admin/orders?status=paid' $null $ad).list
$paid = @($olist | Where-Object { $_.status -eq 'paid' } | Select-Object -First 2)
Ok '存在两张已付款订单' ($paid.Count -eq 2)
if ($paid.Count -eq 2) {
  $asg = Call POST '/api/admin/dispatch/assign' @{ orderIds = @($paid[0].id, $paid[1].id); driverId = 'u5' } $ad
  Ok '批量派单成功' ($asg.ok -eq $true)
}

# 4. 路线内容：站点、坐标来源、里程与耗时
$r = Call GET '/api/driver/route' $null $dt
Ok '路线含 2 站' ($r.summary.stops -eq 2)
Ok '站点有站序' (($r.stops[0].seq -eq 1) -and ($r.stops[1].seq -eq 2))
Ok '站点带坐标' (($null -ne $r.stops[0].lat) -and ($null -ne $r.stops[0].lng))
Ok '坐标精度标为区级估算' ($r.stops[0].precision -eq 'region')
Ok '站点带客户与地址' (($r.stops[0].customer.Length -gt 0) -and ($r.stops[0].region.Length -gt 0))
Ok '首站有分段里程' ($r.stops[0].legM -gt 0)
Ok '累计里程递增' ([double]$r.stops[1].cumM -ge [double]$r.stops[0].cumM)
Ok '总里程按 1.35 折算' ([Math]::Abs([double]$r.summary.roadKm - [double]$r.summary.straightKm * 1.35) -lt 0.2)
Ok '预计耗时为正值' ($r.summary.etaMin -gt 0)
Ok '全部有坐标时未定位为 0' ($r.summary.unmapped -eq 0)
Ok '未定位列表为空' (@($r.stops | Where-Object { $_.precision -eq 'none' }).Count -eq 0)

# 5. 起点切换：带上定位则用「我的位置」
$mine = Call GET '/api/driver/route?lat=21.2450&lng=110.4700' $null $dt
Ok '自定义起点生效' ($mine.origin.name -eq '我的位置')
Ok '自定义起点改变里程' ($mine.summary.straightKm -ne $r.summary.straightKm)
$bad = Call GET '/api/driver/route?lat=999&lng=999' $null $dt
Ok '非法起点回退仓库' (($bad._status -eq 200) -and ($bad.origin.name -ne '我的位置'))

# 6. 到店校准坐标
$o1 = $r.stops[0]
$mark = Call POST "/api/driver/tasks/$($o1.id)/geo" @{ lat = 21.2728; lng = 110.3689 } $dt
Ok '司机标注坐标 200' ($mark._status -eq 200)
Ok '坐标落库为 gps' ($mark.geo.src -eq 'gps')
$r2 = Call GET '/api/driver/route' $null $dt
$s = @($r2.stops | Where-Object { $_.id -eq $o1.id })[0]
Ok '路线坐标精度变为精确' ($s.precision -eq 'gps')
Ok '坐标值已更新' (([Math]::Abs([double]$s.lat - 21.2728) -lt 0.0001))
$badMark = Call POST "/api/driver/tasks/$($o1.id)/geo" @{ lat = 200; lng = 10 } $dt
Ok '非法坐标 400' ($badMark._status -eq 400)
$noMark = Call POST '/api/driver/tasks/999999/geo' @{ lat = 21.27; lng = 110.36 } $dt
Ok '不存在订单 404' ($noMark._status -eq 404)

# 7. 后台按坐标排线
$before = Call GET '/api/driver/route' $null $dt
$opt = Call POST '/api/admin/dispatch/route/optimize' @{} $ad
Ok '排线接口 200' ($opt._status -eq 200)
Ok '返回 1 位司机的排线结果' ($opt.routes.Count -eq 1)
Ok '排线记录站数一致' ($opt.routes[0].count -eq 2)
Ok '排线后里程不劣于排线前' ([double]$opt.routes[0].after.roadKm -le [double]$opt.routes[0].before.roadKm + 0.05)
Ok '结果含站序明细' (@($opt.routes[0].stops).Count -eq 2)
$after = Call GET '/api/driver/route' $null $dt
Ok '排线后站序从 1 连续' (($after.stops[0].seq -eq 1) -and ($after.stops[1].seq -eq 2))
Ok '排线后站点数不变' ($after.summary.stops -eq $before.summary.stops)
$optDate = Call POST '/api/admin/dispatch/route/optimize' @{ date = '2026-12-06'; driverId = 'u5' } $ad
Ok '指定日期与司机排线 200' ($optDate._status -eq 200)
Ok '排线日期写入' ($optDate.date -eq '2026-12-06')

# 8. 签收带定位 → 自动校准收货点
$sign = Call POST "/api/driver/tasks/$($o1.id)/sign" @{ signName = '陈医生'; signNote = ''; photos = @(); lat = 21.2731; lng = 110.3691 } $dt
Ok '签收成功' ($sign._status -eq 200)
Ok '签收后订单完成' ($sign.task.delivery.status -eq 'signed')
$dbFile = @(
  (Join-Path $PSScriptRoot '..\data\db.json'),
  (Join-Path $PSScriptRoot 'data\db.json'),
  (Join-Path (Get-Location) 'data\db.json')
) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
$dbJson = Get-Content -Raw -LiteralPath $dbFile | ConvertFrom-Json
$so = @($dbJson.orders | Where-Object { $_.id -eq $o1.id })[0]
Ok '签收坐标写入订单' (([Math]::Abs([double]$so.geo.lat - 21.2731) -lt 0.0001) -and ($so.geo.src -eq 'gps'))
Ok '签收坐标写入时间线' (@($so.timeline | Where-Object { $_.text -like '*签收*' }).Count -ge 1)

# 9. 只剩一单时路线仍正常
$r3 = Call GET '/api/driver/route' $null $dt
Ok '签收后剩 1 站' ($r3.summary.stops -eq 1)
Ok '单站里程为仓库到客户' ($r3.stops[0].legM -gt 0)

# 10. 仓库起点设置
$badDepot = Call PUT '/api/admin/settings' @{ settings = @{ depot = @{ name = '仓库'; lat = 200; lng = 110 } } } $ad
Ok '非法仓库坐标 400' ($badDepot._status -eq 400)
$noName = Call PUT '/api/admin/settings' @{ settings = @{ depot = @{ name = '  '; lat = 21.27; lng = 110.36 } } } $ad
Ok '仓库名称不能为空' ($noName._status -eq 400)
$setDepot = Call PUT '/api/admin/settings' @{ settings = @{ depot = @{ name = '新仓库'; address = '坡头区南调路 1 号'; lat = 21.2450; lng = 110.4700 } } } $ad
Ok '仓库坐标保存成功' ($setDepot._status -eq 200)
Ok '仓库名称落库' ($setDepot.settings.depot.name -eq '新仓库')
$r4 = Call GET '/api/driver/route' $null $dt
Ok '路线起点改用新仓库' (($r4.origin.name -eq '新仓库') -and ([Math]::Abs([double]$r4.origin.lat - 21.245) -lt 0.001))
Ok '换起点后里程重算' ($r4.summary.roadKm -gt 0)

Write-Host ""
Write-Host "通过 $($script:pass) 项，失败 $($script:fail) 项" -ForegroundColor Cyan
if ($script:fail -gt 0) { exit 1 }