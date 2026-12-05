# ERP 同步工具（合汇世纪）

本地一台常开的 Windows 跑这个脚本，就能把 ERP 的商品、批次库存推到商城，并把商城订单导成 ERP 可读的 CSV。**不需要公网 IP，也不需要给 ERP 开端口**，全程只靠本机出站 HTTPS。

## 一、准备工作

1. 商城后台 → 店铺设置 → **ERP 数据对接**，复制「接口地址」和「对接密钥」。
2. 在 ERP 的 SQL Server 上执行 `erp-views.sql`，把三个视图里的 `[dbo].[商品档案]` 等占位表名换成合汇世纪的真实表（名字由厂商给的数据字典决定，字段别名不要改）。
3. 给同步账号开只读权限：`db_datareader` 足够，回写中间表再加 `db_datawriter`。
4. 本机装 SqlServer 模块（只需一次）：

```powershell
Install-Module SqlServer -Scope CurrentUser -Force
```

## 二、先手工跑一遍

```powershell
cd 自营商城\tools\erp-sync

# 只预览，不写商城：把要推的 JSON 落在 logs\ 下
.\sync.ps1 -Key <密钥> -Mode Products -GoodsCsv .\samples\goods.csv -DryRun

# 真推商品与库存（用样例文件验证链路）
.\sync.ps1 -Key <密钥> -Mode All -GoodsCsv .\samples\goods.csv -StockCsv .\samples\stock.csv

# 接真实库
.\sync.ps1 -Key <密钥> -Mode All -SqlServer 192.168.1.10 -Database HHERP -User mall_reader -Password '***'
```

跑完回后台看「ERP 数据对接」面板：商品同步 / 库存同步时间会更新，日志里能看到条数。

## 三、挂计划任务（每 5 分钟）

```powershell
$act = New-ScheduledTaskAction -Execute 'pwsh.exe' `
  -Argument '-NoProfile -File "C:\华阳\erp-sync\sync.ps1" -Key <密钥> -Mode All -SqlServer 192.168.1.10 -Database HHERP -User mall_reader -Password ***'
$trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName 'HuayangErpSync' -Action $act -Trigger $trg -RunLevel Highest
```

库存改动频繁的话，把 `-Mode Stock` 单独再挂一个 1 分钟的任务；商品主数据 30 分钟一次就够。

## 四、订单回传

`-Mode Orders` 会调 `/api/integration/orders/pending`，把待回传订单导出到 `outbox\mall-orders-*.csv`（一行一个明细，含批号、效期、成本）。

ERP 开单成功后**必须回执**，否则下一轮还会重复导出：

```powershell
.\ack.ps1 -Key <密钥> -OrderNo HY2026120500012 -ErpOrderNo XSD-20261205-0007
```

如果合汇世纪愿意做中间表自动开单，就改成写入 `mall_order` / `mall_order_item`，写成功后调一次 `ack.ps1`；这一步属于 P2，等视图跑通再谈。

## 五、字段对照（改视图时对着看）

| 商城字段 | 含义 | 取值来源示例 |
| --- | --- | --- |
| `erpCode` | 商品编码，唯一键 | 商品档案.商品编码 |
| `spec` | 规格名，必须与商城规格一致 | 商品档案.规格型号 |
| `price` / `cost` | 批发价 / 成本价 | 批发价 / 成本价（没有成本给 0，商城按 72% 估） |
| `category` | 商城分类名 | 常备用药 / 滋补保健 / 医疗器械 / 母婴护理 / 个护清洁 / 健康食品 |
| `status` | `on` 上架、`off` 下架 | 停用标志 |
| `batchNo` / `expireDate` / `qty` | 批号 / 有效期 / 可销数量 | 批次库存表 |
| `erpOrderNo` | ERP 单据号 | 开单后回执用 |

## 六、常见问题

- **401 对接密钥无效**：后台重置过密钥，改 `-Key` 后重跑。
- **未建档，请先同步商品**：库存里出现了新编码，先跑 `-Mode Products`，或确认 ERP 商品是否已停用。
- **有效期格式应为 YYYY-MM-DD**：ERP 里存成 `2027/12/31` 或 `20271231`，在视图里 `CONVERT(date, ...)` 转一下。
- **库存变 0**：这是覆盖式同步，ERP 里该批次数量为 0 就会把商城的批次清掉；如果误操作，去后台库存页手工补批次。
- **订单导出了两遍**：没回执。ERP 开单后跑 `ack.ps1`。

## 七、安全

- 密钥只存在商城数据库里，后台可见；泄露就在后台点「重置」。
- 同步账号只给 `db_datareader`，不要用 sa。
- 脚本日志里不打印密钥，也不打印 ERP 密码（计划任务参数里除外，建议用 Windows 凭据管理器或受限账号运行）。