# 线下收款 / 补货提醒 / PWA 验证
# 用法：先把干净库服务起在 $Base，再运行本脚本
param([string]$Base = 'http://127.0.0.1:18080')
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
  if ($cond) { $script:pass++; Write-Host ("  OK  " + $name) -ForegroundColor Green }
  else { $script:fail++; Write-Host ("  X   " + $name + "   " + $extra) -ForegroundColor Red }
}

# 登录
$r = Call 'POST' '/api/auth/login' @{ phone = '13800000000'; password = 'admin123' }
$adm = $r.body.token
Check '管理员登录' ($r.code -eq 200 -and $adm) ("code=" + $r.code)

$r = Call 'POST' '/api/auth/login' @{ phone = '13900000001'; password = '123456' }
$cust = $r.body.token
Check '客户登录' ($r.code -eq 200 -and $cust) ("code=" + $r.code)

$r = Call 'GET' '/api/admin/settings' $null $adm
$op = $r.body.settings.offlinePay
Check '设置里带线下收款默认值' ($r.code -eq 200 -and $op -ne $null -and $op.enabled -eq $true -and $op.transfer -eq $true -and $op.cod -eq $true) ("code=" + $r.code)

$r = Call 'GET' '/api/me/wallet' $null $cust
Check '前台钱包下发离线收款信息' ($r.code -eq 200 -and $r.body.wallet.offlinePay -ne $null) ("code=" + $r.code)

# 关闭线下收款
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{ offlinePay = @{ enabled = $false; transfer = $true; cod = $true; accountName = '广东华阳药业有限公司'; bank = '农行湛江赤坎支行'; account = '440000111'; note = '测试' } } } $adm
Check '关闭线下收款可保存' ($r.code -eq 200 -and $r.body.settings.offlinePay.enabled -eq $false) ("code=" + $r.code)
$p1 = @{ productId = 'p1'; spec = $null; qty = 2; paymentMethod = 'offline'; offlineType = 'transfer' }
$r0 = Call 'GET' '/api/products/p1'
$p1.spec = $r0.body.product.specs[0].name
$addr = @{ name = '陈先生'; phone = '13900000001'; region = '赤坎区'; detail = '海田路 11 号' }
$r = Call 'POST' '/api/orders' @{ items = @(@{ productId = 'p1'; spec = $p1.spec; qty = 2 }); address = $addr; paymentMethod = 'offline'; offlineType = 'transfer' } $cust
Check '关闭后线下下单被拒' ($r.code -eq 400) ("code=" + $r.code)

# 只关货到付款
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{ offlinePay = @{ enabled = $true; transfer = $true; cod = $false; accountName = '广东华阳药业有限公司'; bank = '农行湛江赤坎支行'; account = '440000111'; note = '转账后点我已转账' } } } $adm
Check '保存只开转账' ($r.code -eq 200 -and $r.body.settings.offlinePay.cod -eq $false) ("code=" + $r.code)
$r = Call 'POST' '/api/orders' @{ items = @(@{ productId = 'p1'; spec = $p1.spec; qty = 1 }); address = $addr; paymentMethod = 'offline'; offlineType = 'cod' } $cust
Check '关闭货到付款后 COD 下单被拒' ($r.code -eq 400) ("code=" + $r.code)

# 恢复全开
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{ offlinePay = @{ enabled = $true; transfer = $true; cod = $true; accountName = '广东华阳药业有限公司'; bank = '农行湛江赤坎支行'; account = '440000111'; note = '转账后点我已转账，财务确认后出库；货到付款司机现场收款。' } } } $adm
Check '恢复线下收款全开' ($r.code -eq 200) ("code=" + $r.code)

# 非法收款码
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{ offlinePay = @{ qrImg = 'javascript:alert(1)' } } } $adm
Check '拒绝非法收款码地址' ($r.code -eq 400) ("code=" + $r.code)
$r = Call 'GET' '/api/admin/settings' $null $adm
Check '非法入参不改坏已有配置' ($r.body.settings.offlinePay.enabled -eq $true -and $r.body.settings.offlinePay.account -eq '440000111' -and $r.body.settings.offlinePay.qrImg -eq '') ((($r.body.settings.offlinePay | ConvertTo-Json -Compress)))

# 转账下单
$r = Call 'POST' '/api/orders' @{ items = @(@{ productId = 'p1'; spec = $p1.spec; qty = 2 }); address = $addr; paymentMethod = 'offline'; offlineType = 'transfer' } $cust
Check '转账下单成功' ($r.code -eq 200) ("code=" + $r.code + ' ' + ($r.body | ConvertTo-Json -Compress))
$o1 = $r.body.order
Check '订单标记线下转账' ($o1.payChannel -eq 'offline' -and $o1.offlineType -eq 'transfer' -and $o1.paymentStatus -ne 'paid') ($o1.payChannel + '/' + $o1.offlineType + '/' + $o1.paymentStatus)
Check '支付方式文案' ($o1.payChannelText -eq '线下转账') ($o1.payChannelText)

# 未登录不能确认收款
$r = Call 'POST' ("/api/admin/orders/" + $o1.id + "/receive") @{ amount = 1 }
Check '未登录不能确认收款' ($r.code -eq 401) ("code=" + $r.code)

# 客户点我已转账
$r = Call 'POST' ("/api/orders/" + $o1.id + "/claim-paid")
Check '未登录不能标记转账' ($r.code -eq 401) ("code=" + $r.code)
$r = Call 'POST' ("/api/orders/" + $o1.id + "/claim-paid") $null $cust
Check '客户标记已转账' ($r.code -eq 200 -and $r.body.order.paymentStatus -eq 'claimed') ("code=" + $r.code + ' ' + $r.body.order.paymentStatus)

# 金额校验
$r = Call 'POST' ("/api/admin/orders/" + $o1.id + "/receive") @{ amount = 99999; method = '转账' } $adm
Check '超额收款被拒' ($r.code -eq 400) ("code=" + $r.code)
$r = Call 'POST' ("/api/admin/orders/" + $o1.id + "/receive") @{ amount = 0; method = '转账' } $adm
Check '零金额收款被拒' ($r.code -eq 400) ("code=" + $r.code)

# 正常确认
$r = Call 'POST' ("/api/admin/orders/" + $o1.id + "/receive") @{ amount = $o1.pay; method = '转账'; note = '农行流水 123' } $adm
Check '后台确认收款成功' ($r.code -eq 200 -and $r.body.order.paymentStatus -eq 'paid' -and $r.body.order.status -eq 'paid') ("code=" + $r.code)
Check '记录实收与到账时间' ($r.body.order.offlinePaidAmount -eq $o1.pay -and $r.body.order.paidAt) ("amount=" + $r.body.order.offlinePaidAmount)
$r = Call 'POST' ("/api/admin/orders/" + $o1.id + "/receive") @{ amount = $o1.pay } $adm
Check '重复确认被拒' ($r.code -eq 400) ("code=" + $r.code)
$r = Call 'POST' ("/api/admin/orders/" + $o1.id + "/ship") @{ company = '自营配送'; no = 'HY001' } $adm
Check '确认后可发货' ($r.code -eq 200 -and $r.body.order.status -eq 'shipped') ("code=" + $r.code)

# 货到付款：可先发货，不能点我已转账
$r = Call 'POST' '/api/orders' @{ items = @(@{ productId = 'p1'; spec = $p1.spec; qty = 1 }); address = $addr; paymentMethod = 'offline'; offlineType = 'cod' } $cust
$o2 = $r.body.order
Check 'COD 下单成功' ($r.code -eq 200 -and $o2.offlineType -eq 'cod' -and $o2.payChannelText -eq '货到付款') ("code=" + $r.code)
$r = Call 'POST' ("/api/orders/" + $o2.id + "/claim-paid") $null $cust
Check 'COD 不能标记转账' ($r.code -eq 400) ("code=" + $r.code)
$r = Call 'POST' ("/api/admin/orders/" + $o2.id + "/ship") @{ company = '自营配送'; no = 'HY002' } $adm
Check 'COD 未收款可先发货' ($r.code -eq 200 -and $r.body.order.status -eq 'shipped') ("code=" + $r.code)
$r = Call 'POST' ("/api/admin/orders/" + $o2.id + "/receive") @{ amount = $o2.pay; method = '现金' } $adm
Check '签收后现金确认收款' ($r.code -eq 200 -and $r.body.order.paymentStatus -eq 'paid') ("code=" + $r.code)

# 补货提醒：同一天多笔拆单只算一次采购，不足以算出周期
$r = Call 'GET' '/api/me/replenish?horizon=7' $null $cust
Check '同日拆单不误判补货' ($r.code -eq 200 -and $r.body.count -eq 0) ("code=" + $r.code + ' count=' + $r.body.count)
$r = Call 'GET' '/api/admin/replenish?horizon=7' $null $adm
Check '后台补货看板可访问' ($r.code -eq 200 -and $r.body.count -eq 0) ("code=" + $r.code)

# 业务员端：只看自己名下客户
$r = Call 'POST' '/api/auth/login' @{ phone = '13600000004'; password = '123456' }
$sales = $r.body.token
$r = Call 'GET' '/api/sales/replenish?horizon=7' $null $sales
Check '业务员只能看自己客户' ($r.code -eq 200 -and (@($r.body.list | Where-Object { $_.phone -eq '13900000001' }).Count -eq 0)) ("code=" + $r.code + ' count=' + $r.body.count)

# 复购接口仍可用
$r = Call 'POST' '/api/me/reorder' @{ orderId = $o1.id } $cust
Check '再来一单可用' ($r.code -eq 200) ("code=" + $r.code)

# PWA
$r = Invoke-WebRequest ($Base + '/manifest.webmanifest') -UseBasicParsing -SkipHttpErrorCheck
$mf = [System.Text.Encoding]::UTF8.GetString($r.Content)
Check 'manifest 可访问' ($r.StatusCode -eq 200 -and $mf -match '"display"') ("code=" + $r.StatusCode)
Check 'manifest MIME 正确' ($r.Headers['Content-Type'] -match 'manifest\+json') ($r.Headers['Content-Type'])
Check 'manifest 无缓存' ($r.Headers['Cache-Control'] -match 'no-cache') ($r.Headers['Cache-Control'])
$r = Invoke-WebRequest ($Base + '/sw.js') -UseBasicParsing -SkipHttpErrorCheck
Check 'service worker 可访问' ($r.StatusCode -eq 200 -and $r.Content -match 'hy-v\d') ("code=" + $r.StatusCode)
$r = Invoke-WebRequest ($Base + '/images/icon-192.png') -UseBasicParsing -SkipHttpErrorCheck
Check '192 图标可访问' ($r.StatusCode -eq 200 -and $r.Headers['Content-Type'] -eq 'image/png') ("code=" + $r.StatusCode)
$r = Invoke-WebRequest ($Base + '/images/icon-512.png') -UseBasicParsing -SkipHttpErrorCheck
Check '512 图标可访问' ($r.StatusCode -eq 200) ("code=" + $r.StatusCode)
$r = Invoke-WebRequest ($Base + '/') -UseBasicParsing -SkipHttpErrorCheck
Check '首页引入 manifest' ($r.Content -match 'rel="manifest"') ''
Check '首页注册 service worker' ($r.Content -match "serviceWorker.register\('/sw.js'\)") ''
Check '首页引入二维码库' ($r.Content -match 'qrcode\.js') ''
$r = Invoke-WebRequest ($Base + '/sales') -UseBasicParsing -SkipHttpErrorCheck
Check '业务员端引入二维码库' ($r.Content -match 'qrcode\.js') ''
$r = Invoke-WebRequest ($Base + '/js/store.js') -UseBasicParsing -SkipHttpErrorCheck
Check '前台带海报生成函数' ($r.Content -match 'openPoster') ''
Check '前台带分享码捕获' ($r.Content -match 'hy_ref') ''
$r = Invoke-WebRequest ($Base + '/js/admin.js') -UseBasicParsing -SkipHttpErrorCheck
Check '后台带确认收款弹窗' ($r.Content -match 'doReceive') ''
Check '后台带补货提醒页' ($r.Content -match 'renderReplenish') ''

Write-Host ''
Write-Host ("通过 " + $pass + " / 失败 " + $fail)
if ($fail -gt 0) { exit 1 }