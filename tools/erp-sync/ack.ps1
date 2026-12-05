# 订单回执：ERP 开单成功后调用，避免订单被反复导出
# 用法：.\ack.ps1 -Key <密钥> -OrderNo HY2026120500012 -ErpOrderNo XSD-20261205-0007
[CmdletBinding()]
param(
    [string]$BaseUrl = 'https://huayang-mall-production.up.railway.app',
    [Parameter(Mandatory = $true)][string]$Key,
    [Parameter(Mandatory = $true)][string]$OrderNo,
    [Parameter(Mandatory = $true)][string]$ErpOrderNo
)

$uri = $BaseUrl.TrimEnd('/') + '/api/integration/orders/' + [uri]::EscapeDataString($OrderNo) + '/ack'
$body = @{ erpOrderNo = $ErpOrderNo } | ConvertTo-Json -Compress
$r = Invoke-RestMethod -Uri $uri -Method Post -Headers @{ 'X-Integration-Key' = $Key } `
    -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 30
Write-Host ("已回执：商城单号 {0} → ERP 单号 {1}（{2}）" -f $r.orderNo, $r.erpOrderNo, $r.ackAt) -ForegroundColor Green