# 华阳自营商城 · ERP 数据同步（合汇世纪）
#
# 用途：从本地 ERP / 中间库读商品与批次库存，推到商城；把商城待回传订单导出成 CSV 交 ERP 开单。
# 依赖：PowerShell 7；连库读数据需要 SqlServer 模块（Install-Module SqlServer -Scope CurrentUser）。
# 用法示例：
#   .\sync.ps1 -Key <后台复制的密钥> -Mode All -SqlServer '192.168.1.10' -Database 'HHERP' -User 'mall_reader' -Password '***'
#   .\sync.ps1 -Key <密钥> -Mode Products -GoodsCsv .\in\goods.csv      # 没有库权限时用导出文件
#   .\sync.ps1 -Key <密钥> -Mode Orders                                  # 只导待回传订单
#   .\sync.ps1 -Key <密钥> -Mode All -DryRun                             # 只预览，不写商城

[CmdletBinding()]
param(
    [string]$BaseUrl = 'https://huayang-mall-production.up.railway.app',
    [Parameter(Mandatory = $true)][string]$Key,
    [ValidateSet('All', 'Products', 'Stock', 'Orders')][string]$Mode = 'All',

    # 数据源一：SQL Server（推荐）
    [string]$SqlServer,
    [string]$Database,
    [string]$User,
    [string]$Password,
    [string]$GoodsQuery = 'SELECT * FROM v_mall_goods',
    [string]$StockQuery = 'SELECT * FROM v_mall_stock',

    # 数据源二：ERP 导出的文件（无库权限时）
    [string]$GoodsCsv,
    [string]$StockCsv,
    [string]$GoodsJson,
    [string]$StockJson,

    [string]$OrderOutDir = (Join-Path $PSScriptRoot 'outbox'),
    [string]$LogDir = (Join-Path $PSScriptRoot 'logs'),
    [string]$StateFile = (Join-Path $PSScriptRoot 'state.json'),
    [int]$PageSize = 200,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $LogDir, $OrderOutDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd'
$LogFile = Join-Path $LogDir ("sync-{0}.log" -f $stamp)

function Write-Log([string]$msg, [string]$level = 'INFO') {
    $line = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $level, $msg
    Write-Host $line
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
}

function Get-Field($row, [string[]]$names) {
    foreach ($n in $names) {
        $p = $row.PSObject.Properties[$n]
        if ($p -and $null -ne $p.Value -and "$($p.Value)".Trim() -ne '') { return $p.Value }
    }
    return $null
}

function ConvertTo-DateText($v) {
    if ($null -eq $v -or "$v".Trim() -eq '') { return '' }
    try { return ([datetime]$v).ToString('yyyy-MM-dd') } catch { return '' }
}

function Invoke-HyApi {
    param([string]$Method, [string]$Path, $Body, [int]$Retry = 3)
    $uri = $BaseUrl.TrimEnd('/') + $Path
    $headers = @{ 'X-Integration-Key' = $Key; 'Accept' = 'application/json' }
    $json = $null
    if ($null -ne $Body) { $json = $Body | ConvertTo-Json -Depth 8 -Compress }
    for ($i = 1; $i -le $Retry; $i++) {
        try {
            if ($Method -eq 'GET') {
                return Invoke-RestMethod -Uri $uri -Method Get -Headers $headers -TimeoutSec 60
            }
            return Invoke-RestMethod -Uri $uri -Method $Method -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 120
        } catch {
            $code = 0
            if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
            # 4xx 是数据或密钥问题，重试没意义
            if ($code -ge 400 -and $code -lt 500) { throw }
            if ($i -eq $Retry) { throw }
            $wait = [math]::Pow(2, $i)
            Write-Log ("{0} 失败（{1}），{2}s 后第 {3} 次重试" -f $Path, $_.Exception.Message, $wait, ($i + 1)) 'WARN'
            Start-Sleep -Seconds $wait
        }
    }
}

function Get-ErpRows {
    param([string]$Query, [string]$Csv, [string]$Json)
    if ($Json) {
        if (-not (Test-Path -LiteralPath $Json)) { throw "找不到文件：$Json" }
        $raw = Get-Content -LiteralPath $Json -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($raw.items) { return $raw.items }
        return $raw
    }
    if ($Csv) {
        if (-not (Test-Path -LiteralPath $Csv)) { throw "找不到文件：$Csv" }
        return Import-Csv -LiteralPath $Csv -Encoding UTF8
    }
    if (-not $SqlServer -or -not $Database) { throw '没有数据源：请给 -SqlServer/-Database，或 -GoodsCsv/-GoodsJson' }
    if (-not (Get-Command Invoke-Sqlcmd -ErrorAction SilentlyContinue)) {
        throw '缺少 SqlServer 模块：请先执行 Install-Module SqlServer -Scope CurrentUser'
    }
    $p = @{ ServerInstance = $SqlServer; Database = $Database; Query = $Query; TrustServerCertificate = $true }
    if ($User) { $p.Username = $User; $p.Password = $Password }
    else { $p.TrustServerCertificate = $true }
    return Invoke-Sqlcmd @p
}

function Convert-GoodsRows($rows) {
    $out = @()
    foreach ($r in $rows) {
        $code = Get-Field $r @('erpCode', '商品编码', 'GoodsCode', 'Code', '商品编号')
        if (-not $code) { continue }
        $out += [ordered]@{
            erpCode      = "$code".Trim()
            name         = "$(Get-Field $r @('name','商品名称','GoodsName','品名'))".Trim()
            spec         = "$(Get-Field $r @('spec','规格','Standard','规格型号'))".Trim()
            price        = [double]("0" + (Get-Field $r @('price','批发价','SalePrice','售价')))
            cost         = [double]("0" + (Get-Field $r @('cost','成本价','CostPrice','进价')))
            marketPrice  = [double]("0" + (Get-Field $r @('marketPrice','零售价','MarketPrice')))
            category     = "$(Get-Field $r @('category','分类','Class','类别'))".Trim()
            approvalNo   = "$(Get-Field $r @('approvalNo','批准文号','ApprovalNo'))".Trim()
            manufacturer = "$(Get-Field $r @('manufacturer','生产厂家','Manufacturer','厂家'))".Trim()
            barcode      = "$(Get-Field $r @('barcode','条码','Barcode'))".Trim()
            status       = if ("$(Get-Field $r @('status','状态','停用'))" -match '停用|off|0') { 'off' } else { 'on' }
        }
    }
    return $out
}

function Convert-StockRows($rows) {
    $out = @()
    foreach ($r in $rows) {
        $code = Get-Field $r @('erpCode', '商品编码', 'GoodsCode', 'Code', '商品编号')
        $batch = Get-Field $r @('batchNo', '批号', 'BatchNo', '生产批号')
        $expire = ConvertTo-DateText (Get-Field $r @('expireDate', '有效期', 'ExpireDate', '有效期至'))
        if (-not $code -or -not $batch -or -not $expire) { continue }
        $out += [ordered]@{
            erpCode    = "$code".Trim()
            spec       = "$(Get-Field $r @('spec','规格','Standard','规格型号'))".Trim()
            batchNo    = "$batch".Trim()
            prodDate   = ConvertTo-DateText (Get-Field $r @('prodDate','生产日期','ProdDate'))
            expireDate = $expire
            qty        = [double]("0" + (Get-Field $r @('qty','数量','Qty','库存数量')))
        }
    }
    return $out
}

function Send-Batches {
    param([array]$Items, [string]$Path)
    $total = $Items.Count
    if ($total -eq 0) { Write-Log '没有可推送的数据' 'WARN'; return }
    $sum = @{ created = 0; updated = 0; specsAdded = 0; specs = 0; batches = 0; errors = @() }
    for ($i = 0; $i -lt $total; $i += $PageSize) {
        $chunk = $Items[$i..([math]::Min($i + $PageSize - 1, $total - 1))]
        if ($DryRun) {
            $preview = Join-Path $LogDir ("dryrun-{0}.json" -f (Split-Path $Path -Leaf).Replace('/', '-'))
            @{ items = $chunk } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $preview -Encoding UTF8
            Write-Log ("[DryRun] {0} 条 -> {1}" -f $chunk.Count, $preview)
            continue
        }
        $res = Invoke-HyApi -Method POST -Path $Path -Body @{ items = $chunk }
        foreach ($k in @('created', 'updated', 'specsAdded', 'specs', 'batches')) {
            if ($null -ne $res.$k) { $sum[$k] += [int]$res.$k }
        }
        if ($res.errors) { $sum.errors += $res.errors }
        Write-Log ("已推送 {0}/{1} 条" -f ([math]::Min($i + $PageSize, $total)), $total)
    }
    if ($sum.errors.Count) {
        Write-Log ("有 {0} 条被商城拒绝，前 5 条：{1}" -f $sum.errors.Count, (($sum.errors | Select-Object -First 5) -join '；')) 'WARN'
    }
    return $sum
}

function Save-State([hashtable]$patch) {
    $st = @{}
    if (Test-Path -LiteralPath $StateFile) {
        try { (Get-Content -LiteralPath $StateFile -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $st[$_.Name] = $_.Value } } catch { }
    }
    foreach ($k in $patch.Keys) { $st[$k] = $patch[$k] }
    $st | ConvertTo-Json | Set-Content -LiteralPath $StateFile -Encoding UTF8
}

function Invoke-Orders {
    $res = Invoke-HyApi -Method GET -Path ("/api/integration/orders/pending?limit={0}" -f $PageSize)
    $list = @($res.list)
    if ($list.Count -eq 0) { Write-Log '没有待回传订单'; return }
    $file = Join-Path $OrderOutDir ("mall-orders-{0}.csv" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
    $rows = @()
    foreach ($o in $list) {
        foreach ($it in $o.items) {
            $rows += [pscustomobject]@{
                商城单号   = $o.orderNo
                下单时间   = $o.createdAt
                客户编码   = $o.customer.erpCode
                客户名称   = $o.customer.company
                联系人     = $o.customer.name
                商品编码   = $it.erpCode
                商品名称   = $it.name
                规格       = $it.spec
                批号       = $it.batchNo
                有效期     = $it.expireDate
                数量       = $it.qty
                单价       = $it.price
                金额       = $it.amount
                成本       = $it.cost
                结算方式   = $o.payChannelText
                金额合计   = $o.pay
                业务员     = $o.salesName
                备注       = $o.remark
            }
        }
    }
    $rows | Export-Csv -LiteralPath $file -NoTypeInformation -Encoding UTF8
    Write-Log ("待回传订单 {0} 张，已导出 {1}" -f $list.Count, $file)
    Write-Log 'ERP 开单成功后，用 ack.ps1 回执，否则下一轮还会重复导出'
    return $file
}

# ---------------- 主流程 ----------------
Write-Log ("开始同步：{0}，模式 {1}{2}" -f $BaseUrl, $Mode, $(if ($DryRun) { '（DryRun）' } else { '' }))
try {
    $health = Invoke-HyApi -Method GET -Path '/api/integration/health'
    Write-Log ("联通正常：商城商品 {0} 个、批次 {1} 个、待回传 {2} 单" -f $health.products, $health.batches, $health.pendingOrders)
} catch {
    Write-Log ("联通失败：{0}" -f $_.Exception.Message) 'ERROR'
    throw
}

if ($Mode -in @('All', 'Products')) {
    $rows = Get-ErpRows -Query $GoodsQuery -Csv $GoodsCsv -Json $GoodsJson
    $items = Convert-GoodsRows $rows
    Write-Log ("ERP 商品行 {0} 条，可推送 {1} 条" -f @($rows).Count, $items.Count)
    $r = Send-Batches -Items $items -Path '/api/integration/products/upsert'
    if ($r) { Write-Log ("商品：新增 {0}、更新 {1}、加规格 {2}、失败 {3}" -f $r.created, $r.updated, $r.specsAdded, $r.errors.Count) }
    Save-State @{ lastProducts = (Get-Date).ToString('s') }
}

if ($Mode -in @('All', 'Stock')) {
    $rows = Get-ErpRows -Query $StockQuery -Csv $StockCsv -Json $StockJson
    $items = Convert-StockRows $rows
    Write-Log ("ERP 批次行 {0} 条，可推送 {1} 条" -f @($rows).Count, $items.Count)
    $r = Send-Batches -Items $items -Path '/api/integration/stock/sync'
    if ($r) { Write-Log ("库存：{0} 个规格 / {1} 个批次，失败 {2}" -f $r.specs, $r.batches, $r.errors.Count) }
    Save-State @{ lastStock = (Get-Date).ToString('s') }
}

if ($Mode -in @('All', 'Orders')) {
    Invoke-Orders | Out-Null
}

Write-Log '同步结束'