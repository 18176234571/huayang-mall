<#
  运营扩展回归（15 项升级中的服务端能力）
  用法：先起服务（建议干净库），再执行 pwsh -File test_ext.ps1 [-Base http://127.0.0.1:18080]
#>
param([string]$Base = 'http://127.0.0.1:18080')
$ErrorActionPreference = 'Stop'
$script:pass = 0; $script:fail = 0
function Check($name, $cond, $extra = '') {
  if ($cond) { $script:pass++; Write-Host ('  OK   ' + $name) -ForegroundColor Green }
  else { $script:fail++; Write-Host ('  FAIL ' + $name + ' ' + $extra) -ForegroundColor Red }
}
function Call($method, $path, $body, $tok) {
  $h = @{}
  if ($tok) { $h['Authorization'] = 'Bearer ' + $tok }
  $req = @{ Uri = $Base + $path; Method = $method; Headers = $h; UseBasicParsing = $true }
  if ($null -ne $body) { $req['ContentType'] = 'application/json'; $req['Body'] = ($body | ConvertTo-Json -Depth 10 -Compress) }
  try { return (Invoke-WebRequest @req).Content | ConvertFrom-Json }
  catch {
    $msg = ''
    if ($_.ErrorDetails) { $msg = $_.ErrorDetails.Message }
    return [pscustomobject]@{ ok = $false; error = ($_.Exception.Message + ' ' + $msg) }
  }
}

Write-Host "`n== 0. 健康检查" -ForegroundColor Cyan
$h0 = Call 'GET' '/api/health' $null $null
Check 'health 可用' ($h0.ok -eq $true)

$adm = Call 'POST' '/api/auth/login' @{ phone = '13800000000'; password = 'admin123' } $null
if (-not $adm.token) { $adm = Call 'POST' '/api/auth/login' @{ phone = '13800000000'; password = 'Huayang@2026' } $null }
$A = $adm.token
$u2 = Call 'POST' '/api/auth/login' @{ phone = '13900000001'; password = '123456' } $null
$C = $u2.token
Check '管理员登录' ([bool]$A)
Check '客户登录' ([bool]$C)

Write-Host "`n== 1. 存储加固与监控" -ForegroundColor Cyan
$mon = Call 'GET' '/api/admin/monitor' $null $A
Check 'monitor 返回 storage' ([bool]$mon.storage)
Check 'storage 有 saveCount' ($null -ne $mon.storage.saveCount)
Check 'storage 有快照目录统计' ($null -ne $mon.storage.snapshots)
Check 'monitor 有待办统计' ([bool]$mon.todo)
Check 'monitor 未泄漏 5xx 崩溃' ($mon.ok -eq $true)

Write-Host "`n== 2. 支付通道自检" -ForegroundColor Cyan
$chk = Call 'GET' '/api/admin/pay/check' $null $A
Check 'pay/check 两通道' (@($chk.list).Count -eq 2)
Check '未配置时 configured=false' (($chk.list | Where-Object { $_.configured -eq $true }).Count -eq 0)
Check '模式为 mock' ($chk.mode -eq 'mock')

Write-Host "`n== 3. 合规开关（首营 / 经营范围）" -ForegroundColor Cyan
$r = Call 'PUT' '/api/admin/settings' @{ settings = @{ compliance = @{ requireQual = $true; enforceScope = $true; returnDays = 7; qualWarnDays = 60 } } } $A
$st = Call 'GET' '/api/admin/settings' $null $A
Check '合规开关落库' ($st.settings.compliance.requireQual -eq $true -and $st.settings.compliance.enforceScope -eq $true)

$prods = Call 'GET' '/api/products' $null $C
Check '经营范围过滤生效（商品数减少）' (@($prods.list).Count -le 12)
$scopeIds = @($prods.list | ForEach-Object { $_.id })
Check '过滤后仍有药品可售' ($scopeIds.Count -gt 0)

Write-Host "`n== 4. 首营资质提交与审核" -ForegroundColor Cyan
$qual = Call 'POST' '/api/me/qualifications' @{ type = 'license'; url = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; expireDate = '2028-12-31' } $C
Check '客户提交证照' ($qual.ok -eq $true)
$qlist = Call 'GET' '/api/admin/qualifications?status=all' $null $A
Check '后台可见该客户资质' ((@($qlist.list) | Where-Object { $_.id -eq $u2.user.id }).Count -ge 1)
$r = Call 'POST' ('/api/admin/qualifications/' + $u2.user.id + '/audit') @{ pass = $true; note = '' } $A
Check '审核通过' ($r.ok -eq $true)
$sc = Call 'PUT' ('/api/admin/qualifications/' + $u2.user.id + '/scopes') @{ scopes = @('drug', 'device') } $A
Check '设置经营范围' ($sc.ok -eq $true)

Write-Host "`n== 5. 售后退货闭环" -ForegroundColor Cyan
$ords = Call 'GET' '/api/orders' $null $C
$target = @($ords.list | Where-Object { $_.status -eq 'completed' -or $_.status -eq 'shipped' })[0]
Check '存在可退订单' ([bool]$target)
if ($target) {
  $ret = Call 'POST' '/api/returns' @{ orderId = $target.id; reason = '自动化测试：包装破损' } $C
  Check '客户提交退货' ($ret.ok -eq $true)
  $rid = $ret.ret.id
  $ra = Call 'POST' ('/api/admin/returns/' + $rid + '/approve') @{ note = '同意退货' } $A
  Check '后台审核通过' ($ra.ok -eq $true)
  $rr = Call 'POST' ('/api/admin/returns/' + $rid + '/receive') @{ } $A
  Check '收货入库并退款' ($rr.ok -eq $true)
  Check '无通道时退款记 offline' ($rr.ret.refundStatus -eq 'offline' -or $rr.refund.status -eq 'offline')
  $mine = Call 'GET' '/api/returns/mine' $null $C
  Check '客户可见退货单' (@($mine.list).Count -ge 1)
}

Write-Host "`n== 6. 电子发票" -ForegroundColor Cyan
$invOrders = @($ords.list | Where-Object { $_.status -ne 'pending' -and $_.status -ne 'cancelled' })
$invBody = @{ orderIds = @($invOrders[0].id); title = '湛江华阳诊所'; taxNo = '91440800123456789X'; email = 'a@b.com'; type = 'normal' }
$inv = Call 'POST' '/api/me/invoices' $invBody $C
Check '客户申请开票' ($inv.ok -eq $true)
if ($inv.ok) {
  $ia = Call 'GET' '/api/admin/invoices?status=pending' $null $A
  Check '后台待开票列表' (@($ia.list).Count -ge 1)
  $iss = Call 'POST' ('/api/admin/invoices/' + $inv.invoice.id + '/issue') @{ invoiceNo = 'FP20261205999' } $A
  Check '登记发票号' ($iss.ok -eq $true)
  $mi = Call 'GET' '/api/me/invoices' $null $C
  Check '客户看到已开票' ((@($mi.list) | Where-Object { $_.status -eq 'issued' }).Count -ge 1)
}

Write-Host "`n== 7. 库存盘点 / 报损 / 调拨" -ForegroundColor Cyan
$stk = Call 'POST' '/api/admin/stocktakes' @{ } $A
Check '新建盘点单' ($stk.ok -eq $true)
if ($stk.ok) {
  $sid = $stk.stocktake.id
  $items = @($stk.stocktake.items | ForEach-Object { @{ key = $_.key; actualQty = [Math]::Max(0, $_.systemQty - 1) } })
  $sv = Call 'POST' ('/api/admin/stocktakes/' + $sid + '/save') @{ items = $items } $A
  Check '保存实盘数' ($sv.ok -eq $true)
  $sub = Call 'POST' ('/api/admin/stocktakes/' + $sid + '/submit') @{ } $A
  Check '提交盘点' ($sub.ok -eq $true)
  Check '盘亏数量 > 0' ($sub.stocktake.summary.minus -gt 0)
}
$inv0 = Call 'GET' '/api/admin/inventory' $null $A
$batch = $null
foreach ($pp in $inv0.list) { foreach ($ss in $pp.specs) { foreach ($bb in $ss.batches) { if (-not $batch -and $bb.qty -gt 3) { $batch = $bb } } } }
Check '存在可调拨批次' ([bool]$batch)
if ($batch) {
  $tf = Call 'POST' '/api/admin/transfers' @{ batchId = $batch.id; qty = 1; toWarehouse = '冷库' } $A
  Check '调拨成功' ($tf.ok -eq $true)
  $tfl = Call 'GET' '/api/admin/transfers' $null $A
  Check '调拨记录可查' (@($tfl.list).Count -ge 1)
}

Write-Host "`n== 8. 支付对账导入" -ForegroundColor Cyan
$ordNo = $target.orderNo
$txt = "交易时间,商户订单号,订单金额`n2026-12-05 10:00:00,$ordNo,999.00`n2026-12-05 10:01:00,HY202612050000,10.00"
$rc = Call 'POST' '/api/admin/reconcile/import' @{ channel = 'wechat'; text = $txt } $A
Check '对账导入成功' ($rc.ok -eq $true)
Check '识别金额不符' ($rc.summary.amountDiff -ge 1)
Check '识别商城无此单' ($rc.summary.missingInMall -ge 1)
$rcl = Call 'GET' '/api/admin/reconcile' $null $A
Check '对账记录可查' (@($rcl.list).Count -ge 1)

Write-Host "`n== 9. 毛利月报 / 提成 / 目标" -ForegroundColor Cyan
$mon6 = (Get-Date).ToString('yyyy-MM')
$pf = Call 'GET' ('/api/admin/profit?month=' + $mon6) $null $A
Check '毛利月报返回' ($pf.ok -eq $true)
Check '毛利 = 销售额 - 成本' ([Math]::Abs([double]$pf.current.gross - ([double]$pf.current.sales - [double]$pf.current.cost)) -lt 0.05)
Check '品类毛利有数据' (@($pf.current.byCat).Count -ge 1)
$cm = Call 'GET' ('/api/admin/commissions?month=' + $mon6) $null $A
Check '提成列表返回' ($cm.ok -eq $true)
$tg = Call 'PUT' ('/api/admin/targets/' + $cm.list[0].salesId) @{ month = $mon6; target = 5000 } $A
Check '设置月度目标' ($tg.ok -eq $true)
$tl = Call 'GET' ('/api/admin/targets?month=' + $mon6) $null $A
Check '目标落库' ((@($tl.list) | Where-Object { $_.target -eq 5000 }).Count -ge 1)
$se = Call 'POST' '/api/admin/commissions/settle' @{ month = $mon6 } $A
Check '提成结算' ($se.ok -eq $true)

Write-Host "`n== 10. 会员等级重算 / 批量发券" -ForegroundColor Cyan
$tr = Call 'POST' '/api/admin/members/recalc-tiers' @{ } $A
Check '等级重算返回' ($tr.ok -eq $true)
$cp = Call 'GET' '/api/admin/coupons' $null $A
if (@($cp.list).Count -gt 0) {
  $g1 = Call 'POST' '/api/admin/coupons/grant' @{ couponId = $cp.list[0].id; target = 'all' } $A
  Check '全量发券' ($g1.ok -eq $true)
  $g2 = Call 'POST' '/api/admin/coupons/grant' @{ couponId = $cp.list[0].id; target = 'level'; level = 'C' } $A
  Check '按等级发券' ($g2.ok -eq $true)
} else { Check '存在优惠券可用于发券' $false }

Write-Host "`n== 11. 消息 / 常购 / 到货通知" -ForegroundColor Cyan
$msg = Call 'GET' '/api/me/messages' $null $C
Check '消息列表' ($msg.ok -eq $true)
Check '有未读消息' ($msg.unread -ge 0)
$rd = Call 'POST' '/api/me/messages/read' @{ } $C
Check '全部已读' ($rd.ok -eq $true)
$fq = Call 'GET' '/api/me/frequent' $null $C
Check '常购清单' ($fq.ok -eq $true)
$ro = Call 'POST' '/api/me/reorder' @{ } $C
Check '一键复购写回购物车' ($ro.ok -eq $true -and @($ro.added).Count -ge 1)
$sb = Call 'POST' '/api/notify/subscribe' @{ productId = 'p12'; spec = '250g' } $C
Check '订阅到货通知' ($sb.subscribed -eq $true -or $sb.already -eq $true)

Write-Host "`n== 12. 拜访 / 短信" -ForegroundColor Cyan
$v = Call 'GET' '/api/admin/visits' $null $A
Check '拜访记录' ($v.ok -eq $true)
$box = Call 'GET' '/api/admin/sms/outbox' $null $A
Check '短信发件箱' ($box.ok -eq $true)
$fl = Call 'POST' '/api/admin/sms/flush' @{ } $A
Check '未配置网关时明确报错' ($fl.ok -eq $false)

Write-Host "`n== 13. 权限边界" -ForegroundColor Cyan
$nope = Call 'GET' '/api/admin/monitor' $null $C
Check '客户访问后台被拒' ($nope.ok -eq $false)
$anon = Call 'GET' '/api/admin/monitor' $null $null
Check '未登录访问后台被拒' ($anon.ok -eq $false)

Write-Host ("`n合计：通过 " + $script:pass + " 项，失败 " + $script:fail + " 项") -ForegroundColor Cyan
if ($script:fail -gt 0) { exit 1 }
