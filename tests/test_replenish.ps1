# 补货提醒：历史购买周期验证（需先用历史订单数据起服务）
param([string]$Base = 'http://127.0.0.1:18081')
$ErrorActionPreference = 'Stop'
function Call($method, $path, $body, $token) {
  $h = @{}
  if ($token) { $h['Authorization'] = 'Bearer ' + $token }
  $args = @{ Uri = $Base + $path; Method = $method; Headers = $h; SkipHttpErrorCheck = $true }
  if ($body -ne $null) { $args['Body'] = ($body | ConvertTo-Json -Depth 12); $args['ContentType'] = 'application/json' }
  $r = Invoke-WebRequest @args
  $obj = $null; try { $obj = $r.Content | ConvertFrom-Json } catch { }
  return [pscustomobject]@{ code = [int]$r.StatusCode; body = $obj }
}
$pass = 0; $fail = 0
function Check($name, $cond, $extra) {
  if ($cond) { $script:pass++; Write-Host ("  OK  " + $name) -ForegroundColor Green }
  else { $script:fail++; Write-Host ("  X   " + $name + "   " + $extra) -ForegroundColor Red }
}

$r = Call 'POST' '/api/auth/login' @{ phone = '13900000001'; password = '123456' }
$cust = $r.body.token
Check '客户登录' ($r.code -eq 200 -and $cust) ("code=" + $r.code)

$r = Call 'GET' '/api/me/replenish?horizon=7' $null $cust
Check '补货接口返回' ($r.code -eq 200) ("code=" + $r.code)
Check '识别到该补货品种' ($r.body.count -ge 1) ("count=" + $r.body.count)
$hit = @($r.body.list | Where-Object { $_.productId -eq 'p1' } | Select-Object -First 1)
Check '周期约 30 天' ($hit.Count -eq 1 -and $hit[0].cycle -eq 30) ("cycle=" + $hit[0].cycle)
Check '已到补货日' ($hit[0].daysLeft -le 0) ("daysLeft=" + $hit[0].daysLeft)
Check '带建议件数' ($hit[0].qty -ge 1) ("qty=" + $hit[0].qty)
Check '带可售标记' ($hit[0].available -eq $true) ("available=" + $hit[0].available)

$r = Call 'GET' '/api/me/replenish?horizon=0' $null $cust
Check '提前 0 天也能查' ($r.code -eq 200) ("code=" + $r.code)
$r = Call 'GET' '/api/me/replenish?horizon=99' $null $cust
Check 'horizon 上限收敛' ($r.code -eq 200 -and $r.body.horizon -le 30) ("horizon=" + $r.body.horizon)

$r = Call 'POST' '/api/auth/login' @{ phone = '13800000000'; password = 'admin123' }
$adm = $r.body.token
$r = Call 'GET' '/api/admin/replenish?horizon=7' $null $adm
Check '后台看板有该客户' ($r.code -eq 200 -and @($r.body.list | Where-Object { $_.phone -eq '13900000001' }).Count -eq 1) ("count=" + $r.body.count)
$row = @($r.body.list | Where-Object { $_.phone -eq '13900000001' })[0]
Check '看板字段完整' ($row -ne $null -and $row.count -ge 1 -and $row.amount -gt 0 -and $row.items.Count -ge 1) ("count=" + $row.count + ' amount=' + $row.amount)

Write-Host ''
Write-Host ("通过 " + $pass + " / 失败 " + $fail)
if ($fail -gt 0) { exit 1 }