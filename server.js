/**
 * 华阳自营商城 · 平台服务端
 * 零依赖：Node 原生 http + JSON 文件存储，双击「启动商城.bat」即可运行
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const TZ = require('./server-tz');   // 北京时间口径：容器 UTC 也不会把日期算错

const PORT = Number(process.env.PORT || 8080);
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
/* 上传目录可指向持久卷（如 Railway Volume 的 /data/uploads），URL 仍是 /images/uploads/xxx */
const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(ROOT, 'public', 'images', 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SECRET = 'huayang-mall-2026';
/* 下单防重复：key=客户+请求体指纹，8 秒内相同请求返回同一笔订单 */
const ORDER_DEDUPE = new Map();
/* 静态文本资源 gzip 结果缓存：key=路径+mtime+大小 */
const GZIP_CACHE = new Map();

/* 主体信息：单据抬头与对外文书统一使用（后台「店铺设置」可改，环境变量仅作初始值） */
const COMPANY_NAME = process.env.COMPANY_NAME || '广东华阳药业有限公司';
const COMPANY_LICENSE = process.env.COMPANY_LICENSE || '';
function companyOf() {
  const s = db.settings || {};
  return {
    name: String(s.companyName || COMPANY_NAME).trim() || COMPANY_NAME,
    license: String(s.companyLicense || COMPANY_LICENSE).trim()
  };
}

/* 效期口径：需在数据初始化前定义（种子与迁移都会用到） */
const DAY_MS = 86400000;
const EXPIRY_WARN_DAYS = 180;   // 6 个月内：预警
const EXPIRY_DANGER_DAYS = 90;  // 3 个月内：重点催销

/* ------------------------------------------------------------------ 存储 */
function nowISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString();
}

function hash(pwd) {
  return crypto.createHash('sha256').update(pwd + '::huayang').digest('hex');
}

function seedDB() {
  const cats = [
    { id: 'c1', name: '常备用药', icon: '💊', desc: '家庭常备 · OTC 非处方药', sort: 1 },
    { id: 'c2', name: '滋补保健', icon: '🌿', desc: '营养补充 · 日常调理', sort: 2 },
    { id: 'c3', name: '医疗器械', icon: '🩺', desc: '家用检测 · 防护用品', sort: 3 },
    { id: 'c4', name: '母婴护理', icon: '🍼', desc: '宝宝专用 · 温和安全', sort: 4 },
    { id: 'c5', name: '个护清洁', icon: '🧼', desc: '口腔护理 · 手部清洁', sort: 5 },
    { id: 'c6', name: '健康食品', icon: '🍯', desc: '天然食材 · 轻养生', sort: 6 }
  ];

  const P = (o) => Object.assign({
    status: 'on', brand: '华阳严选', specs: [], detail: [], params: [], tags: [], createdAt: nowISO(-20)
  }, o);

  const products = [
    P({
      id: 'p1', name: '布洛芬缓释胶囊', sub: '0.3g×20粒 · 缓解轻中度疼痛', catId: 'c1', brand: '华阳严选',
      price: 19.9, marketPrice: 26.8, stock: 320, sales: 1860, img: '/images/p1.jpg',
      tags: ['OTC', '24小时发货', '正品保障'],
      specs: [{ name: '0.3g×20粒/盒', price: 19.9, stock: 200 }, { name: '0.3g×20粒×3盒', price: 52.0, stock: 120 }],
      params: [['批准文号', '国药准字H20260001'], ['生产企业', '华阳制药有限公司'], ['有效期', '24个月'], ['储存', '密封，阴凉干燥处']],
      detail: ['用于缓解轻至中度疼痛，如头痛、关节痛、牙痛、肌肉痛及痛经。', '缓释剂型，每粒持续释放12小时，每日2次，用温水送服。', '饭后服用可减少胃部不适；连续使用不超过5天，症状未缓解请咨询医师。']
    }),
    P({
      id: 'p2', name: '感冒灵颗粒', sub: '10g×9袋 · 解热镇痛', catId: 'c1',
      price: 16.5, marketPrice: 22.0, stock: 260, sales: 1420, img: '/images/p2.jpg',
      tags: ['OTC', '家庭常备'],
      specs: [{ name: '10g×9袋/盒', price: 16.5, stock: 180 }, { name: '10g×9袋×2盒', price: 30.0, stock: 80 }],
      params: [['批准文号', '国药准字Z20260012'], ['规格', '10g×9袋'], ['用法', '开水冲服，一次1袋']],
      detail: ['用于感冒引起的头痛、发热、鼻塞、流涕、咽痛。', '开水冲服，一次1袋，一日3次。', '服药期间不宜饮酒，避免驾驶及高空作业。']
    }),
    P({
      id: 'p3', name: '维生素C泡腾片', sub: '1000mg×20片 · 补充维C', catId: 'c2',
      price: 39.0, marketPrice: 49.0, stock: 180, sales: 980, img: '/images/p3.jpg',
      tags: ['每日一片', '进口原料'],
      specs: [{ name: '1000mg×20片/管', price: 39.0, stock: 120 }, { name: '1000mg×20片×3管', price: 108.0, stock: 60 }],
      params: [['规格', '1000mg×20片'], ['口味', '甜橙味'], ['适宜人群', '成人']],
      detail: ['每片含维生素C 1000mg，投入200ml温水或冷水即可快速崩解。', '每日1片，不建议空腹饮用，冲泡后请尽快饮用。', '日常补充维C，帮助维持机体正常免疫功能。']
    }),
    P({
      id: 'p4', name: '乳清蛋白粉', sub: '750g/罐 · 高蛋白低脂', catId: 'c2',
      price: 268.0, marketPrice: 328.0, stock: 96, sales: 420, img: '/images/p4.jpg',
      tags: ['高蛋白', '无添加蔗糖'],
      specs: [{ name: '750g/罐（香草味）', price: 268.0, stock: 60 }, { name: '750g×2罐', price: 508.0, stock: 36 }],
      params: [['净含量', '750g'], ['蛋白质含量', '≥80%'], ['保质期', '18个月']],
      detail: ['每份（30g）提供约24g优质乳清蛋白，易冲泡不结块。', '运动后30分钟内冲调一杯，也可作为日常蛋白质补充。', '开罐后请密封保存于阴凉干燥处，建议30天内食用完。']
    }),
    P({
      id: 'p5', name: '家用电子血压计', sub: '上臂式 · 智能加压 · 双人记忆', catId: 'c3',
      price: 299.0, marketPrice: 399.0, stock: 65, sales: 310, img: '/images/p5.jpg',
      tags: ['两年质保', '大屏显示'],
      specs: [{ name: '标准版（含袖带）', price: 299.0, stock: 45 }, { name: '语音版（含电源适配器）', price: 359.0, stock: 20 }],
      params: [['测量方式', '示波法'], ['袖带范围', '22–42cm'], ['供电', '4节5号电池 / USB'], ['记忆组数', '2×99组']],
      detail: ['上臂式设计，测量更稳定，适合家庭日常血压监测。', '一键启动自动加压，大字体显示收缩压、舒张压与脉搏。', '建议每日固定时间测量，静坐5分钟后开始，连续测2次取平均值。']
    }),
    P({
      id: 'p6', name: '医用外科口罩', sub: '50只/盒 · 三层过滤 · 独立包装', catId: 'c3',
      price: 29.9, marketPrice: 45.0, stock: 500, sales: 3200, img: '/images/p6.jpg',
      tags: ['爆款', '医疗器械注册'],
      specs: [{ name: '50只/盒（蓝色）', price: 29.9, stock: 300 }, { name: '50只×3盒', price: 82.0, stock: 200 }],
      params: [['执行标准', 'YY 0469-2011'], ['材质', '无纺布三层'], ['佩戴方式', '耳挂式']],
      detail: ['三层无纺布结构，细菌过滤效率≥95%。', '独立包装，外出携带方便，开封后请尽快使用。', '一次性使用，佩戴时压紧鼻夹，潮湿或污染后及时更换。']
    }),
    P({
      id: 'p7', name: '婴儿纸尿裤', sub: 'L码 54片 · 超薄透气 · 干爽一整晚', catId: 'c4',
      price: 129.0, marketPrice: 168.0, stock: 120, sales: 760, img: '/images/p7.jpg',
      tags: ['母婴专用', '弱酸性表层'],
      specs: [{ name: 'L码 54片/包', price: 129.0, stock: 80 }, { name: 'XL码 48片/包', price: 129.0, stock: 40 }],
      params: [['适用体重', 'L码 9–14kg'], ['芯体', '高分子吸水树脂'], ['表层', '弱酸性无纺布']],
      detail: ['3D立体剪裁贴合腿型，活动时不侧漏。', '高分子芯体快速锁水，整夜干爽不闷红。', '尿湿指示条变蓝即需更换，建议2–3小时更换一次。']
    }),
    P({
      id: 'p8', name: '婴儿润肤霜', sub: '50g · 温和保湿 · 面部全身可用', catId: 'c4',
      price: 59.0, marketPrice: 79.0, stock: 150, sales: 540, img: '/images/p8.jpg',
      tags: ['无香精', '敏感肌适用'],
      specs: [{ name: '50g/支', price: 59.0, stock: 100 }, { name: '50g×2支', price: 108.0, stock: 50 }],
      params: [['净含量', '50g'], ['适用人群', '婴幼儿'], ['保质期', '36个月']],
      detail: ['添加角鲨烷与神经酰胺，秋冬干燥季节锁水保湿。', '质地轻盈不油腻，面部与身体均可使用。', '首次使用建议在耳后小面积试用，无不适后再大面积涂抹。']
    }),
    P({
      id: 'p9', name: '益生菌牙膏', sub: '100g · 清新口气 · 温和不刺激', catId: 'c5',
      price: 32.9, marketPrice: 45.0, stock: 200, sales: 890, img: '/images/p9.jpg',
      tags: ['清新口气', '低泡配方'],
      specs: [{ name: '100g/支（薄荷味）', price: 32.9, stock: 150 }, { name: '100g×3支', price: 89.0, stock: 50 }],
      params: [['净含量', '100g'], ['含氟量', '0.1%'], ['适用人群', '成人及6岁以上儿童']],
      detail: ['益生菌发酵配方，帮助平衡口腔菌群，减少异味。', '低泡温和，早晚各一次，每次刷牙不少于2分钟。', '6岁以下儿童请在成人指导下使用豌豆大小用量。']
    }),
    P({
      id: 'p10', name: '泡沫洗手液', sub: '500ml · 抑菌洁净 · 温和不紧绷', catId: 'c5',
      price: 25.9, marketPrice: 36.0, stock: 240, sales: 1100, img: '/images/p10.jpg',
      tags: ['抑菌率99.9%', '泵头设计'],
      specs: [{ name: '500ml/瓶（清香型）', price: 25.9, stock: 160 }, { name: '500ml×2瓶', price: 46.0, stock: 80 }],
      params: [['净含量', '500ml'], ['抑菌成分', '植物提取物'], ['保质期', '24个月']],
      detail: ['按压即出绵密泡沫，免揉搓起泡，洗手更省水。', '含保湿成分，频繁洗手也不易干裂。', '取适量泡沫搓洗双手20秒以上，清水冲净即可。']
    }),
    P({
      id: 'p11', name: '洋槐蜂蜜', sub: '500g · 天然成熟蜜 · 无添加', catId: 'c6',
      price: 69.0, marketPrice: 89.0, stock: 88, sales: 630, img: '/images/p11.jpg',
      tags: ['原蜜灌装', '自然成熟'],
      specs: [{ name: '500g/罐', price: 69.0, stock: 60 }, { name: '500g×2罐礼盒', price: 128.0, stock: 28 }],
      params: [['净含量', '500g'], ['蜜源', '洋槐花'], ['产地', '陕西']],
      detail: ['色泽清亮、口感清甜，适合冲泡蜂蜜水或搭配早餐。', '建议用40℃以下温水冲调，避免高温破坏活性成分。', '自然成熟蜜低温下可能结晶，属正常现象。']
    }),
    P({
      id: 'p12', name: '宁夏枸杞', sub: '250g · 头茬大果 · 颗粒饱满', catId: 'c6',
      price: 45.0, marketPrice: 62.0, stock: 110, sales: 720, img: '/images/p12.jpg',
      tags: ['头茬果', '自然晾晒'],
      specs: [{ name: '250g/袋', price: 45.0, stock: 70 }, { name: '250g×2袋', price: 82.0, stock: 40 }],
      params: [['净含量', '250g'], ['产地', '宁夏中宁'], ['等级', '特级']],
      detail: ['颗粒饱满、色泽自然，干嚼、泡水、煲汤皆宜。', '每日10–15粒为宜，泡水后可将果肉一并食用。', '开袋后建议密封冷藏，避免受潮。']
    })
  ];

  // 批号与效期台账（演示数据：可售批次合计等于原库存，另设近效期与过期样本）
  let batchSeq = 0;
  products.forEach((p, pi) => p.specs.forEach((sp, si) => {
    const total = Number(sp.stock || 0);
    const key = pi * 3 + si;
    sp.batches = [];
    const push = (qty, days) => {
      if (qty <= 0) return;
      batchSeq += 1;
      sp.batches.push({
        id: 'b' + batchSeq, batchNo: 'HY' + (2601 + batchSeq),
        prodDate: nowISO(days - 720).slice(0, 10),
        expireDate: nowISO(days).slice(0, 10),
        qty, createdAt: nowISO(-30)
      });
    };
    if (key % 6 === 1 && total >= 60) {
      const near = Math.round(total * 0.6);
      push(near, pi % 4 === 0 ? 75 : 150); // 75 天=临近过期，150 天=近效期
      push(total - near, 600);
    } else {
      push(total, 600);
    }
    if (key % 9 === 4) push(20, -25); // 已过期批次，不计入可售库存
  }));

  const users = [
    { id: 'u1', phone: '13800000000', name: '平台管理员', pwd: hash('admin123'), role: 'admin', points: 0, createdAt: nowISO(-120) },
    { id: 'u2', phone: '13900000001', name: '陈先生', pwd: hash('123456'), role: 'user', points: 1200, createdAt: nowISO(-60), salesId: 'u4', company: '湛江华阳诊所', licenseNo: '粤PDY00001', licenseExpiry: nowISO(180).slice(0, 10), region: '广东省 湛江市 赤坎区', detail: '海田路 88 号华阳大厦 6 楼', monthlyEnabled: true, creditLimit: 5000, creditDays: 30 },
    { id: 'u3', phone: '13700000002', name: '李女士', pwd: hash('123456'), role: 'user', points: 680, createdAt: nowISO(-15), salesId: 'u4', company: '霞山惠民药房', licenseNo: '粤DA00002', licenseExpiry: nowISO(90).slice(0, 10), region: '广东省 湛江市 霞山区', detail: '人民大道南 12 号 3 栋 502', monthlyEnabled: true, creditLimit: 8000, creditDays: 30 },
    { id: 'u4', phone: '13600000004', name: '业务员小李', pwd: hash('123456'), role: 'sales', points: 0, salesCode: 'S001', commissionRate: 3, region: '湛江市区', active: true, createdAt: nowISO(-45) },
    { id: 'u5', phone: '13900000005', name: '司机老王', pwd: hash('123456'), role: 'driver', points: 0, driverCode: 'D001', vehicle: '粤G·D8972', active: true, createdAt: nowISO(-30) }
  ];

  const coupons = [
    { id: 'cp1', name: '新人无门槛券', amount: 5, min: 0, total: 1000, used: 132, start: nowISO(-30), end: nowISO(30) },
    { id: 'cp2', name: '满99减10', amount: 10, min: 99, total: 800, used: 260, start: nowISO(-10), end: nowISO(20) },
    { id: 'cp3', name: '满199减25', amount: 25, min: 199, total: 500, used: 148, start: nowISO(-10), end: nowISO(20) },
    { id: 'cp4', name: '满299减45', amount: 45, min: 299, total: 300, used: 76, start: nowISO(-3), end: nowISO(27) }
  ];

  const addresses = {
    u2: [{ id: 'a1', name: '陈石生', phone: '13900000001', region: '广东省 湛江市 赤坎区', detail: '海田路 88 号华阳大厦 6 楼', isDefault: true }],
    u3: [{ id: 'a2', name: '李女士', phone: '13700000002', region: '广东省 湛江市 霞山区', detail: '人民大道南 12 号 3 栋 502', isDefault: true }]
  };

  const mk = (id, userId, status, daysAgo, items, extra = {}) => {
    const total = items.reduce((s, i) => s + i.price * i.qty, 0);
    const freight = total >= 99 ? 0 : 8;
    const discount = extra.discount || 0;
    return {
      id, orderNo: 'HY' + TZ.today().replace(/-/g, '') + String(1000 + id), userId, status,
      items, total: +total.toFixed(2), freight, discount, pay: +(total + freight - discount).toFixed(2),
      address: extra.address || addresses[userId][0], remark: extra.remark || '',
      createdAt: nowISO(-daysAgo), paidAt: status === 'pending' ? null : nowISO(-daysAgo),
      paymentMethod: 'online', paymentStatus: status === 'pending' || status === 'cancelled' ? 'unpaid' : 'paid',
      express: extra.express || null,
      timeline: [{ time: nowISO(-daysAgo), text: '订单提交成功' }]
    };
  };

  const item = (pid, qty, specIdx = 0) => {
    const p = products.find(x => x.id === pid);
    const sp = p.specs[specIdx];
    return { productId: p.id, name: p.name, spec: sp.name, price: sp.price, qty, img: p.img };
  };

  const orders = [
    mk(13, 'u2', 'paid', 0, [item('p1', 2), item('p11', 1)], { remark: '客户急要，请优先发货' }),
    mk(9, 'u2', 'completed', 6, [item('p6', 3), item('p10', 1)], { discount: 10 }),
    mk(10, 'u3', 'shipped', 2, [item('p4', 1), item('p12', 1)], { express: { company: '顺丰速运', no: 'SF1234567890123' } }),
    mk(11, 'u2', 'paid', 1, [item('p3', 2)], { remark: '请在工作日下午送达' }),
    mk(12, 'u3', 'pending', 0, [item('p7', 1), item('p8', 1)])
  ];

  return {
    settings: {
      shopName: '华阳自营商城', slogan: '正品直供 · 健康到家',
      companyName: COMPANY_NAME, companyLicense: COMPANY_LICENSE,
      notice: '自营仓直发，湛江市区每日 17:00 前下单当日 20:00 前送达；单笔满 99 元包邮，偏远地区除外。',
      freeFreight: 99, freight: 8, servicePhone: '0759-0000000（待开通）',
      packDiscount: 0.02, packMinOrder: 1,
      stock: { ample: 50, low: 10 },
      services: ['正品保障', '极速发货', '质量问题包退换', '满99包邮']
    },
    banners: [
      { id: 'b1', title: '华阳自营 · 正品直供', sub: '全品类健康好物，仓直发当日出库', img: '/images/banner1.jpg', link: '#/list', cta: '立即选购' },
      { id: 'b2', title: '年终焕新季', sub: '满 299 返 30 货款金 · 等级客户再享折上折', img: '/images/banner2.jpg', link: '#/list', cta: '去逛逛' }
    ],
    categories: cats, products, users, addresses, coupons,
    carts: {}, orders,
    visits: [
      { id: 'v1', salesId: 'u4', customerId: 'u2', content: '回访诊所本月用量，确认下月补货计划', nextAt: nowISO(2).slice(0, 10), createdAt: nowISO(-2) },
      { id: 'v2', salesId: 'u4', customerId: 'u3', content: '收集药房首营资料，已提醒许可证到期换证', nextAt: nowISO(5).slice(0, 10), createdAt: nowISO(-1) }
    ],
    userCoupons: {
      u2: [{ couponId: 'cp1', status: 'unused' }, { couponId: 'cp2', status: 'unused' }],
      u3: [{ couponId: 'cp3', status: 'unused' }]
    },
    seq: { order: 14, sales: 1, visit: 2 }
  };
}

/* 启动期的数据健康告警，健康检查与后台监控都能看到 */
const BOOT_WARN = [];
function readDbFile(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const o = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!o || typeof o !== 'object' || !Array.isArray(o.users) || !Array.isArray(o.products)) return null;
    return o;
  } catch (e) { return null; }
}
function loadDB() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const direct = readDbFile(DB_FILE);
  if (direct) return direct;
  /* 主库缺失 / 损坏：绝不直接拿种子覆盖，先留证据，再按 .bak → 最近快照 逐级兜底 */
  if (fs.existsSync(DB_FILE)) {
    const bad = DB_FILE + '.corrupt-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
    try {
      fs.copyFileSync(DB_FILE, bad);
      console.error('[db] 主库无法解析，原文件已另存：', bad);
      BOOT_WARN.push('主库文件损坏，已另存 ' + path.basename(bad));
    } catch (e) { console.error('[db] 另存损坏文件失败：', e.message); }
  }
  const bak = readDbFile(DB_FILE + '.bak');
  if (bak) {
    console.error('[db] 已从 .bak 恢复');
    BOOT_WARN.push('主库不可用，已从 .bak 备份恢复');
    try { fs.writeFileSync(DB_FILE, JSON.stringify(bak, null, 2), 'utf8'); } catch (e) { /* 忽略 */ }
    return bak;
  }
  try {
    const dir = path.join(DATA_DIR, 'snapshots');
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir).filter(f => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse();
      for (const f of files) {
        const o = readDbFile(path.join(dir, f));
        if (o) {
          console.error('[db] 已从快照恢复：', f);
          BOOT_WARN.push('主库与 .bak 均不可用，已从快照 ' + f + ' 恢复');
          try { fs.writeFileSync(DB_FILE, JSON.stringify(o, null, 2), 'utf8'); } catch (e) { /* 忽略 */ }
          return o;
        }
      }
    }
  } catch (e) { /* 忽略 */ }
  console.error('[db] 没有任何可用数据，使用初始种子启动');
  BOOT_WARN.push('未找到任何可用数据，已用初始种子启动；如有数据请用 .corrupt 或快照恢复');
  const seed = seedDB();
  fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2), 'utf8');
  return seed;
}
/**
 * 落盘加固：先写临时文件再原子改名，避免写一半断电留下半个 JSON。
 * 同时保留 .bak 与每日快照，写失败计数进监控。
 */
const SAVE_TMP = DB_FILE + '.tmp';
let saveCount = 0, saveFails = 0, lastSaveAt = null, lastSaveError = '', saveStreak = 0;
function save() {
  try {
    const text = JSON.stringify(db, null, 2);
    fs.writeFileSync(SAVE_TMP, text, 'utf8');
    fs.renameSync(SAVE_TMP, DB_FILE);
    saveCount += 1;
    saveStreak = 0;
    lastSaveAt = new Date().toISOString();
    if (saveCount % 50 === 0) rotateSnapshots();
  } catch (e) {
    saveFails += 1;
    saveStreak += 1;
    lastSaveError = e.message;
    console.error('[db] 保存失败：', e.message);
    /* 主路径写不进去（磁盘满 / 卷只读）时，立刻尝试写一份兜底文件，别让这次改动只留在内存里 */
    try {
      fs.writeFileSync(path.join(DATA_DIR, 'db.failsafe.json'), JSON.stringify(db), 'utf8');
      lastSaveError += '（已写入 db.failsafe.json 兜底）';
    } catch (e2) { lastSaveError += '（兜底文件也写失败：' + e2.message + '）'; }
  }
}
/* 每天留一份快照，保留 14 份；启动后当天补一份，保证新部署也有可回滚的当天数据 */
function rotateSnapshots() {
  try {
    const dir = path.join(DATA_DIR, 'snapshots');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const today = TZ.today();
    const target = path.join(dir, 'db-' + today + '.json');
    if (!fs.existsSync(target)) fs.copyFileSync(DB_FILE, target);
    const files = fs.readdirSync(dir).filter(f => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    while (files.length > 14) {
      const old = files.shift();
      try { fs.unlinkSync(path.join(dir, old)); } catch (e) { /* 忽略 */ }
    }
    /* 顺手更新一份 .bak：主库下次启动解析失败时优先用它 */
    try { fs.copyFileSync(DB_FILE, DB_FILE + '.bak'); } catch (e) { /* 忽略 */ }
  } catch (e) { console.error('[db] 快照失败：', e.message); }
}

const db = loadDB();
/* 启动即补一份当天快照，新部署/换卷当天就有可回滚的数据 */
try { rotateSnapshots(); } catch (e) { console.error('[db] 启动快照失败：', e.message); }
db.visits = Array.isArray(db.visits) ? db.visits : [];
db.seq = db.seq || { order: db.orders.length + 1 };
db.seq.sales = Number(db.seq.sales || 0);
db.seq.visit = Number(db.seq.visit || db.visits.length);
db.losses = Array.isArray(db.losses) ? db.losses : [];
db.photos = db.photos && typeof db.photos === 'object' ? db.photos : {};
db.schedules = Array.isArray(db.schedules) ? db.schedules : [];
/* 湛江市区固定线路：老库首次启动时预置，可在后台「市区线路」里改名称 / 片区关键词 / 默认司机 */
if (!Array.isArray(db.lines)) {
  db.lines = [
    ['赤坎线', ['赤坎'], '市区当日达'],
    ['官渡线', ['官渡'], '市区当日达'],
    ['霞山线', ['霞山', '开发区', '东海岛'], '市区当日达'],
    ['遂溪线', ['遂溪'], '县域干线'],
    ['雷州线', ['雷州'], '县域干线'],
    ['徐闻线', ['徐闻'], '县域干线'],
    ['太平线', ['太平', '麻章'], '市区当日达'],
    ['茂名线', ['茂名', '吴川'], '跨市干线'],
    ['廉江线', ['廉江'], '县域干线'],
    ['坡头线', ['坡头'], '市区当日达']
  ].map((x, i) => ({
    id: 'ln' + (i + 1), name: x[0], areas: x[1], driverId: '',
    color: ['#1E3A5F', '#2C5282', '#0F766E', '#7C2D12', '#4338CA', '#B45309', '#9D174D', '#334155', '#4D7C0F', '#0E7490'][i % 10],
    active: true, note: x[2], createdAt: new Date().toISOString()
  }));
  save();
}
/* 老库升级：补齐主体信息，单据抬头统一用公司全称 */
db.settings = db.settings || {};
if (!db.settings.companyName) { db.settings.companyName = COMPANY_NAME; save(); }
/* 老库升级：补齐库存分档阈值（前台色块与后台偏低预警共用） */
if (!db.settings.stock || typeof db.settings.stock !== 'object') { db.settings.stock = { ample: 50, low: 10 }; save(); }
if (migrateBatches()) save();
/* 老库升级：确保存在司机账号，否则配送模块无法演示 */
if (!db.users.some(u => u.role === 'driver')) {
  db.users.push({ id: 'u5', phone: '13900000005', name: '司机老王', pwd: hash('123456'), role: 'driver', points: 0, driverCode: 'D001', vehicle: '粤G·D8972', active: true, createdAt: nowISO(-30) });
  save();
}
/* 老库升级：ERP 导入的品种 99% 没有真实商品图，统一换成按品种名生成的首字色块图，
   运营以后在后台传了真图就会覆盖掉这条规则 */
if (fixPlaceholderImgs()) save();

/* ------------------------------------------------------------------ 营销中心数据 */
/* 八个营销位：返货款金 / 满额赠品 / 组合套餐 / 临期特惠 / 现结立减 / 复购券 / 客户等级价 / 积分 */
const PROMO_DEFAULTS = {
  rebate: { enabled: true, maxRatio: 0.3, rules: [{ min: 299, back: 30 }, { min: 699, back: 80 }, { min: 1499, back: 180 }] },
  gifts: { enabled: true, rules: [{ min: 199, productId: 'p6', spec: '50只/盒（蓝色）', qty: 1 }] },
  expiring: { enabled: true, days: 90, discount: 0.65 },
  cashDiscount: { enabled: true, rate: 0.008 },
  repurchase: { enabled: true, days: 7, amount: 5, min: 99 },
  points: { earn: 0.1, redeem: 1 }
};
db.promotions = db.promotions && typeof db.promotions === 'object' ? db.promotions : {};
let promoDirty = false;
Object.keys(PROMO_DEFAULTS).forEach(k => {
  const cur = db.promotions[k];
  if (!cur || typeof cur !== 'object') { db.promotions[k] = JSON.parse(JSON.stringify(PROMO_DEFAULTS[k])); promoDirty = true; return; }
  Object.keys(PROMO_DEFAULTS[k]).forEach(f => {
    if (cur[f] === undefined) { cur[f] = JSON.parse(JSON.stringify(PROMO_DEFAULTS[k][f])); promoDirty = true; }
  });
});
if (!Array.isArray(db.bundles)) { db.bundles = []; promoDirty = true; }
if (!Array.isArray(db.fundLogs)) { db.fundLogs = []; promoDirty = true; }
/* 积分规则一次性迁移：老库 3 分/元（3% 返利）改为 10 元 1 分（0.1 分/元，100 分抵 1 元） */
if (db.settings.pointsRule !== 'v2') {
  if (db.promotions.points && Number(db.promotions.points.earn) === 3) db.promotions.points.earn = 0.1;
  if (db.promotions.points) db.promotions.points.redeem = 1;
  db.settings.pointsRule = 'v2';
  promoDirty = true;
}
const PROMO_TIERS = [
  { level: 'A', name: '战略客户', minAmount: 20000, discount: 0.96 },
  { level: 'B', name: '重点客户', minAmount: 8000, discount: 0.98 },
  { level: 'C', name: '普通客户', minAmount: 0, discount: 1 }
];
if (!Array.isArray(db.settings.tiers)) {
  db.settings.tiers = JSON.parse(JSON.stringify(PROMO_TIERS));
  promoDirty = true;
}
db.users.forEach(u => { if (typeof u.fund !== 'number') { u.fund = 0; promoDirty = true; } });
/* 首次上线给两个示例套餐，后台可改可删 */
if (!db.bundles.length && !db.settings.bundlesSeeded) {
  const pick = (pid, specIdx, qty) => {
    const p = db.products.find(x => x.id === pid);
    if (!p) return null;
    const s = p.specs[specIdx] || p.specs[0];
    return s ? { productId: p.id, name: p.name, spec: s.name, qty } : null;
  };
  const b1 = [pick('p1', 0, 2), pick('p2', 0, 3), pick('p6', 0, 1)].filter(Boolean);
  const b2 = [pick('p3', 0, 1), pick('p6', 0, 1), pick('p8', 0, 1)].filter(Boolean);
  if (b1.length) db.bundles.push({ id: 'bd1', name: '诊所感冒常备包', desc: '布洛芬×2 + 感冒灵×3 + 口罩×1', items: b1, price: 109, status: 'on', createdAt: nowISO(0) });
  if (b2.length) db.bundles.push({ id: 'bd2', name: '家庭健康三件套', desc: '维C泡腾片 + 医用口罩 + 婴儿润肤霜', items: b2, price: 118, status: 'on', createdAt: nowISO(0) });
  db.settings.bundlesSeeded = true;
  promoDirty = true;
}
if (promoDirty) save();

/* ------------------------------------------------------------------ 钱包 / 账号绑定 / 支付渠道 */
/* 真实微信、支付宝接入需要 AppID + 回调域名；未配置时走模拟通道，前台会明确标注 */
const PAY_DEFAULTS = {
  wechat: { appId: '', appSecret: '', mchId: '' },
  alipay: { appId: '', appSecret: '' },
  mode: 'mock',
  rechargeEnabled: true,
  rechargeMax: 50000,
  showMock: true
};
db.payConfig = db.payConfig && typeof db.payConfig === 'object' ? db.payConfig : {};
let payDirty = false;
Object.keys(PAY_DEFAULTS).forEach(k => {
  const cur = db.payConfig[k];
  if (cur === undefined) { db.payConfig[k] = JSON.parse(JSON.stringify(PAY_DEFAULTS[k])); payDirty = true; return; }
  if (cur && typeof cur === 'object' && typeof PAY_DEFAULTS[k] === 'object') {
    Object.keys(PAY_DEFAULTS[k]).forEach(f => { if (cur[f] === undefined) { cur[f] = PAY_DEFAULTS[k][f]; payDirty = true; } });
  }
});
if (!Array.isArray(db.pointsLogs)) { db.pointsLogs = []; payDirty = true; }
if (!Array.isArray(db.recharges)) { db.recharges = []; payDirty = true; }
db.users.forEach(u => { if (!u.bindings || typeof u.bindings !== 'object') { u.bindings = {}; payDirty = true; } });
if (payDirty) save();

/* ------------------------------------------------------------------ 成本毛利 / 操作日志 / 子账号 */
/* 商品成本价：用于计算毛利，缺省按售价 72% 估一个采购价，后台可逐条修正 */
let opsDirty = false;
db.products.forEach(p => {
  if (p.cost == null || !Number.isFinite(Number(p.cost)) || Number(p.cost) < 0) {
    p.cost = Math.round(Number(p.price || 0) * 0.72 * 100) / 100;
    opsDirty = true;
  }
  if (p.costUpdatedAt === undefined) { p.costUpdatedAt = null; opsDirty = true; }
});
if (!Array.isArray(db.auditLogs)) { db.auditLogs = []; opsDirty = true; }
db.users.forEach(u => {
  if (u.role === 'admin' && u.perms === undefined) { u.perms = null; opsDirty = true; }
});
if (opsDirty) save();

/* ------------------------------------------------------------------ ERP 对接（合汇世纪） */
if (!db.integration || typeof db.integration !== 'object') { db.integration = {}; opsDirty = true; }
if (typeof db.integration.key !== 'string' || db.integration.key.length < 16) {
  db.integration.key = crypto.randomBytes(16).toString('hex');
  db.integration.createdAt = new Date().toISOString();
  opsDirty = true;
}
if (!db.integration.lastSync || typeof db.integration.lastSync !== 'object') { db.integration.lastSync = {}; opsDirty = true; }
if (!Array.isArray(db.integration.log)) { db.integration.log = []; opsDirty = true; }
db.products.forEach(p => { if (p.erpCode === undefined) { p.erpCode = ''; opsDirty = true; } });
db.users.forEach(u => { if (u.erpCode === undefined) { u.erpCode = ''; opsDirty = true; } });
if (opsDirty) save();

const MENU_KEYS = ['dashboard', 'ops', 'products', 'orders', 'dispatch', 'inventory', 'marketing', 'members', 'sales', 'settings', 'system'];
const PATH_MENU = [
  /* 运营中心：客户分层 / 流失唤醒 / 动销 / 日报 / 动作清单 */
  [/^\/api\/admin\/ops\//, 'ops'],
  [/^\/api\/admin\/demands/, 'ops'],
  [/^\/api\/admin\/referral/, 'members'],
  /* 运营加速包：限时秒杀 / 会员日与品类日 */
  [/^\/api\/admin\/(flash|promo)/, 'marketing'],
  /* 后加模块的接口：必须显式映射，否则子账号会绕过菜单权限 */
  [/^\/api\/admin\/(agreements|competitor-prices|credit|radar)/, 'sales'],
  [/^\/api\/admin\/(expiry-report|expiry-tasks|expiry-watch|purchase|replenish)/, 'inventory'],
  [/^\/api\/admin\/(sla|statement-receipts|pickup|presales)/, 'orders'],
  [/^\/api\/admin\/(alerts|dunning)/, 'dashboard'],
  /* 客服工单 / 站内群发：后台客服台与营销群发，须按菜单隔离，避免子账号越权群发 */
  [/^\/api\/admin\/tickets/, 'members'],
  [/^\/api\/admin\/inbox\//, 'marketing'],
  [/^\/api\/admin\/auto-cancel/, 'settings'],
  [/^\/api\/admin\/(notify|shop-docs)/, 'settings'],
  [/^\/api\/admin\/(product-docs|sale-regions)/, 'products'],
  [/^\/api\/admin\/members\//, 'members'],
  [/^\/api\/admin\/overview/, 'dashboard'],
  [/^\/api\/admin\/(insight|logs|monitor|profit)/, 'dashboard'],
  [/^\/api\/admin\/(products|categories|upload)/, 'products'],
  [/^\/api\/admin\/home-layout/, 'marketing'],
  [/^\/api\/admin\/(orders|statements|returns|invoices|reconcile|refunds)/, 'orders'],
  [/^\/api\/admin\/(dispatch|drivers|schedules|lines)/, 'dispatch'],
  [/^\/api\/admin\/(inventory|batches|losses|stocktakes|transfers)/, 'inventory'],
  [/^\/api\/admin\/(promotions|bundles|coupons|funds)/, 'marketing'],
  [/^\/api\/admin\/(users|qualifications)/, 'members'],
  [/^\/api\/admin\/(sales|customers|commissions|visits|targets)/, 'sales'],
  [/^\/api\/admin\/(settings|pay|backup|restore|integration|sms)/, 'settings'],
  [/^\/api\/admin\/accounts/, 'system']
];
function menuOfPath(path) {
  const hit = PATH_MENU.find(([re]) => re.test(path));
  return hit ? hit[1] : null;
}
function audit(req, action, detail, who) {
  const u = who || currentUser(req) || {};
  db.auditLogs.unshift({
    id: 'log' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    time: new Date().toISOString(), userId: u.id || '', userName: u.name || '系统',
    action, detail: detail || ''
  });
  if (db.auditLogs.length > 5000) db.auditLogs.length = 5000;
  save();
}

function payCfg() { return db.payConfig; }
function channelReady(ch) {
  const c = (db.payConfig || {})[ch] || {};
  return Boolean(String(c.appId || '').trim());
}
const CHANNEL_TEXT = { wechat: '微信支付', alipay: '支付宝', mock: '在线支付', balance: '货款金抵扣', monthly: '月结' };

/* ------------------------------------------------------------------ 工具 */
/* 运行指标与错误留痕，供 /api/admin/monitor 使用 */
const METRICS = { startedAt: new Date().toISOString(), requests: 0, err4xx: 0, err5xx: 0, slow: [], errors: [], lastErrorAt: null };
const HOOKS = {};   /* 扩展模块注册的钩子：下单付费、库存变化等 */

function trackError(kind, message, extra) {
  METRICS.errors.unshift({ time: new Date().toISOString(), kind, message: String(message || '').slice(0, 500), extra: extra || '' });
  if (METRICS.errors.length > 100) METRICS.errors.length = 100;
  METRICS.lastErrorAt = new Date().toISOString();
  logLine(kind, message);
}
function logLine(kind, message) {
  try {
    const dir = path.join(DATA_DIR, 'logs');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const day = TZ.today();
    fs.appendFileSync(path.join(dir, 'server-' + day + '.log'),
      `[${new Date().toISOString()}] ${kind} ${typeof message === 'string' ? message : JSON.stringify(message)}\n`, 'utf8');
  } catch (e) { /* 日志失败不影响主流程 */ }
}

function send(res, code, data) {
  METRICS.requests += 1;
  if (code >= 500) METRICS.err5xx += 1;
  else if (code >= 400) METRICS.err4xx += 1;
  const body = JSON.stringify(data);
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  /* 大数据量 JSON 走 gzip，移动端弱网下明显更快 */
  const buf = Buffer.from(body, 'utf8');
  if (buf.length > 1024 && /\bgzip\b/.test(String(res.req && res.req.headers['accept-encoding'] || ''))) {
    zlib.gzip(buf, (err, z) => {
      if (err) { res.writeHead(code, Object.assign(headers, { 'Content-Length': buf.length })); return res.end(buf); }
      res.writeHead(code, Object.assign(headers, { 'Content-Encoding': 'gzip', 'Content-Length': z.length, Vary: 'Accept-Encoding' }));
      res.end(z);
    });
    return;
  }
  headers['Content-Length'] = buf.length;
  res.writeHead(code, headers);
  res.end(buf);
}
function fail(res, message, code = 400) { send(res, code, { ok: false, message }); }
function ok(res, data = {}) { send(res, 200, Object.assign({ ok: true }, data)); }

function readBody(req, limit = 2e6) {
  return new Promise((resolve, reject) => {
    /* 必须按 Buffer 分片收集再整体解码：逐片 toString 会把跨分片的汉字劈成乱码 */
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { req.destroy(); reject(new Error('body too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

const b64 = s => Buffer.from(s).toString('base64url');
function signToken(user) {
  const payload = b64(JSON.stringify({ uid: user.id, role: user.role, t: Date.now() }));
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  if (sig !== expect) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return db.users.find(u => u.id === data.uid) || null;
  } catch { return null; }
}
function currentUser(req) {
  const auth = req.headers['authorization'] || '';
  return verifyToken(auth.replace(/^Bearer\s+/i, ''));
}

const round = n => Math.round(n * 100) / 100;
function genOrderNo(n) {
  /* 单号日期用北京时间，凌晨下单不会落到前一天 */
  const stamp = TZ.today().replace(/-/g, '');
  return `HY${stamp}${String(n).padStart(5, '0')}`;
}
function parsePositiveQty(value) {
  const n = typeof value === 'string' ? Number(value.trim()) : Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}
function parseCouponDate(value, endOfDay) {
  if (!value) return null;
  const s = String(value).trim();
  const text = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}` : s;
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}
function couponActive(coupon, now = Date.now()) {
  const start = parseCouponDate(coupon && coupon.start, false);
  const end = parseCouponDate(coupon && coupon.end, true);
  return Boolean(start && end && now >= start.getTime() && now <= end.getTime());
}
function couponApplies(coupon, total, now = Date.now()) {
  return Boolean(coupon && couponActive(coupon, now) && total >= Number(coupon.min || 0));
}
/* 整件让利：买满一件（qty ≥ 件装量）后，单价再让 packDiscount（默认 2%）。
   购物车、结算、订单都走这一个口径，避免各页面算价不一致。 */
function packDiscountRate() {
  const v = Number(db.settings && db.settings.packDiscount);
  return Number.isFinite(v) && v >= 0 && v < 0.3 ? v : 0.02;
}
function packMinOrder() {
  const v = Number(db.settings && db.settings.packMinOrder);
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1;
}
function packAwarePrice(basePrice, spec, qty) {
  const pack = Number((spec && spec.packQty) || 1);
  const price = Number(basePrice || 0);
  if (pack <= 1 || Number(qty) < pack) return price;
  return round(price * (1 - packDiscountRate()));
}
/* 阶梯量价：数量命中 spec.tiers 里最高一档时取该档价，与等级价/整件让利相比取更低者 */
function tierQtyPrice(basePrice, spec, qty) {
  const price = Number(basePrice || 0);
  const tiers = Array.isArray(spec && spec.tiers) ? spec.tiers : [];
  if (!tiers.length) return round(price);
  const hit = tiers
    .map(t => ({ qty: Number(t.qty), price: Number(t.price) }))
    .filter(t => Number.isFinite(t.qty) && t.qty > 1 && Number.isFinite(t.price) && t.price > 0 && Number(qty) >= t.qty)
    .sort((a, b) => b.qty - a.qty)[0];
  return hit && hit.price < price ? round(hit.price) : round(price);
}
function orderTotal(items, coupon, opts) {
  const o = opts || {};
  const user = o.user || null;
  const total = items.reduce((s, i) => s + i.price * i.qty, 0);
  const freight = total >= db.settings.freeFreight ? 0 : db.settings.freight;
  const discount = couponApplies(coupon, total) ? Math.min(Number(coupon.amount || 0), total + freight) : 0;
  const afterCoupon = Math.max(0, total + freight - discount);
  /* 货款金抵扣（默认单笔最多抵商品金额的 30%，防止一次把账户掏空） */
  const reb = promo().rebate || {};
  const ratio = Math.max(0, Math.min(1, Number(reb.maxRatio == null ? 0.3 : reb.maxRatio)));
  const fundAvail = user ? fundOf(user) : 0;
  const fundMax = round(total * ratio);
  const fundUse = o.useFund ? round(Math.max(0, Math.min(fundAvail, fundMax, afterCoupon))) : 0;
  /* 积分抵现：按 promo.points.redeem（每 100 积分抵多少元）折算 */
  const pointsValue = round(Math.max(0, Math.min(Number(o.pointsValue || 0), Math.max(0, afterCoupon - fundUse))));
  /* 现结立减：在线支付（现款）时按比例减免 */
  const cd = promo().cashDiscount || {};
  const cdRate = Math.max(0, Math.min(0.2, Number(cd.rate || 0)));
  const cashDiscount = o.settleNow && cd.enabled ? round(Math.max(0, afterCoupon - fundUse - pointsValue) * cdRate) : 0;
  return {
    total: round(total), freight: round(freight), discount: round(discount),
    fundUse, pointsValue, cashDiscount,
    pay: round(Math.max(0, afterCoupon - fundUse - pointsValue - cashDiscount))
  };
}

/* ------------------------------------------------------------------ 营销引擎 */
function promo() { return db.promotions || {}; }
function tierOf(user) {
  const list = (db.settings && db.settings.tiers) || [];
  const hit = list.find(t => user && t.level === user.tier);
  return hit || { level: 'C', name: '普通客户', discount: 1 };
}
function tierPrice(user, price) {
  const d = Number(tierOf(user).discount);
  const rate = Number.isFinite(d) && d > 0 && d <= 1 ? d : 1;
  return round(Number(price || 0) * rate);
}
function fundOf(user) { return round(Math.max(0, Number((user && user.fund) || 0))); }

function rebateRule(total) {
  const p = promo().rebate || {};
  if (!p.enabled) return null;
  const rules = (p.rules || [])
    .filter(r => Number(r.min) > 0 && Number(r.back) > 0)
    .sort((a, b) => Number(b.min) - Number(a.min));
  return rules.find(r => total >= Number(r.min)) || null;
}
function giftRules(total) {
  const p = promo().gifts || {};
  if (!p.enabled) return [];
  return (p.rules || []).filter(r => Number(r.min) > 0 && Number(r.qty) > 0 && total >= Number(r.min));
}
function expiringCfg() {
  const p = promo().expiring || {};
  return {
    enabled: p.enabled !== false,
    days: Math.max(1, Math.round(Number(p.days || 90))),
    discount: Math.min(1, Math.max(0.01, Number(p.discount || 0.65)))
  };
}
/* 某规格下可售的近效期批次（未过期、有货、在窗口内），按剩余天数升序 */
function nearExpiryBatches(product, spec) {
  const cfg = expiringCfg();
  if (!cfg.enabled) return [];
  return (spec.batches || [])
    .filter(b => b.qty > 0 && batchStatus(b) !== 'expired')
    .map(b => ({ b, days: daysToExpire(b.expireDate) }))
    .filter(x => x.days != null && x.days >= 0 && x.days <= cfg.days)
    .sort((a, b) => a.days - b.days);
}
function findExpiringBatch(product, spec, batchId) {
  return nearExpiryBatches(product, spec).find(x => x.b.id === String(batchId)) || null;
}

/* 货款金流水：正数入账、负数抵扣 */
function addFund(userId, amount, type, note, orderId) {
  const u = db.users.find(x => x.id === userId);
  if (!u || !Number(amount)) return null;
  u.fund = round(Math.max(0, Number(u.fund || 0) + Number(amount)));
  const log = {
    id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    userId, amount: round(Number(amount)), type, balance: u.fund,
    note: note || '', orderId: orderId || null, time: new Date().toISOString()
  };
  db.fundLogs.unshift(log);
  if (db.fundLogs.length > 3000) db.fundLogs.length = 3000;
  return log;
}

/* 积分流水：正数发放、负数抵现/退回 */
function addPoints(userId, amount, type, note, orderId) {
  const u = db.users.find(x => x.id === userId);
  if (!u || !Number(amount)) return null;
  u.points = Math.max(0, Math.round(Number(u.points || 0) + Number(amount)));
  const log = {
    id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    userId, amount: Math.round(Number(amount)), type, balance: u.points,
    note: note || '', orderId: orderId || null, time: new Date().toISOString()
  };
  db.pointsLogs.unshift(log);
  if (db.pointsLogs.length > 3000) db.pointsLogs.length = 3000;
  return log;
}

/* 订单付款完成后：满额返货款金 + 首单复购券（幂等，重复调用不会重复发） */
function afterOrderPaid(order) {
  if (!order || order.status === 'cancelled') return;
  const now = new Date().toISOString();
  if (!order.rebateGranted) {
    const rule = rebateRule(Number(order.total || 0));
    if (rule) {
      addFund(order.userId, Number(rule.back), 'rebate', `满 ${rule.min} 元返货款金（订单 ${order.orderNo}）`, order.id);
      order.rebate = { min: Number(rule.min), back: Number(rule.back) };
      (order.timeline = order.timeline || []).push({ time: now, text: `满额返货款金 +${Number(rule.back).toFixed(2)} 元，已存入账户余额` });
    }
    order.rebateGranted = true;
  }
  const rp = promo().repurchase || {};
  if (rp.enabled && !order.repurchaseGranted) {
    const historyCount = db.orders.filter(o => o.userId === order.userId && o.id !== order.id
      && o.status !== 'cancelled' && o.status !== 'pending').length;
    if (historyCount <= 1) {
      const cid = 'rp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const start = Date.now();
      db.coupons.push({
        id: cid, name: `复购专享 ${Number(rp.amount || 5).toFixed(0)} 元券`, amount: Number(rp.amount || 5),
        min: Number(rp.min || 99), total: 1, used: 0, userId: order.userId,
        start: new Date(start).toISOString(), end: new Date(start + Number(rp.days || 7) * DAY_MS).toISOString()
      });
      db.userCoupons[order.userId] = db.userCoupons[order.userId] || [];
      db.userCoupons[order.userId].push({ couponId: cid, status: 'unused' });
      (order.timeline = order.timeline || []).push({ time: now, text: `已发放 ${Number(rp.days || 7)} 天复购券 ${Number(rp.amount || 5).toFixed(2)} 元` });
    }
    order.repurchaseGranted = true;
  }
  if (HOOKS.orderPaid) {
    try { HOOKS.orderPaid(order); } catch (e) { trackError('hook.orderPaid', e.message); }
  }
}

/* 订单取消时把抵扣掉的货款金退回账户 */
function refundFundForOrder(order) {
  if (!order || order.fundRefunded) return;
  if (Number(order.fundUse) > 0) {
    addFund(order.userId, Number(order.fundUse), 'refund', `订单取消退回货款金（${order.orderNo}）`, order.id);
    order.fundRefunded = true;
  }
  if (Number(order.pointsUsed) > 0 && !order.pointsRefunded) {
    addPoints(order.userId, Number(order.pointsUsed), 'refund', `订单取消退回积分（${order.orderNo}）`, order.id);
    order.pointsRefunded = true;
  }
}

/* ------------------------------------------------------------------ 月结账期 */
function orderPaymentMethod(order) {
  if (!order) return 'online';
  if (order.paymentMethod === 'monthly') return 'monthly';
  if (order.paymentMethod === 'offline') return 'offline';
  return 'online';
}
function isMonthlyUnsettled(order) {
  return Boolean(order && order.status !== 'cancelled' && orderPaymentMethod(order) === 'monthly' && order.paymentStatus !== 'settled');
}
function isOrderPaid(order) {
  if (!order || order.status === 'cancelled') return false;
  const m = orderPaymentMethod(order);
  if (m === 'monthly') return order.paymentStatus === 'settled';
  if (m === 'offline') return order.paymentStatus === 'paid';
  return ['paid', 'shipped', 'completed'].includes(order.status);
}
function isOrderReceivable(order) {
  if (!order || order.status === 'cancelled') return false;
  const m = orderPaymentMethod(order);
  if (m === 'monthly') return order.paymentStatus !== 'settled';
  if (m === 'offline') return order.paymentStatus !== 'paid';
  return order.status === 'pending';
}
function monthlyOutstanding(userId) {
  return round(db.orders.filter(o => o.userId === userId && isMonthlyUnsettled(o)).reduce((s, o) => s + o.pay, 0));
}
function creditInfo(user) {
  const creditLimit = round(Math.max(0, Number(user.creditLimit || 0)));
  const creditDays = Math.max(0, Math.min(180, Math.round(Number(user.creditDays == null ? 30 : user.creditDays))));
  const creditUsed = monthlyOutstanding(user.id);
  return { monthlyEnabled: user.monthlyEnabled === true, creditLimit, creditDays, creditUsed, creditAvailable: round(Math.max(0, creditLimit - creditUsed)) };
}
function publicUserView(user) {
  const bd = user.bindings || {};
  return {
    id: user.id, phone: user.phone, name: user.name, role: user.role, points: user.points,
    fund: fundOf(user), tier: user.tier || 'C', tierName: tierOf(user).name, tierDiscount: tierOf(user).discount,
    salesId: user.salesId || '', salesCode: user.salesCode || '', commissionRate: user.commissionRate || 0,
    inviteCode: user.inviteCode || '',
    bindings: { wechat: Boolean(bd.wechat && bd.wechat.openid), alipay: Boolean(bd.alipay && bd.alipay.openid) },
    payPref: user.payPref || 'wechat',
    perms: user.role === 'admin' ? (Array.isArray(user.perms) ? user.perms : null) : undefined,
    /* 客户可用性：资质状态 / 价格是否可见 / 能否下单 / 月结逾期 */
    qualStatus: user.qualStatus || 'approved',
    qualAllExpired: qualAllExpired(user),
    priceLocked: customerGate(user).priceLocked,
    canOrder: !customerGate(user).blocked,
    creditOverdue: creditOverdueInfo(user),
    ...creditInfo(user)
  };
}
/* ------------------------------------------------------------------ 批号与效期 */

function batchId() { return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
function dayText(d) {
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '';
  return TZ.ymd(x);   // 固定北京时间，不受容器时区影响
}
function stockLowLine() {
  const s = db.settings.stock || {};
  const v = Number(s.low);
  return Number.isFinite(v) ? v : 10;
}
function stockAmpleLine() {
  const s = db.settings.stock || {};
  const v = Number(s.ample);
  return Number.isFinite(v) ? v : 50;
}
function daysToExpire(expireDate) {
  if (!expireDate) return null;
  const s = String(expireDate).slice(0, 10);
  const d = new Date(s + 'T23:59:59');
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor((d.getTime() - Date.now()) / DAY_MS);
}
function batchStatus(batch) {
  const days = daysToExpire(batch && batch.expireDate);
  if (days === null) return 'unknown';
  if (days < 0) return 'expired';
  if (days <= EXPIRY_DANGER_DAYS) return 'danger';
  if (days <= EXPIRY_WARN_DAYS) return 'warn';
  return 'ok';
}
function specSellable(spec) {
  return (spec.batches || []).reduce((s, b) => (b.qty > 0 && batchStatus(b) !== 'expired' ? s + b.qty : s), 0);
}
function specExpiredQty(spec) {
  return (spec.batches || []).reduce((s, b) => (b.qty > 0 && batchStatus(b) === 'expired' ? s + b.qty : s), 0);
}
function specExpiringQty(spec) {
  return (spec.batches || []).reduce((s, b) => (b.qty > 0 && ['warn', 'danger'].includes(batchStatus(b)) ? s + b.qty : s), 0);
}
function recalcSpecStock(spec) { spec.stock = specSellable(spec); }
function recalcProductStock(product) {
  product.specs.forEach(recalcSpecStock);
  product.stock = product.specs.reduce((s, sp) => s + Number(sp.stock || 0), 0);
}
function newBatch(productId) {
  return { id: batchId(), productId, batchNo: '', prodDate: dayText(Date.now() - 180 * DAY_MS), expireDate: dayText(Date.now() + 540 * DAY_MS), qty: 0, createdAt: new Date().toISOString(), source: 'manual' };
}
/**
 * 按“最早到期优先”扣减批次。返回占用明细；库存不足返回 null。
 * 只用未过期批次，过期批次留在台账里等报损。
 */
function deductBatches(product, spec, qty, preferBatchId) {
  const pool = (spec.batches || [])
    .filter(b => b.qty > 0 && batchStatus(b) !== 'expired')
    .sort((a, b) => String(a.expireDate).localeCompare(String(b.expireDate)));
  /* 指定批次（临期特惠下单）优先扣，其余仍按先到期先出 */
  if (preferBatchId) {
    const idx = pool.findIndex(b => b.id === String(preferBatchId));
    if (idx > 0) { const one = pool.splice(idx, 1)[0]; pool.unshift(one); }
  }
  const allocs = [];
  let need = qty;
  for (const b of pool) {
    if (need <= 0) break;
    const take = Math.min(b.qty, need);
    b.qty -= take;
    need -= take;
    allocs.push({ batchId: b.id, batchNo: b.batchNo, expireDate: b.expireDate, qty: take });
  }
  if (need > 0) {
    allocs.forEach(a => { const b = (spec.batches || []).find(x => x.id === a.batchId); if (b) b.qty += a.qty; });
    return null;
  }
  recalcSpecStock(spec);
  recalcProductStock(product);
  return allocs;
}
/** 退单：按占用明细原批次归还 */
function restoreBatches(product, spec, allocs) {
  (allocs || []).forEach(a => {
    let b = (spec.batches || []).find(x => x.id === a.batchId);
    if (b) b.qty += a.qty;
    else {
      spec.batches = spec.batches || [];
      spec.batches.push({ id: a.batchId || batchId(), batchNo: a.batchNo || '退货', prodDate: dayText(Date.now() - 180 * DAY_MS), expireDate: a.expireDate || dayText(Date.now() + 360 * DAY_MS), qty: a.qty, source: 'return' });
    }
  });
  recalcSpecStock(spec);
  recalcProductStock(product);
}
function batchRow(product, spec, specIndex, b) {
  const days = daysToExpire(b.expireDate);
  return {
    batchId: b.id, id: b.id, productId: product.id, productName: product.name, img: product.img,
    spec: spec.name, specIndex, currentPrice: spec.price,
    batchNo: b.batchNo, prodDate: b.prodDate || '', expireDate: b.expireDate || '', qty: b.qty,
    warehouse: b.warehouse || '主仓',
    days, status: batchStatus(b), expireText: days == null ? '-' : (days < 0 ? `已过期 ${-days} 天` : `剩 ${days} 天`)
  };
}
/** 老数据补齐批次：没有批次的规格按现有库存生成期初批次 */
function migrateBatches() {
  let changed = false;
  db.products.forEach(product => {
    product.specs.forEach(spec => {
      if (!Array.isArray(spec.batches)) {
        spec.batches = [];
        const qty = Number(spec.stock || 0);
        if (qty > 0) {
          spec.batches.push({
            id: batchId(), batchNo: 'QC' + dayText(Date.now()).replace(/-/g, '').slice(2),
            prodDate: dayText(Date.now() - 180 * DAY_MS), expireDate: dayText(Date.now() + 540 * DAY_MS),
            qty, createdAt: new Date().toISOString(), source: 'migrate'
          });
        }
        changed = true;
      }
    });
    const before = product.stock;
    recalcProductStock(product);
    if (before !== product.stock) changed = true;
  });
  return changed;
}

function settleMonthlyOrder(order, timelineText, now = new Date().toISOString()) {
  order.paymentStatus = 'settled';
  order.settledAt = now;
  order.paidAt = now;
  if (!order.pointsAwarded) {
    const earn = Math.max(0, Number((promo().points || {}).earn == null ? 0.1 : (promo().points || {}).earn));
    addPoints(order.userId, Math.floor(order.pay * earn), 'earn', `月结回款积分（${order.orderNo}）`, order.id);
    order.pointsAwarded = true;
  }
  order.timeline = order.timeline || [];
  order.timeline.push({ time: now, text: timelineText });
  afterOrderPaid(order);
}

/* ------------------------------------------------------------------ 业务员 */
function salesGuard(req, res) {
  const user = currentUser(req);
  if (!user || user.role !== 'sales') { fail(res, '无业务员权限', 401); return null; }
  if (user.active === false) { fail(res, '业务员账号已停用', 403); return null; }
  return user;
}
function salesById(id) { return db.users.find(u => u.id === id && u.role === 'sales') || null; }
function orderSalesId(order) {
  if (order.salesId) return order.salesId;
  const customer = db.users.find(u => u.id === order.userId);
  return (customer && customer.salesId) || '';
}
function orderSalesName(order) {
  const sales = salesById(orderSalesId(order));
  return sales ? sales.name : '';
}
function monthRange(month) {
  const m = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : TZ.monthNow();
  const [y, mo] = m.split('-').map(Number);
  const nextKey = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  /* 月份边界按北京时间 0 点切，容器在 UTC 也不会串月 */
  const start = new Date(m + '-01T00:00:00+08:00');
  const end = new Date(nextKey + '-01T00:00:00+08:00');
  return { month: m, start, end };
}
function salesOrdersFor(salesId) {
  return db.orders.filter(o => orderSalesId(o) === salesId && o.status !== 'cancelled');
}
function customerSummary(customer) {
  const orders = db.orders.filter(o => o.userId === customer.id && o.status !== 'cancelled');
  return {
    orderCount: orders.length,
    amount: round(orders.reduce((s, o) => s + o.pay, 0)),
    lastOrderAt: orders.length ? orders.map(o => o.createdAt).sort().slice(-1)[0] : null
  };
}
function salesStats(sales, month) {
  const { month: m, start, end } = monthRange(month);
  const orders = salesOrdersFor(sales.id).filter(o => {
    const t = new Date(o.createdAt).getTime();
    return t >= start.getTime() && t < end.getTime();
  });
  const paidOrders = orders.filter(isOrderPaid);
  const amount = round(orders.reduce((s, o) => s + o.pay, 0));
  const paidAmount = round(paidOrders.reduce((s, o) => s + o.pay, 0));
  const pendingAmount = round(orders.filter(isOrderReceivable).reduce((s, o) => s + o.pay, 0));
  const rate = Number(sales.commissionRate || 0);
  const commission = round(paidAmount * rate / 100);
  const byCustomer = {};
  orders.forEach(o => {
    const c = db.users.find(u => u.id === o.userId);
    const key = o.userId;
    if (!byCustomer[key]) byCustomer[key] = { customerId: key, name: (c && c.name) || '客户', company: (c && c.company) || '', amount: 0, orders: 0 };
    byCustomer[key].amount += o.pay;
    byCustomer[key].orders += 1;
  });
  const topCustomers = Object.values(byCustomer).map(x => ({ ...x, amount: round(x.amount) })).sort((a, b) => b.amount - a.amount).slice(0, 6);
  const daily = [];
  const todayKey = TZ.today();
  const [sy, sm] = m.split('-').map(Number);
  const lastDay = m === todayKey.slice(0, 7) ? Number(todayKey.slice(8, 10)) : new Date(sy, sm, 0).getDate();
  for (let d = 1; d <= lastDay; d++) {
    const dayStr = String(d).padStart(2, '0');
    const dayOrders = orders.filter(o => TZ.ymd(o.createdAt).slice(8, 10) === dayStr);
    daily.push({ day: d, amount: round(dayOrders.reduce((s, o) => s + o.pay, 0)), orders: dayOrders.length });
  }
  return { month: m, orderCount: orders.length, paidCount: paidOrders.length, amount, paidAmount, pendingAmount, commission, rate, topCustomers, daily };
}

/* ------------------------------------------------------------------ 路由 */
const routes = [];
function route(method, path, handler, opt = {}) {
  routes.push({ method, path, handler, ...opt });
}
function matchPath(pattern, pathname) {
  const ps = pattern.split('/').filter(Boolean);
  const as = pathname.split('/').filter(Boolean);
  if (ps.length !== as.length) return null;
  const params = {};
  for (let i = 0; i < ps.length; i++) {
    if (ps[i].startsWith(':')) params[ps[i].slice(1)] = decodeURIComponent(as[i]);
    else if (ps[i] !== as[i]) return null;
  }
  return params;
}

/* ---- 商品占位图：ERP 品种没有图片时，按品种名首字生成统一色块图，避免全站灰底「暂无图片」 ---- */
const PH_COLORS = ['#16325b', '#1f4a7a', '#275b8c', '#2f6b9e', '#194a63', '#123a5e'];
function phInitial(name) {
  /* 取第一个有意义的字：跳过开头的数字、百分号、括号、剂量等，避免满屏「0」「5」 */
  const s = String(name || '').replace(/^[\s0-9%．.\-—–+*/×（）()【】\[\]《》""''、,，:：;；#]+/, '');
  const m = s.match(/[\u4e00-\u9fa5A-Za-z]/);
  if (m) return m[0];
  const all = String(name || '').match(/[\u4e00-\u9fa5A-Za-z0-9]/);
  return all ? all[0] : '药';
}
function phSvg(name, seed) {
  const txt = String(name || '华阳').trim();
  const ch = phInitial(txt);
  let h = 0;
  for (const c of String(seed || txt)) h = (h * 31 + c.charCodeAt(0)) % 9973;
  const bg = PH_COLORS[h % PH_COLORS.length];
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">`
    + `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bg}"/>`
    + `<stop offset="1" stop-color="#0b1f38"/></linearGradient></defs>`
    + `<rect width="400" height="400" fill="url(#bg)"/>`
    + `<circle cx="200" cy="178" r="106" fill="#ffffff" fill-opacity="0.08"/>`
    + `<circle cx="200" cy="178" r="106" fill="none" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2"/>`
    + `<text x="200" y="196" font-size="128" fill="#ffffff" fill-opacity="0.94" text-anchor="middle" dominant-baseline="central" font-family="Microsoft YaHei,PingFang SC,sans-serif">${esc(ch)}</text>`
    + `<text x="200" y="330" font-size="24" fill="#ffffff" fill-opacity="0.5" text-anchor="middle" font-family="Microsoft YaHei,PingFang SC,sans-serif" letter-spacing="6">华阳自营</text>`
    + `</svg>`;
}
function phUrlOf(p) { return '/api/ph/' + encodeURIComponent(p.id) + '?v=2'; }
const PH_VER = '?v=2';
function isPlaceholderImg(img) {
  const s = String(img || '');
  return !s || s.includes('noimg') || s.includes('/api/ph/');
}
/** 把没有真实图的品种统一指向首字色块图，返回改动条数 */
function fixPlaceholderImgs() {
  let n = 0;
  (db.products || []).forEach(p => {
    if (!p || !p.id) return;
    const img = String(p.img || '');
    if (!img || img.includes('noimg')) { p.img = phUrlOf(p); n += 1; }
    /* 色块图样式迭代过，老链接补上版本号，绕过浏览器里的一个月缓存 */
    else if (img.includes('/api/ph/') && !img.includes('?v=')) { p.img = img + PH_VER; n += 1; }
  });
  return n;
}

/* ---- 数据备份与恢复：JSON 存储没有数据库控制台，换机器/挂卷前后靠它搬数据 ---- */route('GET', '/api/admin/backup', (req, res) => {
  if (!adminGuard(req, res)) return;
  if (!fs.existsSync(DB_FILE)) return fail(res, '数据库文件不存在', 404);
  /* 记一笔导出时间：快照和主库在同一个卷上，卷丢了只能靠这份本地导出 */
  try {
    if (!db.meta) db.meta = {};
    db.meta.lastBackupAt = new Date().toISOString();
    save();
  } catch (e) { /* 忽略 */ }
  const buf = fs.readFileSync(DB_FILE);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '');
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="huayang-db-${stamp}.json"`,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store'
  });
  res.end(buf);
});

route('POST', '/api/admin/restore', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req, 40e6);
  if (b.confirm !== 'RESTORE') return fail(res, '请输入 RESTORE 确认覆盖');
  const d = b.db;
  if (!d || typeof d !== 'object' || !Array.isArray(d.users) || !Array.isArray(d.products) || !Array.isArray(d.orders)) {
    return fail(res, '备份文件结构不正确（需包含 users / products / orders）');
  }
  try {
    if (fs.existsSync(DB_FILE)) fs.copyFileSync(DB_FILE, DB_FILE + '.bak');
    Object.keys(db).forEach(k => { delete db[k]; });
    Object.assign(db, d);
    db.visits = Array.isArray(db.visits) ? db.visits : [];
    db.losses = Array.isArray(db.losses) ? db.losses : [];
    db.photos = db.photos && typeof db.photos === 'object' ? db.photos : {};
    db.schedules = Array.isArray(db.schedules) ? db.schedules : [];
    db.settings = db.settings || {};
    save();
    ok(res, { users: db.users.length, products: db.products.length, orders: db.orders.length });
  } catch (e) {
    fail(res, '恢复失败：' + e.message, 500);
  }
});
/* 数据目录剩余空间：磁盘写满时 save 会失败，提前在监控里看得到 */
function diskInfo() {
  try {
    if (typeof fs.statfsSync === 'function') {
      const s = fs.statfsSync(DATA_DIR);
      return {
        freeMB: Math.round((s.bavail * s.bsize) / 1048576),
        totalMB: Math.round((s.blocks * s.bsize) / 1048576)
      };
    }
  } catch (e) { /* 忽略 */ }
  return null;
}
route('GET', '/api/health', (req, res) => ok(res, {
  service: 'huayang-mall', time: new Date().toISOString(), dataDir: DATA_DIR, uploadDir: UPLOAD_DIR,
  storage: Object.assign({
    saveCount, saveFails, saveStreak, lastSaveAt, lastSaveError
  }, diskInfo() || {}),
  bootWarnings: BOOT_WARN.slice(0, 5)
}));

/* 商品首字色块图：由品种 id 稳定选色，缓存 30 天，换成真图后这个地址自然没人再用 */
route('GET', '/api/ph/:id', (req, res, p) => {
  const prod = (db.products || []).find(x => x.id === p.id);
  const svg = phSvg(prod ? prod.name : '', p.id);
  res.writeHead(200, {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Cache-Control': 'public, max-age=2592000'
  });
  res.end(svg);
});

/* 首页热销：有成交的按销量排，没有成交历史时按分类轮流补位，
   避免真实品种表导入后整屏都是同一个品类（例如全是氯化钠注射液） */
/* 首页置顶（运营手工指定，固定排在最前几位）：settings.homePin = { enabled, only, ids[] } */
function homePinCfg() {
  const h = db.settings.homePin || {};
  return { enabled: h.enabled !== false, only: !!h.only, ids: Array.isArray(h.ids) ? h.ids : [] };
}
function pinList(onSale) {
  const cfg = homePinCfg();
  if (!cfg.enabled || !cfg.ids.length) return [];
  const map = new Map(onSale.map(p => [p.id, p]));
  return cfg.ids.map(id => map.get(id)).filter(Boolean);
}

/* 首页楼层装修：运营可改每层的标题/副标题/条数/显隐，并调整楼层上下顺序；
   'pick' 是运营精选位，可手工指定要露出的品种。cats 层不用条数。 */
const HOME_SECTIONS = [
  { id: 'cats', title: '商品分类', sub: '按需求快速找到合适的商品', n: 0 },
  { id: 'deals', title: '整件特惠', sub: '买满一件再让利，售完即止', n: 4 },
  { id: 'hot', title: '热销榜单', sub: '近 30 天销量领先', n: 8 },
  { id: 'fresh', title: '新品上架', sub: '平台最新引入的自营商品', n: 4 },
  { id: 'pick', title: '运营精选', sub: '本期主推，仓直发现货', n: 8 }
];
function homeLayout() {
  const saved = Array.isArray(db.settings.homeLayout) ? db.settings.homeLayout : [];
  const list = [], used = new Set();
  for (const s of saved) {
    if (!s || !s.id || used.has(s.id)) continue;
    const def = HOME_SECTIONS.find(d => d.id === s.id);
    if (!def) continue;
    used.add(s.id);
    list.push({
      id: def.id,
      on: s.on !== false,
      title: String(s.title || def.title).slice(0, 20),
      sub: String(s.sub || '').slice(0, 40),
      n: Math.min(24, Math.max(1, Number(s.n) || def.n || 4)),
      ids: def.id === 'pick' && Array.isArray(s.ids) ? s.ids.filter(Boolean).slice(0, 24) : []
    });
  }
  for (const d of HOME_SECTIONS) {
    if (used.has(d.id)) continue;
    list.push({ id: d.id, on: d.id !== 'pick', title: d.title, sub: d.sub, n: d.n || 4, ids: [] });
  }
  return list;
}

/* 近 N 天真实成交件数（按有效订单聚合）。商品的 sales 字段是导入时带进来的累计值，
   首页热销位必须按真实成交排，否则榜单会被导入数据带偏 */
function recentSalesMap(days) {
  const since = Date.now() - Number(days || 30) * 864e5;
  const m = new Map();
  (db.orders || []).forEach(o => {
    if (!['paid', 'shipped', 'completed'].includes(o.status)) return;
    if (!o.createdAt || Date.parse(o.createdAt) < since) return;
    (o.items || []).forEach(it => {
      const k = it.productId;
      if (!k) return;
      m.set(k, (m.get(k) || 0) + Number(it.qty || 0));
    });
  });
  return m;
}

/* 多规格商品对外展示「起价」：按可售规格的最低价格对外报价。
   导入数据里主价常是最小单位价（如 0.25 元/个），而实际只按盒卖（29.90 元/盒），
   直接用主价会让客户以为 0.25 元能买，这里统一以规格价为准并标「起」。 */
function displayPrice(p) {
  const prices = (p.specs || []).map(s => Number(s.price)).filter(n => Number.isFinite(n) && n > 0);
  if (!prices.length) return { price: p.price, fromPrice: false };
  const min = Math.min(...prices);
  return { price: min, fromPrice: prices.length > 1 || Math.abs(min - Number(p.price || 0)) > 0.0001 };
}

function hotPick(onSale, n) {
  const picked = [];
  const seen = new Set();
  const real = recentSalesMap(30);
  /* 用浅拷贝承载真实销量，绝不回写 db.products.sales */
  onSale = onSale.map(p => ({ ...p, sales: Number(real.get(p.id) || 0), sales30: Number(real.get(p.id) || 0) }));
  const push = p => { if (p && !seen.has(p.id)) { seen.add(p.id); picked.push(p); } };
  onSale.slice().sort((a, b) => (b.sales || 0) - (a.sales || 0)).forEach(p => { if ((p.sales || 0) > 0 && picked.length < n) push(p); });
  const byCat = new Map();
  onSale.forEach(p => { const k = p.catId || ''; if (!byCat.has(k)) byCat.set(k, []); byCat.get(k).push(p); });
  const queues = [...byCat.values()].map(list => list.slice().sort((a, b) => (b.stock || 0) - (a.stock || 0)));
  for (let round = 0; picked.length < n && round < 40; round++) {
    let moved = false;
    queues.forEach(q => { if (picked.length < n && q[round]) { push(q[round]); moved = true; } });
    if (!moved) break;
  }
  return picked.slice(0, n);
}

/* ------------------------------------------------------------------
   客户访问网关
   1) 未登录不得读取商品数据：本平台只对已开户客户开放
   2) 首营未通过 / 证照全部过期：能看商品与规格，但看不到价格、不能下单
   3) 月结货款逾期：不能下单（结清后恢复）
   ------------------------------------------------------------------ */
function qualAllExpired(user) {
  const docs = (user.qualifications || []).filter(q => q && q.expireDate && q.status !== 'rejected');
  if (!docs.length) return false;
  const today = TZ.ymd(new Date());
  return docs.every(q => String(q.expireDate) < today);
}
function customerGate(user) {
  if (!user || user.role !== 'user') return { blocked: false, priceLocked: false, expired: false, status: 'approved' };
  const c = db.settings.compliance || {};
  const expired = qualAllExpired(user);
  const status = user.qualStatus || 'pending';
  const blocked = status !== 'approved' || expired;
  return { blocked, priceLocked: blocked && c.hidePriceForUnqualified !== false, expired, status };
}
function creditOverdueInfo(user) {
  if (!user || user.role !== 'user') return { count: 0, amount: 0, maxDays: 0 };
  const now = Date.now();
  const od = db.orders.filter(o => o.userId === user.id && isMonthlyUnsettled(o) && o.settlementDueAt
    && new Date(o.settlementDueAt).getTime() < now);
  const amount = round(od.reduce((s, o) => s + Number(o.pay || 0), 0));
  const maxDays = od.length
    ? Math.max(...od.map(o => Math.ceil((now - new Date(o.settlementDueAt).getTime()) / 86400000)))
    : 0;
  return { count: od.length, amount, maxDays };
}
/* 从响应里摘掉所有金额字段，前端据此渲染「资质通过后可见」 */
const LOCKED_PRICE_KEYS = new Set(['price', 'marketPrice', 'salePrice', 'unitPrice', 'cost', 'packPrice',
  'minPrice', 'maxPrice', 'giftValue', 'bundlePrice', 'discountPrice']);
function lockPrices(v, depth) {
  const d = depth || 0;
  if (v == null || d > 6 || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(x => lockPrices(x, d + 1));
  const o = {};
  for (const k of Object.keys(v)) o[k] = LOCKED_PRICE_KEYS.has(k) ? null : lockPrices(v[k], d + 1);
  return o;
}
function gateUser(req, res) {
  const user = currentUser(req);
  if (!user) { fail(res, '请先登录后查看商品（本平台仅对已开户客户开放）', 401); return null; }
  return user;
}

/* 店铺名片：公开接口，只给店名/客服电话等非敏感信息，供登录页显示联系方式 */
route('GET', '/api/public/shop', (req, res) => {
  const s = db.settings || {};
  ok(res, {
    shopName: s.shopName || '华阳自营商城',
    servicePhone: s.servicePhone || '',
    serviceTime: s.serviceTime || '周一至周六 08:30-17:30',
    slogan: s.slogan || '正品直供 健康到家',
    company: s.company || '广东华阳药业有限公司'
  });
});

route('GET', '/api/home', (req, res) => {
  const cu = gateUser(req, res); if (!cu) return;
  const lock = customerGate(cu).priceLocked;
  const onSale = db.products.filter(p => p.status === 'on');
  const lay = homeLayout();
  const nOf = (id, dflt) => (lay.find(s => s.id === id) || {}).n || dflt;
  const catView = db.categories.filter(c => !c.hidden).slice().sort((a, b) => a.sort - b.sort).map(c => ({
    ...c, count: onSale.filter(p => p.catId === c.id).length,
    cover: (onSale.find(p => p.catId === c.id) || {}).img || ''
  }));
  /* 首页只展示有在售商品的分类，空分类不占位置；全部为空时退回完整列表 */
  const shown = catView.filter(c => c.count > 0);
  /* 特惠位：以「整件让利」为主（真实可见的优惠额），不足 4 个再补真实划线价的品种 */
  const dealList = (() => {
    const real30 = recentSalesMap(30);
    const packOnes = onSale.filter(p => {
      const sp = p.specs[0] || {};
      const q = Number(sp.packQty || 1);
      const oneBox = Number(sp.price) * q;
      /* 件装量离谱、库存不够一件、或整件金额过大（贵重生物制品）的都不进特惠位 */
      return q > 1 && q <= 300 && Number(sp.stock) >= q && oneBox >= 30 && oneBox <= 3000;
    }).map(p => ({ ...p, sales: Number(real30.get(p.id) || 0) }))
      .sort((a, b) => (b.sales || 0) - (a.sales || 0) || Number(b.specs[0].stock) - Number(a.specs[0].stock));
    const market = onSale.filter(p => p.marketPrice > p.price)
      .map(p => ({ ...p, sales: Number(real30.get(p.id) || 0) }))
      .sort((a, b) => (b.marketPrice - b.price) - (a.marketPrice - a.price));
    return packOnes.concat(market).slice(0, nOf('deals', 4));
  })();
  const cfg = homePinCfg();
  const pinned = pinList(onSale);
  const hotN = nOf('hot', 8);
  /* 置顶的排最前（按后台设定顺序），不足的再用热销算法补满；only=true 时只展示置顶这些 */
  const hot = pinned.length
    ? (cfg.only
        ? pinned.slice(0, hotN)
        : pinned.slice(0, hotN).concat(hotPick(onSale.filter(p => !cfg.ids.includes(p.id)), Math.max(0, hotN - pinned.length))))
    : hotPick(onSale, hotN);
  /* 运营精选位：按后台手工排序取，下架/停用的自动跳过 */
  const pickSect = lay.find(s => s.id === 'pick') || { ids: [], n: 8 };
  const pickMap = new Map(onSale.map(p => [p.id, p]));
  const picks = (pickSect.ids || []).map(id => pickMap.get(id)).filter(Boolean).slice(0, pickSect.n || 8);
  const body = {
    settings: db.settings,
    /* 运营位排期：设了上线/下线日期的轮播，只在区间内露出 */
    banners: (db.banners || []).filter(b => {
      const d = TZ.today();
      if (b.start && b.start > d) return false;
      if (b.end && b.end < d) return false;
      return true;
    }),
    categories: shown.length ? shown : catView,
    hot: lock ? lockPrices(hot) : hot,
    pinned: pinned.map(p => p.id),
    fresh: lock ? lockPrices(onSale.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, nOf('fresh', 4)))
      : onSale.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, nOf('fresh', 4)),
    deals: lock ? lockPrices(dealList) : dealList,
    picks: lock ? lockPrices(picks) : picks,
    /* 楼层顺序/显隐/文案由后台装修决定，前台按这个数组依次渲染 */
    layout: lay
  };
  if (lock) body.priceLocked = true;
  ok(res, body);
});

route('GET', '/api/categories', (req, res) => {
  const cu = gateUser(req, res); if (!cu) return;
  ok(res, { list: db.categories.slice().sort((a, b) => a.sort - b.sort) });
});

route('GET', '/api/products', (req, res, params, query) => {
  const cu = gateUser(req, res); if (!cu) return;
  let list = db.products.filter(p => p.status === 'on');
  if (HOOKS.visibleProducts) list = HOOKS.visibleProducts(currentUser(req), list);
  if (query.cat) list = list.filter(p => p.catId === query.cat);
  if (query.keyword) {
    const k = query.keyword.trim();
    list = list.filter(p => p.name.includes(k) || p.sub.includes(k) || p.tags.join(' ').includes(k)
      || (p.barcode && p.barcode.includes(k)));   /* 支持扫码枪把内部编码打进搜索框 */
  }
  /* 列表展示的销量按近 30 天真实成交件数给，导入时的累计值不再直接对外；
     展示价取最低可售规格价（多规格商品标「起」），避免主价与规格价不一致误导客户 */
  {
    const realSales = recentSalesMap(30);
    list = list.map(p => ({ ...p, sales: Number(realSales.get(p.id) || 0), ...displayPrice(p) }));
  }
  if (query.min) list = list.filter(p => p.price >= Number(query.min));
  if (query.max) list = list.filter(p => p.price <= Number(query.max));
  const sort = query.sort || 'default';
  if (sort === 'priceAsc') list.sort((a, b) => a.price - b.price);
  else if (sort === 'priceDesc') list.sort((a, b) => b.price - a.price);
  else if (sort === 'sales') list.sort((a, b) => b.sales - a.sales);
  else if (sort === 'new') list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  else list.sort((a, b) => b.sales - a.sales);
  /* 综合排序 + 无筛选时，把后台指定的置顶商品按设定顺序提到最前（其余仍按销量） */
  {
    const cfg = homePinCfg();
    if (sort === 'default' && !query.cat && !query.keyword && !query.min && !query.max && cfg.enabled && cfg.ids.length) {
      const rank = new Map(cfg.ids.map((id, i) => [id, i]));
      list.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e6) - (rank.has(b.id) ? rank.get(b.id) : 1e6));
    }
  }

  const page = Math.max(1, Number(query.page || 1));
  const size = Math.min(50, Math.max(1, Number(query.size || 12)));
  const total = list.length;
  const slice = list.slice((page - 1) * size, page * size);
  const lock = customerGate(cu).priceLocked;
  const out = { total, page, size, list: lock ? lockPrices(slice) : slice };
  if (lock) out.priceLocked = true;
  ok(res, out);
});

route('GET', '/api/products/:id', (req, res, p) => {
  const cu = gateUser(req, res); if (!cu) return;
  const product = db.products.find(x => x.id === p.id);
  if (!product) return fail(res, '商品不存在', 404);
  const related = db.products.filter(x => x.status === 'on' && x.catId === product.catId && x.id !== product.id).slice(0, 4);
  const lock = customerGate(cu).priceLocked;
  const realSales = recentSalesMap(30);
  const withReal = x => ({ ...x, sales: Number(realSales.get(x.id) || 0), ...displayPrice(x) });
  const pv = withReal(product);
  const rv = related.map(withReal);
  const out = { product: lock ? lockPrices(pv) : pv, related: lock ? lockPrices(rv) : rv };
  if (lock) out.priceLocked = true;
  ok(res, out);
});

/* ---- 账号 ---- */
route('POST', '/api/auth/register', async (req, res) => {
  const { phone, name, password, salesCode, referralCode } = await readBody(req);
  if (!/^1\d{10}$/.test(phone || '')) return fail(res, '请输入正确的 11 位手机号');
  if (!password || password.length < 6) return fail(res, '密码至少 6 位');
  if (db.users.some(u => u.phone === phone)) return fail(res, '该手机号已注册');
  let sales = null;
  if (salesCode) {
    sales = db.users.find(u => u.role === 'sales' && u.salesCode === String(salesCode).trim().toUpperCase() && u.active !== false);
    if (!sales) return fail(res, '业务员邀请码无效');
  }
  /* 客户推荐码：填了必须有效，否则提示改掉或留空 */
  if (referralCode && typeof HOOKS.checkReferral === 'function' && !HOOKS.checkReferral(referralCode)) {
    return fail(res, '推荐码无效，请核对后重试（没有可留空）');
  }
  const user = { id: 'u' + (db.users.length + 1) + Date.now().toString(36), phone, name: name || '新用户', pwd: hash(password), role: 'user', points: 0, createdAt: new Date().toISOString(), salesId: sales ? sales.id : '',
    qualStatus: 'pending', scopes: ['drug', 'device', 'food', 'cosmetic'] };
  db.users.push(user); save();
  /* 老带新：双方积分在此发放（模块未加载时静默跳过） */
  if (typeof HOOKS.onRegister === 'function') { try { HOOKS.onRegister(user, referralCode); } catch (e) { console.error('referral', e.message); } }
  ok(res, { token: signToken(user), user: { id: user.id, phone, name: user.name, role: 'user', points: user.points } });
});

route('POST', '/api/auth/login', async (req, res) => {
  const { phone, password } = await readBody(req);
  const user = db.users.find(u => u.phone === phone);
  if (!user || user.pwd !== hash(password || '')) return fail(res, '手机号或密码错误');
  if (user.active === false && user.role === 'admin') return fail(res, '该账号已停用，请联系管理员');
  if (user.role === 'admin') audit(req, 'auth.login', `${user.name} 登录后台`, user);
  ok(res, { token: signToken(user), user: publicUserView(user) });
});

route('GET', '/api/auth/me', (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, '请先登录', 401);
  ok(res, { user: publicUserView(user) });
});

route('POST', '/api/auth/password', async (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, '请先登录', 401);
  const b = await readBody(req);
  if (user.pwd !== hash(b.oldPassword || '')) return fail(res, '原密码不正确');
  if (!b.newPassword || String(b.newPassword).length < 6) return fail(res, '新密码至少 6 位');
  user.pwd = hash(b.newPassword);
  save();
  ok(res, {});
});

/* ---- 地址 ---- */
route('GET', '/api/addresses', (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  ok(res, { list: db.addresses[user.id] || [] });
});

route('POST', '/api/addresses', async (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const b = await readBody(req);
  if (!b.name || !b.phone || !b.region || !b.detail) return fail(res, '请填写完整的收货信息');
  const list = db.addresses[user.id] || (db.addresses[user.id] = []);
  const addr = { id: 'a' + Date.now().toString(36), name: b.name, phone: b.phone, region: b.region, detail: b.detail, isDefault: list.length === 0 ? true : !!b.isDefault };
  if (addr.isDefault) list.forEach(a => a.isDefault = false);
  list.push(addr); save(); ok(res, { address: addr, list });
});

route('PUT', '/api/addresses/:id', async (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const list = db.addresses[user.id] || [];
  const addr = list.find(a => a.id === p.id);
  if (!addr) return fail(res, '地址不存在', 404);
  const b = await readBody(req);
  Object.assign(addr, { name: b.name ?? addr.name, phone: b.phone ?? addr.phone, region: b.region ?? addr.region, detail: b.detail ?? addr.detail });
  if (b.isDefault) { list.forEach(a => a.isDefault = false); addr.isDefault = true; }
  save(); ok(res, { address: addr, list });
});

route('DELETE', '/api/addresses/:id', (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const list = db.addresses[user.id] || [];
  const idx = list.findIndex(a => a.id === p.id);
  if (idx < 0) return fail(res, '地址不存在', 404);
  list.splice(idx, 1); if (list.length && !list.some(a => a.isDefault)) list[0].isDefault = true;
  save(); ok(res, { list });
});

/* ---- 购物车 ---- */
route('GET', '/api/cart', (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const items = (db.carts[user.id] || []).map(it => {
    const p = db.products.find(x => x.id === it.productId);
    if (!p) return null;
    const spec = p.specs.find(s => s.name === it.spec) || p.specs[0];
    const base = tierPrice(currentUser(req), spec.price);
    return { productId: p.id, name: p.name, spec: spec.name, price: packAwarePrice(base, spec, it.qty), qty: it.qty, img: p.img, stock: spec.stock, packQty: Number(spec.packQty || 1), unit: p.unit || '件', checked: it.checked !== false };
  }).filter(Boolean);
  ok(res, { list: items });
});

route('POST', '/api/cart', async (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const b = await readBody(req);
  const p = db.products.find(x => x.id === b.productId);
  if (!p) return fail(res, '商品不存在', 404);
  if (p.status !== 'on') return fail(res, '商品已下架', 400);
  const qty = parsePositiveQty(b.qty ?? 1);
  if (qty === null) return fail(res, '商品数量必须为大于 0 的整数', 400);
  const cart = db.carts[user.id] || (db.carts[user.id] = []);
  const specName = b.spec || p.specs[0].name;
  const spec = p.specs.find(s => s.name === specName);
  if (!spec) return fail(res, '规格不存在', 400);
  const exists = cart.find(i => i.productId === p.id && i.spec === specName);
  const nextQty = (exists ? exists.qty : 0) + qty;
  if (nextQty > spec.stock) return fail(res, `库存不足：${p.name}`, 400);
  if (exists) exists.qty = nextQty;
  else cart.push({ productId: p.id, spec: specName, qty, checked: true });
  save(); ok(res, { count: cart.reduce((s, i) => s + i.qty, 0) });
});

route('PUT', '/api/cart', async (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const b = await readBody(req);
  const cart = db.carts[user.id] || [];
  const it = cart.find(i => i.productId === b.productId && i.spec === b.spec);
  if (!it) return fail(res, '购物车中无此商品', 404);
  if (b.qty !== undefined) {
    const qty = parsePositiveQty(b.qty);
    if (qty === null) return fail(res, '商品数量必须为大于 0 的整数', 400);
    const p = db.products.find(x => x.id === b.productId);
    const spec = p && p.specs.find(s => s.name === it.spec);
    if (!p || !spec) return fail(res, '商品或规格不存在', 400);
    if (p.status !== 'on') return fail(res, '商品已下架', 400);
    if (qty > spec.stock) return fail(res, `库存不足：${p.name}`, 400);
    it.qty = qty;
  }
  if (typeof b.checked === 'boolean') it.checked = b.checked;
  save(); ok(res, {});
});

route('DELETE', '/api/cart/:productId', (req, res, p, query) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const cart = db.carts[user.id] || [];
  const idx = cart.findIndex(i => i.productId === p.productId && (!query.spec || i.spec === query.spec));
  if (idx >= 0) cart.splice(idx, 1);
  save(); ok(res, {});
});

/* ---- 优惠券 ---- */
route('GET', '/api/coupons', (req, res) => {
  const user = currentUser(req);
  const owned = user ? (db.userCoupons[user.id] || []) : [];
  const list = db.coupons
    .filter(c => !c.userId || (user && c.userId === user.id))
    .map(c => ({ ...c, owned: owned.some(u => u.couponId === c.id) }));
  ok(res, { list });
});

route('POST', '/api/coupons/:id/claim', (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const coupon = db.coupons.find(c => c.id === p.id);
  if (!coupon) return fail(res, '优惠券不存在', 404);
  if (coupon.userId && coupon.userId !== user.id) return fail(res, '该券为指定客户专享', 403);
  if (!couponActive(coupon)) return fail(res, '优惠券已过期或未生效', 400);
  const mine = db.userCoupons[user.id] || (db.userCoupons[user.id] = []);
  if (mine.some(u => u.couponId === coupon.id)) return fail(res, '已领取过该券');
  if (coupon.used >= coupon.total) return fail(res, '优惠券已领完');
  mine.push({ couponId: coupon.id, status: 'unused' });
  save(); ok(res, {});
});

route('GET', '/api/coupons/mine', (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const mine = db.userCoupons[user.id] || [];
  const list = mine.map(m => {
    const c = db.coupons.find(x => x.id === m.couponId);
    return c ? { ...c, status: m.status } : null;
  }).filter(Boolean);
  ok(res, { list });
});

/* ---- 促销公开信息 ---- */
route('GET', '/api/promotions', (req, res) => {
  const p = promo();
  const user = currentUser(req);
  ok(res, {
    rebate: { enabled: !!p.rebate.enabled, rules: p.rebate.rules || [], maxRatio: Number(p.rebate.maxRatio) },
    gifts: { enabled: !!p.gifts.enabled, rules: p.gifts.rules || [] },
    expiring: expiringCfg(),
    cashDiscount: { enabled: !!p.cashDiscount.enabled, rate: Number(p.cashDiscount.rate || 0) },
    repurchase: p.repurchase,
    points: p.points,
    tiers: (db.settings.tiers || []).map(t => ({ level: t.level, name: t.name, minAmount: t.minAmount, discount: t.discount })),
    me: user ? { tier: tierOf(user).level, tierName: tierOf(user).name, discount: tierOf(user).discount, fund: fundOf(user), points: user.points || 0 } : null
  });
});

route('GET', '/api/bundles', (req, res) => {
  const cu = gateUser(req, res); if (!cu) return;
  const lock = customerGate(cu).priceLocked;
  const list = (db.bundles || []).filter(b => b.status !== 'off').map(bundleView);
  ok(res, lock ? { list: lockPrices(list), priceLocked: true } : { list });
});

route('GET', '/api/expiring', (req, res) => {
  const cu = gateUser(req, res); if (!cu) return;
  const lock = customerGate(cu).priceLocked;
  const cfg = expiringCfg();
  if (!cfg.enabled) return ok(res, { list: [], cfg });
  const list = [];
  for (const p of db.products.filter(x => x.status === 'on')) {
    for (const spec of p.specs || []) {
      for (const nb of nearExpiryBatches(p, spec)) {
        list.push({
          productId: p.id, name: p.name, img: p.img, spec: spec.name,
          batchId: nb.b.id, batchNo: nb.b.batchNo || nb.b.id,
          expireDate: nb.b.expireDate, days: nb.days, stock: nb.b.qty,
          price: spec.price, salePrice: round(spec.price * cfg.discount),
          discount: cfg.discount
        });
      }
    }
  }
  list.sort((a, b) => a.days - b.days);
  ok(res, lock ? { list: lockPrices(list), cfg, priceLocked: true } : { list, cfg });
});

/* ---- 订单 ---- */
route('POST', '/api/orders', async (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  if (HOOKS.complianceGate) {
    const gate = HOOKS.complianceGate(user);
    if (gate) return fail(res, gate, 403);
  }
  const b = await readBody(req);
  /* 防重复下单：前端每次结算生成一个 _cid（幂等键），同一 _cid 重复提交只建一笔订单 */
  const dedupeKey = b._cid ? (user.id + '|' + String(b._cid).slice(0, 64)) : '';
  if (dedupeKey) {
    const prevHit = ORDER_DEDUPE.get(dedupeKey);
    if (prevHit && Date.now() - prevHit.t < 1800000) {
      const prevOrder = db.orders.find(o => o.id === prevHit.id);
      if (prevOrder) return ok(res, { order: prevOrder, dedupe: true });
    }
  }
  const addressList = db.addresses[user.id] || [];
  /* 本商城只做快递配送，不提供到店自提 */
  if (b.delivery === 'pickup' || b.storeId) return fail(res, '本商城暂不提供到店自提，请选择快递配送', 400);
  let addr;
  if (b.addressId !== undefined && b.addressId !== null && b.addressId !== '') {
    addr = addressList.find(a => a.id === b.addressId);
    if (!addr) return fail(res, '收货地址不存在', 400);
  } else {
    addr = addressList.find(a => a.isDefault) || addressList[0];
  }
  if (!addr) return fail(res, '请选择收货地址', 400);

  let items = [];
  /* 单行定价：先套客户等级价；若指定临期批次则按临期折扣价（不与等级价叠加） */
  const tierLevel = tierOf(user).level;
  const pushLine = (p, spec, qty, src) => {
    let price = HOOKS.priceFor ? HOOKS.priceFor(user, p.id, spec.name, spec.price) : tierPrice(user, spec.price);
    let expiringBatchId = null, expiringDays = null;
    if (src && src.expiringBatchId) {
      const hit = findExpiringBatch(p, spec, src.expiringBatchId);
      if (!hit) return `临期批次不可售：${p.name}`;
      if (hit.b.qty < qty) return `临期批次库存不足：${p.name}`;
      price = round(spec.price * expiringCfg().discount);
      expiringBatchId = hit.b.id;
      expiringDays = hit.days;
    } else {
      price = packAwarePrice(price, spec, qty);
      price = tierQtyPrice(price, spec, qty);
    }
    items.push({
      productId: p.id, name: p.name, spec: spec.name, price, qty, img: p.img,
      basePrice: spec.price, cost: Number(p.cost || 0), tierLevel, expiringBatchId, expiringDays
    });
    return '';
  };
  if (Array.isArray(b.bundles) && b.bundles.length) {
    // 组合套餐：按套餐价均摊到各行，库存正常扣减
    for (const bs of b.bundles) {
      const bd = (db.bundles || []).find(x => x.id === bs.id);
      if (!bd || bd.status === 'off') return fail(res, `套餐已下架：${bs.id}`, 400);
      const k = parsePositiveQty(bs.qty);
      if (k === null) return fail(res, '套餐数量必须为大于 0 的整数', 400);
      const lines = [];
      let origin = 0;
      for (const line of bd.items) {
        const p = db.products.find(x => x.id === line.productId);
        if (!p || p.status !== 'on') return fail(res, `套餐内商品已下架，暂不可售：${bd.name}`, 400);
        const spec = p.specs.find(s => s.name === line.spec) || p.specs[0];
        if (!spec) return fail(res, `套餐内商品规格缺失：${p.name}`, 400);
        if (spec.stock < line.qty * k) return fail(res, `库存不足：${p.name}`, 400);
        origin += Number(spec.price || 0) * line.qty;
        lines.push({ p, spec, qty: line.qty * k, base: Number(spec.price || 0) });
      }
      const packPrice = round(Number(bd.price || origin) * k);
      let acc = 0;
      lines.forEach((ln, idx) => {
        const unit = idx === lines.length - 1
          ? round(packPrice - acc)
          : round(packPrice * (ln.base * ln.qty) / (origin || 1));
        acc += unit;
        items.push({
          productId: ln.p.id, name: ln.p.name, spec: ln.spec.name, price: Math.round(unit / ln.qty * 10000) / 10000, qty: ln.qty,
          img: ln.p.img, basePrice: ln.base, cost: Number(ln.p.cost || 0), tierLevel, bundleId: bd.id, bundleName: bd.name,
          packagePrice: packPrice
        });
      });
    }
  } else if (Array.isArray(b.items) && b.items.length) {
    // 立即购买
    for (const it of b.items) {
      const p = db.products.find(x => x.id === it.productId);
      if (!p || p.status !== 'on') return fail(res, `商品已下架：${it.productId}`, 400);
      const spec = p.specs.find(s => s.name === it.spec);
      if (!spec) return fail(res, `商品规格不存在：${p.name}`, 400);
      const qty = parsePositiveQty(it.qty);
      if (qty === null) return fail(res, '商品数量必须为大于 0 的整数', 400);
      const short1 = spec.stock < qty;
      if (short1 && !p.allowPresell) return fail(res, `库存不足：${p.name}`, 400);
      { const lineErr = pushLine(p, spec, qty, it); if (lineErr) return fail(res, lineErr, 400); }
      if (short1) items[items.length - 1].presale = true;
    }
  } else {
    const cart = (db.carts[user.id] || []).filter(i => i.checked !== false);
    if (!cart.length) return fail(res, '请选择要结算的商品', 400);
    for (const it of cart) {
      const p = db.products.find(x => x.id === it.productId);
      if (!p || p.status !== 'on') return fail(res, `商品已下架：${it.productId}`, 400);
      const spec = p.specs.find(s => s.name === it.spec);
      if (!spec) return fail(res, `商品规格不存在：${p.name}`, 400);
      const qty = parsePositiveQty(it.qty);
      if (qty === null) return fail(res, `购物车商品数量异常：${p.name}`, 400);
      const short2 = spec.stock < qty;
      if (short2 && !p.allowPresell) return fail(res, `库存不足：${p.name}`, 400);
      { const lineErr = pushLine(p, spec, qty, it); if (lineErr) return fail(res, lineErr, 400); }
      if (short2) items[items.length - 1].presale = true;
    }
  }
  if (!items.length) return fail(res, '订单商品为空', 400);
  if (HOOKS.scopeCheckItems) {
    const scopeErr = HOOKS.scopeCheckItems(user, items);
    if (scopeErr) return fail(res, scopeErr, 403);
  }
  if (HOOKS.regionCheck) {
    const regionErr = HOOKS.regionCheck(items, addr);
    if (regionErr) return fail(res, regionErr, 403);
  }
  if (HOOKS.channelCheck) {
    const channelErr = HOOKS.channelCheck(items, user);
    if (channelErr) return fail(res, channelErr, 403);
  }

  let coupon = null;
  if (b.couponId) {
    const mine = db.userCoupons[user.id] || [];
    const uc = mine.find(u => u.couponId === b.couponId && u.status === 'unused');
    const c = db.coupons.find(x => x.id === b.couponId);
    if (!uc || !c) return fail(res, '优惠券不可用或已使用', 400);
    if (!couponActive(c)) return fail(res, '优惠券已过期或未生效', 400);
    const subtotal = round(items.reduce((s, i) => s + i.price * i.qty, 0));
    if (subtotal < Number(c.min || 0)) return fail(res, '未满足优惠券使用门槛', 400);
    coupon = c;
  }

  /* 满额赠品：按商品合计判断门槛，赠品行价格 0，不参与金额计算 */
  const goodsTotal = round(items.reduce((s, i) => s + i.price * i.qty, 0));
  const giftAdds = [];
  for (const r of giftRules(goodsTotal)) {
    const gp = db.products.find(x => x.id === r.productId);
    if (!gp || gp.status !== 'on') continue;
    const gs = gp.specs.find(s => s.name === r.spec) || gp.specs[0];
    if (!gs) continue;
    const gq = Math.max(1, Math.round(Number(r.qty || 1)));
    if (gs.stock < gq) continue;
    giftAdds.push({
      productId: gp.id, name: gp.name, spec: gs.name, price: 0, qty: gq, img: gp.img,
      cost: Number(gp.cost || 0),
      isGift: true, giftNote: `满 ${Number(r.min)} 元赠品`
    });
  }
  items = items.concat(giftAdds);

  const hasPresale = items.some(i => i.presale === true);

  const paymentMethod = b.paymentMethod === 'monthly' ? 'monthly' : (b.paymentMethod === 'offline' ? 'offline' : 'online');
  /* 线下收款（转账 / 货到付款）：不依赖任何商户号，后台确认到账后才算已付 */
  const offlineCfg = (db.settings.offlinePay || {});
  let offlineType = '';
  if (paymentMethod === 'offline') {
    offlineType = b.offlineType === 'cod' ? 'cod' : 'transfer';
    if (offlineCfg.enabled === false) return fail(res, '线下收款已关闭，请选择其他支付方式', 400);
    if (offlineType === 'transfer' && offlineCfg.transfer === false) return fail(res, '暂不支持转账，请选择其他支付方式', 400);
    if (offlineType === 'cod' && offlineCfg.cod === false) return fail(res, '暂不支持货到付款，请选择其他支付方式', 400);
  }
  /* 积分抵现（默认 100 积分抵 3 元，单笔最多抵商品金额 50%） */
  const ptsCfg = promo().points || {};
  const pointRate = Math.max(0, Number(ptsCfg.redeem == null ? 3 : ptsCfg.redeem)) / 100;
  let pointsUsed = 0, pointsValue = 0;
  if (ptsCfg.enabled !== false && pointRate > 0 && Number(b.pointsUse) > 0) {
    const want = Math.floor(Number(b.pointsUse));
    const capByGoods = Math.floor((goodsTotal * 0.5) / pointRate);
    pointsUsed = Math.max(0, Math.min(want, Math.floor(Number(user.points || 0)), capByGoods));
    pointsValue = round(pointsUsed * pointRate);
  }
  const calc = orderTotal(items, coupon, {
    user,
    useFund: b.useFund === true,
    pointsValue,
    settleNow: paymentMethod === 'online'
  });
  let settlementDueAt = null;
  if (paymentMethod === 'monthly') {
    if (user.monthlyEnabled !== true) return fail(res, '该客户未开通月结，请选择在线支付', 400);
    const credit = creditInfo(user);
    if (credit.creditLimit <= 0) return fail(res, '该客户未设置月结额度', 400);
    if (calc.pay > credit.creditAvailable) return fail(res, `月结额度不足，可用 ${credit.creditAvailable.toFixed(2)} 元`, 400);
    settlementDueAt = new Date(Date.now() + credit.creditDays * 86400000).toISOString();
  }
  const payChannel = ['wechat', 'alipay', 'mock'].includes(String(b.payChannel || '')) ? String(b.payChannel) : 'mock';
  const id = db.seq.order++;
  const order = {
    id, orderNo: genOrderNo(id), userId: user.id, status: paymentMethod === 'monthly' ? 'paid' : 'pending', items,
    total: calc.total, freight: calc.freight, discount: calc.discount, pay: calc.pay,
    fundUse: calc.fundUse, cashDiscount: calc.cashDiscount, pointsUsed, pointsValue: calc.pointsValue,
    address: addr,
    remark: b.remark || '', createdAt: new Date().toISOString(), paidAt: null,
    fulfillment: 'express',
    presale: hasPresale || undefined,
    paymentMethod, offlineType, payChannel: paymentMethod === 'monthly' ? 'monthly' : (paymentMethod === 'offline' ? 'offline' : payChannel),
    payChannelText: paymentMethod === 'monthly' ? '月结' : (paymentMethod === 'offline' ? (offlineType === 'cod' ? '货到付款' : '线下转账') : CHANNEL_TEXT[payChannel]),
    paymentStatus: 'unpaid', settlementDueAt,
    salesId: user.salesId || '', salesName: (salesById(user.salesId) || {}).name || '', createdBy: 'customer',
    express: null, timeline: []
  };
  const tl = order.timeline;
  if (tierLevel && tierLevel !== 'C') tl.push({ time: order.createdAt, text: `客户等级价 ${tierOf(user).name}（${(Number(tierOf(user).discount) * 10).toFixed(1)} 折）已生效` });
  if (giftAdds.length) tl.push({ time: order.createdAt, text: `满额赠品：${giftAdds.map(g => `${g.name}×${g.qty}`).join('、')}` });
  if (calc.cashDiscount > 0) tl.push({ time: order.createdAt, text: `现款结算立减 ${calc.cashDiscount.toFixed(2)} 元` });
  if (calc.fundUse > 0) tl.push({ time: order.createdAt, text: `使用货款金余额抵扣 ${calc.fundUse.toFixed(2)} 元` });
  if (pointsUsed > 0) tl.push({ time: order.createdAt, text: `积分抵现 ${pointsUsed} 分 → ${pointsValue.toFixed(2)} 元` });
  tl.push({ time: order.createdAt, text: paymentMethod === 'monthly' ? `月结订单提交（账期 ${creditInfo(user).creditDays} 天）` : (paymentMethod === 'offline' ? (offlineType === 'cod' ? '提交货到付款订单，签收时由司机收款' : '提交线下转账订单，请在到账后点「我已转账」') : '订单提交成功') });
  if (hasPresale) tl.push({ time: order.createdAt, text: '含预订商品，到货后自动配货并转为待发货' });
  // 扣库存（按最早到期批次先进先出，过期批次不参与）；预订行不扣库存，到货后由配货流程处理
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.presale) continue;
    const p = db.products.find(x => x.id === it.productId);
    const spec = p.specs.find(s => s.name === it.spec);
    const allocs = deductBatches(p, spec, it.qty, it.expiringBatchId);
    if (!allocs) {
      for (let j = 0; j < i; j++) {
        const done = items[j];
        if (!done.allocs) continue;
        const dp = db.products.find(x => x.id === done.productId);
        restoreBatches(dp, dp.specs.find(s => s.name === done.spec), done.allocs);
      }
      return fail(res, `库存不足：${p.name}`, 400);
    }
    it.allocs = allocs;
    p.sales += it.qty;
  }
  if (coupon) {
    const mine = db.userCoupons[user.id];
    mine.find(u => u.couponId === coupon.id).status = 'used';
    coupon.used += 1;
  }
  // 清空已结算购物车
  if (!Array.isArray(b.items) && !Array.isArray(b.bundles)) db.carts[user.id] = (db.carts[user.id] || []).filter(i => i.checked === false);
  if (calc.fundUse > 0) addFund(user.id, -calc.fundUse, 'use', `下单抵扣货款（${order.orderNo}）`, order.id);
  if (pointsUsed > 0) addPoints(user.id, -pointsUsed, 'use', `下单抵现（${order.orderNo}）`, order.id);
  db.orders.unshift(order); save();
  if (dedupeKey) {
    ORDER_DEDUPE.set(dedupeKey, { id: order.id, t: Date.now() });
    if (ORDER_DEDUPE.size > 500) { for (const [k, v] of ORDER_DEDUPE) if (Date.now() - v.t > 1800000) ORDER_DEDUPE.delete(k); }
  }
  ok(res, { order: HOOKS.decorateOrder ? HOOKS.decorateOrder({ ...order }) : order });
});

route('GET', '/api/orders', (req, res, p, query) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  let list = db.orders.filter(o => o.userId === user.id);
  if (query.status && query.status !== 'all') list = list.filter(o => o.status === query.status);
  ok(res, { list: list.map(o => (HOOKS.decorateOrder ? HOOKS.decorateOrder({ ...o }) : o)) });
});

route('GET', '/api/orders/:id', (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const order = db.orders.find(o => o.id === Number(p.id) && o.userId === user.id);
  if (!order) return fail(res, '订单不存在', 404);
  ok(res, { order: HOOKS.decorateOrder ? HOOKS.decorateOrder({ ...order }) : order });
});

route('POST', '/api/orders/:id/pay', async (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const order = db.orders.find(o => o.id === Number(p.id) && o.userId === user.id);
  if (!order) return fail(res, '订单不存在', 404);
  if (order.status !== 'pending') return fail(res, '当前订单状态不支持支付');
  const body = await readBody(req).catch(() => ({}));
  const channel = ['wechat', 'alipay', 'mock'].includes(String(body.channel || '')) ? String(body.channel) : (order.payChannel || 'mock');
  if (channel !== 'mock' && !channelReady(channel)) {
    return fail(res, `${CHANNEL_TEXT[channel]}尚未开通，请联系客服或改用其他支付方式`);
  }
  if (channel === 'mock' && payCfg().showMock === false) {
    return fail(res, '在线支付尚未开放，请选择线下转账或货到付款');
  }
  order.status = 'paid'; order.paymentStatus = 'paid'; order.paidAt = new Date().toISOString();
  order.payChannel = channel;
  order.payChannelText = CHANNEL_TEXT[channel];
  order.timeline.push({ time: order.paidAt, text: `支付成功（${CHANNEL_TEXT[channel]}${channel === 'mock' ? '，模拟通道' : ''}）` });
  if (!order.pointsAwarded) {
    const earn = Math.max(0, Number((promo().points || {}).earn == null ? 0.1 : (promo().points || {}).earn));
    addPoints(order.userId, Math.floor(order.pay * earn), 'earn', `订单积分（${order.orderNo}）`, order.id);
    order.pointsAwarded = true;
  }
  afterOrderPaid(order);
  save();
  if (HOOKS.notifySla) { try { HOOKS.notifySla('paid', order); } catch (e) { } }
  ok(res, { order });
});

/* ---- 线下收款：客户标记已转账 → 后台确认到账 ---- */
function markOfflinePaid(order, opt = {}) {
  const now = new Date().toISOString();
  const amount = Number.isFinite(Number(opt.amount)) && Number(opt.amount) > 0 ? round(Number(opt.amount)) : order.pay;
  order.paymentStatus = 'paid';
  order.paidAt = now;
  order.offlinePaidAt = now;
  order.offlinePaidAmount = amount;
  order.offlinePayMethod = String(opt.method || (order.offlineType === 'cod' ? '现金' : '转账')).slice(0, 20);
  order.payChannelText = order.offlineType === 'cod' ? '货到付款' : '线下转账';
  if (order.status === 'pending') order.status = 'paid';
  order.timeline.push({
    time: now,
    text: `线下收款已确认：${order.offlinePayMethod} ${amount.toFixed(2)} 元${opt.note ? '（' + String(opt.note).slice(0, 60) + '）' : ''}${opt.by ? ' · 经办 ' + opt.by : ''}`
  });
  if (!order.pointsAwarded) {
    const earn = Math.max(0, Number((promo().points || {}).earn == null ? 0.1 : (promo().points || {}).earn));
    addPoints(order.userId, Math.floor(Number(order.pay) * earn), 'earn', `订单积分（${order.orderNo}）`, order.id);
    order.pointsAwarded = true;
  }
  afterOrderPaid(order);
}

route('POST', '/api/orders/:id/claim-paid', (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const order = db.orders.find(o => o.id === Number(p.id) && o.userId === user.id);
  if (!order) return fail(res, '订单不存在', 404);
  if (orderPaymentMethod(order) !== 'offline') return fail(res, '该订单不是线下收款订单', 400);
  if (order.offlineType === 'cod') return fail(res, '货到付款订单无需标记，签收时付款即可', 400);
  if (order.paymentStatus === 'paid') return fail(res, '该订单已确认收款');
  if (order.status === 'cancelled') return fail(res, '订单已取消');
  if (order.paymentStatus !== 'claimed') {
    order.paymentStatus = 'claimed';
    order.claimAt = new Date().toISOString();
    order.timeline.push({ time: order.claimAt, text: '客户标记已转账，等待财务确认到账' });
    save();
  }
  ok(res, { order });
});

route('POST', '/api/admin/orders/:id/receive', async (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  if (orderPaymentMethod(order) !== 'offline') return fail(res, '该订单不是线下收款订单', 400);
  if (order.status === 'cancelled') return fail(res, '订单已取消');
  if (order.paymentStatus === 'paid') return fail(res, '该订单已确认收款');
  const b = await readBody(req).catch(() => ({}));
  const amount = b.amount == null ? order.pay : Number(b.amount);
  if (!(Number.isFinite(amount) && amount > 0)) return fail(res, '收款金额无效', 400);
  if (amount > order.pay + 0.01) return fail(res, '收款金额不能大于订单应付金额', 400);
  markOfflinePaid(order, { amount, method: b.method, note: b.note, by: me.name });
  audit(req, 'order.receive', `订单 ${order.orderNo} 确认线下收款 ${amount.toFixed(2)} 元`, me);
  save(); ok(res, { order });
});

route('POST', '/api/orders/:id/cancel', (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const order = db.orders.find(o => o.id === Number(p.id) && o.userId === user.id);
  if (!order) return fail(res, '订单不存在', 404);
  if (order.status !== 'pending') return fail(res, '仅待付款订单可取消');
  order.status = 'cancelled';
  order.timeline.push({ time: new Date().toISOString(), text: '用户取消订单' });
  refundFundForOrder(order);
  for (const it of order.items) {
    const pr = db.products.find(x => x.id === it.productId);
    const spec = pr && pr.specs.find(s => s.name === it.spec);
    if (pr && spec) { restoreBatches(pr, spec, it.allocs); pr.sales -= it.qty; }
  }
  save(); ok(res, { order });
});

route('POST', '/api/orders/:id/confirm', (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const order = db.orders.find(o => o.id === Number(p.id) && o.userId === user.id);
  if (!order) return fail(res, '订单不存在', 404);
  if (order.status !== 'shipped') return fail(res, '当前订单不可确认收货');
  order.status = 'completed';
  order.timeline.push({ time: new Date().toISOString(), text: '已确认收货' });
  save(); ok(res, { order });
});

/* ---- 客户个人中心：钱包 / 积分 / 绑定 / 支付方式 ---- */
function walletView(user) {
  const coupons = (db.userCoupons[user.id] || []).filter(x => x.status === 'unused').length;
  const op = db.settings.offlinePay || {};
  return {
    fund: fundOf(user), points: Math.max(0, Number(user.points || 0)),
    coupons, tier: user.tier || 'C', tierName: tierOf(user).name, tierDiscount: tierOf(user).discount,
    payPref: user.payPref || 'wechat',
    offlinePay: {
      enabled: op.enabled !== false, transfer: op.transfer !== false, cod: op.cod !== false,
      accountName: op.accountName || '', bank: op.bank || '', account: op.account || '',
      qrImg: op.qrImg || '', note: op.note || ''
    }
  };
}
function channelsView() {
  const cfg = payCfg();
  return {
    wechat: { ready: channelReady('wechat'), text: '微信支付' },
    alipay: { ready: channelReady('alipay'), text: '支付宝' },
    mock: { ready: cfg.showMock !== false, text: '在线支付（模拟）' }
  };
}

route('GET', '/api/me/wallet', (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const funds = (db.fundLogs || []).filter(x => x.userId === user.id).slice(0, 60);
  const pointsLogs = (db.pointsLogs || []).filter(x => x.userId === user.id).slice(0, 60);
  const recharges = (db.recharges || []).filter(x => x.userId === user.id).slice(0, 30);
  const cfg = payCfg();
  ok(res, {
    wallet: walletView(user), funds, pointsLogs, recharges,
    channels: channelsView(),
    recharge: { enabled: cfg.rechargeEnabled !== false, max: Number(cfg.rechargeMax || 50000), mode: cfg.mode || 'mock' }
  });
});

route('POST', '/api/me/wallet/recharge', async (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const cfg = payCfg();
  if (cfg.rechargeEnabled === false) return fail(res, '充值功能已关闭');
  const b = await readBody(req).catch(() => ({}));
  const amount = round(Number(b.amount));
  const max = Number(cfg.rechargeMax || 50000);
  if (!Number.isFinite(amount) || amount < 1) return fail(res, '充值金额至少 1 元');
  if (amount > max) return fail(res, `单笔充值不超过 ${max} 元`);
  const channel = ['wechat', 'alipay', 'transfer'].includes(String(b.channel || '')) ? String(b.channel) : 'wechat';
  if (channel !== 'transfer' && !channelReady(channel) && (cfg.mode || 'mock') !== 'mock') {
    return fail(res, `${CHANNEL_TEXT[channel]}尚未开通`);
  }
  const record = {
    id: 'rc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    userId: user.id, amount, channel,
    channelText: channel === 'transfer' ? '对公转账' : CHANNEL_TEXT[channel],
    status: 'paid', mock: channel === 'transfer' ? false : !channelReady(channel),
    time: new Date().toISOString()
  };
  db.recharges.unshift(record);
  if (db.recharges.length > 1000) db.recharges.length = 1000;
  addFund(user.id, amount, 'recharge', `${record.channelText}充值 ${amount.toFixed(2)} 元`, null);
  save();
  ok(res, { record, wallet: walletView(user) });
});

route('GET', '/api/me/bindings', (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  ok(res, {
    bindings: {
      wechat: user.bindings.wechat || null,
      alipay: user.bindings.alipay || null
    },
    channels: channelsView()
  });
});

route('POST', '/api/me/bindings/:type', async (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const type = String(p.type || '');
  if (!['wechat', 'alipay'].includes(type)) return fail(res, '不支持的绑定类型');
  if (user.bindings[type] && user.bindings[type].openid) return fail(res, `已绑定${type === 'wechat' ? '微信' : '支付宝'}，请先解绑`);
  if (channelReady(type)) {
    const cfg = db.payConfig[type] || {};
    const redirect = `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}/api/auth/oauth/${type}/callback`;
    const authUrl = type === 'wechat'
      ? `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${encodeURIComponent(cfg.appId)}&redirect_uri=${encodeURIComponent(redirect)}&response_type=code&scope=snsapi_login#wechat_redirect`
      : `https://openauth.alipay.com/oauth2/publicAppAuthorize.htm?app_id=${encodeURIComponent(cfg.appId)}&redirect_uri=${encodeURIComponent(redirect)}&scope=auth_user`;
    return ok(res, { needOAuth: true, authUrl, message: '请在授权页完成登录授权' });
  }
  const b = await readBody(req).catch(() => ({}));
  const nickname = String(b.nickname || '').trim().slice(0, 20) || (type === 'wechat' ? '微信用户' : '支付宝用户');
  user.bindings[type] = {
    openid: 'mock_' + type + '_' + user.id + '_' + Date.now().toString(36),
    nickname, mode: 'mock', boundAt: new Date().toISOString()
  };
  save();
  ok(res, { binding: user.bindings[type], mock: true, message: '模拟绑定成功（未接入真实授权）' });
});

route('DELETE', '/api/me/bindings/:type', (req, res, p) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const type = String(p.type || '');
  if (!['wechat', 'alipay'].includes(type)) return fail(res, '不支持的绑定类型');
  if (!user.bindings[type]) return fail(res, '尚未绑定');
  delete user.bindings[type];
  save();
  ok(res, { bindings: { wechat: user.bindings.wechat || null, alipay: user.bindings.alipay || null } });
});

route('PUT', '/api/me/pay-pref', async (req, res) => {
  const user = currentUser(req); if (!user) return fail(res, '请先登录', 401);
  const b = await readBody(req).catch(() => ({}));
  const ch = String(b.channel || '');
  if (!['wechat', 'alipay', 'mock'].includes(ch)) return fail(res, '不支持的支付方式');
  user.payPref = ch;
  save(); ok(res, { payPref: ch });
});

/* ---- 管理后台 ---- */
function adminGuard(req, res) {
  const user = currentUser(req);
  if (!user || user.role !== 'admin') { fail(res, '无管理权限', 401); return null; }
  if (user.active === false) { fail(res, '该账号已停用', 403); return null; }
  const perms = Array.isArray(user.perms) ? user.perms : null;
  if (perms) {
    const path = String(req.url || '').split('?')[0];
    const menu = menuOfPath(path);
    if (menu && !perms.includes(menu)) { fail(res, '无该模块权限', 403); return null; }
  }
  return user;
}

route('GET', '/api/admin/overview', (req, res) => {
  if (!adminGuard(req, res)) return;
  const now = new Date();
  const dayKey = d => TZ.ymd(d);
  const today = dayKey(now);
  const valid = db.orders.filter(o => o.status !== 'cancelled' && o.status !== 'pending' && !o.isTest);
  const todayOrders = valid.filter(o => dayKey(new Date(o.createdAt)) === today);
  const todaySales = todayOrders.reduce((s, o) => s + o.pay, 0);
  const totalSales = valid.reduce((s, o) => s + o.pay, 0);

  const trend = [];
  for (let i = 6; i >= 0; i--) {
    const k = TZ.ymd(TZ.addDays(now, -i));
    const rows = valid.filter(o => dayKey(new Date(o.createdAt)) === k);
    trend.push({ date: k.slice(5), sales: round(rows.reduce((s, o) => s + o.pay, 0)), orders: rows.length });
  }
  // 补充种子订单日期之外的真实分布：若无数据保持 0

  const catSales = db.categories.map(c => {
    let amount = 0, qty = 0;
    valid.forEach(o => o.items.forEach(it => {
      const p = db.products.find(x => x.id === it.productId);
      if (p && p.catId === c.id) { amount += it.price * it.qty; qty += it.qty; }
    }));
    return { name: c.name, amount: round(amount), qty };
  });

  /* 看板热销按所选区间的真实成交件数排，不用导入时带进来的 sales 累计值 */
  const soldInRange = new Map();
  valid.forEach(o => (o.items || []).forEach(it => {
    if (!it.productId) return;
    soldInRange.set(it.productId, (soldInRange.get(it.productId) || 0) + Number(it.qty || 0));
  }));
  const topPool = db.products.slice().map(p => ({ ...p, realQty: Number(soldInRange.get(p.id) || 0) }));
  const topWithSales = topPool.filter(p => p.realQty > 0).sort((a, b) => b.realQty - a.realQty);
  const topRest = topPool.filter(p => p.realQty === 0).sort((a, b) => Number(b.stock || 0) - Number(a.stock || 0));
  const top = topWithSales.concat(topRest).slice(0, 5)
    .map(p => {
      /* 单价按可售规格最低价对外口径给，避免导入时的最小单位主价（如 0.25 元/个）被当成实际售价；
         成本与售价量级差 5 倍以上说明 ERP 里的计价单位没对齐，毛利不展示，免得算出离谱数字 */
      const dp = displayPrice(p);
      const price = Number(dp.price || 0), cost = Number(p.cost || 0);
      const unitSuspect = cost > 0 && price > 0 && (price / cost > 5 || cost / price > 5);
      return { name: p.name, sales: p.realQty, stock: p.stock, img: p.img, price, cost, fromPrice: dp.fromPrice, unitSuspect };
    });

  ok(res, {
    cards: {
      todaySales: round(todaySales), todayOrders: todayOrders.length,
      totalSales: round(totalSales), totalOrders: valid.length,
      pendingPay: db.orders.filter(o => o.status === 'pending').length,
      pendingShip: db.orders.filter(o => o.status === 'paid').length,
      monthlyUnpaid: db.orders.filter(isMonthlyUnsettled).length,
      monthlyUnpaidAmount: round(db.orders.filter(isMonthlyUnsettled).reduce((s, o) => s + o.pay, 0)),
      expiringBatches: db.products.reduce((s, p) => s + p.specs.reduce((t, sp) => t + (sp.batches || []).filter(b => b.qty > 0 && ['warn', 'danger'].includes(batchStatus(b))).length, 0), 0),
      expiredQty: db.products.reduce((s, p) => s + p.specs.reduce((t, sp) => t + specExpiredQty(sp), 0), 0),
      customers: db.users.filter(u => u.role === 'user').length,
      lowStock: db.products.filter(p => Number(p.stock || 0) < stockLowLine()).length,
      products: db.products.length
    },
    trend, catSales, top,
    recent: db.orders.slice(0, 6)
  });
});

/* ---- 经营驾驶舱：区间毛利 / 客户 / 品类 / 业务员 / 待办 ---- */
function orderCostOf(o) {
  return round((o.items || []).reduce((s, i) => {
    const c = i.cost != null ? Number(i.cost) : Number((db.products.find(p => p.id === i.productId) || {}).cost || 0);
    return s + c * i.qty;
  }, 0));
}
function dayKeyOf(d) { return TZ.ymd(d); }

route('GET', '/api/admin/insight', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const todayKey = dayKeyOf(new Date());
  let to = isDay(query.to) ? query.to : todayKey;
  let from = isDay(query.from) ? query.from : dayKeyOf(Date.now() - 29 * DAY_MS);
  if (from > to) [from, to] = [to, from];
  const days = Math.min(730, Math.round((new Date(to + 'T00:00:00Z') - new Date(from + 'T00:00:00Z')) / DAY_MS) + 1);

  const inRange = o => {
    const k = dayKeyOf(o.createdAt);
    return k >= from && k <= to;
  };
  const paidOrders = db.orders.filter(o => inRange(o) && o.status !== 'pending' && o.status !== 'cancelled' && !o.isTest);
  const cancelled = db.orders.filter(o => inRange(o) && o.status === 'cancelled' && !o.isTest);
  const allInRange = db.orders.filter(o => inRange(o) && !o.isTest);

  const sales = round(paidOrders.reduce((s, o) => s + o.pay, 0));
  const cost = round(paidOrders.reduce((s, o) => s + orderCostOf(o), 0));
  const gross = round(sales - cost);
  const customers = new Set(paidOrders.map(o => o.userId));
  const orderCountByUser = {};
  paidOrders.forEach(o => { orderCountByUser[o.userId] = (orderCountByUser[o.userId] || 0) + 1; });
  const repeatCustomers = Object.values(orderCountByUser).filter(n => n >= 2).length;
  const newCustomers = db.users.filter(u => u.role === 'user' && dayKeyOf(u.createdAt) >= from && dayKeyOf(u.createdAt) <= to).length;
  const cancelledAmount = round(cancelled.reduce((s, o) => s + o.pay, 0));

  const kpi = {
    sales, cost, gross,
    grossRate: sales > 0 ? Math.round(gross / sales * 10000) / 100 : 0,
    orders: paidOrders.length,
    aov: paidOrders.length ? round(sales / paidOrders.length) : 0,
    customers: customers.size,
    repeatRate: customers.size ? Math.round(repeatCustomers / customers.size * 10000) / 100 : 0,
    newCustomers,
    cancelRate: allInRange.length ? Math.round(cancelled.length / allInRange.length * 10000) / 100 : 0,
    cancelledAmount
  };

  /* 趋势：区间 ≤ 31 天按日，否则按月 */
  const buckets = [];
  if (days <= 31) {
    for (let i = 0; i < days; i++) {
      const k = dayKeyOf(new Date(from + 'T00:00:00Z').getTime() + i * DAY_MS);
      const rows = paidOrders.filter(o => dayKeyOf(o.createdAt) === k);
      buckets.push({ key: k, label: k.slice(5), sales: round(rows.reduce((s, o) => s + o.pay, 0)), gross: round(rows.reduce((s, o) => s + o.pay - orderCostOf(o), 0)), orders: rows.length });
    }
  } else {
    const map = new Map();
    paidOrders.forEach(o => {
      const k = TZ.monthOf(o.createdAt);
      const cur = map.get(k) || { key: k, label: k.slice(2), sales: 0, gross: 0, orders: 0 };
      cur.sales += o.pay; cur.gross += o.pay - orderCostOf(o); cur.orders += 1;
      map.set(k, cur);
    });
    [...map.keys()].sort().forEach(k => { const v = map.get(k); v.sales = round(v.sales); v.gross = round(v.gross); buckets.push(v); });
  }

  const custMap = new Map();
  paidOrders.forEach(o => {
    const u = db.users.find(x => x.id === o.userId) || {};
    const cur = custMap.get(o.userId) || { userId: o.userId, name: u.company || u.name || '客户', phone: u.phone || '', amount: 0, orders: 0, gross: 0 };
    cur.amount += o.pay; cur.orders += 1; cur.gross += o.pay - orderCostOf(o);
    custMap.set(o.userId, cur);
  });
  const topCustomers = [...custMap.values()].sort((a, b) => b.amount - a.amount).slice(0, 8)
    .map(x => ({ ...x, amount: round(x.amount), gross: round(x.gross), repeat: x.orders >= 2 }));

  const catMap = new Map(db.categories.map(c => [c.id, { name: c.name, amount: 0, gross: 0, qty: 0 }]));
  paidOrders.forEach(o => (o.items || []).forEach(i => {
    const prod = db.products.find(x => x.id === i.productId);
    const catId = prod ? prod.catId : null;
    const cur = catMap.get(catId) || catMap.get(db.categories[0] && db.categories[0].id);
    if (!cur) return;
    cur.amount += i.price * i.qty;
    cur.qty += i.qty;
    const c = i.cost != null ? Number(i.cost) : Number((prod || {}).cost || 0);
    cur.gross += (i.price - c) * i.qty;
  }));
  const cats = [...catMap.values()].map(x => ({ ...x, amount: round(x.amount), gross: round(x.gross) })).sort((a, b) => b.amount - a.amount);

  const salesMap = new Map();
  paidOrders.forEach(o => {
    const sid = orderSalesId(o);
    const name = o.salesName || orderSalesName(o) || '平台直营';
    const cur = salesMap.get(sid || 'none') || { name, amount: 0, orders: 0, gross: 0 };
    cur.amount += o.pay; cur.orders += 1; cur.gross += o.pay - orderCostOf(o);
    salesMap.set(sid || 'none', cur);
  });
  const salesRank = [...salesMap.values()].sort((a, b) => b.amount - a.amount).slice(0, 8)
    .map(x => ({ ...x, amount: round(x.amount), gross: round(x.gross) }));

  const prodMap = new Map();
  paidOrders.forEach(o => (o.items || []).forEach(i => {
    if (i.isGift) return;
    const cur = prodMap.get(i.productId) || { productId: i.productId, name: i.name, amount: 0, gross: 0, qty: 0 };
    cur.amount += i.price * i.qty; cur.qty += i.qty;
    const c = i.cost != null ? Number(i.cost) : Number((db.products.find(x => x.id === i.productId) || {}).cost || 0);
    cur.gross += (i.price - c) * i.qty;
    prodMap.set(i.productId, cur);
  }));
  const productMargins = [...prodMap.values()].map(x => ({
    ...x, amount: round(x.amount), gross: round(x.gross),
    rate: x.amount > 0 ? Math.round(x.gross / x.amount * 10000) / 100 : 0
  })).sort((a, b) => b.gross - a.gross).slice(0, 10);
  /* 售价按可售规格最低价算；成本与售价量级差 5 倍以上说明计价单位没对齐（按只记成本、按盒卖），
     这类先剔出预警并单独计数，避免它们把榜单占满或算出上千个百分点的假毛利 */
  const unitSuspect = [];
  const lowMargin = db.products.map(p => {
    const price = Number(displayPrice(p).price || 0), c = Number(p.cost || 0);
    const bad = c > 0 && price > 0 && (price / c > 5 || c / price > 5);
    if (bad) { unitSuspect.push(p.name); return null; }
    return { id: p.id, name: p.name, price, cost: c, gross: round(price - c), rate: price > 0 ? Math.round((price - c) / price * 10000) / 100 : 0 };
  }).filter(Boolean).sort((a, b) => a.rate - b.rate).slice(0, 8);

  const nowIso = new Date().toISOString();
  const todos = {
    pendingShip: db.orders.filter(o => o.status === 'paid').length,
    pendingPay: db.orders.filter(o => o.status === 'pending').length,
    monthlyOverdue: db.orders.filter(o => isMonthlyUnsettled(o) && o.settlementDueAt && o.settlementDueAt < nowIso).length,
    monthlyUnpaidAmount: round(db.orders.filter(isMonthlyUnsettled).reduce((s, o) => s + o.pay, 0)),
    expiring: db.products.reduce((s, p) => s + p.specs.reduce((t, sp) => t + (sp.batches || []).filter(b => b.qty > 0 && ['warn', 'danger'].includes(batchStatus(b))).length, 0), 0),
    expiredQty: db.products.reduce((s, p) => s + p.specs.reduce((t, sp) => t + specExpiredQty(sp), 0), 0),
    dispatchException: db.orders.filter(o => o.delivery && o.delivery.exception && !o.delivery.exception.resolved).length,
    lowStock: db.products.filter(p => Number(p.stock || 0) < stockLowLine()).length
  };

  ok(res, { range: { from, to, days }, kpi, trend: buckets, topCustomers, cats, salesRank, productMargins, lowMargin, lowMarginUnitSuspect: unitSuspect.length, todos });
});

route('GET', '/api/admin/products', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  let list = db.products.slice();
  if (query.cat) list = list.filter(x => x.catId === query.cat);
  if (query.keyword) list = list.filter(x => x.name.includes(query.keyword));
  if (query.status === 'on' || query.status === 'off') list = list.filter(x => x.status === query.status);
  const rateOf = x => Number(x.price) > 0 ? (Number(x.price) - Number(x.cost || 0)) / Number(x.price) : 0;
  const SORTERS = {
    rate_asc: (a, b) => rateOf(a) - rateOf(b),
    gross_desc: (a, b) => (Number(b.price || 0) - Number(b.cost || 0)) - (Number(a.price || 0) - Number(a.cost || 0)),
    sales_desc: (a, b) => Number(b.sales || 0) - Number(a.sales || 0),
    stock_asc: (a, b) => Number(a.stock || 0) - Number(b.stock || 0),
    price_desc: (a, b) => Number(b.price || 0) - Number(a.price || 0)
  };
  if (SORTERS[query.sort]) list = list.slice().sort(SORTERS[query.sort]);
  const summary = {
    count: db.products.length,
    onSale: db.products.filter(x => x.status === 'on').length,
    stockQty: db.products.reduce((s, x) => s + Number(x.stock || 0), 0),
    stockCost: round(db.products.reduce((s, x) => s + Number(x.cost || 0) * Number(x.stock || 0), 0)),
    stockSale: round(db.products.reduce((s, x) => s + Number(x.price || 0) * Number(x.stock || 0), 0))
  };
  const catCounts = {};
  db.products.forEach(x => { catCounts[x.catId] = (catCounts[x.catId] || 0) + 1; });
  /* 1556 个品种全量 JSON 有 1.8MB、序列化要 2-5 秒：默认按页返回，需要全量的调用方传 all=1 */
  const total = list.length;
  let pageList = list, pageNo = 1, pageSize = total;
  if (!query.all) {
    pageSize = Math.min(200, Math.max(10, Math.round(Number(query.pageSize) || 30)));
    pageNo = Math.max(1, Math.round(Number(query.page) || 1));
    pageList = list.slice((pageNo - 1) * pageSize, pageNo * pageSize);
  }
  ok(res, { list: pageList, total, page: pageNo, pageSize, categories: db.categories, catCounts, summary, stockCfg: db.settings.stock || { ample: 50, low: 10 } });
});

function productFromBody(b) {
  const specs = b.specs && b.specs.length
    ? b.specs.map(s => {
        const pq = Math.round(Number(s.packQty));
        return {
          name: s.name, price: Number(s.price), stock: Number(s.stock),
          packQty: pq > 1 ? pq : undefined,
          batches: Array.isArray(s.batches) ? s.batches : undefined
        };
      })
    : [{ name: '默认规格', price: Number(b.price || 0), stock: Number(b.stock || 0) }];
  const cost = b.cost === '' || b.cost == null ? null : Number(b.cost);
  return {
    name: b.name, sub: b.sub || '', catId: b.catId, brand: b.brand || '华阳严选',
    price: Number(b.price || 0), marketPrice: Number(b.marketPrice || b.price || 0),
    cost: cost == null || !Number.isFinite(cost) ? Number(b.price || 0) * 0.72 : cost,
    stock: Number(b.stock || 0), sales: Number(b.sales || 0), img: b.img || '/images/noimg.svg',
    tags: (b.tags || []).filter(Boolean), status: b.status || 'on',
    allowPresell: b.allowPresell === true,
    specs,
    params: b.params || [], detail: b.detail || []
  };
}
/** 规格没有批次时，按现有库存建一个期初批次 */
function ensureSpecBatches(product) {
  product.specs.forEach(spec => {
    if (Array.isArray(spec.batches)) return;
    spec.batches = [];
    const qty = Number(spec.stock || 0);
    if (qty > 0) {
      spec.batches.push({
        id: batchId(), batchNo: 'QC' + dayText(Date.now()).replace(/-/g, '').slice(2),
        prodDate: dayText(Date.now() - 180 * DAY_MS), expireDate: dayText(Date.now() + 540 * DAY_MS),
        qty, createdAt: new Date().toISOString(), source: 'init'
      });
    }
  });
}

route('POST', '/api/admin/products', async (req, res) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const b = await readBody(req);
  if (!b.name || !b.catId || !b.price) return fail(res, '商品名称、分类、价格为必填');
  const product = Object.assign({ id: 'p' + Date.now().toString(36), createdAt: new Date().toISOString() }, productFromBody(b));
  /* 新建品种没传图时给首字色块图，别在客户前台留一块灰底 */
  if (isPlaceholderImg(product.img)) product.img = phUrlOf(product);
  ensureSpecBatches(product);
  recalcProductStock(product);
  db.products.push(product);
  audit(req, 'product.create', `新增商品「${product.name}」售价 ${product.price} 成本 ${product.cost}`, me);
  save(); ok(res, { product });
});
route('PUT', '/api/admin/products/:id', async (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const product = db.products.find(x => x.id === p.id);
  if (!product) return fail(res, '商品不存在', 404);
  const b = await readBody(req);
  const oldPrice = product.price, oldCost = product.cost;
  const oldSpecs = product.specs.map(s => ({ ...s }));
  const body = Object.assign({}, product, b);
  if (Array.isArray(b.specs)) {
    body.specs = b.specs.map(s => {
      const old = oldSpecs.find(o => o.name === s.name);
      const pq = s.packQty !== undefined && s.packQty !== '' ? Math.round(Number(s.packQty)) : (old ? old.packQty : undefined);
      return {
        name: s.name, price: Number(s.price), stock: Number(s.stock),
        packQty: pq > 1 ? pq : undefined,
        batches: Array.isArray(s.batches) ? s.batches : (old ? old.batches : undefined)
      };
    });
  } else {
    body.specs = oldSpecs;
  }
  Object.assign(product, productFromBody(body));
  if (Number(oldCost) !== Number(product.cost)) product.costUpdatedAt = new Date().toISOString();
  if (isPlaceholderImg(product.img)) product.img = phUrlOf(product);
  ensureSpecBatches(product);
  // 编辑里改了库存数量时，同步调整批次
  product.specs.forEach((spec, i) => {
    const old = oldSpecs[i];
    if (old && old.name === spec.name && Number(old.stock) !== Number(spec.stock) && Array.isArray(old.batches)) {
      spec.batches = old.batches;
      setSpecStock(spec, Number(spec.stock));
    }
  });
  recalcProductStock(product);
  const changes = [];
  if (Number(oldPrice) !== Number(product.price)) changes.push(`售价 ${oldPrice} → ${product.price}`);
  if (Number(oldCost) !== Number(product.cost)) changes.push(`成本 ${oldCost} → ${product.cost}`);
  audit(req, 'product.update', `编辑商品「${product.name}」${changes.length ? '：' + changes.join('，') : ''}`, me);
  save(); ok(res, { product });
});

route('DELETE', '/api/admin/products/:id', (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const idx = db.products.findIndex(x => x.id === p.id);
  if (idx < 0) return fail(res, '商品不存在', 404);
  const [gone] = db.products.splice(idx, 1);
  audit(req, 'product.delete', `删除商品「${gone.name}」`, me);
  save(); ok(res, {});
});

route('POST', '/api/admin/products/:id/status', async (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const product = db.products.find(x => x.id === p.id);
  if (!product) return fail(res, '商品不存在', 404);
  const b = await readBody(req);
  product.status = b.status === 'off' ? 'off' : 'on';
  audit(req, 'product.status', `${product.status === 'on' ? '上架' : '下架'}「${product.name}」`, me);
  save(); ok(res, { product });
});

/* 批量操作：上下架 / 调价 / 改成本 */
route('POST', '/api/admin/products/batch', async (req, res) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const b = await readBody(req);
  const ids = (b.ids || []).map(String);
  if (!ids.length) return fail(res, '请先勾选商品');
  const list = db.products.filter(p => ids.includes(p.id));
  if (!list.length) return fail(res, '商品不存在', 404);
  const action = String(b.action || '');
  const value = Number(b.value);
  if (action === 'on' || action === 'off') {
    list.forEach(p => { p.status = action; });
    audit(req, 'product.batch', `批量${action === 'on' ? '上架' : '下架'} ${list.length} 个商品：${list.map(p => p.name).join('、')}`, me);
  } else if (action === 'price' || action === 'cost') {
    if (!Number.isFinite(value)) return fail(res, '请输入有效数值');
    const pct = b.mode === 'pct';
    if (pct && (value <= -100 || value > 500)) return fail(res, '调整幅度应在 -99% ~ 500% 之间');
    list.forEach(p => {
      const apply = cur => pct ? round(Number(cur || 0) * (1 + value / 100)) : round(value);
      if (action === 'price') {
        p.price = apply(p.price);
        p.specs.forEach(s => { s.price = apply(s.price); });
        if (p.marketPrice < p.price) p.marketPrice = p.price;
      } else {
        p.cost = apply(p.cost);
        p.costUpdatedAt = new Date().toISOString();
      }
    });
    audit(req, 'product.batch', `批量${action === 'price' ? '调价' : '改成本'} ${list.length} 个商品（${pct ? (value >= 0 ? '+' : '') + value + '%' : '定额 ' + value + ' 元'}）`, me);
  } else {
    return fail(res, '不支持的批量操作');
  }
  save(); ok(res, { updated: list.length });
});

/* 商品导出 / 导入（CSV） */
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function csvText(rows) {
  return '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
}
function sendCsv(res, filename, text) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
    'Cache-Control': 'no-store'
  });
  res.end(text);
}

route('GET', '/api/admin/products/export', (req, res) => {
  if (!adminGuard(req, res)) return;
  const catName = id => (db.categories.find(c => c.id === id) || {}).name || '';
  const rows = [['商品ID', '商品名称', '分类', '售价', '成本价', '库存', '销量', '状态', '毛利率']];
  db.products.forEach(p => {
    const rate = p.price > 0 ? round((p.price - Number(p.cost || 0)) / p.price * 10000) / 100 : 0;
    rows.push([p.id, p.name, catName(p.catId), p.price, p.cost, p.stock, p.sales, p.status === 'on' ? '在售' : '下架', rate + '%']);
  });
  sendCsv(res, `商品清单_${TZ.today()}.csv`, csvText(rows));
});

route('POST', '/api/admin/products/import', async (req, res) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const b = await readBody(req);
  const raw = String(b.csv || '').replace(/^\ufeff/, '');
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return fail(res, 'CSV 内容为空或只有表头');
  const parseLine = line => {
    const out = []; let cur = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(s => s.trim());
  };
  const head = parseLine(lines[0]);
  const idxOf = names => {
    for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; }
    return -1;
  };
  const iId = idxOf(['商品ID', 'ID']), iName = idxOf(['商品名称', '名称']), iCat = idxOf(['分类', '分类ID']);
  const iPrice = idxOf(['售价', '价格']), iCost = idxOf(['成本价', '成本']), iStock = idxOf(['库存']), iStatus = idxOf(['状态']);
  /* 药品主数据：规格、经营范围、批准文号、厂家、条形码 —— 有列就落库，没列不影响老模板 */
  const iSpec = idxOf(['规格', '包装规格']), iScope = idxOf(['经营范围', '品类']);
  const iAppr = idxOf(['批准文号', '注册证号']), iMfr = idxOf(['生产企业', '厂家']);
  const iBarcode = idxOf(['条形码', '条码']), iMarket = idxOf(['市场价', '原价']), iUnit = idxOf(['单位']);
  const iInner = idxOf(['内部编码', '内部码', '货号']);
  const iBatch = idxOf(['批号', '生产批号']), iExpire = idxOf(['有效期至', '效期', '到期日']);
  const iFunc = idxOf(['功能主治', '适应症', '商品介绍']);
  const iSub = idxOf(['副标题', '卖点', '简介']);
  const iPack = idxOf(['件装量', '整件装量']), iDosage = idxOf(['剂型']);
  const iStore = idxOf(['储存条件', '储存', '贮藏']), iBrand = idxOf(['品牌']);
  const dayOk = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').trim()) ? String(v).trim() : '');
  const SCOPE_MAP = { '药品': 'drug', '器械': 'device', '医疗器械': 'device', '食品': 'food', '保健': 'food', '化妆品': 'cosmetic' };
  const scopeOf = v => SCOPE_MAP[String(v || '').trim()] || '';
  if (iName < 0 || iPrice < 0) return fail(res, '表头缺少「商品名称」或「售价」列');
  let created = 0, updated = 0, skipped = 0;
  for (const line of lines.slice(1)) {
    const c = parseLine(line);
    const name = c[iName] || '';
    const price = Number(c[iPrice]);
    if (!name || !Number.isFinite(price) || price <= 0) { skipped++; continue; }
    const id = iId >= 0 ? c[iId] : '';
    const cost = iCost >= 0 && c[iCost] !== '' ? Number(c[iCost]) : null;
    const stock = iStock >= 0 && c[iStock] !== '' ? Math.max(0, Math.round(Number(c[iStock]))) : null;
    const catRaw = iCat >= 0 ? c[iCat] : '';
    const cat = db.categories.find(x => x.id === catRaw || x.name === catRaw) || db.categories[0];
    const statusText = iStatus >= 0 ? c[iStatus] : '';
    const cell = i => (i >= 0 && c[i] != null ? String(c[i]).trim() : '');
    const specName = cell(iSpec).slice(0, 60);
    const meta = {
      scope: scopeOf(cell(iScope)),
      approvalNo: cell(iAppr).slice(0, 40),
      manufacturer: cell(iMfr).slice(0, 60),
      barcode: (cell(iInner) || cell(iBarcode)).slice(0, 40),
      unit: cell(iUnit).slice(0, 10),
      marketPrice: Number(cell(iMarket)) > 0 ? Number(cell(iMarket)) : null,
      batchNo: cell(iBatch).slice(0, 30),
      expireDate: dayOk(cell(iExpire)),
      func: cell(iFunc).replace(/[\r\n]+/g, ' ').slice(0, 600),
      sub: cell(iSub).slice(0, 60),
      packQty: Math.max(1, Math.round(Number(cell(iPack)) || 1)),
      dosage: cell(iDosage).slice(0, 20),
      storage: cell(iStore).slice(0, 40),
      brand: cell(iBrand).slice(0, 20)
    };
    /* 规格参数表：客户点「规格参数」要有东西看，全部来自 ERP 主数据 */
    const paramRows = [];
    if (meta.approvalNo) paramRows.push(['批准文号', meta.approvalNo]);
    if (meta.manufacturer) paramRows.push(['生产企业', meta.manufacturer]);
    if (specName) paramRows.push(['包装规格', specName]);
    if (meta.dosage) paramRows.push(['剂型', meta.dosage]);
    if (meta.unit) paramRows.push(['销售单位', meta.unit]);
    if (meta.packQty > 1) paramRows.push(['整件装量', `${meta.packQty}${meta.unit || '件'}/件`]);
    if (meta.storage) paramRows.push(['储存条件', meta.storage]);
    let target = id ? db.products.find(x => x.id === id) : db.products.find(x => x.name === name);
    if (target) {
      target.price = price;
      if (cost != null && Number.isFinite(cost)) { target.cost = cost; target.costUpdatedAt = new Date().toISOString(); }
      if (stock != null) target.stock = stock;
      if (statusText) target.status = /下架|off/i.test(statusText) ? 'off' : 'on';
      if (cat) target.catId = cat.id;
      if (target.specs.length === 1) target.specs[0].price = price;
      if (specName && target.specs.length === 1) target.specs[0].name = specName;
      if (target.specs.length === 1) target.specs[0].packQty = meta.packQty > 1 ? meta.packQty : undefined;
      if (meta.scope) target.scope = meta.scope;
      if (meta.approvalNo) target.approvalNo = meta.approvalNo;
      if (meta.manufacturer) target.manufacturer = meta.manufacturer;
      if (meta.barcode) target.barcode = meta.barcode;
      if (meta.unit) target.unit = meta.unit;
      if (meta.marketPrice) { target.marketPrice = meta.marketPrice; }
      else if (iMarket >= 0) target.marketPrice = price;   /* 填了市场价列但为空：清掉旧划线价，避免虚构原价 */
      if (meta.func) target.detail = [`功能主治：${meta.func}`];
      if (meta.sub) target.sub = meta.sub;
      if (paramRows.length) target.params = paramRows;
      if (meta.brand) target.brand = meta.brand;
      updated++;
    } else {
      const product = Object.assign({
        id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4),
        createdAt: new Date().toISOString()
      }, productFromBody({
        name, catId: cat ? cat.id : 'c1', price, cost: cost == null ? undefined : cost,
        stock: stock == null ? 0 : stock, status: statusText && /下架|off/i.test(statusText) ? 'off' : 'on',
        specs: [{ name: specName || '默认规格', price, stock: stock == null ? 0 : stock, packQty: meta.packQty > 1 ? meta.packQty : undefined }],
        marketPrice: meta.marketPrice || price,
        sub: meta.sub || '',
        brand: meta.brand || undefined,
        params: paramRows,
        detail: meta.func ? [`功能主治：${meta.func}`] : []
      }));
      if (meta.scope) product.scope = meta.scope;
      if (meta.approvalNo) product.approvalNo = meta.approvalNo;
      if (meta.manufacturer) product.manufacturer = meta.manufacturer;
      if (meta.barcode) product.barcode = meta.barcode;
      if (meta.unit) product.unit = meta.unit;
      if (!product.scope) product.scope = 'drug';   /* 未填经营范围按药品，避免被当成食品在药品客户处过滤掉 */
      ensureSpecBatches(product);
      recalcProductStock(product);
      /* 填了批号/有效期就用真实批次覆盖期初批次，直接进近效期与追溯体系 */
      if (meta.expireDate && product.specs[0] && product.specs[0].batches && product.specs[0].batches[0]) {
        const b0 = product.specs[0].batches[0];
        b0.expireDate = meta.expireDate;
        if (meta.batchNo) b0.batchNo = meta.batchNo;
      }
      db.products.push(product);
      created++;
    }
  }
  audit(req, 'product.import', `CSV 导入：新增 ${created}、更新 ${updated}、跳过 ${skipped} 行`, me);
  /* 导入模板没有图片列，导完统一换成首字色块图 */
  fixPlaceholderImgs();
  save();
  ok(res, { created, updated, skipped });
});

route('GET', '/api/admin/orders', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  let list = db.orders.slice();
  if (query.status === 'monthly') list = list.filter(isMonthlyUnsettled);
  else if (query.status && query.status !== 'all') list = list.filter(o => o.status === query.status);
  if (query.keyword) list = list.filter(o => o.orderNo.includes(query.keyword) || (o.address && o.address.name.includes(query.keyword)));
  if (query.salesId) list = list.filter(o => orderSalesId(o) === query.salesId);
  if (query.from) list = list.filter(o => TZ.ymd(o.createdAt) >= query.from);
  if (query.to) list = list.filter(o => TZ.ymd(o.createdAt) <= query.to);
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  ok(res, { list: list.map(o => {
    const u = db.users.find(x => x.id === o.userId) || {};
    const dv = o.delivery && o.delivery.driverId ? {
      status: deliveryStatus(o), driverId: o.delivery.driverId,
      driverName: (driverById(o.delivery.driverId) || {}).name || '',
      assignedAt: o.delivery.assignedAt || null, loadedAt: o.delivery.loadedAt || null, signedAt: o.delivery.signedAt || null,
      signName: o.delivery.signName || '', signNote: o.delivery.signNote || '',
      photos: o.delivery.photos || [], exception: o.delivery.exception || null,
      seq: o.delivery.seq || 0, routeDate: o.delivery.routeDate || ''
    } : null;
    const view = {
      ...o, salesId: orderSalesId(o), salesName: o.salesName || orderSalesName(o), delivery: dv,
      cost: round((o.items || []).reduce((s, i) => s + Number(i.cost || 0) * i.qty, 0)),
      customer: { company: u.company || '', licenseNo: u.licenseNo || '', phone: u.phone || '', name: u.name || '' }
    };
    return HOOKS.decorateOrder ? HOOKS.decorateOrder(view) : view;
  }) });
});

/* 标记测试单：上线首日把自测/演示订单排除在经营统计之外，不删数据 */
route('POST', '/api/admin/orders/:id/test', async (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const o = db.orders.find(x => x.id === Number(p.id));
  if (!o) return fail(res, '订单不存在', 404);
  const b = await readBody(req);
  o.isTest = b.test !== false;
  o.timeline = o.timeline || [];
  o.timeline.push({ time: new Date().toISOString(), text: o.isTest ? `${me.name || '管理员'} 标记为测试单（不计入经营统计）` : `${me.name || '管理员'} 取消测试单标记` });
  save();
  audit(req, o.isTest ? '标记测试单' : '取消测试单标记', o.orderNo);
  ok(res, { order: { id: o.id, orderNo: o.orderNo, isTest: o.isTest } });
});

/* 批量发货 */
route('POST', '/api/admin/orders/batch-ship', async (req, res) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const b = await readBody(req);
  const ids = (b.ids || []).map(Number);
  if (!ids.length) return fail(res, '请先勾选订单');
  const company = String(b.company || '顺丰速运').slice(0, 20);
  const done = [], skipped = [];
  ids.forEach(id => {
    const o = db.orders.find(x => x.id === id);
    if (!o) { skipped.push(id); return; }
    if (o.status !== 'paid') { skipped.push(o.orderNo); return; }
    o.status = 'shipped';
    o.express = { company, no: b.no ? String(b.no) : 'SF' + Date.now() + Math.floor(Math.random() * 900 + 100) };
    o.timeline.push({ time: new Date().toISOString(), text: `已发货：${o.express.company} ${o.express.no}` });
    done.push(o.orderNo);
  });
  if (done.length) audit(req, 'order.batchShip', `批量发货 ${done.length} 单：${done.join('、')}${skipped.length ? `；跳过 ${skipped.length} 单` : ''}`, me);
  save(); ok(res, { shipped: done.length, skipped });
});

/* 订单导出（CSV） */
route('GET', '/api/admin/orders/export', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  let list = db.orders.slice();
  if (query.status === 'monthly') list = list.filter(isMonthlyUnsettled);
  else if (query.status && query.status !== 'all') list = list.filter(o => o.status === query.status);
  if (query.from) list = list.filter(o => TZ.ymd(o.createdAt) >= query.from);
  if (query.to) list = list.filter(o => TZ.ymd(o.createdAt) <= query.to);
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const rows = [['订单号', '下单时间', '客户单位', '收货人', '电话', '商品明细', '商品金额', '运费', '优惠', '实付/月结金额', '成本', '毛利', '支付方式', '状态', '业务员']];
  list.forEach(o => {
    const u = db.users.find(x => x.id === o.userId) || {};
    const cost = round((o.items || []).reduce((s, i) => s + Number(i.cost || 0) * i.qty, 0));
    rows.push([
      o.orderNo, new Date(o.createdAt).toLocaleString('zh-CN', { hour12: false }), u.company || u.name || '',
      (o.address || {}).name || '', (o.address || {}).phone || '',
      (o.items || []).map(i => `${i.name} ${i.spec}×${i.qty}`).join(' / '),
      o.total, o.freight, o.discount, o.pay, cost, round(o.pay - cost),
      o.paymentMethod === 'monthly' ? '月结' : (o.payChannelText || '在线支付'),
      ({ pending: '待付款', paid: '待发货', shipped: '已发货', completed: '已完成', cancelled: '已取消' })[o.status] || o.status, o.salesName || ''
    ]);
  });
  sendCsv(res, `订单清单_${TZ.today()}.csv`, csvText(rows));
});

route('POST', '/api/admin/orders/:id/ship', async (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  /* 货到付款可以先发货、签收时收款；其余仍要求已付款 */
  const codUnpaid = orderPaymentMethod(order) === 'offline' && order.offlineType === 'cod' && order.status === 'pending';
  if (order.status !== 'paid' && !codUnpaid) return fail(res, '仅待发货订单可发货');
  if (order.presale) return fail(res, '该订单含预订商品，到货配货后才能发货（库存管理 → 预订待发可一键配货）', 400);
  const b = await readBody(req);
  /* 超出承诺发货时间必须填原因，便于事后复盘和客户解释 */
  const slaBefore = HOOKS.orderSla ? HOOKS.orderSla(order) : null;
  const reason = String(b.reason || '').trim().slice(0, 120);
  if (slaBefore && slaBefore.lateShip && !reason) {
    return fail(res, `已超承诺发货时间（${slaBefore.shipText}），请填写超时原因后再发货`, 400);
  }
  order.status = 'shipped';
  order.shippedAt = new Date().toISOString();
  order.express = { company: b.company || '顺丰速运', no: b.no || ('SF' + Date.now()) };
  if (reason) {
    order.slaShipReason = reason;
    order.slaShipLate = Boolean(slaBefore && slaBefore.lateShip);
    order.timeline.push({ time: new Date().toISOString(), text: `已发货：${order.express.company} ${order.express.no}（超时原因：${reason}）` });
  } else {
    order.timeline.push({ time: new Date().toISOString(), text: `已发货：${order.express.company} ${order.express.no}` });
  }
  audit(req, 'order.ship', `订单 ${order.orderNo} 发货（${order.express.company} ${order.express.no}）${reason ? '，超时原因：' + reason : ''}`, me);
  save();
  if (HOOKS.notifySla) { try { HOOKS.notifySla('ship', order); } catch (e) { /* 通知失败不影响发货 */ } }
  ok(res, { order: HOOKS.decorateOrder ? HOOKS.decorateOrder({ ...order }) : order });
});

route('POST', '/api/admin/orders/:id/settle', (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  if (!isMonthlyUnsettled(order)) return fail(res, '该订单不是未结月结订单', 400);
  const now = new Date().toISOString();
  settleMonthlyOrder(order, '月结回款已登记', now);
  audit(req, 'order.settle', `订单 ${order.orderNo} 登记回款 ${order.pay} 元`, me);
  save(); ok(res, { order });
});

/* ------------------------------------------------------------------ 客户月度对账单 */
function nowMonthKey(date = new Date()) {
  return TZ.monthOf(date);
}
function statementMonthRange(month) {
  const m = /^(\d{4})-(\d{1,2})$/.exec(String(month || '').trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  if (!y || mo < 1 || mo > 12) return null;
  const nextKey = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  return {
    key: y + '-' + String(mo).padStart(2, '0'),
    label: y + ' 年 ' + mo + ' 月',
    start: new Date(y + '-' + String(mo).padStart(2, '0') + '-01T00:00:00+08:00'),
    end: new Date(nextKey + '-01T00:00:00+08:00')
  };
}
function inMonth(iso, r) {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return t >= r.start.getTime() && t < r.end.getTime();
}
function statementItemView(o) {
  return {
    id: o.id, orderNo: o.orderNo, createdAt: o.createdAt, pay: o.pay,
    status: o.status, paymentStatus: o.paymentStatus || 'unpaid',
    paymentMethod: orderPaymentMethod(o),
    settledAt: o.settledAt || null, settlementDueAt: o.settlementDueAt || null,
    summary: (o.items || []).map(i => i.name).slice(0, 3).join('、'),
    qty: (o.items || []).reduce((s, i) => s + i.qty, 0),
    remark: o.remark || ''
  };
}
/**
 * 客户对账单：月结订单与在线支付订单一起入账。
 * 在线支付的钱已到账，只作发生额与明细留痕，不进入未结；未付款的在线挂单不入账。
 * 期初未结（月结） + 本期月结发生 - 本期回款 = 期末未结
 */
function buildStatement(user, r) {
  const isMonthly = o => orderPaymentMethod(o) === 'monthly';
  /* 入账口径：月结订单（含未回款）全部入账；在线支付订单只有已收款才入账，未付款的挂单不算发生也不算欠款 */
  const booked = o => o.status !== 'cancelled' && (isMonthly(o) || isOrderPaid(o));
  const all = db.orders.filter(o => o.userId === user.id && booked(o));
  const byTime = (a, b) => new Date(a.createdAt) - new Date(b.createdAt);
  const openingItems = all.filter(o => isMonthly(o) && new Date(o.createdAt) < r.start && (!o.settledAt || new Date(o.settledAt) >= r.start)).sort(byTime);
  const items = all.filter(o => inMonth(o.createdAt, r)).sort(byTime);
  const monthlyItems = items.filter(isMonthly);
  const onlineItems = items.filter(o => !isMonthly(o));
  const paidItems = all.filter(o => isMonthly(o) && o.settledAt && inMonth(o.settledAt, r));
  const sum = arr => round(arr.reduce((s, o) => s + o.pay, 0));
  const c = creditInfo(user);
  return {
    user: {
      id: user.id, name: user.name, phone: user.phone, company: user.company || '',
      licenseNo: user.licenseNo || '', licenseExpiry: user.licenseExpiry || '',
      region: user.region || '', detail: user.detail || ''
    },
    salesName: (db.users.find(u => u.id === user.salesId) || {}).name || '',
    companyName: companyOf().name, companyLicense: companyOf().license,
    monthlyEnabled: c.monthlyEnabled, creditLimit: c.creditLimit, creditDays: c.creditDays,
    creditUsed: c.creditUsed, creditAvailable: c.creditAvailable,
    opening: sum(openingItems),
    periodAmount: sum(items),
    monthlyAmount: sum(monthlyItems),
    onlineAmount: sum(onlineItems),
    onlineCount: onlineItems.length,
    paidAmount: sum(paidItems),
    closing: round(sum(openingItems) + sum(monthlyItems) - sum(paidItems)),
    unpaidCount: all.filter(isMonthlyUnsettled).length,
    items: items.map(statementItemView),
    openingItems: openingItems.map(statementItemView)
  };
}
function statementRow(user, r) {
  const st = buildStatement(user, r);
  return {
    userId: user.id, name: user.name, company: st.user.company, phone: user.phone,
    salesName: st.salesName, orders: st.items.length,
    periodAmount: st.periodAmount, monthlyAmount: st.monthlyAmount, onlineAmount: st.onlineAmount,
    paidAmount: st.paidAmount, opening: st.opening, closing: st.closing,
    creditLimit: st.creditLimit, creditAvailable: st.creditAvailable,
    monthlyEnabled: st.monthlyEnabled, unpaidCount: st.unpaidCount
  };
}
function hasMonthlyBusiness(user) {
  if (user.monthlyEnabled === true) return true;
  return db.orders.some(o => o.userId === user.id && orderPaymentMethod(o) === 'monthly' && o.status !== 'cancelled');
}
function statementsFor(users, r) {
  const list = users.map(u => statementRow(u, r)).sort((a, b) => b.closing - a.closing);
  return {
    list,
    summary: {
      customers: list.length,
      periodAmount: round(list.reduce((s, x) => s + x.periodAmount, 0)),
      onlineAmount: round(list.reduce((s, x) => s + x.onlineAmount, 0)),
      paidAmount: round(list.reduce((s, x) => s + x.paidAmount, 0)),
      closing: round(list.reduce((s, x) => s + x.closing, 0)),
      unpaidCustomers: list.filter(x => x.closing > 0).length
    }
  };
}
function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

route('GET', '/api/admin/statements', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  const r = statementMonthRange(query.month) || statementMonthRange(nowMonthKey());
  const users = db.users.filter(u => u.role === 'user' && hasMonthlyBusiness(u));
  const d = statementsFor(users, r);
  ok(res, { month: r.key, label: r.label, list: d.list, summary: d.summary });
});

route('GET', '/api/admin/statements/:userId', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  const user = db.users.find(u => u.id === p.userId);
  if (!user) return fail(res, '客户不存在', 404);
  const r = statementMonthRange(query.month) || statementMonthRange(nowMonthKey());
  ok(res, Object.assign({ month: r.key, label: r.label }, buildStatement(user, r)));
});

route('GET', '/api/admin/statements/:userId/export', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  const user = db.users.find(u => u.id === p.userId);
  if (!user) return fail(res, '客户不存在', 404);
  const r = statementMonthRange(query.month) || statementMonthRange(nowMonthKey());
  const st = buildStatement(user, r);
  const day = iso => (iso ? new Date(iso).toLocaleDateString('zh-CN') : '');
  const settleText = x => x.paymentMethod === 'monthly'
    ? (x.paymentStatus === 'settled' ? '月结已结清' : '月结未结清')
    : '在线已付';
  const rows = [
    [companyOf().name + ' 客户月度对账单'],
    ['客户单位', st.user.company || st.user.name, '账期月份', r.key],
    ['许可证号', st.user.licenseNo, '业务员', st.salesName],
    ['供货单位', companyOf().name, '供货许可证', companyOf().license || '—'],
    ['期初未结', st.opening.toFixed(2), '本期发生', st.periodAmount.toFixed(2), '其中在线支付', st.onlineAmount.toFixed(2)],
    ['本期月结发生', st.monthlyAmount.toFixed(2), '本期回款', st.paidAmount.toFixed(2), '期末未结', st.closing.toFixed(2)],
    [],
    ['下单日期', '订单号', '商品', '数量', '金额', '付款方式', '结算状态', '结算日期', '备注']
  ];
  const pick = x => [day(x.createdAt), x.orderNo, x.summary, x.qty, x.pay.toFixed(2),
    x.paymentMethod === 'monthly' ? '月结' : '在线支付', settleText(x), day(x.settledAt), x.remark];
  st.openingItems.forEach(x => rows.push(pick(x)));
  st.items.forEach(x => rows.push(pick(x)));
  rows.push([]);
  rows.push(['期末未结', st.closing.toFixed(2), '其中本期在线支付', st.onlineAmount.toFixed(2), '', '', '', '', '']);
  const csv = '\ufeff' + rows.map(line => line.map(csvCell).join(',')).join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="statement-${st.user.id}-${r.key}.csv"`,
    'Cache-Control': 'no-store'
  });
  res.end(csv);
});

route('GET', '/api/sales/statements', (req, res, p, query) => {
  const s = salesGuard(req, res); if (!s) return;
  const r = statementMonthRange(query.month) || statementMonthRange(nowMonthKey());
  const users = db.users.filter(u => u.role === 'user' && u.salesId === s.id && (hasMonthlyBusiness(u) || u.monthlyEnabled === true));
  const d = statementsFor(users, r);
  ok(res, { month: r.key, label: r.label, list: d.list, summary: d.summary });
});

route('GET', '/api/sales/statements/:userId', (req, res, p, query) => {
  const s = salesGuard(req, res); if (!s) return;
  const user = db.users.find(u => u.id === p.userId && u.salesId === s.id);
  if (!user) return fail(res, '客户不存在', 404);
  const r = statementMonthRange(query.month) || statementMonthRange(nowMonthKey());
  ok(res, Object.assign({ month: r.key, label: r.label }, buildStatement(user, r)));
});

route('POST', '/api/admin/orders/:id/status', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  const b = await readBody(req);
  const allow = ['pending', 'paid', 'shipped', 'completed', 'cancelled'];
  if (!allow.includes(b.status)) return fail(res, '状态不合法');
  if (b.status === 'cancelled' && order.status !== 'cancelled') {
    for (const it of order.items) {
      const pr = db.products.find(x => x.id === it.productId);
      const spec = pr && pr.specs.find(s => s.name === it.spec);
      if (!pr || !spec) continue;
      if (it.allocs && it.allocs.length) restoreBatches(pr, spec, it.allocs);
      else setSpecStock(spec, Number(spec.stock || 0) + Number(it.qty || 0));
      pr.sales = Math.max(0, Number(pr.sales || 0) - Number(it.qty || 0));
      recalcProductStock(pr);
    }
  }
  order.status = b.status;
  if (b.status === 'cancelled') refundFundForOrder(order);
  order.timeline.push({ time: new Date().toISOString(), text: '后台修改状态为 ' + b.status });
  save(); ok(res, { order });
});

/* ------------------------------------------------------------------ 配送与司机端 */
/* 图片存储适配：local=写 public/images/uploads；base64=写进数据库文件（无持久磁盘时可随 db.json 一起留存） */
const STORAGE_MODE = String(process.env.STORAGE_MODE || 'local').toLowerCase();
function imageMime(ext) {
  return ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
}
function saveImageBuffer(buf, ext, prefix) {
  const name = prefix + Date.now().toString(36) + crypto.randomBytes(4).toString('hex') + ext;
  if (STORAGE_MODE === 'base64') {
    db.photos = db.photos || {};
    db.photos[name] = { mime: imageMime(ext), size: buf.length, data: buf.toString('base64'), createdAt: new Date().toISOString() };
    return { url: '/images/uploads/' + name, size: buf.length, mode: 'base64' };
  }
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return { url: '/images/uploads/' + name, size: buf.length, mode: 'local' };
}
function readImageFromDb(name) {
  const p = db.photos && db.photos[name];
  if (!p || !p.data) return null;
  return { buf: Buffer.from(p.data, 'base64'), mime: p.mime || 'image/jpeg' };
}

const DELIVERY_TEXT = { unassigned: '待派单', assigned: '待装车', delivering: '配送中', signed: '已签收', exception: '异常' };
const EXCEPTION_TEXT = { refused: '客户拒收', absent: '无人收货', address: '地址/联系不上', damage: '包装破损', short: '数量短少', other: '其他情况' };

function driverGuard(req, res) {
  const user = currentUser(req);
  if (!user || user.role !== 'driver') { fail(res, '无司机权限', 401); return null; }
  if (user.active === false) { fail(res, '司机账号已停用', 403); return null; }
  return user;
}
function driverById(id) { return db.users.find(u => u.id === id && u.role === 'driver') || null; }
function driverBrief(u) {
  return u ? {
    id: u.id, name: u.name, phone: u.phone, driverCode: u.driverCode || '',
    vehicle: u.vehicle || '', active: u.active !== false, createdAt: u.createdAt || null
  } : null;
}
function nextUserId() {
  let n = 0;
  db.users.forEach(u => { const m = /^u(\d+)$/.exec(u.id); if (m) n = Math.max(n, Number(m[1])); });
  return 'u' + (n + 1);
}
function deliveryStatus(order) {
  const d = order && order.delivery;
  if (!d || !d.driverId) return 'unassigned';
  return d.status || 'assigned';
}
function orderPackQty(order) { return (order.items || []).reduce((s, i) => s + i.qty, 0); }
function taskLines(order) {
  const rows = [];
  (order.items || []).forEach(i => {
    const allocs = (i.allocs && i.allocs.length) ? i.allocs : [{ batchNo: '', expireDate: '', qty: i.qty }];
    allocs.forEach(a => rows.push({
      name: i.name, spec: i.spec, batchNo: a.batchNo || '', expireDate: a.expireDate || '',
      qty: a.qty, price: i.price, amount: round(i.price * a.qty)
    }));
  });
  return rows;
}
function taskView(order, detail) {
  const d = order.delivery || {};
  const cust = db.users.find(u => u.id === order.userId) || {};
  const addr = order.address || {};
  const driver = driverById(d.driverId);
  const v = {
    id: order.id, orderNo: order.orderNo, status: order.status,
    pay: order.pay, paymentMethod: order.paymentMethod || 'online', paymentStatus: order.paymentStatus || '',
    createdAt: order.createdAt, remark: order.remark || '', qty: orderPackQty(order),
    customer: { company: cust.company || '', name: addr.name || cust.name || '', phone: addr.phone || cust.phone || '' },
    address: { name: addr.name || '', phone: addr.phone || '', region: addr.region || '', detail: addr.detail || '' },
    delivery: {
      status: deliveryStatus(order), driverId: d.driverId || '', driverName: driver ? driver.name : '',
      assignedAt: d.assignedAt || null, loadedAt: d.loadedAt || null, signedAt: d.signedAt || null,
      signName: d.signName || '', signNote: d.signNote || '', photos: d.photos || [],
      exception: d.exception || null, seq: d.seq || 0, routeDate: d.routeDate || ''
    },
    stop: (() => {
      const total = d.driverId
        ? db.orders.filter(o => o.delivery && o.delivery.driverId === d.driverId && ['assigned', 'delivering', 'exception'].includes(deliveryStatus(o))).length
        : 0;
      return { seq: d.seq || 0, total };
    })()
  };
  v.sla = HOOKS.orderSla ? HOOKS.orderSla(order) : null;
  if (detail) { v.lines = taskLines(order); v.salesName = orderSalesName(order); }
  return v;
}
function assignOrderToDriver(order, driver) {
  order.delivery = order.delivery || {};
  order.delivery.driverId = driver.id;
  order.delivery.status = 'assigned';
  order.delivery.assignedAt = new Date().toISOString();
  order.delivery.loadedAt = null;
  order.delivery.signedAt = null;
  order.delivery.signName = '';
  order.delivery.signNote = '';
  order.delivery.photos = [];
  order.delivery.exception = null;
  order.timeline.push({ time: new Date().toISOString(), text: '已派单给 ' + driver.name });
}
function saveDriverPhotos(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 3).map(x => String(x || '')).filter(u => /^\/images\/uploads\/[A-Za-z0-9._-]+$/.test(u));
}

/* ---- 排班 ---- */
const SHIFT_TEXT = { full: '全天', am: '上午班', pm: '下午班', off: '休息' };

function scheduleOf(driverId, date) {
  return db.schedules.find(s => s.driverId === driverId && s.date === date) || null;
}
function driverOnDuty(driverId, date) {
  const s = scheduleOf(driverId, date);
  return !s || s.shift !== 'off';
}
function dateRange(from, days) {
  const list = [];
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? String(from) : TZ.today();
  for (let i = 0; i < days; i++) list.push(TZ.addDaysYmd(base, i));
  return list;
}

route('GET', '/api/admin/schedules', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(query.from || '')) ? String(query.from) : dayText(Date.now());
  const days = Math.min(14, Math.max(1, Number(query.days) || 7));
  const dates = dateRange(from, days);
  const drivers = db.users.filter(u => u.role === 'driver').map(driverBrief);
  const lineList = (db.lines || []).filter(l => l.active !== false).map(l => ({
    id: l.id, name: l.name, color: l.color || '', driverId: l.driverId || '', driverName: l.driverName || ''
  }));
  const lineNameOf = id => (lineList.find(l => l.id === id) || {}).name || '';
  const cells = {};
  dates.forEach(date => {
    drivers.forEach(d => {
      const s = scheduleOf(d.id, date);
      const load = db.orders.filter(o => o.delivery && o.delivery.driverId === d.id &&
        dayText(o.delivery.assignedAt || o.createdAt) === date && o.status !== 'cancelled').length;
      const lineIds = (s && Array.isArray(s.lineIds)) ? s.lineIds : [];
      cells[d.id + '|' + date] = {
        shift: s ? s.shift : '', text: s ? SHIFT_TEXT[s.shift] : '', note: s ? (s.note || '') : '',
        lineIds, lineNames: lineIds.map(lineNameOf).filter(Boolean), load
      };
    });
  });
  ok(res, { from, dates, drivers, cells, lines: lineList, shiftText: SHIFT_TEXT, mode: STORAGE_MODE, today: dayText(Date.now()) });
});

route('POST', '/api/admin/schedules', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const date = String(b.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, '请选择排班日期');
  const driver = driverById(b.driverId);
  if (!driver) return fail(res, '司机不存在');
  const shift = String(b.shift || '');
  if (shift && !SHIFT_TEXT[shift]) return fail(res, '班次不正确');
  const note = String(b.note || '').trim();
  if (note.length > 50) return fail(res, '排班备注不能超过 50 字');
  /* 当天负责的线路：只收存在的线路 id，去重限 10 条 */
  const rawLineIds = Array.isArray(b.lineIds) ? b.lineIds : [];
  if (rawLineIds.length > 10) return fail(res, '一个司机一天最多排 10 条线路');
  const lineIds = [];
  rawLineIds.forEach(id => {
    if ((db.lines || []).some(l => l.id === id) && !lineIds.includes(id)) lineIds.push(id);
  });
  const idx = db.schedules.findIndex(s => s.driverId === driver.id && s.date === date);
  if (!shift) {
    if (idx >= 0) db.schedules.splice(idx, 1);
    save(); return ok(res, { removed: true, date, driverId: driver.id });
  }
  if (idx >= 0) {
    db.schedules[idx].shift = shift;
    db.schedules[idx].note = note;
    db.schedules[idx].lineIds = lineIds;
    db.schedules[idx].updatedAt = new Date().toISOString();
  } else {
    db.schedules.push({
      id: 'sc' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'),
      driverId: driver.id, date, shift, note, lineIds, createdAt: new Date().toISOString()
    });
  }
  save();
  ok(res, {
    schedule: {
      driverId: driver.id, date, shift, text: SHIFT_TEXT[shift], note, lineIds,
      lineNames: lineIds.map(id => ((db.lines || []).find(l => l.id === id) || {}).name).filter(Boolean)
    }
  });
});

/* 周模板批量排班：把一周 7 天的班次套用到 N 周（1=周一 … 7=周日，未填的星期不动） */
route('POST', '/api/admin/schedules/bulk', async (req, res) => {
  const me = adminGuard(req, res); if (!me) return;
  const b = await readBody(req);
  const ids = (Array.isArray(b.driverIds) ? b.driverIds : [b.driverId]).map(String).filter(Boolean);
  const drivers = ids.map(id => driverById(id)).filter(Boolean);
  if (!drivers.length) return fail(res, '请选择司机');
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(b.startDate || '')) ? String(b.startDate) : TZ.today();
  const weeks = Math.min(8, Math.max(1, Number(b.weeks) || 1));
  const days = weeks * 7;
  const pattern = b.pattern && typeof b.pattern === 'object' ? b.pattern : {};
  const note = String(b.note || '').slice(0, 50);
  const overwrite = b.overwrite !== false;
  /* pattern 支持两种写法：'full' 或 {shift:'full', lines:['ln1']} */
  const parseCell = raw => {
    if (!raw) return null;
    if (typeof raw === 'string') return { shift: raw, lines: null };
    if (typeof raw === 'object') {
      const lines = Array.isArray(raw.lines) ? raw.lines.filter(id => (db.lines || []).some(l => l.id === id)) : null;
      return { shift: String(raw.shift || ''), lines };
    }
    return null;
  };
  const pushShift = (drv, date, shift, nt, lineIds) => {
    const idx = db.schedules.findIndex(s => s.driverId === drv.id && s.date === date);
    if (idx >= 0) {
      if (!overwrite && db.schedules[idx].shift !== shift) return false;
      db.schedules[idx].shift = shift;
      if (nt) db.schedules[idx].note = nt;
      if (lineIds) db.schedules[idx].lineIds = lineIds.slice();
      db.schedules[idx].updatedAt = new Date().toISOString();
      return true;
    }
    db.schedules.push({
      id: 'sc' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'),
      driverId: drv.id, date, shift, note: nt, lineIds: lineIds ? lineIds.slice() : [], createdAt: new Date().toISOString()
    });
    return true;
  };
  let written = 0, skipped = 0;
  for (let i = 0; i < days; i++) {
    const date = TZ.addDaysYmd(start, i);
    const dow = new Date(date + 'T00:00:00Z').getUTCDay();
    const cell = parseCell(pattern[String(dow === 0 ? 7 : dow)]);
    if (!cell || !cell.shift || !SHIFT_TEXT[cell.shift]) continue;
    for (const drv of drivers) {
      if (pushShift(drv, date, cell.shift, note, cell.lines)) written++;
      else skipped++;
    }
  }
  save();
  audit(req, 'schedule.bulk', `${drivers.map(d => d.name).join('、')} 自 ${start} 起 ${days} 天，写入 ${written} 条`, me);
  ok(res, { written, skipped, days, from: start, drivers: drivers.length });
});

/* 临时调岗 / 替班：把调出司机今天的在途订单转给接手司机，并同步当天班次 */
route('POST', '/api/admin/schedules/handover', async (req, res) => {
  const me = adminGuard(req, res); if (!me) return;
  const b = await readBody(req);
  const from = driverById(b.fromDriverId), to = driverById(b.toDriverId);
  if (!from || !to) return fail(res, '请选择调出司机与接手司机');
  if (from.id === to.id) return fail(res, '调出与接手不能是同一人');
  if (to.active === false) return fail(res, '接手司机账号已停用');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : TZ.today();
  const moveOrders = b.moveOrders === true;
  let moved = 0;
  if (moveOrders) {
    if (date !== TZ.today()) return fail(res, '只能把今天的在途订单转给接手司机', 400);
    const list = db.orders.filter(o => o.delivery && o.delivery.driverId === from.id
      && ['assigned', 'delivering', 'exception'].includes(deliveryStatus(o)));
    for (const o of list) {
      const keep = { lineId: o.delivery.lineId || '', lineName: o.delivery.lineName || '' };
      assignOrderToDriver(o, to);
      if (keep.lineId) { o.delivery.lineId = keep.lineId; o.delivery.lineName = keep.lineName; }
      else { const ln = matchLine((o.address || {}).region); if (ln) { o.delivery.lineId = ln.id; o.delivery.lineName = ln.name; } }
      o.timeline.push({ time: new Date().toISOString(), text: `临时调岗：由 ${from.name} 转给 ${to.name}（${date}）` });
      moved++;
    }
  }
  const setShift = (drv, shift, nt, lineIds) => {
    const idx = db.schedules.findIndex(s => s.driverId === drv.id && s.date === date);
    if (idx >= 0) {
      db.schedules[idx].shift = shift;
      db.schedules[idx].note = nt;
      if (lineIds) db.schedules[idx].lineIds = lineIds.slice();
      db.schedules[idx].updatedAt = new Date().toISOString();
    } else {
      db.schedules.push({
        id: 'sc' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'),
        driverId: drv.id, date, shift, note: nt, lineIds: lineIds ? lineIds.slice() : [], createdAt: new Date().toISOString()
      });
    }
  };
  /* 线路随人走：调出司机当天负责的线路整包交给接手司机 */
  let linesMoved = 0;
  const fromSc = scheduleOf(from.id, date);
  const fromLines = (fromSc && Array.isArray(fromSc.lineIds)) ? fromSc.lineIds.slice() : [];
  const toSc = scheduleOf(to.id, date);
  const toLines = (toSc && Array.isArray(toSc.lineIds)) ? toSc.lineIds.slice() : [];
  if (b.moveLines !== false && fromLines.length) {
    fromLines.forEach(id => { if (!toLines.includes(id)) toLines.push(id); });
    linesMoved = fromLines.length;
  }
  if (b.offFrom !== false) setShift(from, 'off', `临时调岗：${to.name} 接手`, []);
  if (b.ensureTo !== false) setShift(to, 'full', `替班：接手 ${from.name} 当日线路`, toLines);
  save();
  audit(req, 'schedule.handover', `${date} ${from.name} → ${to.name}，转单 ${moved} 笔、线路 ${linesMoved} 条`, me);
  ok(res, { moved, linesMoved, lines: toLines, date, from: driverBrief(from), to: driverBrief(to) });
});

/* 按线路默认司机一键生成排班：线路里指定了谁跑，就自动给他排班并绑上线路 */
route('POST', '/api/admin/schedules/from-lines', async (req, res) => {
  const me = adminGuard(req, res); if (!me) return;
  const b = await readBody(req);
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(b.startDate || '')) ? String(b.startDate) : TZ.today();
  const weeks = Math.min(8, Math.max(1, Number(b.weeks) || 1));
  const includeSunday = b.includeSunday === true;
  const overwrite = b.overwrite !== false;
  const lines = (db.lines || []).filter(l => l.active !== false && l.driverId && driverById(l.driverId));
  if (!lines.length) return fail(res, '还没有线路指定默认司机，先到「市区线路」给线路选司机');
  const days = weeks * 7;
  let written = 0;
  const byDriver = {};
  for (let i = 0; i < days; i++) {
    const date = TZ.addDaysYmd(start, i);
    const dow = new Date(date + 'T00:00:00Z').getUTCDay();
    if (dow === 0 && !includeSunday) continue;
    for (const ln of lines) {
      const drv = driverById(ln.driverId);
      if (!drv || drv.active === false) continue;
      const idx = db.schedules.findIndex(s => s.driverId === drv.id && s.date === date);
      if (idx >= 0 && !overwrite && db.schedules[idx].shift === 'off') continue;
      if (idx >= 0) {
        db.schedules[idx].shift = 'full';
        const arr = Array.isArray(db.schedules[idx].lineIds) ? db.schedules[idx].lineIds : [];
        if (!arr.includes(ln.id)) arr.push(ln.id);
        db.schedules[idx].lineIds = arr;
        db.schedules[idx].updatedAt = new Date().toISOString();
      } else {
        db.schedules.push({
          id: 'sc' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'),
          driverId: drv.id, date, shift: 'full', note: '', lineIds: [ln.id], createdAt: new Date().toISOString()
        });
      }
      written++;
      byDriver[drv.name] = byDriver[drv.name] || [];
      if (!byDriver[drv.name].includes(ln.name)) byDriver[drv.name].push(ln.name);
    }
  }
  save();
  audit(req, 'schedule.fromLines', `自 ${start} 起 ${days} 天按线路生成排班，写入 ${written} 条`, me);
  ok(res, {
    written, days, from: start, lines: lines.length,
    drivers: Object.keys(byDriver).map(name => ({ name, lines: byDriver[name] }))
  });
});

/* ---- 湛江市区线路主数据 ---- */
function lineBrief(l) {
  return l ? {
    id: l.id, name: l.name, areas: l.areas || [], driverId: l.driverId || '',
    color: l.color || '#1E3A5F', active: l.active !== false, note: l.note || ''
  } : null;
}
function matchLine(region) {
  const text = String(region || '');
  if (!text) return null;
  return (db.lines || []).find(l => l.active !== false &&
    (l.areas || []).some(a => a && text.includes(a))) || null;
}
function lineOfOrder(o) {
  if (o.delivery && o.delivery.lineId) return (db.lines || []).find(l => l.id === o.delivery.lineId) || null;
  return matchLine((o.address || {}).region);
}

route('GET', '/api/admin/lines', (req, res) => {
  if (!adminGuard(req, res)) return;
  const drivers = db.users.filter(u => u.role === 'driver').map(driverBrief);
  const today = TZ.today();
  const rows = (db.lines || []).map(l => {
    const drv = driverById(l.driverId);
    const todayOrders = db.orders.filter(o => o.status !== 'cancelled' && o.delivery && o.delivery.driverId
      && dayText(o.delivery.assignedAt || o.createdAt) === today
      && (o.delivery.lineId === l.id || (!o.delivery.lineId && (matchLine((o.address || {}).region) || {}).id === l.id))).length;
    return {
      ...lineBrief(l), driverName: drv ? drv.name : '',
      driverOnDuty: drv ? driverOnDuty(drv.id, today) : false, todayOrders
    };
  });
  ok(res, { list: rows, drivers, today });
});

route('POST', '/api/admin/lines', async (req, res) => {
  const me = adminGuard(req, res); if (!me) return;
  const b = await readBody(req);
  const name = String(b.name || '').trim();
  if (!name) return fail(res, '请填写线路名称');
  if (name.length > 12) return fail(res, '线路名称不能超过 12 字');
  if ((db.lines || []).some(l => l.name === name)) return fail(res, '线路名称已存在');
  const areas = (Array.isArray(b.areas) ? b.areas : String(b.areas || '').split(/[,，、\s]+/))
    .map(x => String(x).trim()).filter(Boolean).slice(0, 8);
  if (!areas.length) return fail(res, '请填写片区关键词，如「赤坎」');
  const rec = {
    id: 'ln' + Date.now().toString(36), name, areas, driverId: String(b.driverId || ''),
    color: String(b.color || '#1E3A5F').slice(0, 16), active: b.active !== false,
    note: String(b.note || '').slice(0, 40), createdAt: new Date().toISOString()
  };
  db.lines = db.lines || []; db.lines.push(rec); save();
  audit(req, 'line.create', `${name}（${areas.join('/')}）`, me);
  ok(res, { line: lineBrief(rec) });
});

route('PUT', '/api/admin/lines/:id', async (req, res, p) => {
  const me = adminGuard(req, res); if (!me) return;
  const l = (db.lines || []).find(x => x.id === p.id);
  if (!l) return fail(res, '线路不存在', 404);
  const b = await readBody(req);
  if (b.name !== undefined) {
    const n = String(b.name).trim();
    if (!n) return fail(res, '请填写线路名称');
    if ((db.lines || []).some(x => x.id !== l.id && x.name === n)) return fail(res, '线路名称已存在');
    l.name = n.slice(0, 12);
  }
  if (b.areas !== undefined) {
    const a = (Array.isArray(b.areas) ? b.areas : String(b.areas).split(/[,，、\s]+/))
      .map(x => String(x).trim()).filter(Boolean).slice(0, 8);
    if (!a.length) return fail(res, '片区关键词不能为空');
    l.areas = a;
  }
  if (b.driverId !== undefined) l.driverId = String(b.driverId || '');
  if (b.color !== undefined) l.color = String(b.color).slice(0, 16);
  if (b.note !== undefined) l.note = String(b.note).slice(0, 40);
  if (b.active !== undefined) l.active = b.active !== false;
  l.updatedAt = new Date().toISOString(); save();
  audit(req, 'line.update', l.name, me);
  ok(res, { line: lineBrief(l) });
});

route('DELETE', '/api/admin/lines/:id', (req, res, p) => {
  const me = adminGuard(req, res); if (!me) return;
  const idx = (db.lines || []).findIndex(x => x.id === p.id);
  if (idx < 0) return fail(res, '线路不存在', 404);
  const name = db.lines[idx].name;
  db.lines.splice(idx, 1); save();
  audit(req, 'line.delete', name, me);
  ok(res, { deleted: true });
});

/* 按收货地址试算归属线路与推荐司机 */
route('GET', '/api/admin/lines/match', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  const line = matchLine(query.region);
  const drv = line ? driverById(line.driverId) : null;
  const today = TZ.today();
  ok(res, {
    line: lineBrief(line), driver: drv ? driverBrief(drv) : null,
    onDuty: drv ? driverOnDuty(drv.id, today) : false, today
  });
});

/* ---- 线路规划：按收货片区聚类排站序 ---- */
function areaOf(order) {
  const region = String((order.address || {}).region || '').trim();
  if (!region) return '未填片区';
  const parts = region.split(/[\s,，]+/).filter(Boolean);
  const tail = parts[parts.length - 1] || region;
  const m = /([\u4e00-\u9fa5]{2,8}?(?:区|县|镇|街道))/.exec(tail);
  return m ? m[1] : tail;
}
function routeCandidates(driverId) {
  return db.orders.filter(o => o.delivery && o.delivery.driverId === driverId &&
    ['assigned', 'delivering', 'exception'].includes(deliveryStatus(o)));
}

/* ---- 交付点坐标：订单标注 > 客户档案 > 区县估算 ---- */
function deliveryGeo(order) {
  const g = HOOKS.geo || {};
  const og = order.geo || {};
  if (Number.isFinite(Number(og.lat)) && Number.isFinite(Number(og.lng)) && og.lat !== null) {
    return { lat: Number(og.lat), lng: Number(og.lng), precision: og.src === 'gps' ? 'gps' : 'manual', label: og.label || '' };
  }
  const cust = db.users.find(u => u.id === order.userId);
  if (cust && cust.lat != null && cust.lng != null && Number.isFinite(Number(cust.lat))) {
    return {
      lat: Number(cust.lat), lng: Number(cust.lng),
      precision: cust.geoSrc === 'gps' ? 'gps' : (cust.geoSrc === 'region' ? 'region' : 'manual'),
      label: cust.geoLabel || ''
    };
  }
  const addr = order.address || {};
  const guess = g.regionGeoOf ? g.regionGeoOf(String(addr.region || '') + ' ' + String(addr.detail || '')) : null;
  if (guess) return { lat: guess.lat, lng: guess.lng, precision: 'region', label: guess.label + '（估算）' };
  return null;
}
function depotGeo() {
  const d = db.settings.depot || {};
  const lat = Number(d.lat), lng = Number(d.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng, name: d.name || '仓库' };
  return { lat: 21.2707, lng: 110.3590, name: '仓库' };
}
function driverStops(driverId) {
  return routeCandidates(driverId).slice().sort((a, b) => {
    const sa = a.delivery.seq || 999, sb = b.delivery.seq || 999;
    if (sa !== sb) return sa - sb;
    return new Date(a.createdAt) - new Date(b.createdAt);
  });
}
const ROAD_FACTOR = 1.35;   // 城市道路相对直线的绕行系数（未接路网 API 时用于估算里程）
const CITY_SPEED = 22;      // 市区平均时速 km/h
const STOP_MIN = 8;         // 每站装卸签收平均耗时
const SHIFT_HOUR = { full: 8, am: 8, pm: 14 };   // 班次起始整点

function clockText(d) {
  /* 统一按北京时间显示，容器跑 UTC 也不会把 12:52 显示成 04:52 */
  return String(TZ.hour(d)).padStart(2, '0') + ':' + String(TZ.minute(d)).padStart(2, '0');
}
function shiftOfDriver(driverId, day) {
  const s = (db.schedules || []).find(x => x.driverId === driverId && x.date === (day || dayText(Date.now())));
  return s ? (s.shift || 'full') : 'full';
}
/* 排线时间基准：北京时间的班次开始整点；已过班次开始则按当前时间（回退 5 分钟当缓冲） */
function routeBaseMs(driverId) {
  const h = SHIFT_HOUR[shiftOfDriver(driverId)] || 8;
  const start = new Date(TZ.ymd() + 'T00:00:00Z').getTime() + h * 3600e3 - TZ.TZ;
  return new Date(Math.max(start, Date.now() - 5 * 60000));
}
/* 货品摘要，供装车清单和站点行展示 */
function orderLoadText(o) {
  const items = o.items || [];
  if (!items.length) return '';
  const head = items.slice(0, 2).map(i => (i.name || '') + (i.spec ? ' ' + i.spec : '') + '×' + i.qty);
  return head.join('，') + (items.length > 2 ? ' 等 ' + items.length + ' 项' : '');
}
function buildRoute(driverId, originOverride) {
  const g = HOOKS.geo || {};
  const dist = g.distanceM || (() => 0);
  const origin = originOverride || depotGeo();
  const orders = driverStops(driverId);
  let prev = origin, cum = 0, mapped = 0;
  const stops = orders.map((o, i) => {
    const geo = deliveryGeo(o);
    const addr = o.address || {};
    const cust = db.users.find(u => u.id === o.userId) || {};
    const ln = lineOfOrder(o);
    const dv = o.delivery || {};
    let legM = null;
    if (geo) {
      mapped++;
      legM = dist(prev.lat, prev.lng, geo.lat, geo.lng);
      cum += legM;
      prev = geo;
    }
    return {
      id: o.id, orderNo: o.orderNo, seq: dv.seq || (i + 1), status: deliveryStatus(o),
      customer: addr.name || cust.name || '', company: cust.company || '',
      phone: addr.phone || cust.phone || '',
      region: addr.region || '', detail: addr.detail || '', qty: orderPackQty(o),
      loadText: orderLoadText(o),
      lineId: dv.lineId || '', lineName: ln ? ln.name : '', lineColor: ln ? ln.color : '',
      dueAt: dv.dueAt || '', etaAt: '', etaClock: '', lateMin: 0,
      lat: geo ? Number(geo.lat.toFixed(5)) : null,
      lng: geo ? Number(geo.lng.toFixed(5)) : null,
      precision: geo ? geo.precision : 'none', geoLabel: geo ? (geo.label || '') : '',
      legM, cumM: Math.round(cum)
    };
  });
  /* 预计到达：从第一个未签收站起，按「班次起点或现在」逐段累加（行驶 + 每站装卸） */
  const shift = shiftOfDriver(driverId);
  const baseMs = routeBaseMs(driverId);
  let clock = baseMs.getTime(), runM = 0;
  const remain = stops.filter(s => s.status !== 'signed');
  remain.forEach(s => {
    const legMin = s.legM ? (s.legM / 1000 * ROAD_FACTOR) / CITY_SPEED * 60 : 0;
    clock += (legMin + STOP_MIN) * 60000;
    const at = new Date(clock);
    s.etaAt = at.toISOString();
    s.etaClock = clockText(at);
    runM += s.legM || 0;
    if (s.dueAt) {
      const due = new Date(s.dueAt).getTime();
      if (Number.isFinite(due) && at.getTime() > due) s.lateMin = Math.round((at.getTime() - due) / 60000);
    }
  });
  const straightKm = Math.round(cum / 100) / 10;
  const roadKm = Math.round(straightKm * ROAD_FACTOR * 10) / 10;
  const etaMin = Math.round(roadKm / CITY_SPEED * 60 + mapped * STOP_MIN);
  const remainKm = Math.round(runM / 1000 * ROAD_FACTOR * 10) / 10;
  const remainMin = Math.round(remainKm / CITY_SPEED * 60 + remain.length * STOP_MIN);
  const next = remain[0] || null;
  /* 今日排班绑定的线路：司机一开就看见「今天归我跑哪几条线」 */
  const scToday = scheduleOf(driverId, dayText(Date.now()));
  const lineIdsToday = (scToday && Array.isArray(scToday.lineIds)) ? scToday.lineIds : [];
  const todayLines = lineIdsToday.map(id => {
    const l = (db.lines || []).find(x => x.id === id);
    if (!l) return null;
    return {
      id: l.id, name: l.name, color: l.color || '',
      stops: stops.filter(s => s.lineId === l.id || s.lineName === l.name).length
    };
  }).filter(Boolean);
  /* 装车清单：按站序倒排（后送的先装），司机照单装车不会压货 */
  const loadPlan = remain.slice().reverse().map((s, i) => ({
    order: i + 1, seq: s.seq, orderNo: s.orderNo, customer: s.customer || '客户',
    region: s.region || '', lineName: s.lineName || '', qty: s.qty, loadText: s.loadText || ''
  }));
  return {
    date: dayText(Date.now()),
    origin: { lat: origin.lat, lng: origin.lng, name: origin.name || '仓库' },
    stops,
    loadPlan,
    summary: {
      stops: stops.length, mapped, unmapped: stops.length - mapped,
      straightKm, roadKm, etaMin,
      done: stops.length - remain.length,
      remainingStops: remain.length,
      remainKm, remainMin,
      lateCount: remain.filter(s => s.lateMin > 0).length,
      dueCount: remain.filter(s => s.dueAt).length,
      shift, startClock: clockText(baseMs),
      todayLines,
      lineCfg: todayLines.length ? todayLines.map(l => l.name).join(' · ') : '',
      nextStop: next ? {
        id: next.id, seq: next.seq, customer: next.customer || '客户', phone: next.phone,
        region: next.region, detail: next.detail, lineName: next.lineName,
        etaClock: next.etaClock, qty: next.qty, lateMin: next.lateMin, lat: next.lat, lng: next.lng
      } : null,
      lines: (() => {
        const m = {};
        stops.forEach(s => { if (s.lineName) m[s.lineName] = (m[s.lineName] || 0) + 1; });
        return Object.keys(m).map(k => ({ name: k, stops: m[k] }));
      })(),
      factor: ROAD_FACTOR, speed: CITY_SPEED, perStopMin: STOP_MIN,
      legend: 'roadKm = 直线里程 × 1.35（未接路网 API 时的估算口径）'
    }
  };
}
/* 线路级排序：先把各条线路的站点质心排成一条不走回头路的线路序列，再在线内做站序优化 */
function lineGroupedOptimize(list) {
  const g = HOOKS.geo || {};
  const dist = g.distanceM || (() => 0);
  const depot = depotGeo();
  const map = new Map();
  list.forEach(o => {
    const ln = lineOfOrder(o);
    const k = ln ? ln.id : '_none';
    if (!map.has(k)) map.set(k, { id: k, name: ln ? ln.name : '未归线', orders: [] });
    map.get(k).orders.push(o);
  });
  const groups = Array.from(map.values()).map(gr => {
    const pts = gr.orders.map(o => deliveryGeo(o)).filter(Boolean);
    const c = pts.length ? {
      lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length,
      lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length
    } : null;
    return { orders: gr.orders, c };
  });
  const withC = groups.filter(x => x.c), noC = groups.filter(x => !x.c);
  let cur = depot;
  const rest = withC.slice(), seq = [];
  while (rest.length) {
    let bi = 0, bd = Infinity;
    rest.forEach((x, i) => {
      const dd = dist(cur.lat, cur.lng, x.c.lat, x.c.lng);
      if (dd < bd) { bd = dd; bi = i; }
    });
    cur = rest[bi].c;
    seq.push(rest.splice(bi, 1)[0]);
  }
  const total = arr => {
    let s = 0, prev = depot;
    arr.forEach(x => { s += dist(prev.lat, prev.lng, x.c.lat, x.c.lng); prev = x.c; });
    return s;
  };
  let guard = 0, imp = seq.length > 2;
  while (imp && guard++ < 20) {
    imp = false;
    for (let i = 0; i < seq.length - 1; i++) {
      for (let j = i + 1; j < seq.length; j++) {
        const cand = seq.slice(0, i).concat(seq.slice(i, j + 1).reverse(), seq.slice(j + 1));
        if (total(cand) + 1 < total(seq)) { seq.splice(0, seq.length, ...cand); imp = true; }
      }
    }
  }
  return seq.concat(noC).flatMap(gr => optimizeStops(gr.orders));
}
/* 站序优化：最近邻 + 2-opt，起点为仓库；无坐标的站点排最后 */
function optimizeStops(orders) {
  const g = HOOKS.geo || {};
  const dist = g.distanceM || (() => 0);
  const depot = depotGeo();
  const pts = orders.map(o => ({ o, geo: deliveryGeo(o) }));
  const withGeo = pts.filter(p => p.geo);
  const noGeo = pts.filter(p => !p.geo).map(p => p.o);
  let cur = depot;
  const rest = withGeo.slice(), picked = [];
  while (rest.length) {
    let bi = 0, bd = Infinity;
    rest.forEach((p, i) => {
      const dd = dist(cur.lat, cur.lng, p.geo.lat, p.geo.lng);
      if (dd < bd) { bd = dd; bi = i; }
    });
    cur = rest[bi].geo;
    picked.push(rest.splice(bi, 1)[0]);
  }
  const path = picked.map(p => p.geo);
  const total = arr => {
    let s = 0, prev = depot;
    arr.forEach(p => { s += dist(prev.lat, prev.lng, p.lat, p.lng); prev = p; });
    return s;
  };
  let guard = 0, improved = path.length > 2;
  while (improved && guard++ < 30) {
    improved = false;
    for (let i = 0; i < path.length - 1; i++) {
      for (let j = i + 1; j < path.length; j++) {
        const cand = path.slice(0, i).concat(path.slice(i, j + 1).reverse(), path.slice(j + 1));
        if (total(cand) + 1 < total(path)) {
          path.splice(0, path.length, ...cand);
          improved = true;
        }
      }
    }
  }
  /* or-opt：单点换位，补 2-opt 在开放路径上收敛不彻底的问题 */
  let g2 = 0, imp2 = path.length > 2;
  while (imp2 && g2++ < 20) {
    imp2 = false;
    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      const rest2 = path.slice(0, i).concat(path.slice(i + 1));
      let bestC = null, bestCost = total(path) - 1;
      for (let j = 0; j <= rest2.length; j++) {
        const cand = rest2.slice(0, j).concat([node], rest2.slice(j));
        const c = total(cand);
        if (c < bestCost) { bestCost = c; bestC = cand; }
      }
      if (bestC) { path.splice(0, path.length, ...bestC); imp2 = true; }
    }
  }
  const byGeo = new Map(picked.map(p => [p.geo, p.o]));
  /* 站点不多时直接用状态压缩 DP 求精确最优（开放路径，终点自由），比启发式更稳 */
  if (withGeo.length && withGeo.length <= 10) {
    const geos = withGeo.map(p => p.geo);
    const n = geos.length;
    const full = (1 << n) - 1;
    const dp = Array.from({ length: full + 1 }, () => new Array(n).fill(Infinity));
    const pre = Array.from({ length: full + 1 }, () => new Array(n).fill(-1));
    for (let i = 0; i < n; i++) dp[1 << i][i] = dist(depot.lat, depot.lng, geos[i].lat, geos[i].lng);
    for (let mask = 1; mask <= full; mask++) {
      for (let j = 0; j < n; j++) {
        if (!(mask & (1 << j)) || dp[mask][j] === Infinity) continue;
        for (let k = 0; k < n; k++) {
          if (mask & (1 << k)) continue;
          const nm = mask | (1 << k);
          const c = dp[mask][j] + dist(geos[j].lat, geos[j].lng, geos[k].lat, geos[k].lng);
          if (c < dp[nm][k]) { dp[nm][k] = c; pre[nm][k] = j; }
        }
      }
    }
    let end = 0, bestCost = Infinity;
    for (let j = 0; j < n; j++) if (dp[full][j] < bestCost) { bestCost = dp[full][j]; end = j; }
    const idx = [];
    let mask = full, cur2 = end;
    while (cur2 >= 0) { idx.push(cur2); const pj = pre[mask][cur2]; mask ^= (1 << cur2); cur2 = pj; }
    idx.reverse();
    return idx.map(i => withGeo[i].o).concat(noGeo);
  }
  return path.map(gp => byGeo.get(gp)).concat(noGeo);
}

route('GET', '/api/driver/route', (req, res, p, query) => {
  const d = driverGuard(req, res); if (!d) return;
  const lat = Number(query.lat), lng = Number(query.lng);
  const override = (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)
    ? { lat, lng, name: '我的位置' } : null;
  ok(res, buildRoute(d.id, override));
});

/* 一键智能排线：司机自己就能把今天剩下的单重排成最省时省油的顺序
   mode=line 按线路分组（同线连续，减少跨线折返，默认）；mode=distance 纯最短里程 */
route('POST', '/api/driver/route/optimize', async (req, res) => {
  const d = driverGuard(req, res); if (!d) return;
  const b = await readBody(req).catch(() => ({}));
  const mode = b.mode === 'distance' ? 'distance' : 'line';
  const all = routeCandidates(d.id);
  const pendingList = all.filter(o => ['assigned', 'delivering'].includes(deliveryStatus(o)));
  if (pendingList.length < 2) return fail(res, '待配送少于 2 单，不用排线');
  const before = buildRoute(d.id).summary;
  const ordered = mode === 'distance' ? optimizeStops(pendingList) : lineGroupedOptimize(pendingList);
  const exceptionList = all.filter(o => deliveryStatus(o) === 'exception');
  const signedList = all.filter(o => deliveryStatus(o) === 'signed')
    .sort((a, bb) => ((a.delivery || {}).seq || 999) - ((bb.delivery || {}).seq || 999));
  const finalList = signedList.concat(ordered, exceptionList);
  finalList.forEach((o, i) => { o.delivery.seq = i + 1; o.delivery.routeDate = dayText(Date.now()); });
  const after = buildRoute(d.id).summary;
  const savedKm = Math.round((before.roadKm - after.roadKm) * 10) / 10;
  const savedMin = Math.round(before.etaMin - after.etaMin);
  const text = `司机智能排线（${mode === 'distance' ? '最短里程' : '按线路分组'}）：${before.roadKm} → ${after.roadKm} km、${before.etaMin} → ${after.etaMin} 分钟`;
  finalList.forEach(o => (o.timeline = o.timeline || []).push({ time: new Date().toISOString(), text }));
  save();
  ok(res, {
    mode, count: ordered.length, savedKm, savedMin,
    before: { roadKm: before.roadKm, etaMin: before.etaMin },
    after: { roadKm: after.roadKm, etaMin: after.etaMin, remainKm: after.remainKm, remainMin: after.remainMin },
    summary: after
  });
});

/* 整条路线导航链接：高德 URI，先到下一站，或把途经点串起来做全程 */
route('GET', '/api/driver/route/nav', (req, res, p, query) => {
  const d = driverGuard(req, res); if (!d) return;
  const r = buildRoute(d.id);
  const pts = r.stops.filter(s => s.status !== 'signed' && s.lat != null);
  if (!pts.length) return fail(res, '没有带坐标的待配送站点，先点「校正」记录坐标');
  const toGcj = s => {
    const g = (HOOKS.geo && HOOKS.geo.wgs2gcj) ? HOOKS.geo.wgs2gcj(Number(s.lat), Number(s.lng)) : { lat: Number(s.lat), lng: Number(s.lng) };
    const name = s.customer || (s.seq ? '第' + s.seq + '站' : '') || s.name || '站点';
    return g.lng.toFixed(6) + ',' + g.lat.toFixed(6) + ',' + encodeURIComponent(name);
  };
  const origin = toGcj(r.origin);
  const next = pts[0];
  const nextUrl = 'https://uri.amap.com/navigation?from=' + origin + '&to=' + toGcj(next) +
    '&mode=car&policy=1&src=huayang-mall&callnative=1';
  /* 高德 via 最多串 6 个途经点，超过就给分段提示 */
  const MAX_VIA = 6;
  let fullUrl = null;
  if (pts.length >= 2 && pts.length <= MAX_VIA + 1) {
    const via = pts.slice(0, -1).map(toGcj).join('|');
    fullUrl = 'https://uri.amap.com/navigation?from=' + origin + '&to=' + toGcj(pts[pts.length - 1]) +
      '&via=' + via + '&mode=car&policy=1&src=huayang-mall&callnative=1';
  }
  ok(res, {
    nextUrl, fullUrl, nextStop: { seq: next.seq, customer: next.customer, etaClock: next.etaClock },
    stops: pts.length, viaLimit: MAX_VIA,
    tip: fullUrl ? '全程导航按当前站序串起全部站点' : `待配送 ${pts.length} 站超过 ${MAX_VIA} 个途经点，建议逐站导航`
  });
});

route('POST', '/api/driver/tasks/:id/geo', async (req, res, p) => {
  const d = driverGuard(req, res); if (!d) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  if (!order.delivery || order.delivery.driverId !== d.id) return fail(res, '该订单未派给你', 404);
  const b = await readBody(req).catch(() => ({}));
  const lat = Number(b.lat), lng = Number(b.lng);
  if (!(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return fail(res, '坐标无效', 400);
  order.geo = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), src: 'gps', label: '', at: new Date().toISOString(), by: d.name || '' };
  order.timeline.push({ time: new Date().toISOString(), text: `司机已标注收货点坐标 ${order.geo.lat},${order.geo.lng}` });
  save(); ok(res, { geo: order.geo });
});

route('POST', '/api/admin/dispatch/route/optimize', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req).catch(() => ({}));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : dayText(Date.now());
  const targets = b.driverId ? [driverById(b.driverId)].filter(Boolean) : db.users.filter(u => u.role === 'driver' && u.active !== false);
  if (!targets.length) return fail(res, '没有可排线的司机');
  const routes = [];
  targets.forEach(d => {
    const list = routeCandidates(d.id);
    if (!list.length) return;
    const before = buildRoute(d.id).summary;
    const ordered = optimizeStops(list);
    ordered.forEach((o, i) => { o.delivery.seq = i + 1; o.delivery.routeDate = date; });
    const after = buildRoute(d.id).summary;
    routes.push({
      driverId: d.id, driverName: d.name, vehicle: d.vehicle || '', count: ordered.length,
      before: { straightKm: before.straightKm, roadKm: before.roadKm, unmapped: before.unmapped },
      after: { straightKm: after.straightKm, roadKm: after.roadKm, etaMin: after.etaMin, unmapped: after.unmapped },
      stops: ordered.map((o, i) => ({ seq: i + 1, orderNo: o.orderNo, customer: (o.address || {}).name || '', status: deliveryStatus(o) }))
    });
  });
  if (!routes.length) return fail(res, '当前没有待配送订单，无需排线');
  save(); ok(res, { date, routes });
});

route('POST', '/api/admin/dispatch/route/auto', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : dayText(Date.now());
  const targets = b.driverId ? [driverById(b.driverId)].filter(Boolean) : db.users.filter(u => u.role === 'driver' && u.active !== false);
  if (!targets.length) return fail(res, '没有可排线的司机');
  const routes = [];
  targets.forEach(d => {
    const list = routeCandidates(d.id);
    if (!list.length) return;
    const groups = new Map();
    list.forEach(o => {
      const a = areaOf(o);
      if (!groups.has(a)) groups.set(a, []);
      groups.get(a).push(o);
    });
    const ordered = Array.from(groups.entries())
      .sort((x, y) => y[1].length - x[1].length || String(x[0]).localeCompare(String(y[0]), 'zh'))
      .flatMap(([, arr]) => arr.slice().sort((p, q) => new Date(p.createdAt) - new Date(q.createdAt)));
    ordered.forEach((o, i) => { o.delivery.seq = i + 1; o.delivery.routeDate = date; });
    routes.push({
      driverId: d.id, driverName: d.name, vehicle: d.vehicle || '', count: ordered.length,
      stops: ordered.map((o, i) => ({ seq: i + 1, orderNo: o.orderNo, area: areaOf(o), customer: (o.address || {}).name || '', status: deliveryStatus(o) }))
    });
  });
  if (!routes.length) return fail(res, '当前没有待配送订单，无需排线');
  save();
  ok(res, { date, routes, saved: routes.reduce((s, r) => s + r.count, 0) });
});

route('POST', '/api/admin/dispatch/route/save', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const ids = Array.isArray(b.orderIds) ? b.orderIds.map(Number) : [];
  if (!ids.length) return fail(res, '请提交站点顺序');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : dayText(Date.now());
  let saved = 0;
  ids.forEach((id, i) => {
    const o = db.orders.find(x => x.id === id);
    if (o && o.delivery && o.delivery.driverId) { o.delivery.seq = i + 1; o.delivery.routeDate = date; saved++; }
  });
  save();
  ok(res, { saved, date });
});

/* ---- 后台：司机管理 ---- */
route('GET', '/api/admin/drivers', (req, res) => {
  if (!adminGuard(req, res)) return;
  const today = dayText(Date.now());
  const list = db.users.filter(u => u.role === 'driver').map(u => {
    const all = db.orders.filter(o => o.delivery && o.delivery.driverId === u.id && o.status !== 'cancelled');
    const pending = all.filter(o => ['assigned', 'delivering', 'exception'].includes(deliveryStatus(o)));
    const signed = all.filter(o => deliveryStatus(o) === 'signed');
    return {
      ...driverBrief(u), pending: pending.length, signed: signed.length,
      todaySigned: signed.filter(o => dayText(o.delivery.signedAt) === today).length,
      todayAmount: round(signed.filter(o => dayText(o.delivery.signedAt) === today).reduce((s, o) => s + o.pay, 0)),
      current: pending.slice(0, 3).map(o => ({ orderNo: o.orderNo, status: deliveryStatus(o) }))
    };
  });
  ok(res, { list });
});

route('POST', '/api/admin/drivers', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const phone = String(b.phone || '').trim();
  const name = String(b.name || '').trim();
  if (!name) return fail(res, '请填写司机姓名');
  if (!/^1\d{10}$/.test(phone)) return fail(res, '手机号格式不正确');
  if (db.users.some(u => u.phone === phone)) return fail(res, '该手机号已被使用');
  const pwd = String(b.password || '123456').trim();
  if (pwd.length < 6) return fail(res, '登录密码至少 6 位');
  const code = String(b.driverCode || '').trim() || ('D' + String(db.users.filter(u => u.role === 'driver').length + 1).padStart(3, '0'));
  const user = {
    id: nextUserId(), phone, name, pwd: hash(pwd), role: 'driver', points: 0,
    driverCode: code, vehicle: String(b.vehicle || '').trim(), active: true, createdAt: new Date().toISOString()
  };
  db.users.push(user);
  save(); ok(res, { driver: driverBrief(user) });
});

route('PUT', '/api/admin/drivers/:id', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const user = driverById(p.id);
  if (!user) return fail(res, '司机不存在', 404);
  const b = await readBody(req);
  if (b.name != null) {
    if (!String(b.name).trim()) return fail(res, '司机姓名不能为空');
    user.name = String(b.name).trim();
  }
  if (b.phone != null) {
    const phone = String(b.phone).trim();
    if (!/^1\d{10}$/.test(phone)) return fail(res, '手机号格式不正确');
    if (db.users.some(u => u.phone === phone && u.id !== user.id)) return fail(res, '该手机号已被使用');
    user.phone = phone;
  }
  if (b.vehicle != null) user.vehicle = String(b.vehicle).trim();
  if (b.driverCode != null) user.driverCode = String(b.driverCode).trim();
  if (b.password) {
    const pwd = String(b.password).trim();
    if (pwd.length < 6) return fail(res, '登录密码至少 6 位');
    user.pwd = hash(pwd);
  }
  save(); ok(res, { driver: driverBrief(user) });
});

route('POST', '/api/admin/drivers/:id/status', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const user = driverById(p.id);
  if (!user) return fail(res, '司机不存在', 404);
  const b = await readBody(req);
  user.active = b.active !== false;
  save(); ok(res, { driver: driverBrief(user) });
});

/* ---- 后台：配送调度 ---- */
route('POST', '/api/admin/orders/:id/assign', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  const b = await readBody(req);
  const driver = driverById(b.driverId);
  if (!driver) return fail(res, '司机不存在');
  if (driver.active === false) return fail(res, '该司机账号已停用');
  if (!driverOnDuty(driver.id, dayText(Date.now()))) return fail(res, `该司机今日排班为休息，先改排班再派单`);
  if (order.status === 'completed') return fail(res, '已完成订单无需派单');
  if (order.status === 'pending') return fail(res, '未付款订单不能派单');
  if (order.status === 'cancelled') return fail(res, '已取消订单不能派单');
  assignOrderToDriver(order, driver);
  /* 线路归属：显式指定优先，否则按收货片区自动匹配（湛江市区固定线路） */
  const line = (b.lineId && (db.lines || []).find(l => l.id === b.lineId)) || matchLine((order.address || {}).region);
  if (line) { order.delivery.lineId = line.id; order.delivery.lineName = line.name; }
  /* 客户要求送达时间（可选）：填了就会在司机路线里算出预计到达并提前预警晚到 */
  if (b.dueAt) {
    const t = new Date(String(b.dueAt));
    if (!Number.isFinite(t.getTime())) return fail(res, '要求送达时间格式不对');
    order.delivery.dueAt = t.toISOString();
    order.timeline.push({ time: new Date().toISOString(), text: `要求 ${clockText(t)} 前送达` });
  } else if (b.dueAt === '' || b.dueAt === null) {
    delete order.delivery.dueAt;
  }
  save(); ok(res, { task: taskView(order, true), line: lineBrief(line) });
});

route('POST', '/api/admin/dispatch/assign', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const driver = driverById(b.driverId);
  if (!driver) return fail(res, '司机不存在');
  if (driver.active === false) return fail(res, '该司机账号已停用');
  if (!driverOnDuty(driver.id, dayText(Date.now()))) return fail(res, '该司机今日排班为休息，先改排班再派单');
  const ids = Array.isArray(b.orderIds) ? b.orderIds.map(Number) : [];
  if (!ids.length) return fail(res, '请选择要派单的订单');
  const batchLine = b.lineId ? (db.lines || []).find(l => l.id === b.lineId) : null;
  const batchDue = b.dueAt ? new Date(String(b.dueAt)) : null;
  if (batchDue && !Number.isFinite(batchDue.getTime())) return fail(res, '要求送达时间格式不对');
  let count = 0;
  const skipped = [];
  ids.forEach(id => {
    const order = db.orders.find(o => o.id === id);
    if (!order) { skipped.push({ id, reason: '订单不存在' }); return; }
    if (order.status === 'cancelled' || order.status === 'completed' || order.status === 'pending') {
      skipped.push({ id, orderNo: order.orderNo, reason: '订单状态不可派单' }); return;
    }
    assignOrderToDriver(order, driver);
    const ln = batchLine || matchLine((order.address || {}).region);
    if (ln) { order.delivery.lineId = ln.id; order.delivery.lineName = ln.name; }
    if (batchDue) order.delivery.dueAt = batchDue.toISOString();
    count++;
  });
  save(); ok(res, { assigned: count, skipped, line: lineBrief(batchLine) });
});

route('GET', '/api/admin/dispatch', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(query.date || '')) ? String(query.date) : dayText(Date.now());
  let list = db.orders.filter(o => o.status !== 'cancelled');
  list = list.filter(o => {
    const st = deliveryStatus(o);
    if (st === 'unassigned') return o.status === 'paid' || o.status === 'shipped';
    if (['assigned', 'delivering', 'exception'].includes(st)) return true;
    return dayText(o.delivery.signedAt) === day;
  });
  if (query.driverId) list = list.filter(o => (o.delivery || {}).driverId === query.driverId);
  const stats = {
    unassigned: list.filter(o => deliveryStatus(o) === 'unassigned').length,
    assigned: list.filter(o => deliveryStatus(o) === 'assigned').length,
    delivering: list.filter(o => deliveryStatus(o) === 'delivering').length,
    signed: list.filter(o => deliveryStatus(o) === 'signed').length,
    exception: list.filter(o => deliveryStatus(o) === 'exception').length,
    signedAmount: round(list.filter(o => deliveryStatus(o) === 'signed').reduce((s, o) => s + o.pay, 0))
  };
  list.sort((a, b) => {
    const rank = { exception: 0, assigned: 1, delivering: 2, unassigned: 3, signed: 4 };
    const d = rank[deliveryStatus(a)] - rank[deliveryStatus(b)];
    if (d) return d;
    const sa = (a.delivery || {}).seq || 999, sb = (b.delivery || {}).seq || 999;
    if (sa !== sb) return sa - sb;
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
  ok(res, {
    date: day, stats,
    drivers: db.users.filter(u => u.role === 'driver').map(driverBrief),
    list: list.map(o => taskView(o, false))
  });
});

route('POST', '/api/admin/orders/:id/dispatch', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  if (!order.delivery || !order.delivery.driverId) return fail(res, '该订单尚未派单');
  const b = await readBody(req);
  const action = String(b.action || '');
  if (action === 'resend') {
    order.delivery.status = 'assigned';
    if (order.delivery.exception) order.delivery.exception.handled = true;
    order.delivery.assignedAt = new Date().toISOString();
    order.timeline.push({ time: new Date().toISOString(), text: '异常已处理，重新安排配送' });
  } else if (action === 'cancel') {
    if (order.status === 'cancelled') return fail(res, '订单已取消');
    for (const it of order.items) {
      const pr = db.products.find(x => x.id === it.productId);
      const spec = pr && pr.specs.find(s => s.name === it.spec);
      if (!pr || !spec) continue;
      if (it.allocs && it.allocs.length) restoreBatches(pr, spec, it.allocs);
      else setSpecStock(spec, Number(spec.stock || 0) + Number(it.qty || 0));
      pr.sales = Math.max(0, Number(pr.sales || 0) - Number(it.qty || 0));
      recalcProductStock(pr);
    }
    order.status = 'cancelled';
    order.delivery.status = 'exception';
    if (order.delivery.exception) order.delivery.exception.handled = true;
    order.timeline.push({ time: new Date().toISOString(), text: '配送异常，后台取消订单并归还库存' });
    refundFundForOrder(order);
  } else {
    return fail(res, '不支持的处理方式');
  }
  save(); ok(res, { task: taskView(order, true) });
});

/* ---- 司机端 ---- */
route('GET', '/api/driver/profile', (req, res) => {
  const d = driverGuard(req, res); if (!d) return;
  const all = db.orders.filter(o => o.delivery && o.delivery.driverId === d.id && o.status !== 'cancelled');
  const signed = all.filter(o => deliveryStatus(o) === 'signed');
  const today = dayText(Date.now());
  ok(res, {
    profile: driverBrief(d),
    schedule: (() => {
      const t = dayText(Date.now());
      const tm = dayText(Date.now() + DAY_MS);
      const f = x => x ? { shift: x.shift, text: SHIFT_TEXT[x.shift], note: x.note || '' } : null;
      return { today: f(scheduleOf(d.id, t)), tomorrow: f(scheduleOf(d.id, tm)) };
    })(),
    storage: STORAGE_MODE,
    stats: {
      todaySigned: signed.filter(o => dayText(o.delivery.signedAt) === today).length,
      todayAmount: round(signed.filter(o => dayText(o.delivery.signedAt) === today).reduce((s, o) => s + o.pay, 0)),
      totalSigned: signed.length,
      pending: all.filter(o => ['assigned', 'delivering', 'exception'].includes(deliveryStatus(o))).length
    }
  });
});

route('GET', '/api/driver/tasks', (req, res, p, query) => {
  const d = driverGuard(req, res); if (!d) return;
  const tab = String(query.status || 'todo');
  const all = db.orders.filter(o => o.delivery && o.delivery.driverId === d.id && o.status !== 'cancelled');
  let list = all;
  if (tab === 'todo') list = all.filter(o => ['assigned', 'exception'].includes(deliveryStatus(o)));
  else if (tab === 'doing') list = all.filter(o => deliveryStatus(o) === 'delivering');
  else if (tab === 'done') list = all.filter(o => deliveryStatus(o) === 'signed');
  list = list.slice().sort((a, b) => {
    if (tab === 'done') return new Date(b.delivery.signedAt || 0) - new Date(a.delivery.signedAt || 0);
    const sa = a.delivery.seq || 999, sb = b.delivery.seq || 999;
    if (sa !== sb) return sa - sb;
    return new Date(a.delivery.assignedAt || a.createdAt) - new Date(b.delivery.assignedAt || b.createdAt);
  });
  ok(res, {
    tab,
    summary: {
      todo: all.filter(o => ['assigned', 'exception'].includes(deliveryStatus(o))).length,
      doing: all.filter(o => deliveryStatus(o) === 'delivering').length,
      done: all.filter(o => deliveryStatus(o) === 'signed').length,
      exception: all.filter(o => deliveryStatus(o) === 'exception').length
    },
    list: list.map(o => taskView(o, false))
  });
});

route('GET', '/api/driver/tasks/:id', (req, res, p) => {
  const d = driverGuard(req, res); if (!d) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  if (!order.delivery || order.delivery.driverId !== d.id) return fail(res, '该订单未派给你', 404);
  ok(res, { task: taskView(order, true) });
});

route('POST', '/api/driver/tasks/:id/load', (req, res, p) => {
  const d = driverGuard(req, res); if (!d) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  if (!order.delivery || order.delivery.driverId !== d.id) return fail(res, '该订单未派给你', 404);
  if (order.status === 'cancelled') return fail(res, '订单已取消');
  const st = deliveryStatus(order);
  if (st === 'signed') return fail(res, '订单已签收');
  order.delivery.status = 'delivering';
  order.delivery.loadedAt = order.delivery.loadedAt || new Date().toISOString();
  if (order.status === 'paid') {
    order.status = 'shipped';
    order.express = order.express || { company: '自营配送', no: 'ZY' + order.id };
  }
  order.timeline.push({ time: new Date().toISOString(), text: '司机已装车出发' });
  save(); ok(res, { task: taskView(order, true) });
});

route('POST', '/api/driver/tasks/:id/sign', async (req, res, p) => {
  const d = driverGuard(req, res); if (!d) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  if (!order.delivery || order.delivery.driverId !== d.id) return fail(res, '该订单未派给你', 404);
  if (order.status === 'cancelled') return fail(res, '订单已取消，无法签收');
  if (deliveryStatus(order) === 'signed') return fail(res, '该订单已签收');
  const b = await readBody(req);
  const signName = String(b.signName || '').trim();
  if (!signName) return fail(res, '请填写签收人姓名');
  if (signName.length > 20) return fail(res, '签收人姓名过长');
  const note = String(b.signNote || '').trim();
  if (note.length > 200) return fail(res, '签收备注不能超过 200 字');
  const now = new Date().toISOString();
  order.delivery.status = 'signed';
  order.delivery.signedAt = now;
  order.delivery.signName = signName;
  order.delivery.signNote = note;
  order.delivery.photos = saveDriverPhotos(b.photos);
  if (order.delivery.exception) order.delivery.exception.handled = true;
  order.status = 'completed';
  order.deliveredAt = now;
  order.timeline.push({ time: now, text: `司机送达，${signName} 签收` });
  /* 签收即打卡：带上定位时顺手把收货点坐标记准，下次排线直接用 */
  const sLat = Number(b.lat), sLng = Number(b.lng);
  if (Number.isFinite(sLat) && Number.isFinite(sLng) && Math.abs(sLat) <= 90 && Math.abs(sLng) <= 180) {
    order.geo = { lat: Number(sLat.toFixed(6)), lng: Number(sLng.toFixed(6)), src: 'gps', label: '', at: now, by: d.name || '' };
  }
  save(); ok(res, { task: taskView(order, true) });
});

route('POST', '/api/driver/tasks/:id/exception', async (req, res, p) => {
  const d = driverGuard(req, res); if (!d) return;
  const order = db.orders.find(o => o.id === Number(p.id));
  if (!order) return fail(res, '订单不存在', 404);
  if (!order.delivery || order.delivery.driverId !== d.id) return fail(res, '该订单未派给你', 404);
  if (order.status === 'cancelled') return fail(res, '订单已取消');
  if (deliveryStatus(order) === 'signed') return fail(res, '已签收订单不能上报异常');
  const b = await readBody(req);
  const type = String(b.type || '');
  if (!EXCEPTION_TEXT[type]) return fail(res, '请选择异常类型');
  const note = String(b.note || '').trim();
  if (!note) return fail(res, '请填写异常说明');
  if (note.length > 200) return fail(res, '异常说明不能超过 200 字');
  const now = new Date().toISOString();
  order.delivery.status = 'exception';
  order.delivery.exception = {
    type, typeText: EXCEPTION_TEXT[type], note, photos: saveDriverPhotos(b.photos),
    at: now, driverId: d.id, driverName: d.name, handled: false
  };
  order.timeline.push({ time: now, text: `配送异常：${EXCEPTION_TEXT[type]}` });
  save(); ok(res, { task: taskView(order, true) });
});

route('POST', '/api/driver/upload', async (req, res) => {
  const d = driverGuard(req, res); if (!d) return;
  const b = await readBody(req, 9e6);
  const m = /^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
  if (!m) return fail(res, '只支持 JPG / PNG / WebP 图片');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) return fail(res, '图片内容为空');
  if (buf.length > 5 * 1024 * 1024) return fail(res, '图片不能超过 5MB');
  const saved = saveImageBuffer(buf, UPLOAD_EXT[m[1]], 'd');
  if (STORAGE_MODE === 'base64') save();
  ok(res, { url: saved.url, size: saved.size, mode: saved.mode });
});

route('GET', '/api/admin/inventory', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  /* 偏低阈值以「店铺设置 → 库存分档」为准，避免各处硬编码 100 造成预警虚高 */
  const lowLine = Number((db.settings.stock || {}).low || 10);
  /* 批次明细只给弹窗用的单条接口，列表只带批次数量，否则 1556 个品种要把批次全序列化一遍 */
  const list = db.products.map(p => {
    const specs = p.specs.map(s => ({
      name: s.name, price: s.price, stock: s.stock,
      expiredQty: specExpiredQty(s), expiringQty: specExpiringQty(s),
      batchCount: (s.batches || []).length
    }));
    return {
      id: p.id, name: p.name, img: p.img, stock: p.stock, sales: p.sales, status: p.status,
      warn: p.stock < lowLine,
      expiredQty: specs.reduce((s, x) => s + x.expiredQty, 0),
      expiringQty: specs.reduce((s, x) => s + x.expiringQty, 0),
      specs
    };
  }).sort((a, b) => a.stock - b.stock);
  const summary = {
    products: list.length,
    low: list.filter(x => x.warn).length,
    expiredQty: list.reduce((s, x) => s + x.expiredQty, 0),
    expiringQty: list.reduce((s, x) => s + x.expiringQty, 0),
    expiringBatches: db.products.reduce((t, p) => t + p.specs.reduce((n, s) =>
      n + (s.batches || []).filter(b => b.qty > 0 && ['warn', 'danger'].includes(batchStatus(b))).length, 0), 0)
  };
  /* 1556 个品种的行本身仍有 400KB，默认按页给，搜索与「只看预警」走服务端，all=1 才给全量 */
  const kw = String(query.q || '').trim();
  let rows = list;
  if (kw) rows = rows.filter(x => String(x.name).includes(kw) || x.specs.some(s => String(s.name).includes(kw)));
  if (query.low === '1') rows = rows.filter(x => x.warn);
  const total = rows.length;
  let pageSize = total, pageNo = 1, pageRows = rows;
  if (!query.all) {
    pageSize = Math.min(500, Math.max(20, Math.round(Number(query.pageSize) || 100)));
    pageNo = Math.max(1, Math.round(Number(query.page) || 1));
    pageRows = rows.slice((pageNo - 1) * pageSize, pageNo * pageSize);
  }
  ok(res, { list: pageRows, total, page: pageNo, pageSize, summary });
});

route('GET', '/api/admin/inventory/:id', (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const prod = db.products.find(x => x.id === p.id);
  if (!prod) return fail(res, '商品不存在', 404);
  const specs = prod.specs.map((s, si) => ({
    name: s.name, price: s.price, stock: s.stock,
    expiredQty: specExpiredQty(s), expiringQty: specExpiringQty(s),
    batches: (s.batches || []).slice()
      .sort((a, b) => String(a.expireDate).localeCompare(String(b.expireDate)))
      .map(b => batchRow(prod, s, si, b))
  }));
  ok(res, {
    product: {
      id: prod.id, name: prod.name, img: prod.img, stock: prod.stock, sales: prod.sales, status: prod.status,
      expiredQty: specs.reduce((s, x) => s + x.expiredQty, 0),
      expiringQty: specs.reduce((s, x) => s + x.expiringQty, 0),
      specs
    }
  });
});

/** 把某规格的可售库存调整到指定数量，差额记到最晚到期批次（不足则从最早到期批次扣） */
function setSpecStock(spec, target) {
  const sellable = (spec.batches || []).filter(b => b.qty > 0 && batchStatus(b) !== 'expired');
  const cur = sellable.reduce((s, b) => s + b.qty, 0);
  let diff = Math.round(Number(target) || 0) - cur;
  if (diff === 0) { recalcSpecStock(spec); return; }
  if (diff > 0) {
    const dest = sellable.slice().sort((a, b) => String(b.expireDate).localeCompare(String(a.expireDate)))[0];
    if (dest) dest.qty += diff;
    else {
      spec.batches = spec.batches || [];
      spec.batches.push({
        id: batchId(), batchNo: 'QC' + dayText(Date.now()).replace(/-/g, '').slice(2),
        prodDate: dayText(Date.now() - 180 * DAY_MS), expireDate: dayText(Date.now() + 540 * DAY_MS),
        qty: diff, createdAt: new Date().toISOString(), source: 'adjust'
      });
    }
  } else {
    let need = -diff;
    for (const b of sellable.slice().sort((a, b) => String(a.expireDate).localeCompare(String(b.expireDate)))) {
      if (need <= 0) break;
      const take = Math.min(b.qty, need);
      b.qty -= take; need -= take;
    }
  }
  recalcSpecStock(spec);
}

route('POST', '/api/admin/inventory/:id', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const product = db.products.find(x => x.id === p.id);
  if (!product) return fail(res, '商品不存在', 404);
  const b = await readBody(req);
  if (Array.isArray(b.specs) && b.specs.length) {
    b.specs.forEach(s => {
      const spec = product.specs.find(x => x.name === s.name);
      if (spec) setSpecStock(spec, Math.max(0, Math.round(Number(s.stock) || 0)));
    });
  }
  if (b.stock !== undefined && b.stock !== null && b.stock !== '') {
    const target = Math.max(0, Math.round(Number(b.stock) || 0));
    const cur = product.stock || 0;
    if (!Array.isArray(b.specs) || !b.specs.length) {
      // 只给总库存：按现有占比分摊到各规格，最后一个规格吃掉余数
      const specs = product.specs;
      let assigned = 0;
      specs.forEach((sp, i) => {
        let val = i === specs.length - 1
          ? target - assigned
          : (cur > 0 ? Math.round(target * (sp.stock / cur)) : Math.round(target / specs.length));
        val = Math.max(0, val);
        setSpecStock(sp, val);
        assigned += sp.stock;
      });
    }
  }
  recalcProductStock(product);
  save(); ok(res, { product, stock: product.stock });
});

/* ---- 效期台账 ---- */
function findBatchById(id) {
  for (const product of db.products) {
    for (let si = 0; si < product.specs.length; si++) {
      const spec = product.specs[si];
      const batch = (spec.batches || []).find(x => x.id === id);
      if (batch) return { product, spec, specIndex: si, batch };
    }
  }
  return null;
}

route('GET', '/api/admin/batches', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  const all = [];
  db.products.forEach(product => product.specs.forEach((spec, si) => {
    (spec.batches || []).forEach(b => { if (b.qty > 0) all.push(batchRow(product, spec, si, b)); });
  }));
  const summary = {
    total: all.length,
    expired: all.filter(x => x.status === 'expired').length,
    danger: all.filter(x => x.status === 'danger').length,
    warn: all.filter(x => x.status === 'warn').length,
    expiringQty: all.filter(x => ['warn', 'danger'].includes(x.status)).reduce((s, x) => s + x.qty, 0),
    expiredQty: all.filter(x => x.status === 'expired').reduce((s, x) => s + x.qty, 0)
  };
  let list = all;
  if (query.status === 'expiring') list = all.filter(x => ['warn', 'danger'].includes(x.status));
  else if (query.status === 'expired') list = all.filter(x => x.status === 'expired');
  else if (query.status === 'attention') list = all.filter(x => ['warn', 'danger', 'expired'].includes(x.status));
  list.sort((a, b) => String(a.expireDate).localeCompare(String(b.expireDate)));
  ok(res, { list, summary });
});

route('POST', '/api/admin/batches', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const product = db.products.find(x => x.id === b.productId);
  if (!product) return fail(res, '商品不存在', 404);
  const spec = product.specs[Number(b.specIndex)];
  if (!spec) return fail(res, '商品规格不存在', 404);
  const batchNo = String(b.batchNo || '').trim();
  if (!batchNo) return fail(res, '请填写批号', 400);
  if (batchNo.length > 40) return fail(res, '批号过长', 400);
  if ((spec.batches || []).some(x => x.batchNo === batchNo && x.qty > 0)) return fail(res, '该规格下批号已存在', 400);
  const prodDate = String(b.prodDate || '').trim();
  const expireDate = String(b.expireDate || '').trim();
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRe.test(expireDate)) return fail(res, '有效期格式应为 YYYY-MM-DD', 400);
  if (prodDate && !dateRe.test(prodDate)) return fail(res, '生产日期格式应为 YYYY-MM-DD', 400);
  const qty = parsePositiveQty(b.qty);
  if (qty === null) return fail(res, '入库数量必须为大于 0 的整数', 400);
  if (prodDate && new Date(prodDate) > new Date(expireDate)) return fail(res, '生产日期不能晚于有效期', 400);
  const batch = {
    id: batchId(), batchNo, prodDate, expireDate, qty,
    createdAt: new Date().toISOString(), source: 'manual'
  };
  spec.batches = spec.batches || [];
  spec.batches.push(batch);
  recalcSpecStock(spec); recalcProductStock(product);
  save(); ok(res, { batch: batchRow(product, spec, Number(b.specIndex), batch), stock: spec.stock });
});

route('PUT', '/api/admin/batches/:id', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const found = findBatchById(p.id);
  if (!found) return fail(res, '批次不存在', 404);
  const b = await readBody(req);
  const { product, spec, specIndex, batch } = found;
  if (b.batchNo !== undefined) {
    const no = String(b.batchNo).trim();
    if (!no) return fail(res, '批号不能为空', 400);
    if ((spec.batches || []).some(x => x.id !== batch.id && x.batchNo === no && x.qty > 0)) return fail(res, '该规格下批号已存在', 400);
    batch.batchNo = no;
  }
  if (b.expireDate !== undefined) {
    const v = String(b.expireDate).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return fail(res, '有效期格式应为 YYYY-MM-DD', 400);
    batch.expireDate = v;
  }
  if (b.prodDate !== undefined) {
    const v = String(b.prodDate).trim();
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return fail(res, '生产日期格式应为 YYYY-MM-DD', 400);
    batch.prodDate = v;
  }
  if (b.qty !== undefined) {
    const q = Math.round(Number(b.qty));
    if (!Number.isFinite(q) || q < 0) return fail(res, '数量不能为负数', 400);
    batch.qty = q;
  }
  recalcSpecStock(spec); recalcProductStock(product);
  save(); ok(res, { batch: batchRow(product, spec, specIndex, batch) });
});

route('POST', '/api/admin/batches/:id/scrap', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const found = findBatchById(p.id);
  if (!found) return fail(res, '批次不存在', 404);
  const b = await readBody(req);
  const { product, spec, specIndex, batch } = found;
  const qty = Math.min(batch.qty, Math.max(0, Math.round(Number(b.qty == null ? batch.qty : b.qty))));
  if (qty <= 0) return fail(res, '报损数量必须大于 0', 400);
  batch.qty -= qty;
  db.losses.unshift({
    id: 'l' + Date.now().toString(36), batchId: batch.id, batchNo: batch.batchNo,
    productId: product.id, productName: product.name, spec: spec.name,
    expireDate: batch.expireDate, qty, reason: String(b.reason || '效期报损'), createdAt: new Date().toISOString()
  });
  recalcSpecStock(spec); recalcProductStock(product);
  save(); ok(res, { batch: batchRow(product, spec, specIndex, batch), stock: spec.stock });
});

route('GET', '/api/admin/losses', (req, res) => {
  if (!adminGuard(req, res)) return;
  ok(res, { list: db.losses.slice(0, 100) });
});

route('GET', '/api/admin/coupons', (req, res) => {
  if (!adminGuard(req, res)) return;
  ok(res, { list: db.coupons });
});

route('POST', '/api/admin/coupons', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const c = {
    id: 'cp' + Date.now().toString(36), name: b.name, amount: Number(b.amount || 0), min: Number(b.min || 0),
    total: Number(b.total || 100), used: 0, start: new Date().toISOString(), end: b.end || new Date(Date.now() + 30 * 864e5).toISOString()
  };
  db.coupons.push(c); save(); ok(res, { coupon: c });
});

route('DELETE', '/api/admin/coupons/:id', (req, res, p) => {
  if (!adminGuard(req, res)) return;
  db.coupons = db.coupons.filter(c => c.id !== p.id); save(); ok(res, {});
});

/* ---------------- 营销中心：促销规则 / 组合套餐 / 货款金 ---------------- */
function bundleView(bd) {
  const items = (bd.items || []).map(line => {
    const p = db.products.find(x => x.id === line.productId);
    if (!p) return null;
    const spec = p.specs.find(s => s.name === line.spec) || p.specs[0];
    if (!spec) return null;
    return {
      productId: p.id, name: p.name, img: p.img, spec: spec.name, qty: line.qty,
      price: spec.price, stock: spec.stock || 0
    };
  }).filter(Boolean);
  const origin = round(items.reduce((s, i) => s + i.price * i.qty, 0));
  const stock = items.length ? Math.min(...items.map(i => Math.floor((i.stock || 0) / i.qty))) : 0;
  const price = round(Number(bd.price || origin));
  return {
    id: bd.id, name: bd.name, desc: bd.desc || '', price, origin,
    save: round(origin - price), rate: origin > 0 ? round((1 - price / origin) * 100) : 0,
    stock, status: bd.status || 'on', items
  };
}

route('GET', '/api/admin/promotions', (req, res) => {
  if (!adminGuard(req, res)) return;
  ok(res, {
    promotions: db.promotions,
    tiers: (db.settings && db.settings.tiers) || [],
    bundles: (db.bundles || []).map(bundleView),
    funds: db.users.filter(u => u.role === 'user').map(u => ({ id: u.id, name: u.name, company: u.company || '', fund: fundOf(u), tier: u.tier || 'C' }))
  });
});

route('PUT', '/api/admin/promotions', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  if (b.promotions && typeof b.promotions === 'object') {
    for (const k of Object.keys(PROMO_DEFAULTS)) {
      if (b.promotions[k] === undefined) continue;
      if (b.promotions[k] && typeof b.promotions[k] === 'object') db.promotions[k] = b.promotions[k];
    }
  }
  if (Array.isArray(b.tiers)) {
    const levels = ['A', 'B', 'C'];
    db.settings.tiers = b.tiers
      .filter(t => levels.includes(t.level))
      .map(t => ({
        level: t.level, name: String(t.name || '').slice(0, 20),
        minAmount: Math.max(0, Math.round(Number(t.minAmount == null ? 0 : t.minAmount))),
        discount: Math.min(1, Math.max(0.5, Number(t.discount == null ? 1 : t.discount)))
      }));
    if (!db.settings.tiers.length) db.settings.tiers = JSON.parse(JSON.stringify(PROMO_TIERS));
  }
  promoDirty = true;
  save(); ok(res, { promotions: db.promotions, tiers: db.settings.tiers });
});

route('GET', '/api/admin/bundles', (req, res) => {
  if (!adminGuard(req, res)) return;
  ok(res, { list: (db.bundles || []).map(bundleView) });
});

route('POST', '/api/admin/bundles', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const items = (b.items || []).map(i => ({ productId: i.productId, spec: i.spec || '', qty: Math.max(1, Math.round(Number(i.qty || 1))) })).filter(i => i.productId);
  if (!items.length) return fail(res, '套餐至少要包含一件商品', 400);
  const bd = {
    id: 'bd' + Date.now().toString(36), name: String(b.name || '未命名套餐').slice(0, 30),
    desc: String(b.desc || '').slice(0, 60), price: Math.max(0, Number(b.price || 0)),
    status: b.status === 'off' ? 'off' : 'on', items, createdAt: new Date().toISOString()
  };
  db.bundles = db.bundles || []; db.bundles.push(bd); save(); ok(res, { bundle: bundleView(bd) });
});

route('PUT', '/api/admin/bundles/:id', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const bd = (db.bundles || []).find(x => x.id === p.id);
  if (!bd) return fail(res, '套餐不存在', 404);
  const b = await readBody(req);
  if (b.name !== undefined) bd.name = String(b.name).slice(0, 30);
  if (b.desc !== undefined) bd.desc = String(b.desc).slice(0, 60);
  if (b.price !== undefined) bd.price = Math.max(0, Number(b.price || 0));
  if (b.status !== undefined) bd.status = b.status === 'off' ? 'off' : 'on';
  if (Array.isArray(b.items)) bd.items = b.items.map(i => ({ productId: i.productId, spec: i.spec || '', qty: Math.max(1, Math.round(Number(i.qty || 1))) })).filter(i => i.productId);
  save(); ok(res, { bundle: bundleView(bd) });
});

route('DELETE', '/api/admin/bundles/:id', (req, res, p) => {
  if (!adminGuard(req, res)) return;
  db.bundles = (db.bundles || []).filter(x => x.id !== p.id); save(); ok(res, {});
});

route('GET', '/api/admin/funds', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  let list = db.fundLogs || [];
  if (query.userId) list = list.filter(l => l.userId === query.userId);
  const users = db.users.filter(u => u.role === 'user').map(u => ({ id: u.id, name: u.name, company: u.company || '', fund: fundOf(u) }));
  ok(res, { list: list.slice(0, 200), users, total: round(users.reduce((s, u) => s + u.fund, 0)) });
});

route('POST', '/api/admin/funds/adjust', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const amount = round(Number(b.amount || 0));
  if (!amount || Math.abs(amount) > 100000) return fail(res, '调整金额应在 ±100000 元之间', 400);
  const u = db.users.find(x => x.id === b.userId && x.role === 'user');
  if (!u) return fail(res, '客户不存在', 404);
  if (amount < 0 && fundOf(u) + amount < 0) return fail(res, '扣减超过客户货款金余额', 400);
  const log = addFund(u.id, amount, 'adjust', b.note || '后台手工调整', null);
  audit(req, 'funds.adjust', `客户「${u.company || u.name}」货款金${amount > 0 ? '增加' : '扣减'} ${Math.abs(amount)} 元（${b.note || '手工调整'}）`);
  save(); ok(res, { fund: fundOf(u), log });
});

route('GET', '/api/admin/users', (req, res) => {
  if (!adminGuard(req, res)) return;
  const list = db.users.map(u => {
    const orders = db.orders.filter(o => o.userId === u.id && o.status !== 'cancelled');
    const sales = salesById(u.salesId);
    const last = orders.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
    return { id: u.id, phone: u.phone, name: u.name, role: u.role, points: u.points, tier: u.tier || 'C', bizType: u.bizType === 'commercial' ? 'commercial' : 'terminal', fund: fundOf(u), orderCount: orders.length, amount: round(orders.reduce((s, o) => s + o.pay, 0)), createdAt: u.createdAt, company: u.company || '', licenseNo: u.licenseNo || '', licenseExpiry: u.licenseExpiry || '', region: u.region || '', detail: u.detail || '',
      lat: u.lat == null ? null : Number(u.lat), lng: u.lng == null ? null : Number(u.lng), geoSrc: u.geoSrc || '',
      salesId: u.salesId || '', salesName: sales ? sales.name : '', lastOrderAt: last ? last.createdAt : null, ...creditInfo(u) };
  });
  ok(res, { list });
});

route('GET', '/api/admin/users/export', (req, res) => {
  if (!adminGuard(req, res)) return;
  const rows = [['客户ID', '单位名称', '联系人', '手机号', '等级', '业务员', '订单数', '累计消费', '货款金', '积分', '账期额度', '已占用', '注册时间', '最近下单']];
  db.users.filter(u => u.role === 'user').forEach(u => {
    const orders = db.orders.filter(o => o.userId === u.id && o.status !== 'cancelled');
    const last = orders.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
    const cr = creditInfo(u);
    rows.push([
      u.id, u.company || '', u.name || '', u.phone || '', u.tier || 'C', (salesById(u.salesId) || {}).name || '',
      orders.length, round(orders.reduce((s, o) => s + o.pay, 0)), fundOf(u), u.points || 0,
      cr.creditLimit || 0, cr.creditUsed || 0,
      new Date(u.createdAt).toLocaleDateString('zh-CN'), last ? new Date(last.createdAt).toLocaleDateString('zh-CN') : ''
    ]);
  });
  sendCsv(res, `客户名单_${TZ.today()}.csv`, csvText(rows));
});

route('PUT', '/api/admin/customers/:id/credit', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const customer = db.users.find(u => u.id === p.id && u.role === 'user');
  if (!customer) return fail(res, '客户不存在', 404);
  const b = await readBody(req);
  const limit = round(Number(b.creditLimit == null ? (customer.creditLimit || 0) : b.creditLimit));
  const days = Math.round(Number(b.creditDays == null ? (customer.creditDays == null ? 30 : customer.creditDays) : b.creditDays));
  if (!Number.isFinite(limit) || limit < 0 || limit > 1000000) return fail(res, '月结额度应在 0–1000000 元之间', 400);
  if (!Number.isFinite(days) || days < 0 || days > 180) return fail(res, '账期应在 0–180 天之间', 400);
  customer.monthlyEnabled = b.monthlyEnabled === true;
  customer.creditLimit = limit;
  customer.creditDays = days;
  save();
  ok(res, { customer: { id: customer.id, name: customer.name, phone: customer.phone, ...creditInfo(customer) } });
});

route('PUT', '/api/admin/customers/:id/tier', async (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const customer = db.users.find(u => u.id === p.id && u.role === 'user');
  if (!customer) return fail(res, '客户不存在', 404);
  const b = await readBody(req);
  const level = ['A', 'B', 'C'].includes(b.level) ? b.level : 'C';
  customer.tier = level;
  audit(req, 'customer.tier', `客户「${customer.company || customer.name}」等级调整为 ${level}`, me);
  save();
  ok(res, { customer: { id: customer.id, name: customer.name, tier: level, tierName: tierOf(customer).name, discount: tierOf(customer).discount } });
});

/* ---- 操作日志 ---- */
route('GET', '/api/admin/logs', (req, res, p, query) => {
  if (!adminGuard(req, res)) return;
  let list = db.auditLogs.slice();
  if (query.action) list = list.filter(x => String(x.action).startsWith(query.action));
  if (query.keyword) {
    const k = String(query.keyword);
    list = list.filter(x => String(x.detail).includes(k) || String(x.userName).includes(k));
  }
  if (query.from) list = list.filter(x => TZ.ymd(x.time) >= query.from);
  if (query.to) list = list.filter(x => TZ.ymd(x.time) <= query.to);
  const total = list.length;
  const limit = Math.min(500, Math.max(1, Number(query.limit || 100)));
  const page = Math.max(1, Number(query.page || 1));
  const start = (page - 1) * limit;
  ok(res, {
    list: list.slice(start, start + limit), total, page, limit,
    pages: Math.max(1, Math.ceil(total / limit)),
    actions: [...new Set(db.auditLogs.map(x => x.action))]
  });
});

/* ---- 子账号与菜单权限 ---- */
function accountView(u) {
  return { id: u.id, phone: u.phone, name: u.name, role: u.role, active: u.active !== false, perms: Array.isArray(u.perms) ? u.perms : null, createdAt: u.createdAt, primary: u.perms === null || u.perms === undefined };
}
route('GET', '/api/admin/accounts', (req, res) => {
  if (!adminGuard(req, res)) return;
  ok(res, { list: db.users.filter(u => u.role === 'admin').map(accountView), menus: MENU_KEYS });
});

route('POST', '/api/admin/accounts', async (req, res) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const b = await readBody(req);
  const phone = String(b.phone || '').trim();
  const name = String(b.name || '').trim();
  const password = String(b.password || '');
  if (!/^1\d{10}$/.test(phone)) return fail(res, '手机号格式不正确');
  if (db.users.some(u => u.phone === phone)) return fail(res, '该手机号已存在');
  if (!name || name.length > 20) return fail(res, '请填写账号名称（20 字以内）');
  if (password.length < 6) return fail(res, '密码至少 6 位');
  const perms = Array.isArray(b.perms) ? b.perms.filter(k => MENU_KEYS.includes(k)) : null;
  if (perms && !perms.length) return fail(res, '请至少勾选一个模块');
  const user = { id: 'u' + (db.users.length + 1) + Date.now().toString(36), phone, name, pwd: hash(password), role: 'admin', points: 0, createdAt: new Date().toISOString(), active: true, perms };
  db.users.push(user);
  audit(req, 'account.create', `新增子账号「${name}」${perms ? '，权限：' + perms.join('/') : '（全部权限）'}`, me);
  save();
  ok(res, { account: accountView(user) });
});

route('PUT', '/api/admin/accounts/:id', async (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const account = db.users.find(u => u.id === p.id && u.role === 'admin');
  if (!account) return fail(res, '账号不存在', 404);
  const b = await readBody(req);
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name || name.length > 20) return fail(res, '请填写账号名称（20 字以内）');
    account.name = name;
  }
  if (b.perms !== undefined) {
    if (account.perms === null || account.perms === undefined) {
      if (account.id === 'u1') return fail(res, '超级管理员权限不可限制');
    }
    const perms = b.perms === null ? null : (Array.isArray(b.perms) ? b.perms.filter(k => MENU_KEYS.includes(k)) : null);
    if (perms && !perms.length) return fail(res, '请至少勾选一个模块');
    account.perms = perms;
  }
  if (b.active !== undefined) {
    if (account.id === me.id && b.active === false) return fail(res, '不能停用当前登录账号');
    if (account.id === 'u1' && b.active === false) return fail(res, '超级管理员不可停用');
    account.active = b.active !== false;
  }
  if (b.password) {
    if (String(b.password).length < 6) return fail(res, '密码至少 6 位');
    account.pwd = hash(String(b.password));
  }
  audit(req, 'account.update', `修改子账号「${account.name}」${b.password ? '，并重置密码' : ''}${b.perms !== undefined ? '，权限更新' : ''}${b.active !== undefined ? (b.active ? '，启用' : '，停用') : ''}`, me);
  save();
  ok(res, { account: accountView(account) });
});

route('DELETE', '/api/admin/accounts/:id', (req, res, p) => {
  const me = adminGuard(req, res);
  if (!me) return;
  const idx = db.users.findIndex(u => u.id === p.id && u.role === 'admin');
  if (idx < 0) return fail(res, '账号不存在', 404);
  const target = db.users[idx];
  if (target.id === me.id) return fail(res, '不能删除当前登录账号');
  if (target.id === 'u1') return fail(res, '超级管理员不可删除');
  db.users.splice(idx, 1);
  audit(req, 'account.delete', `删除子账号「${target.name}」`, me);
  save(); ok(res, {});
});

route('GET', '/api/admin/settings', (req, res) => {
  if (!adminGuard(req, res)) return;
  ok(res, { settings: db.settings, banners: db.banners, categories: db.categories });
});

route('PUT', '/api/admin/settings', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const patch = b.settings || {};
  /* 主体信息：空字符串视为“清空”，但公司名称不允许清空，否则单据抬头会开天窗 */
  if ('companyName' in patch) {
    const v = String(patch.companyName || '').trim();
    if (!v) return fail(res, '公司名称不能为空');
    if (v.length > 40) return fail(res, '公司名称不超过 40 字');
    patch.companyName = v;
  }
  if ('companyLicense' in patch) {
    const v = String(patch.companyLicense || '').trim();
    if (v.length > 40) return fail(res, '许可证号不超过 40 字');
    patch.companyLicense = v;
  }
  /* 企业信息（前台「资质证照」页展示）：只接受白名单字段，逐条限长，避免脏数据进库
     空字符串表示“不改这一项”，防止后台表单没渲染的字段被清掉 */
  if ('companyInfo' in patch) {
    const src = patch.companyInfo || {};
    const LIMIT = { creditCode: 30, legalPerson: 20, address: 80, warehouse: 120, business: 300, qualityPerson: 30, tel: 20, fax: 20, zip: 10 };
    const out = Object.assign({}, db.settings.companyInfo || {});
    for (const k of Object.keys(LIMIT)) {
      const v = String(src[k] == null ? '' : src[k]).trim().slice(0, LIMIT[k]);
      if (v) out[k] = v;
      else if (src[k] === '' && k in src) out[k] = '';
    }
    if (out.creditCode && !/^[0-9A-Z]{15,20}$/.test(out.creditCode)) return fail(res, '统一社会信用代码格式不正确');
    patch.companyInfo = out;
  }
  /* 仓库起点：司机路线图的默认原点，坐标必须合法，否则排线会算歪 */
  if ('depot' in patch) {
    const d = patch.depot || {};
    const lat = Number(d.lat), lng = Number(d.lng);
    if (!(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) {
      return fail(res, '仓库坐标无效');
    }
    const name = String(d.name || '').trim();
    if (!name) return fail(res, '仓库名称不能为空');
    if (name.length > 30) return fail(res, '仓库名称不超过 30 字');
    patch.depot = {
      name,
      address: String(d.address || '').trim().slice(0, 80),
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6))
    };
  }
  /* 线下收款：转账/货到付款的开关与收款信息，图片同样只允许站内或 http(s)
     先校验再合并，避免非法入参把已有配置改坏 */
  if ('offlinePay' in patch) {
    const o = Object.assign({}, db.settings.offlinePay || {}, patch.offlinePay || {});
    const qrImg = String(o.qrImg || '').trim();
    if (qrImg && !/^(?:\/images\/|data:image\/|https?:\/\/)/.test(qrImg)) return fail(res, '收款码图片地址无效');
    patch.offlinePay = {
      enabled: o.enabled !== false,
      transfer: o.transfer !== false,
      cod: o.cod !== false,
      accountName: String(o.accountName || '').trim().slice(0, 40),
      bank: String(o.bank || '').trim().slice(0, 40),
      account: String(o.account || '').trim().slice(0, 40),
      qrImg,
      note: String(o.note || '').trim().slice(0, 120)
    };
  }
  /* 库存分档阈值：前台“现货充足/库存/仅剩/缺货”色块与后台偏低预警共用一套口径 */
  if ('stock' in patch) {
    const s = Object.assign({}, db.settings.stock || {}, patch.stock || {});
    const ample = Math.round(Number(s.ample)), low = Math.round(Number(s.low));
    if (!(Number.isFinite(ample) && ample >= 1 && ample <= 100000)) return fail(res, '充足阈值需在 1–100000 之间');
    if (!(Number.isFinite(low) && low >= 0 && low <= 100000)) return fail(res, '偏低阈值需在 0–100000 之间');
    if (low >= ample) return fail(res, '偏低阈值需小于充足阈值');
    patch.stock = { ample, low };
  }
  /* 整件让利与起订件数：折扣最多 10%，避免误填把整件价打到成本线以下 */
  if ('packDiscount' in patch) {
    const v = Number(patch.packDiscount);
    if (!(Number.isFinite(v) && v >= 0 && v <= 0.1)) return fail(res, '整件折扣需在 0–0.1 之间（即最多让利 10%）');
    patch.packDiscount = Math.round(v * 10000) / 10000;
  }
  if ('packMinOrder' in patch) {
    const v = Number(patch.packMinOrder);
    if (!(Number.isFinite(v) && v >= 1 && v <= 99)) return fail(res, '最小起订件数需在 1–99 之间');
    patch.packMinOrder = Math.floor(v);
  }
  /* 首页置顶：最多 8 个（首页热销位就 8 个格），自动去重，不存在的商品直接丢弃 */
  if ('homePin' in patch) {
    const h = patch.homePin || {};
    const raw = Array.isArray(h.ids) ? h.ids : [];
    if (raw.length > 8) return fail(res, '首页置顶最多 8 个商品');
    const seen = new Set(), ids = [];
    raw.forEach(v => {
      const id = String(v || '');
      if (!id || seen.has(id) || !db.products.some(p => p.id === id)) return;
      seen.add(id);
      ids.push(id);
    });
    patch.homePin = { enabled: h.enabled !== false, only: !!h.only, ids };
  }
  Object.assign(db.settings, patch);
  /* 首页轮播：每条都要有标题和可用图片，跳转地址只允许站内 hash 路由或外链，避免写入 javascript: 之类的脏链接 */
  if (b.banners !== undefined) {
    if (!Array.isArray(b.banners)) return fail(res, '轮播数据格式不正确');
    if (b.banners.length > 8) return fail(res, '首页轮播最多 8 张');
    const list = [];
    for (let i = 0; i < b.banners.length; i++) {
      const raw = b.banners[i] || {};
      const no = i + 1;
      const title = String(raw.title || '').trim();
      if (!title) return fail(res, `第 ${no} 张轮播缺少标题`);
      if (title.length > 20) return fail(res, `第 ${no} 张标题不超过 20 字`);
      const sub = String(raw.sub || '').trim();
      if (sub.length > 40) return fail(res, `第 ${no} 张副标题不超过 40 字`);
      const cta = String(raw.cta || '').trim() || '立即选购';
      if (cta.length > 10) return fail(res, `第 ${no} 张按钮文案不超过 10 字`);
      const img = String(raw.img || '').trim();
      if (!/^(?:\/images\/|data:image\/|https?:\/\/)/.test(img)) return fail(res, `第 ${no} 张图片地址无效`);
      const link = String(raw.link || '').trim();
      if (link) {
        if (link.length > 240) return fail(res, `第 ${no} 张跳转地址过长`);
        if (!/^(?:#\/|https?:\/\/)/.test(link)) return fail(res, `第 ${no} 张跳转地址需以 #/ 开头（站内页面）或 http(s):// 开头（外部链接）`);
      }
      list.push({ id: String(raw.id || ('b' + no)).slice(0, 20), title, sub, img, link, cta,
        start: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.start || '')) ? String(raw.start) : '',
        end: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.end || '')) ? String(raw.end) : '' });
    }
    db.banners = list;
  }
  /* 线下收款配置已在上方校验并合并，这里不再重复处理 */
  audit(req, 'settings.update', `更新店铺设置${b.banners !== undefined ? '与首页轮播' : ''}`);
  save(); ok(res, { settings: db.settings, banners: db.banners });
});

/* ------------------------------------------------------------------ ERP 对接（合汇世纪） */
/* 对接密钥存在库里，后台「店铺设置 → ERP 数据对接」可复制与重置；本地程序用 X-Integration-Key 调用 */
function integrationKey() { return String((db.integration || {}).key || ''); }
function keyMatches(got) {
  const k = integrationKey();
  if (!k || typeof got !== 'string' || got.length !== k.length) return false;
  let diff = 0;
  for (let i = 0; i < k.length; i++) diff |= (k.charCodeAt(i) ^ got.charCodeAt(i));
  return diff === 0;
}
function integrationDenied(req, res) {
  if (keyMatches(String(req.headers['x-integration-key'] || ''))) return false;
  fail(res, '对接密钥无效：请在请求头带 X-Integration-Key', 401);
  return true;
}
function integrationTouch(type, detail, extra) {
  const it = db.integration;
  it.lastSync = it.lastSync || {};
  it.lastSync[type] = new Date().toISOString();
  it.log.unshift(Object.assign({ time: it.lastSync[type], type, detail }, extra || {}));
  if (it.log.length > 300) it.log.length = 300;
  save();
}
function erpCatId(name) {
  const n = String(name || '').trim();
  if (!n) return 'c1';
  const hit = db.categories.find(c => c.name === n || c.id === n);
  return hit ? hit.id : 'c1';
}
function erpCodeOf(v) { return String(v == null ? '' : v).trim(); }
function erpCodeValid(code) { return /^[A-Za-z0-9_.-]{1,40}$/.test(code); }
function productByErpCode(code) { return db.products.find(p => p.erpCode && p.erpCode === code); }

/** 商品主数据 upsert：按 ERP 商品编码匹配，缺则新建；只碰价格/成本/档案，不碰库存与批次 */
function upsertErpProduct(raw) {
  const code = erpCodeOf(raw.erpCode);
  const name = String(raw.name || '').trim();
  if (!code) return { error: '缺少 erpCode' };
  if (!erpCodeValid(code)) return { error: `erpCode 不合法：${code}` };
  if (!name) return { error: `${code} 缺少商品名称` };
  if (name.length > 60) return { error: `${code} 商品名称超过 60 字` };
  const price = Number(raw.price);
  if (!Number.isFinite(price) || price < 0) return { error: `${code} 售价不合法` };
  const costIn = raw.cost == null || raw.cost === '' ? null : Number(raw.cost);
  const market = Number(raw.marketPrice);
  const specName = String(raw.spec || raw.specName || '默认规格').trim().slice(0, 60) || '默认规格';
  let p = productByErpCode(code);
  let created = false;
  if (!p) {
    p = {
      id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4),
      name, sub: String(raw.sub || '').slice(0, 60), catId: erpCatId(raw.category),
      brand: String(raw.brand || '华阳严选'), price,
      marketPrice: Number.isFinite(market) && market > 0 ? market : price,
      cost: costIn == null || !Number.isFinite(costIn) ? Math.round(price * 0.72 * 100) / 100 : Math.round(costIn * 100) / 100,
      stock: 0, sales: 0, img: String(raw.img || '/images/p1.jpg'),
      tags: [], status: raw.status === 'off' ? 'off' : 'on',
      specs: [], params: [], detail: [], erpCode: code, createdAt: new Date().toISOString()
    };
    db.products.push(p);
    created = true;
  } else {
    p.name = name;
    p.catId = erpCatId(raw.category) || p.catId;
    p.price = price;
    if (Number.isFinite(market) && market > 0) p.marketPrice = market;
    if (raw.status === 'off' || raw.status === 'on') p.status = raw.status;
  }
  if (costIn != null && Number.isFinite(costIn) && costIn >= 0) {
    const c = Math.round(costIn * 100) / 100;
    if (Number(p.cost) !== c) { p.cost = c; p.costUpdatedAt = new Date().toISOString(); }
  }
  ['approvalNo', 'manufacturer', 'barcode', 'unit'].forEach(f => {
    if (raw[f] == null) return;
    const v = String(raw[f]).trim().slice(0, 80);
    if (v) p[f] = v;
  });
  let spec = p.specs.find(s => s.name === specName);
  let specAdded = false;
  if (!spec) { spec = { name: specName, price, stock: 0, batches: [] }; p.specs.push(spec); specAdded = true; }
  spec.price = price;
  return { product: p, created, specAdded };
}

route('GET', '/api/integration/health', (req, res) => {
  if (integrationDenied(req, res)) return;
  ok(res, {
    time: new Date().toISOString(),
    products: db.products.length,
    withErpCode: db.products.filter(p => p.erpCode).length,
    batches: db.products.reduce((s, p) => s + p.specs.reduce((t, sp) => t + (sp.batches || []).length, 0), 0),
    pendingOrders: db.orders.filter(o => o.status !== 'pending' && o.status !== 'cancelled' && !o.erpAckAt).length,
    lastSync: (db.integration || {}).lastSync || {}
  });
});

route('POST', '/api/integration/products/upsert', async (req, res) => {
  if (integrationDenied(req, res)) return;
  const b = await readBody(req);
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) return fail(res, 'items 不能为空');
  if (items.length > 500) return fail(res, '单次最多 500 条，请分批');
  const out = { created: 0, updated: 0, specsAdded: 0, errors: [] };
  items.forEach(raw => {
    const r = upsertErpProduct(raw || {});
    if (r.error) { out.errors.push(r.error); return; }
    if (r.created) out.created += 1; else out.updated += 1;
    if (r.specAdded) out.specsAdded += 1;
  });
  db.products.forEach(p => { if (Array.isArray(p.specs)) recalcProductStock(p); });
  integrationTouch('products', `商品 upsert：新增 ${out.created}、更新 ${out.updated}、失败 ${out.errors.length}`, { count: items.length });
  ok(res, out);
});

/* 批次库存覆盖：同一 (erpCode, 规格) 的批次以本次 payload 为准，数量为 0 即下架该批次 */
route('POST', '/api/integration/stock/sync', async (req, res) => {
  if (integrationDenied(req, res)) return;
  const b = await readBody(req);
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) return fail(res, 'items 不能为空');
  if (items.length > 2000) return fail(res, '单次最多 2000 条，请分批');
  const groups = new Map();
  const errors = [];
  items.forEach((raw, idx) => {
    const line = `第 ${idx + 1} 行`;
    const code = erpCodeOf(raw.erpCode);
    const p = productByErpCode(code);
    if (!p) { errors.push(`${line}：erpCode ${code || '(空)'} 未建档，请先同步商品`); return; }
    const qty = Number(raw.qty);
    if (!Number.isFinite(qty) || qty < 0) { errors.push(`${line}：数量不合法`); return; }
    const expire = String(raw.expireDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expire)) { errors.push(`${line}：有效期格式应为 YYYY-MM-DD`); return; }
    const specName = String(raw.spec || '').trim();
    const spec = specName ? p.specs.find(s => s.name === specName) : (p.specs.length === 1 ? p.specs[0] : null);
    if (!spec) { errors.push(`${line}：${p.name} 找不到规格「${specName || '(未指定)'}」`); return; }
    const key = p.id + '|' + spec.name;
    if (!groups.has(key)) groups.set(key, { product: p, spec, rows: [] });
    groups.get(key).rows.push({
      batchNo: String(raw.batchNo || '').trim().slice(0, 40) || 'ERP',
      prodDate: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.prodDate || '').slice(0, 10)) ? String(raw.prodDate).slice(0, 10) : '',
      expireDate: expire,
      qty: Math.round(qty * 100) / 100
    });
  });
  let specs = 0, batches = 0;
  groups.forEach(({ product, spec, rows }) => {
    const old = new Map((spec.batches || []).map(x => [x.batchNo, x]));
    const next = [];
    rows.forEach(r => {
      if (r.qty <= 0) return;
      const prev = old.get(r.batchNo);
      next.push({
        id: (prev && prev.id) || batchId(),
        batchNo: r.batchNo,
        prodDate: r.prodDate || (prev && prev.prodDate) || dayText(Date.now() - 180 * DAY_MS),
        expireDate: r.expireDate,
        qty: r.qty,
        createdAt: (prev && prev.createdAt) || new Date().toISOString(),
        source: 'erp'
      });
    });
    spec.batches = next;
    recalcSpecStock(spec);
    specs += 1;
    batches += next.length;
  });
  db.products.forEach(p => { if (Array.isArray(p.specs)) recalcProductStock(p); });
  integrationTouch('stock', `批次库存同步：${specs} 个规格 / ${batches} 个批次，失败 ${errors.length}`, { count: items.length });
  ok(res, { specs, batches, errors });
});

function erpOrderView(o) {
  const u = db.users.find(x => x.id === o.userId) || {};
  return {
    orderNo: o.orderNo, createdAt: o.createdAt, pay: o.pay, freight: o.freight, discount: o.discount,
    paymentMethod: o.paymentMethod, payChannelText: o.payChannelText || '',
    customer: { erpCode: u.erpCode || '', name: u.name || '', company: u.company || '', phone: u.phone || '', licenseNo: u.licenseNo || '' },
    salesName: o.salesName || '', remark: o.remark || '',
    items: (o.items || []).map(it => {
      const p = db.products.find(x => x.id === it.productId);
      return {
        erpCode: (p && p.erpCode) || '', name: it.name, spec: it.spec, qty: it.qty,
        price: it.price, amount: round(Number(it.price) * Number(it.qty)),
        cost: Number(it.cost != null ? it.cost : ((p && p.cost) || 0)),
        batchNo: (it.allocs || []).map(a => a.batchNo).join(','),
        expireDate: (it.allocs || []).map(a => a.expireDate).join(',')
      };
    })
  };
}

route('GET', '/api/integration/orders/pending', (req, res, p, query) => {
  if (integrationDenied(req, res)) return;
  const limit = Math.min(200, Math.max(1, Number(query.limit || 50) || 50));
  const all = db.orders
    .filter(o => o.status !== 'pending' && o.status !== 'cancelled' && !o.erpAckAt)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  ok(res, { total: all.length, list: all.slice(0, limit).map(erpOrderView) });
});

route('POST', '/api/integration/orders/:no/ack', async (req, res, p) => {
  if (integrationDenied(req, res)) return;
  const order = db.orders.find(o => o.orderNo === p.no || o.id === p.no);
  if (!order) return fail(res, '订单不存在', 404);
  const b = await readBody(req);
  const erpNo = String(b.erpOrderNo || '').trim().slice(0, 40);
  if (!erpNo) return fail(res, '请提供 erpOrderNo（ERP 生成的单据号）');
  order.erpOrderNo = erpNo;
  order.erpAckAt = new Date().toISOString();
  save();
  ok(res, { orderNo: order.orderNo, erpOrderNo: erpNo, ackAt: order.erpAckAt });
});

route('GET', '/api/admin/integration', (req, res) => {
  if (!adminGuard(req, res)) return;
  const it = db.integration;
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
  ok(res, {
    key: it.key,
    createdAt: it.createdAt || null,
    lastSync: it.lastSync || {},
    log: (it.log || []).slice(0, 30),
    pending: db.orders.filter(o => o.status !== 'pending' && o.status !== 'cancelled' && !o.erpAckAt).length,
    noErpCode: db.products.filter(p => !p.erpCode).length,
    baseUrl: `${proto}://${req.headers.host || ''}`
  });
});

route('POST', '/api/admin/integration/reset', (req, res) => {
  const me = adminGuard(req, res);
  if (!me) return;
  db.integration.key = crypto.randomBytes(16).toString('hex');
  audit(req, 'integration.reset', '重置 ERP 对接密钥', me);
  save();
  ok(res, { key: db.integration.key });
});

/* ---- 支付与登录配置（密钥永不回显明文） ---- */
function maskSecret(v) { return v ? '***' : ''; }
function payConfigView() {
  const c = payCfg();
  return {
    wechat: { appId: c.wechat.appId || '', appSecret: maskSecret(c.wechat.appSecret), mchId: c.wechat.mchId || '', ready: channelReady('wechat') },
    alipay: { appId: c.alipay.appId || '', appSecret: maskSecret(c.alipay.appSecret), ready: channelReady('alipay') },
    mode: c.mode || 'mock',
    rechargeEnabled: c.rechargeEnabled !== false,
    rechargeMax: Number(c.rechargeMax || 50000),
    showMock: c.showMock !== false
  };
}

route('GET', '/api/admin/pay', (req, res) => {
  if (!adminGuard(req, res)) return;
  ok(res, { pay: payConfigView() });
});

route('PUT', '/api/admin/pay', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const patch = b.pay || {};
  const c = payCfg();
  for (const type of ['wechat', 'alipay']) {
    const src = patch[type];
    if (!src || typeof src !== 'object') continue;
    for (const f of ['appId', 'appSecret', 'mchId', 'apiV3Key', 'serialNo', 'privateKey', 'publicKey', 'notifyBase']) {
      if (!(f in src)) continue;
      const v = String(src[f] == null ? '' : src[f]).trim();
      if (v === '***') continue;              // 未修改的密钥占位
      if (v.length > 4000) return fail(res, '配置项过长');
      if (f === 'appId' && v && !/^[A-Za-z0-9]{6,64}$/.test(v)) return fail(res, 'AppID 格式不正确');
      c[type][f] = v;
    }
  }
  if (patch.mode != null) {
    const m = String(patch.mode);
    if (!['mock', 'live'].includes(m)) return fail(res, '支付模式只能是 mock 或 live');
    c.mode = m;
  }
  if (patch.rechargeEnabled != null) c.rechargeEnabled = Boolean(patch.rechargeEnabled);
  if (patch.showMock != null) c.showMock = Boolean(patch.showMock);
  if (patch.rechargeMax != null) {
    const n = Number(patch.rechargeMax);
    if (!Number.isFinite(n) || n < 100 || n > 500000) return fail(res, '单笔充值上限需在 100–500000 之间');
    c.rechargeMax = Math.round(n);
  }
  save(); ok(res, { pay: payConfigView() });
});

route('POST', '/api/admin/categories', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const name = String(b.name || '').trim();
  if (!name) return fail(res, '分类名称必填');
  if (db.categories.some(c => c.name === name)) return fail(res, '已存在同名分类');
  const c = {
    id: 'c' + Date.now().toString(36), name: name.slice(0, 20), icon: String(b.icon || '📦').slice(0, 4),
    desc: String(b.desc || '').slice(0, 60), sort: db.categories.length + 1
  };
  db.categories.push(c); audit(req, 'category.create', `新增分类 ${c.name}`); save(); ok(res, { category: c });
});

/* 分类改名/换图标/改描述/上下架：不动商品，只动前台露出 */
route('PUT', '/api/admin/categories/:id', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const c = db.categories.find(x => x.id === p.id);
  if (!c) return fail(res, '分类不存在', 404);
  const b = await readBody(req);
  if (b.name !== undefined) {
    const n = String(b.name).trim();
    if (!n) return fail(res, '分类名称不能为空');
    if (db.categories.some(x => x.id !== c.id && x.name === n)) return fail(res, '已存在同名分类');
    c.name = n.slice(0, 20);
  }
  if (b.icon !== undefined) c.icon = String(b.icon).slice(0, 4) || '📦';
  if (b.desc !== undefined) c.desc = String(b.desc).slice(0, 60);
  if (b.hidden !== undefined) c.hidden = !!b.hidden;
  if (b.sort !== undefined) c.sort = Number(b.sort) || c.sort;
  audit(req, 'category.update', `更新分类 ${c.name}`);
  save(); ok(res, { category: c });
});

/* 批量调顺序：ids 按前台期望的先后传过来 */
route('PUT', '/api/admin/categories', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  const ids = Array.isArray(b.ids) ? b.ids : [];
  if (!ids.length) return fail(res, '缺少分类顺序');
  ids.forEach((id, i) => {
    const c = db.categories.find(x => x.id === id);
    if (c) c.sort = i + 1;
  });
  audit(req, 'category.sort', '调整分类顺序');
  save(); ok(res, { list: db.categories.slice().sort((a, b) => a.sort - b.sort) });
});

/* 删除分类：只允许空空如也的分类，有商品先让运营改分类，避免商品变成孤儿 */
route('DELETE', '/api/admin/categories/:id', (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const c = db.categories.find(x => x.id === p.id);
  if (!c) return fail(res, '分类不存在', 404);
  const used = db.products.filter(x => x.catId === c.id).length;
  if (used) return fail(res, `该分类下还有 ${used} 个品种，请先把商品改到其他分类`);
  db.categories = db.categories.filter(x => x.id !== c.id);
  audit(req, 'category.delete', `删除分类 ${c.name}`);
  save(); ok(res, { ok: true });
});

/* 首页楼层装修 */
route('GET', '/api/admin/home-layout', (req, res) => {
  if (!adminGuard(req, res)) return;
  ok(res, { layout: homeLayout(), defaults: HOME_SECTIONS, banners: db.banners || [], categories: db.categories });
});

route('PUT', '/api/admin/home-layout', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  if (!Array.isArray(b.layout)) return fail(res, '楼层数据格式不正确');
  const out = [], seen = new Set();
  for (const s of b.layout) {
    if (!s || !s.id || seen.has(s.id)) continue;
    const def = HOME_SECTIONS.find(d => d.id === s.id);
    if (!def) continue;
    seen.add(s.id);
    out.push({
      id: def.id,
      on: s.on !== false,
      title: String(s.title || def.title).slice(0, 20),
      sub: String(s.sub || '').slice(0, 40),
      n: Math.min(24, Math.max(1, Number(s.n) || def.n || 4)),
      ids: def.id === 'pick'
        ? (Array.isArray(s.ids) ? s.ids.filter(id => db.products.some(x => x.id === id)).slice(0, 24) : [])
        : []
    });
  }
  for (const d of HOME_SECTIONS) {
    if (seen.has(d.id)) continue;
    out.push({ id: d.id, on: d.id !== 'pick', title: d.title, sub: d.sub, n: d.n || 4, ids: [] });
  }
  db.settings.homeLayout = out;
  audit(req, 'settings.update', '更新首页楼层装修');
  save(); ok(res, { layout: homeLayout() });
});

/* ------------------------------------------------------------------ 业务员工作台 */
function salesCustomerView(c) {
  const summary = customerSummary(c);
  return {
    id: c.id, name: c.name, phone: c.phone, company: c.company || '', licenseNo: c.licenseNo || '',
    bizType: c.bizType === 'commercial' ? 'commercial' : 'terminal',
    licenseExpiry: c.licenseExpiry || '', region: c.region || '', detail: c.detail || '', note: c.note || '',
    lat: c.lat == null ? null : Number(c.lat), lng: c.lng == null ? null : Number(c.lng),
    geoSrc: c.geoSrc || '', geoLabel: c.geoLabel || '', geoAt: c.geoAt || '',
    points: c.points || 0, createdAt: c.createdAt, ...summary, ...creditInfo(c)
  };
}
function customerAddress(c) {
  return { name: c.name, phone: c.phone, region: c.region || '', detail: c.detail || '' };
}
function salesOrderView(o) {
  const customer = db.users.find(u => u.id === o.userId);
  const view = { ...o, customerName: (customer && customer.name) || (o.address && o.address.name) || '', customerPhone: (customer && customer.phone) || (o.address && o.address.phone) || '', salesName: o.salesName || orderSalesName(o) };
  return HOOKS.decorateOrder ? HOOKS.decorateOrder(view) : view;
}

route('GET', '/api/sales/profile', (req, res) => {
  const s = salesGuard(req, res); if (!s) return;
  ok(res, { profile: { id: s.id, name: s.name, phone: s.phone, salesCode: s.salesCode || '', commissionRate: Number(s.commissionRate || 0), region: s.region || '', active: s.active !== false } });
});

route('GET', '/api/sales/overview', (req, res) => {
  const s = salesGuard(req, res); if (!s) return;
  const stats = salesStats(s);
  const customers = db.users.filter(u => u.role === 'user' && u.salesId === s.id);
  const myOrders = salesOrdersFor(s.id);
  const today = TZ.today();
  const soon = TZ.addDays(Date.now(), 7);
  const soonText = TZ.ymd(soon);
  const visits = db.visits.filter(v => v.salesId === s.id);
  const pendingVisits = visits.filter(v => v.nextAt && String(v.nextAt).slice(0, 10) <= soonText);
  ok(res, {
    cards: {
      customers: customers.length,
      monthAmount: stats.amount,
      monthOrders: stats.orderCount,
      commission: stats.commission,
      pendingShip: myOrders.filter(o => o.status === 'paid').length,
      pendingVisits: pendingVisits.length,
      month: stats.month
    },
    recent: myOrders.slice(0, 5).map(salesOrderView),
    visits: pendingVisits.sort((a, b) => String(a.nextAt).localeCompare(String(b.nextAt))).slice(0, 5).map(v => {
      const c = db.users.find(u => u.id === v.customerId);
      return { ...v, customerName: (c && c.name) || '客户', company: (c && c.company) || '' };
    }),
    stats: { rate: stats.rate, paidAmount: stats.paidAmount, pendingAmount: stats.pendingAmount, today }
  });
});

route('GET', '/api/sales/customers', (req, res, p, query) => {
  const s = salesGuard(req, res); if (!s) return;
  let list = db.users.filter(u => u.role === 'user' && u.salesId === s.id).map(salesCustomerView);
  if (query.keyword) {
    const k = String(query.keyword).trim();
    list = list.filter(c => c.name.includes(k) || c.phone.includes(k) || c.company.includes(k));
  }
  list.sort((a, b) => b.amount - a.amount);
  ok(res, { list });
});

route('POST', '/api/sales/customers', async (req, res) => {
  const s = salesGuard(req, res); if (!s) return;
  const b = await readBody(req);
  if (!b.name || !String(b.name).trim()) return fail(res, '客户名称必填');
  if (!/^1\d{10}$/.test(String(b.phone || ''))) return fail(res, '请输入正确的 11 位手机号');
  const fields = {
    company: String(b.company || '').trim(), licenseNo: String(b.licenseNo || '').trim(),
    licenseExpiry: String(b.licenseExpiry || '').trim(), region: String(b.region || '').trim(),
    detail: String(b.detail || '').trim(), note: String(b.note || '').trim()
  };
  let customer = db.users.find(u => u.phone === String(b.phone));
  let initialPassword = '';
  if (customer) {
    if (customer.role !== 'user') return fail(res, '该手机号不是客户账号');
    if (customer.salesId && customer.salesId !== s.id) return fail(res, '该客户已归属其他业务员');
    customer.salesId = s.id;
    customer.name = String(b.name).trim();
    Object.assign(customer, fields);
  } else {
    if (b.password && String(b.password).length < 6) return fail(res, '客户密码至少 6 位');
    initialPassword = b.password ? String(b.password) : '123456';
    customer = {
      id: 'u' + (db.users.length + 1) + Date.now().toString(36), phone: String(b.phone), name: String(b.name).trim(),
      pwd: hash(initialPassword), role: 'user', points: 0, salesId: s.id, createdAt: new Date().toISOString(), ...fields
    };
    db.users.push(customer);
  }
  if (['commercial', 'terminal'].includes(b.bizType)) customer.bizType = b.bizType;
  else if (!customer.bizType) customer.bizType = 'terminal';
  /* 业务雷达坐标：表单里填/取到的经纬度直接落库，来源记为 gps 或 manual */
  const gLat = Number(b.lat), gLng = Number(b.lng);
  if (Number.isFinite(gLat) && Number.isFinite(gLng) && Math.abs(gLat) <= 90 && Math.abs(gLng) <= 180) {
    customer.lat = Number(gLat.toFixed(6)); customer.lng = Number(gLng.toFixed(6));
    customer.geoSrc = b.geoSrc === 'manual' ? 'manual' : 'gps';
    customer.geoAt = new Date().toISOString(); customer.geoLabel = '';
  }
  save();
  ok(res, { customer: salesCustomerView(customer), initialPassword });
});

route('PUT', '/api/sales/customers/:id', async (req, res, p) => {
  const s = salesGuard(req, res); if (!s) return;
  const customer = db.users.find(u => u.id === p.id && u.role === 'user');
  if (!customer || customer.salesId !== s.id) return fail(res, '客户不存在或不属于你', 404);
  const b = await readBody(req);
  if (b.phone && b.phone !== customer.phone) {
    if (!/^1\d{10}$/.test(String(b.phone))) return fail(res, '请输入正确的 11 位手机号');
    if (db.users.some(u => u.phone === b.phone && u.id !== customer.id)) return fail(res, '该手机号已被使用');
    customer.phone = String(b.phone);
  }
  if (b.name !== undefined) {
    if (!String(b.name).trim()) return fail(res, '客户名称不能为空');
    customer.name = String(b.name).trim();
  }
  ['company', 'licenseNo', 'licenseExpiry', 'region', 'detail', 'note'].forEach(k => {
    if (b[k] !== undefined) customer[k] = String(b[k]).trim();
  });
  if (['commercial', 'terminal'].includes(b.bizType)) customer.bizType = b.bizType;
  const gLat = Number(b.lat), gLng = Number(b.lng);
  if (Number.isFinite(gLat) && Number.isFinite(gLng) && Math.abs(gLat) <= 90 && Math.abs(gLng) <= 180) {
    customer.lat = Number(gLat.toFixed(6)); customer.lng = Number(gLng.toFixed(6));
    customer.geoSrc = b.geoSrc === 'manual' ? 'manual' : 'gps';
    customer.geoAt = new Date().toISOString(); customer.geoLabel = '';
  }
  save(); ok(res, { customer: salesCustomerView(customer) });
});

route('GET', '/api/sales/customers/:id/orders', (req, res, p) => {
  const s = salesGuard(req, res); if (!s) return;
  const customer = db.users.find(u => u.id === p.id && u.role === 'user');
  if (!customer || customer.salesId !== s.id) return fail(res, '客户不存在或不属于你', 404);
  ok(res, { list: db.orders.filter(o => o.userId === customer.id).slice(0, 20).map(salesOrderView) });
});

route('GET', '/api/sales/products', (req, res) => {
  const s = salesGuard(req, res); if (!s) return;
  const list = db.products.map(p => ({ id: p.id, name: p.name, sub: p.sub, catId: p.catId, price: p.price, marketPrice: p.marketPrice, stock: p.stock, sales: p.sales, img: p.img, specs: p.specs, tags: p.tags, status: p.status }));
  ok(res, { list, categories: db.categories });
});

route('POST', '/api/sales/orders', async (req, res) => {
  const s = salesGuard(req, res); if (!s) return;
  const b = await readBody(req);
  const customer = db.users.find(u => u.id === b.customerId && u.role === 'user');
  if (!customer) return fail(res, '客户不存在', 404);
  if (customer.salesId !== s.id) return fail(res, '该客户不属于你', 403);
  if (!Array.isArray(b.items) || !b.items.length) return fail(res, '请选择商品');
  const items = [];
  for (const it of b.items) {
    const product = db.products.find(x => x.id === it.productId);
    if (!product || product.status !== 'on') return fail(res, `商品已下架：${it.productId}`, 400);
    const spec = product.specs.find(x => x.name === it.spec);
    if (!spec) return fail(res, `商品规格不存在：${product.name}`, 400);
    const qty = parsePositiveQty(it.qty);
    if (qty === null) return fail(res, '商品数量必须为大于 0 的整数', 400);
    if (spec.stock < qty) return fail(res, `库存不足：${product.name}`, 400);
    items.push({ productId: product.id, name: product.name, spec: spec.name, price: HOOKS.priceFor ? HOOKS.priceFor(customer, product.id, spec.name, spec.price) : spec.price, qty, img: product.img });
  }
  const addr = b.address && Object.keys(b.address).length ? b.address : customerAddress(customer);
  if (!addr.name || !addr.phone || !addr.region || !addr.detail) return fail(res, '请填写完整的收货地址');
  if (!/^1\d{10}$/.test(String(addr.phone))) return fail(res, '收货人手机号格式不正确');
  if (HOOKS.regionCheck) {
    const regionErr = HOOKS.regionCheck(items, addr);
    if (regionErr) return fail(res, regionErr, 403);
  }
  if (HOOKS.channelCheck) {
    const channelErr = HOOKS.channelCheck(items, customer);
    if (channelErr) return fail(res, channelErr, 403);
  }
  const calc = orderTotal(items, null);
  const paymentMethod = b.paymentMethod === 'monthly' ? 'monthly' : 'online';
  let settlementDueAt = null;
  if (paymentMethod === 'monthly') {
    if (customer.monthlyEnabled !== true) return fail(res, '该客户未开通月结', 400);
    const credit = creditInfo(customer);
    if (credit.creditLimit <= 0) return fail(res, '该客户未设置月结额度', 400);
    if (calc.pay > credit.creditAvailable) return fail(res, `月结额度不足，可用 ${credit.creditAvailable.toFixed(2)} 元`, 400);
    settlementDueAt = new Date(Date.now() + credit.creditDays * 86400000).toISOString();
  }
  const id = db.seq.order++;
  const now = new Date().toISOString();
  const order = {
    id, orderNo: genOrderNo(id), userId: customer.id, status: paymentMethod === 'monthly' ? 'paid' : 'pending', items,
    total: calc.total, freight: calc.freight, discount: calc.discount, pay: calc.pay,
    address: { name: String(addr.name).trim(), phone: String(addr.phone).trim(), region: String(addr.region).trim(), detail: String(addr.detail).trim() },
    remark: b.remark || '业务员代客下单', createdAt: now, paidAt: null,
    photoUrl: /^\/images\/uploads\/[A-Za-z0-9._-]+$/.test(String(b.photoUrl || '')) ? String(b.photoUrl) : '',
    paymentMethod, paymentStatus: 'unpaid', settlementDueAt,
    salesId: s.id, salesName: s.name, createdBy: 'sales',
    express: null, timeline: [{ time: now, text: paymentMethod === 'monthly' ? `业务员 ${s.name} 代客下单（月结 ${creditInfo(customer).creditDays} 天）` : `业务员 ${s.name} 代客下单` }]
  };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const product = db.products.find(x => x.id === it.productId);
    const spec = product.specs.find(x => x.name === it.spec);
    const allocs = deductBatches(product, spec, it.qty);
    if (!allocs) {
      for (let j = 0; j < i; j++) {
        const done = items[j];
        if (!done.allocs) continue;
        const dp = db.products.find(x => x.id === done.productId);
        restoreBatches(dp, dp.specs.find(s => s.name === done.spec), done.allocs);
      }
      return fail(res, `库存不足：${product.name}`, 400);
    }
    it.allocs = allocs;
    product.sales += it.qty;
  }
  db.orders.unshift(order); save();
  ok(res, { order: salesOrderView(order) });
});

route('GET', '/api/sales/orders', (req, res, p, query) => {
  const s = salesGuard(req, res); if (!s) return;
  let list = salesOrdersFor(s.id);
  if (query.settle === 'unpaid') list = list.filter(isMonthlyUnsettled);
  else if (query.status && query.status !== 'all') list = list.filter(o => o.status === query.status);
  if (query.customerId) list = list.filter(o => o.userId === query.customerId);
  if (query.keyword) {
    const k = String(query.keyword).trim();
    list = list.filter(o => o.orderNo.includes(k) || ((o.address && o.address.name || '').includes(k)));
  }
  ok(res, { list: list.map(salesOrderView) });
});

route('GET', '/api/sales/orders/:id', (req, res, p) => {
  const s = salesGuard(req, res); if (!s) return;
  const order = db.orders.find(o => o.id === Number(p.id) && orderSalesId(o) === s.id);
  if (!order) return fail(res, '订单不存在', 404);
  ok(res, { order: salesOrderView(order) });
});

route('POST', '/api/sales/orders/:id/paid', (req, res, p) => {
  const s = salesGuard(req, res); if (!s) return;
  const order = db.orders.find(o => o.id === Number(p.id) && orderSalesId(o) === s.id);
  if (!order) return fail(res, '订单不存在', 404);
  if (order.status !== 'pending') return fail(res, '仅待付款订单可登记收款');
  order.status = 'paid'; order.paymentStatus = 'paid'; order.paidAt = new Date().toISOString();
  order.timeline.push({ time: order.paidAt, text: `业务员 ${s.name} 登记收款` });
  const customer = db.users.find(u => u.id === order.userId);
  if (customer) customer.points = (customer.points || 0) + Math.floor(order.pay);
  save(); ok(res, { order: salesOrderView(order) });
});

route('POST', '/api/sales/orders/:id/settle', (req, res, p) => {
  const s = salesGuard(req, res); if (!s) return;
  const order = db.orders.find(o => o.id === Number(p.id) && orderSalesId(o) === s.id);
  if (!order) return fail(res, '订单不存在', 404);
  if (!isMonthlyUnsettled(order)) return fail(res, '该订单不是未结月结订单', 400);
  const now = new Date().toISOString();
  settleMonthlyOrder(order, `业务员 ${s.name} 登记月结回款`, now);
  save(); ok(res, { order: salesOrderView(order) });
});

route('POST', '/api/sales/orders/:id/cancel', (req, res, p) => {
  const s = salesGuard(req, res); if (!s) return;
  const order = db.orders.find(o => o.id === Number(p.id) && orderSalesId(o) === s.id);
  if (!order) return fail(res, '订单不存在', 404);
  const canCancel = order.status === 'pending' || (orderPaymentMethod(order) === 'monthly' && order.status === 'paid' && order.paymentStatus !== 'settled');
  if (!canCancel) return fail(res, '当前订单状态不可取消');
  order.status = 'cancelled';
  order.timeline.push({ time: new Date().toISOString(), text: `业务员 ${s.name} 取消订单` });
  refundFundForOrder(order);
  for (const it of order.items) {
    const product = db.products.find(x => x.id === it.productId);
    const spec = product && product.specs.find(x => x.name === it.spec);
    if (product && spec) { restoreBatches(product, spec, it.allocs); product.sales -= it.qty; }
  }
  save(); ok(res, { order: salesOrderView(order) });
});

route('GET', '/api/sales/performance', (req, res, p, query) => {
  const s = salesGuard(req, res); if (!s) return;
  const stats = salesStats(s, query.month);
  ok(res, { performance: stats, profile: { name: s.name, commissionRate: Number(s.commissionRate || 0) } });
});

route('GET', '/api/sales/visits', (req, res, p, query) => {
  const s = salesGuard(req, res); if (!s) return;
  let list = db.visits.filter(v => v.salesId === s.id);
  if (query.customerId) list = list.filter(v => v.customerId === query.customerId);
  ok(res, { list: list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(v => {
    const c = db.users.find(u => u.id === v.customerId);
    return { ...v, customerName: (c && c.name) || '客户', company: (c && c.company) || '' };
  }) });
});

route('POST', '/api/sales/visits', async (req, res) => {
  const s = salesGuard(req, res); if (!s) return;
  const b = await readBody(req);
  if (!b.content || !String(b.content).trim()) return fail(res, '请填写拜访内容');
  let customer = null;
  if (b.customerId) {
    customer = db.users.find(u => u.id === b.customerId && u.role === 'user');
    if (!customer || customer.salesId !== s.id) return fail(res, '客户不存在或不属于你', 403);
  }
  const visit = {
    id: 'v' + (++db.seq.visit), salesId: s.id, customerId: customer ? customer.id : '',
    content: String(b.content).trim(), nextAt: String(b.nextAt || '').slice(0, 10),
    createdAt: new Date().toISOString()
  };
  /* 到店打卡：记录拜访位置，并顺带把区级估算的客户坐标校准为 GPS 精确值 */
  const vLat = Number(b.lat), vLng = Number(b.lng);
  const hasGeo = Number.isFinite(vLat) && Number.isFinite(vLng) && Math.abs(vLat) <= 90 && Math.abs(vLng) <= 180;
  let geoFixed = false;
  if (hasGeo) {
    visit.lat = vLat; visit.lng = vLng; visit.geoAccuracy = Number(b.accuracy) || null;
    if (customer && customer.geoSrc !== 'gps') {
      customer.lat = Number(vLat.toFixed(6)); customer.lng = Number(vLng.toFixed(6));
      customer.geoSrc = 'gps'; customer.geoAt = visit.createdAt; customer.geoLabel = '';
      customer.geoAccuracy = Number(b.accuracy) || null;
      customer.geoUpdatedBy = s.name || '';
      geoFixed = true;
    }
  }
  db.visits.push(visit); save();
  ok(res, { visit: { ...visit, customerName: customer ? customer.name : '客户', company: customer ? customer.company || '' : '' }, geoFixed });
});

/* ------------------------------------------------------------------ 后台业务员管理 */
route('GET', '/api/admin/sales', (req, res) => {
  if (!adminGuard(req, res)) return;
  const list = db.users.filter(u => u.role === 'sales').map(s => {
    const stats = salesStats(s);
    const customers = db.users.filter(u => u.role === 'user' && u.salesId === s.id);
    return { id: s.id, name: s.name, phone: s.phone, salesCode: s.salesCode || '', commissionRate: Number(s.commissionRate || 0), region: s.region || '', active: s.active !== false, customers: customers.length, monthAmount: stats.amount, monthOrders: stats.orderCount, commission: stats.commission, createdAt: s.createdAt };
  });
  ok(res, { list });
});

route('POST', '/api/admin/sales', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req);
  if (!b.name || !String(b.name).trim()) return fail(res, '业务员姓名必填');
  if (!/^1\d{10}$/.test(String(b.phone || ''))) return fail(res, '请输入正确的 11 位手机号');
  if (db.users.some(u => u.phone === b.phone)) return fail(res, '该手机号已注册');
  if (!b.password || String(b.password).length < 6) return fail(res, '登录密码至少 6 位');
  const rate = Number(b.commissionRate || 0);
  if (!Number.isFinite(rate) || rate < 0 || rate > 20) return fail(res, '提成比例需在 0–20% 之间');
  const seq = ++db.seq.sales;
  const sales = {
    id: 'u' + (db.users.length + 1) + Date.now().toString(36), phone: String(b.phone), name: String(b.name).trim(),
    pwd: hash(String(b.password)), role: 'sales', points: 0, salesCode: 'S' + String(seq).padStart(3, '0'),
    commissionRate: rate, region: String(b.region || '').trim(), active: true, createdAt: new Date().toISOString()
  };
  db.users.push(sales); save();
  ok(res, { sales: { id: sales.id, name: sales.name, phone: sales.phone, salesCode: sales.salesCode, commissionRate: sales.commissionRate, region: sales.region } });
});

route('PUT', '/api/admin/sales/:id', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const sales = salesById(p.id);
  if (!sales) return fail(res, '业务员不存在', 404);
  const b = await readBody(req);
  if (b.phone && b.phone !== sales.phone) {
    if (!/^1\d{10}$/.test(String(b.phone))) return fail(res, '请输入正确的 11 位手机号');
    if (db.users.some(u => u.phone === b.phone && u.id !== sales.id)) return fail(res, '该手机号已被使用');
    sales.phone = String(b.phone);
  }
  if (b.name !== undefined) {
    if (!String(b.name).trim()) return fail(res, '业务员姓名不能为空');
    sales.name = String(b.name).trim();
  }
  if (b.commissionRate !== undefined) {
    const rate = Number(b.commissionRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 20) return fail(res, '提成比例需在 0–20% 之间');
    sales.commissionRate = rate;
  }
  if (b.region !== undefined) sales.region = String(b.region).trim();
  if (b.password) {
    if (String(b.password).length < 6) return fail(res, '登录密码至少 6 位');
    sales.pwd = hash(String(b.password));
  }
  save(); ok(res, { sales: { id: sales.id, name: sales.name, phone: sales.phone, salesCode: sales.salesCode, commissionRate: sales.commissionRate, region: sales.region, active: sales.active !== false } });
});

route('POST', '/api/admin/sales/:id/status', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const sales = salesById(p.id);
  if (!sales) return fail(res, '业务员不存在', 404);
  const b = await readBody(req);
  if (typeof b.active !== 'boolean') return fail(res, '状态参数不合法');
  sales.active = b.active; save(); ok(res, { active: sales.active });
});

route('POST', '/api/admin/customers/:id/assign', async (req, res, p) => {
  if (!adminGuard(req, res)) return;
  const customer = db.users.find(u => u.id === p.id && u.role === 'user');
  if (!customer) return fail(res, '客户不存在', 404);
  const b = await readBody(req);
  const salesId = b.salesId ? String(b.salesId) : '';
  if (salesId && !salesById(salesId)) return fail(res, '业务员不存在', 400);
  customer.salesId = salesId; save();
  const sales = salesById(salesId);
  ok(res, { customer: { id: customer.id, name: customer.name, salesId, salesName: sales ? sales.name : '' } });
});

/* ------------------------------------------------------------------ 图片/资质文件上传 */
const UPLOAD_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'application/pdf': '.pdf' };

route('POST', '/api/admin/upload', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const b = await readBody(req, 9e6);
  const m = /^data:((?:image\/(?:png|jpe?g|webp|gif))|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
  if (!m) return fail(res, '只支持 JPG / PNG / WebP / GIF 图片或 PDF 文件');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) return fail(res, '文件内容为空');
  const isPdf = m[1] === 'application/pdf';
  if (buf.length > (isPdf ? 10 : 5) * 1024 * 1024) return fail(res, isPdf ? 'PDF 不能超过 10MB' : '图片不能超过 5MB');
  const saved = saveImageBuffer(buf, UPLOAD_EXT[m[1]], 'u');
  if (STORAGE_MODE === 'base64') save();
  ok(res, { url: saved.url, size: saved.size, mode: saved.mode });
});

/* ------------------------------------------------------------------ 运营扩展模块 */
/* 对账单与结算能力对外开放给商务模块（自助对账、回单核销） */
HOOKS.buildStatement = buildStatement;
HOOKS.settleMonthlyOrder = settleMonthlyOrder;
HOOKS.isMonthlyUnsettled = isMonthlyUnsettled;
HOOKS.orderPaymentMethod = orderPaymentMethod;

require('./server-ext')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS,
  round, tierOf, promo, addPoints, addFund, afterOrderPaid,
  recalcSpecStock, recalcProductStock, restoreBatches, batchRow, findBatchById,
  METRICS, trackError, logLine, DATA_DIR, DB_FILE, UPLOAD_DIR,
  saveStats: () => ({
    saveCount, saveFails, saveStreak, lastSaveAt, lastSaveError,
    bootWarnings: BOOT_WARN.slice(0, 5), disk: diskInfo()
  })
});

/* 运营升级模块：常购复购、账期风控、资质到期、采购补货、竞品价库 */
require('./server-upgrade')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS,
  round, DATA_DIR, saveImageBuffer
});

require('./server-region')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS
});

/* 商务增强：协议价、自助对账单、品种资质、换货补发 */
require('./server-biz')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS,
  round, tierOf, genOrderNo, deductBatches, saveImageBuffer
});

require('./server-sla')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, addFund, HOOKS
});

/* 增长与履约：缺货预售、效期催销（拍照开单复用业务员下单接口） */
require('./server-grow')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS,
  round, deductBatches
});

require('./server-notify')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, HOOKS
});

/* 体验增强：商品证件、客服工单、司机实时位置、找药增强、阶梯量价、库存可视化、群发消息 */
require('./server-plus')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, round, HOOKS
});
require('./server-ops')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, round, HOOKS
});
require('./server-grow2')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, round, HOOKS
});
require('./server-grow3')({
  db, route, ok, fail, save, readBody, currentUser, adminGuard, audit, round, HOOKS
});

/* ------------------------------------------------------------------ 静态资源 */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

function serveStatic(req, res, pathname) {
  let filePath;
  if (pathname === '/' || pathname === '/index.html') filePath = path.join(PUBLIC_DIR, 'index.html');
  else if (pathname === '/admin' || pathname === '/admin.html') filePath = path.join(PUBLIC_DIR, 'admin.html');
  else if (pathname === '/sales' || pathname === '/sales.html') filePath = path.join(PUBLIC_DIR, 'sales.html');
  else if (pathname === '/driver' || pathname === '/driver.html') filePath = path.join(PUBLIC_DIR, 'driver.html');
  else filePath = path.join(PUBLIC_DIR, pathname);
  if (!filePath.startsWith(PUBLIC_DIR)) return fail(res, '禁止访问', 403);
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      /* 上传目录可能在持久卷上（不在 public 下），先按 URL 反查磁盘 */
      const key = pathname.startsWith('/images/uploads/') ? pathname.replace('/images/uploads/', '') : '';
      if (key && /^[A-Za-z0-9._-]+$/.test(key)) {
        const f = path.join(UPLOAD_DIR, key);
        try {
          const s2 = fs.statSync(f);
          if (s2.isFile()) {
            res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Content-Length': s2.size, 'Cache-Control': 'public, max-age=86400' });
            return fs.createReadStream(f).pipe(res);
          }
        } catch (e) { /* 落到下面的 base64 兜底 */ }
      }
      /* base64 模式：图片存在数据库里，文件的 404 兜底转成数据读取 */
      const fromDb = key ? readImageFromDb(key) : null;
      if (fromDb) {
        res.writeHead(200, { 'Content-Type': fromDb.mime, 'Content-Length': fromDb.buf.length, 'Cache-Control': 'public, max-age=86400' });
        return res.end(fromDb.buf);
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 页面不存在');
    }
    const ext = path.extname(filePath).toLowerCase();
    const isText = ['.html', '.js', '.css', '.json', '.webmanifest', '.svg'].includes(ext);
    const cache = isText ? 'no-cache' : 'public, max-age=86400';
    const etag = 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
    const hdrs = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache, ETag: etag };
    /* 文本类资源带 ETag：内容没变返回 304，省掉整包重传 */
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': cache });
      return res.end();
    }
    if (!isText) {
      hdrs['Content-Length'] = st.size;
      res.writeHead(200, hdrs);
      return fs.createReadStream(filePath).pipe(res);
    }
    /* 文本类资源 gzip（按 mtime 缓存压缩结果），首屏 js/css 体积降到三分之一左右 */
    const gzKey = filePath + '|' + st.mtimeMs + '|' + st.size;
    const hit = GZIP_CACHE.get(gzKey);
    const wantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    const reply = z => {
      if (z) Object.assign(hdrs, { 'Content-Encoding': 'gzip', 'Content-Length': z.length, Vary: 'Accept-Encoding' });
      else hdrs['Content-Length'] = st.size;
      res.writeHead(200, hdrs);
      if (z) res.end(z); else fs.createReadStream(filePath).pipe(res);
    };
    if (hit) return reply(wantsGzip ? hit : null);
    if (!wantsGzip) return reply(null);
    fs.readFile(filePath, (e2, buf) => {
      if (e2) { hdrs['Content-Length'] = st.size; res.writeHead(200, hdrs); return fs.createReadStream(filePath).pipe(res); }
      zlib.gzip(buf, (e3, z) => {
        if (e3) return reply(null);
        if (GZIP_CACHE.size > 60) GZIP_CACHE.clear();
        GZIP_CACHE.set(gzKey, z);
        reply(z);
      });
    });
  });
}

/* ------------------------------------------------------------------ 订单超时自动取消 */
/* 待付款订单长期挂着会一直占住库存与额度；到点自动取消、释放批次库存、退回货款金与积分。
   月结单不走这里（月结单的待付款是账期问题，由催收处理）。 */
function autoCancelCfg() {
  const c = (db.settings && db.settings.autoCancel) || {};
  return {
    enabled: c.enabled !== false,
    hoursOnline: Math.max(1, Number(c.hoursOnline || 24)),
    hoursOffline: Math.max(1, Number(c.hoursOffline || 72))
  };
}
function cancelTimeoutOrders(nowMs) {
  const cfg = autoCancelCfg();
  if (!cfg.enabled) return 0;
  const t = Number(nowMs || Date.now());
  let n = 0;
  db.orders.forEach(o => {
    if (o.status !== 'pending') return;
    if (o.paymentMethod === 'monthly') return;
    const hours = o.paymentMethod === 'offline' ? cfg.hoursOffline : cfg.hoursOnline;
    const created = Date.parse(o.createdAt || '');
    if (!Number.isFinite(created)) return;
    if (t - created <= hours * 3600e3) return;
    o.status = 'cancelled';
    o.cancelReason = '超时未付款，系统自动取消';
    o.timeline = o.timeline || [];
    o.timeline.push({ time: new Date().toISOString(), text: `超过 ${hours} 小时未付款，系统自动取消并释放库存` });
    try { refundFundForOrder(o); } catch (e) { console.error('[auto-cancel] 退款处置失败', o.orderNo, e.message); }
    (o.items || []).forEach(it => {
      const pr = db.products.find(x => x.id === it.productId);
      if (!pr) return;
      const spec = (pr.specs || []).find(s => s.name === it.spec);
      if (spec && it.allocs && it.allocs.length) restoreBatches(pr, spec, it.allocs);
      pr.sales = Math.max(0, Number(pr.sales || 0) - Number(it.qty || 0));
    });
    db.messages.unshift({
      id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      userId: o.userId, title: '订单已自动取消',
      body: `订单 ${o.orderNo} 超过 ${hours} 小时未付款，已自动取消，库存已释放。需要继续采购请重新下单。`,
      time: new Date().toISOString(), read: false
    });
    n += 1;
  });
  if (n) save();
  return n;
}
HOOKS.cancelTimeoutOrders = cancelTimeoutOrders;

route('GET', '/api/admin/auto-cancel', (req, res) => {
  if (!adminGuard(req, res)) return;
  const cfg = autoCancelCfg();
  const now = Date.now();
  const soon = db.orders
    .filter(o => o.status === 'pending' && o.paymentMethod !== 'monthly')
    .map(o => {
      const h = o.paymentMethod === 'offline' ? cfg.hoursOffline : cfg.hoursOnline;
      const left = h * 3600e3 - (now - Date.parse(o.createdAt || 0));
      return { orderNo: o.orderNo, customer: o.customerName || '', amount: o.total, paymentMethod: orderPaymentMethod(o), leftHours: Math.round(left / 3600e3 * 10) / 10 };
    })
    .sort((a, b) => a.leftHours - b.leftHours)
    .slice(0, 30);
  ok(res, { cfg, soon });
});

route('PUT', '/api/admin/auto-cancel', async (req, res) => {
  if (!adminGuard(req, res)) return;
  const body = await readBody(req);
  const c = (body && body.autoCancel) || body || {};
  db.settings.autoCancel = {
    enabled: c.enabled !== false,
    hoursOnline: Math.min(720, Math.max(1, Number(c.hoursOnline || 24))),
    hoursOffline: Math.min(720, Math.max(1, Number(c.hoursOffline || 72)))
  };
  save();
  audit(req, '修改订单超时取消规则', JSON.stringify(db.settings.autoCancel));
  ok(res, { cfg: autoCancelCfg() });
});

route('POST', '/api/admin/auto-cancel/run', (req, res) => {
  if (!adminGuard(req, res)) return;
  const n = cancelTimeoutOrders();
  audit(req, '手动执行订单超时取消', `取消 ${n} 笔`);
  ok(res, { cancelled: n });
});

let autoCancelTimer = null;
function startAutoCancelTimer() {
  if (autoCancelTimer) return;
  const run = () => { try { const n = cancelTimeoutOrders(); if (n) console.log('[auto-cancel] 自动取消待付款订单', n, '笔'); } catch (e) { console.error('[auto-cancel]', e.message); } };
  setTimeout(run, 60e3);
  autoCancelTimer = setInterval(run, 3600e3);
  if (autoCancelTimer.unref) autoCancelTimer.unref();
}
startAutoCancelTimer();

/* ------------------------------------------------------------------ 主循环 */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const pathname = url.pathname;
  if (pathname.startsWith('/api/')) {
    const query = Object.fromEntries(url.searchParams.entries());
    const started = Date.now();
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const params = matchPath(r.path, pathname);
      if (!params) continue;
      try {
        await r.handler(req, res, params, query);
        const cost = Date.now() - started;
        if (cost > 1500) {
          METRICS.slow.unshift({ time: new Date().toISOString(), path: pathname, ms: cost });
          if (METRICS.slow.length > 30) METRICS.slow.length = 30;
          logLine('slow', `${pathname} ${cost}ms`);
        }
      }
      catch (e) {
        /* 请求体本身有问题属于客户端错误，按 400 返回，不计入服务端故障 */
        const emsg = String((e && e.message) || e);
        if (emsg === '请求体不是合法 JSON' || emsg === 'body too large') {
          fail(res, emsg === 'body too large' ? '请求体过大' : '请求体不是合法 JSON', 400);
          return;
        }
        console.error('[api]', pathname, e);
        trackError('api', `${req.method} ${pathname} ${e.message || e}`, e.stack ? String(e.stack).split('\n')[1] : '');
        fail(res, e.message || '服务端异常', 500);
      }
      return;
    }
    return fail(res, `接口不存在：${req.method} ${pathname}`, 404);
  }
  serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  const line = `华阳自营商城已启动\n  商城前台  http://localhost:${PORT}/\n  商家后台  http://localhost:${PORT}/admin\n  业务员端  http://localhost:${PORT}/sales\n  管理员    13800000000 / admin123\n  测试用户  13900000001 / 123456\n  业务员    13600000004 / 123456`;
  console.log('\n' + line + '\n');
});
