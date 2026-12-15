'use strict';
/**
 * 统一北京时间工具（零依赖）
 *
 * 背景：Railway 等容器默认 TZ=UTC，而业务全部按北京时间算。
 *   new Date().toISOString().slice(0,10)      → UTC 日期，北京 00:00-08:00 会差一天
 *   new Date().getFullYear()/getMonth()/...   → 跟随容器时区，线上(UTC)与本地(+8)结果不一致
 * 做法：时间戳统一 +8 小时后用 getUTC* / toISOString 读取，等价于北京时间，
 *       与容器时区无关；存储仍保留 UTC ISO 字符串（前端 new Date() 自动转本地展示）。
 */
const TZ = 8 * 3600e3;

function cnDate(ts) {
  const t = ts == null ? Date.now() : new Date(ts).getTime();
  return new Date(t + TZ);
}

/** 北京时间日期 YYYY-MM-DD */
const ymd = ts => cnDate(ts).toISOString().slice(0, 10);
/** 北京时间月份 YYYY-MM */
const monthOf = ts => cnDate(ts).toISOString().slice(0, 7);
/** 今天（北京） */
const today = () => ymd();
/** 本月（北京） */
const monthNow = () => monthOf();
/** 北京时间可读串 YYYY-MM-DD HH:mm:ss */
const cnStr = ts => cnDate(ts).toISOString().replace('T', ' ').slice(0, 19);
/** 北京时间小时 0-23 */
const hour = ts => cnDate(ts).getUTCHours();
/** 北京时间分钟 0-59 */
const minute = ts => cnDate(ts).getUTCMinutes();
/** 北京时间星期 0-6（0=周日） */
const weekday = ts => cnDate(ts).getUTCDay();
/** 相对某时间加减天数，返回 Date */
const addDays = (ts, n) => new Date(new Date(ts == null ? Date.now() : ts).getTime() + n * 86400e3);
/** 某个北京日期字符串加 n 天，返回 YYYY-MM-DD */
const addDaysYmd = (day, n) => ymd(new Date(day + 'T00:00:00Z').getTime() + TZ + n * 86400e3);

module.exports = { TZ, cnDate, ymd, monthOf, today, monthNow, cnStr, hour, minute, weekday, addDays, addDaysYmd };
