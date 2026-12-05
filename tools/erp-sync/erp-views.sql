/* ==================================================================
   华阳自营商城 × 合汇世纪 ERP · 数据库对接脚本（SQL Server）
   用途：
     1) 建 3 个只读视图，供本地 sync.ps1 取数（商品 / 批次库存 / 客户）
     2) 建 2 张订单中间表，供 ERP 开单程序读取商城推来的订单
   执行位置：ERP 所在 SQL Server 实例，建议单独建库 HY_MALL_INT
   执行账号：需 CREATE VIEW / CREATE TABLE 权限（由 ERP 厂商或贵司 DBA 执行）

   ⚠ 下面所有 [dbo].[商品档案] 之类的表名、字段名都是【占位】，
     必须按合汇世纪的实际数据字典替换。字段别名（AS 后面的名字）不要改，
     改了会导致 sync.ps1 读不到。
   ================================================================== */

IF DB_ID('HY_MALL_INT') IS NULL
    CREATE DATABASE HY_MALL_INT;
GO
USE HY_MALL_INT;
GO

/* ---------------- 1. 商品主数据视图 ---------------- */
CREATE OR ALTER VIEW v_mall_goods AS
SELECT
    LTRIM(RTRIM(g.[商品编码]))              AS erpCode,        -- 必须是 ERP 里的唯一商品编码
    LTRIM(RTRIM(g.[商品名称]))              AS name,
    LTRIM(RTRIM(g.[规格型号]))              AS spec,
    ISNULL(g.[批发价], 0)                   AS price,
    ISNULL(g.[成本价], 0)                   AS cost,           -- 没有成本字段就先给 0，商城会按售价 72% 估
    ISNULL(g.[零售价], 0)                   AS marketPrice,
    LTRIM(RTRIM(g.[类别名称]))              AS category,       -- 与商城分类同名：常备用药/滋补保健/医疗器械/母婴护理/个护清洁/健康食品
    LTRIM(RTRIM(g.[批准文号]))              AS approvalNo,
    LTRIM(RTRIM(g.[生产厂家]))              AS manufacturer,
    LTRIM(RTRIM(g.[条形码]))                AS barcode,
    CASE WHEN g.[停用标志] = 1 THEN 'off' ELSE 'on' END AS status,
    g.[修改时间]                            AS updateTime
FROM [dbo].[商品档案] g
WHERE g.[删除标志] = 0;
GO

/* ---------------- 2. 批次库存视图（WMS 与 ERP 二选一，以实际扣减库存的库为准） ---------------- */
CREATE OR ALTER VIEW v_mall_stock AS
SELECT
    LTRIM(RTRIM(s.[商品编码]))              AS erpCode,
    LTRIM(RTRIM(s.[规格型号]))              AS spec,
    LTRIM(RTRIM(s.[批号]))                  AS batchNo,
    s.[生产日期]                            AS prodDate,
    s.[有效期至]                            AS expireDate,
    ISNULL(s.[可销数量], 0)                 AS qty,            -- 只给可销（已减锁定/已拣未发）
    s.[仓库名称]                            AS warehouse,
    s.[修改时间]                            AS updateTime
FROM [dbo].[批次库存] s
WHERE s.[可销数量] > 0
  AND s.[有效期至] >= DATEADD(DAY, -30, GETDATE());   -- 过期批次商城自己会拦，这里不送也行
GO

/* ---------------- 3. 客户视图（P1 阶段用） ---------------- */
CREATE OR ALTER VIEW v_mall_customer AS
SELECT
    LTRIM(RTRIM(c.[客户编码]))              AS erpCode,
    LTRIM(RTRIM(c.[客户名称]))              AS company,
    LTRIM(RTRIM(c.[联系人]))                AS name,
    LTRIM(RTRIM(c.[手机号]))                AS phone,
    ISNULL(c.[信用额度], 0)                 AS creditLimit,
    ISNULL(c.[账期天数], 0)                 AS creditDays,
    LTRIM(RTRIM(c.[许可证号]))              AS licenseNo,
    LTRIM(RTRIM(c.[业务员编码]))            AS salesCode
FROM [dbo].[客户档案] c
WHERE c.[删除标志] = 0;
GO

/* ---------------- 4. 订单中间表：商城写、ERP 读 ---------------- */
IF OBJECT_ID('dbo.mall_order', 'U') IS NULL
CREATE TABLE dbo.mall_order (
    orderNo        VARCHAR(32)    NOT NULL PRIMARY KEY,   -- 商城单号，幂等键
    createdAt      DATETIME2(0)   NOT NULL,
    customerCode   VARCHAR(40)    NULL,                   -- 空表示商城客户尚未在 ERP 建档，需人工处理
    customerName   NVARCHAR(100)  NULL,
    contactName    NVARCHAR(40)   NULL,
    phone          VARCHAR(20)    NULL,
    totalAmount    DECIMAL(18,2)  NOT NULL,
    payAmount      DECIMAL(18,2)  NOT NULL,
    payMethod      NVARCHAR(20)   NULL,                   -- 月结 / 微信支付 / 支付宝 / 在线支付
    payTradeNo     VARCHAR(64)    NULL,                   -- 在线支付流水号
    salesName      NVARCHAR(40)   NULL,
    remark         NVARCHAR(200)  NULL,
    status         TINYINT        NOT NULL DEFAULT 0,     -- 0 待处理 1 已开单 2 失败
    erpOrderNo     VARCHAR(40)    NULL,                   -- ERP 开单后回写，商城据此停止重复导出
    errorMsg       NVARCHAR(200)  NULL,
    importedAt     DATETIME2(0)   NULL
);
GO

IF OBJECT_ID('dbo.mall_order_item', 'U') IS NULL
CREATE TABLE dbo.mall_order_item (
    id           INT IDENTITY(1,1) PRIMARY KEY,
    orderNo      VARCHAR(32)    NOT NULL,
    productCode  VARCHAR(40)    NULL,
    productName  NVARCHAR(100)  NULL,
    spec         NVARCHAR(80)   NULL,
    batchNo      VARCHAR(40)    NULL,
    expireDate   DATE           NULL,
    qty          DECIMAL(18,2)  NOT NULL,
    price        DECIMAL(18,2)  NOT NULL,
    amount       DECIMAL(18,2)  NOT NULL,
    cost         DECIMAL(18,2)  NULL
);
GO

/* ---------------- 5. 验收自检 ---------------- */
-- 三个视图各跑一次，确认行数与字段别名
-- SELECT TOP 5 * FROM v_mall_goods;
-- SELECT TOP 5 * FROM v_mall_stock;
-- SELECT COUNT(*) AS goods FROM v_mall_goods;

-- 权限：给同步账号只读权限（示例账号 mall_reader）
-- CREATE LOGIN mall_reader WITH PASSWORD = '改成强密码', CHECK_POLICY = ON;
-- CREATE USER mall_reader FOR LOGIN mall_reader;
-- ALTER ROLE db_datareader ADD MEMBER mall_reader;
-- 中间表若要直接写入，再给 db_datawriter；否则由 ERP 侧程序读表开单即可。