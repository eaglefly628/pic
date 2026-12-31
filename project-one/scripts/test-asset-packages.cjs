#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
function loadTs(relative, resolve) {
  const text = fs.readFileSync(path.join(__dirname, "../src", relative), "utf8");
  const code = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const loaded = { exports: {} };
  new Function("module", "exports", "require", code)(loaded, loaded.exports, resolve);
  return loaded.exports;
}
const stat = loadTs("lib/statMonth.ts", require);
const asset = loadTs("lib/assetPackages.ts", (name) => name === "./statMonth" ? stat : require(name));
const { balanceAt, inAssetPackage, packageTrend, propertyValuation } = asset;
const ops = loadTs("vault/ops.ts", (name) => name === "../ui" ? { uid: () => "new-asset" } : stat);
const compute = loadTs("lib/compute.ts", (name) => name === "./assetPackages" ? asset : name === "./statMonth" ? stat : name === "./format" ? loadTs("lib/format.ts", require) : {});

const house = { id: "house", name: "自住房", cat: "estate", type: "房产" };
const jewelry = { id: "jewelry", name: "首饰", cat: "fixed", type: "金银首饰", otherAsset: { kind: "jewelry" } };
const pension = { id: "pension", name: "养老金", cat: "invest", type: "养老金" };
const cash = { id: "cash", name: "现金", cat: "liquid", type: "活期" };
const ds = { accounts: [house, jewelry, pension, cash], snapshots: [
  { date: "2026-10-31", balances: { house: 3000000, pension: 100000, cash: 200000 }, touched: ["house", "pension", "cash"] },
  { date: "2026-11-15", balances: { house: 3000000, pension: 100000, jewelry: 50000, cash: 200000 }, touched: ["jewelry"] },
  { date: "2026-11-29", balances: { house: 3200000, pension: 100000, jewelry: 50000, cash: 200000 }, touched: ["house"] },
] };
assert.equal(compute.countsInTotal(ds, house), false, "旧房产默认仅在房产资产包统计");
assert.equal(compute.countsInTotal(ds, { ...house, includeInTotal: true }), false, "旧版逐套开关不覆盖仪表板默认口径");
assert.equal(compute.countsInTotal(ds, house, { includeEstate: true }), true, "仪表板可包含房产");
assert.equal(compute.countsInTotal({ ...ds, features: { trust: false } }, house), false, "关掉信托功能不改变房产的独立统计设置");
assert.equal(compute.countsInTotal(ds, jewelry), false, "其他资产默认不计入");
assert.equal(compute.countsInTotal(ds, pension), false, "其他资产包中的旧养老金账户也默认不计入");
assert.equal(compute.countsInTotal(ds, jewelry, { includeOther: true }), true, "仪表板可包含其他资产");
assert.deepEqual(compute.netSeries(ds).map((point) => point.v), [200000, 200000, 200000], "默认趋势只计算普通账户");
assert.deepEqual(compute.netSeries(ds, { includeEstate: true }).map((point) => point.v), [3200000, 3200000, 3400000], "包含房产时历史趋势重算");
assert.deepEqual(compute.netSeries(ds, { includeOther: true }).map((point) => point.v), [300000, 350000, 350000], "包含其他资产时每个账户只计一次");
assert.equal(compute.currentNetWorth(ds), 200000, "默认净资产也排除两个资产包");
const dashboard = (options = {}) => compute.buildView(ds, { range: "all", selectedId: "cash", ...options });
assert.equal(dashboard().totals.assetsRaw, 200000, "仪表板默认排除两个资产包");
assert.equal(dashboard({ includeEstate: true }).totals.assetsRaw, 3400000, "房产开关只加房产");
assert.equal(dashboard({ includeOther: true }).totals.assetsRaw, 350000, "其他资产开关只加其他资产");
assert.equal(dashboard({ includeEstate: true, includeOther: true }).totals.assetsRaw, 3550000, "两个开关同开不重复计数");
assert.deepEqual(dashboard().assetOptions, { estate: 3200000, other: 150000 }, "开关显示各资产包金额");
assert.deepEqual(dashboard().accountBars.map((item) => item.id), ["cash"], "账户图表默认只显示普通正余额账户");
assert.deepEqual(dashboard({ includeEstate: true }).accountBars.map((item) => item.id), ["house", "cash"], "房产开关加入房产并按余额降序排列");
assert.deepEqual(dashboard({ includeOther: true }).accountBars.map((item) => item.id), ["cash", "pension", "jewelry"], "其他资产开关加入两笔资产并保持金额排序");
assert.deepEqual(dashboard({ includeEstate: true, includeOther: true }).accountBars.map((item) => item.id), ["house", "cash", "pension", "jewelry"], "两开关同开时柱状图与饼状图共用同一批账户");
assert.equal(Math.round(dashboard({ includeEstate: true, includeOther: true }).accountBars.reduce((sum, item) => sum + item.pct, 0) * 100), 100, "账户饼图比例合计为百分之百");
assert.equal(balanceAt(ds, "jewelry", "2026-10-31"), undefined, "新资产不倒填旧月份");
assert.equal(inAssetPackage(pension, "fixed"), true, "已有养老金账户在资产包里出现");
assert.deepEqual(packageTrend(ds, "estate"), [
  { period: "2026-10", date: "2026-10-31", value: 3000000 }, { period: "2026-11", date: "2026-11-29", value: 3200000 },
], "房产趋势仅在录入房产估值时产生新点");
assert.deepEqual(packageTrend({ ...ds, snapshots: [...ds.snapshots, { date: "2026-11-30", balances: { house: 3300000 }, touched: ["house"] }] }, "estate"), [
  { period: "2026-10", date: "2026-10-31", value: 3000000 }, { period: "2026-11", date: "2026-11-30", value: 3300000 },
], "同月多次重估时趋势取当月最后一次");
assert.deepEqual(packageTrend(ds, "fixed"), [
  { period: "2026-10", date: "2026-10-31", value: 100000 }, { period: "2026-11", date: "2026-11-15", value: 150000 },
], "原有养老金与新增首饰只各计一次");
assert.deepEqual(packageTrend({ accounts: [house], snapshots: [
  { date: "2026-12-31", period: "2026-12", accountPeriods: { house: "2026-12" }, balances: { house: 3000000 }, touched: ["house"] },
  { date: "2027-01-01", period: "2027-01", accountPeriods: { house: "2027-01" }, balances: { house: 3100000 }, touched: ["house"] },
] }, "estate"), [
  { period: "2026-12", date: "2027-01-01", value: 3100000 },
], "资产包中 12 月 31 日与次年 1 月 1 日只显示一个月度趋势点");
const yearBoundary = { accounts: [cash], snapshots: [
  { date: "2026-11-30", period: "2026-11", accountPeriods: { cash: "2026-11" }, balances: { cash: 80 }, touched: ["cash"] },
  { date: "2026-12-31", period: "2026-12", accountPeriods: { cash: "2026-12" }, balances: { cash: 100 }, touched: ["cash"] },
  { date: "2027-01-01", period: "2027-01", accountPeriods: { cash: "2027-01" }, balances: { cash: 110 }, touched: ["cash"] },
] };
const yearView = compute.buildView(yearBoundary, { range: "all", selectedId: "cash" });
assert.deepEqual(compute.netSeries(yearBoundary).map((p) => p.period), ["2026-11", "2026-12", "2026-12"], "净资产统计不使用账户周期作月份");
assert.deepEqual(yearView.trend.points.map((p) => [p.date, p.value]), [["2026-11-30", 80], ["2027-01-01", 110]], "总资产趋势跨年边界仅留 12 月最后状态");
assert.deepEqual(yearView.monthlyChanges.map((p) => p.key), ["2026-12"], "每月变化量不多出 1 月统计点");
assert.equal(yearView.totals.netDelta, "+¥30", "较上期比较采用 11 月与合并后的 12 月");
const historical = { accounts: [house], snapshots: [
  { date: "2026-10-31", balances: { house: 3000000 }, touched: ["house"] },
  { date: "2026-11-29", balances: { house: 3000000 }, touched: [] },
] };
ops.addAssetValuation(historical, "house", "2026-11-10", 3100000);
assert.equal(historical.snapshots[0].balances.house, 3000000, "补录不改写更早的估值");
assert.equal(historical.snapshots[2].balances.house, 3100000, "补录结转到尚无新估值的后续快照");
ops.deleteAssetValuation(historical, "house", "2026-11-10");
assert.equal(historical.snapshots[1].balances.house, 3000000, "撤销估值后恢复此前的结转金额");
const property = { city: "上海", community: "示例小区", areaSqm: 85.5, priceSource: "https://m.fang.com/xiaoqu/sh/123.html",
  priceHistory: [{ date: "2026-11-30", unitPrice: 50000, basis: "reference" }] };
const refreshed = propertyValuation(property, 52000, "2026-12-26");
assert.equal(refreshed.value, 4446000, "每次更新按已登记面积和最新单价计算价值");
assert.equal(refreshed.property.areaSqm, 85.5, "更新价格不丢失房屋面积");
assert.equal(refreshed.property.priceBasis, "manual", "新单价标记为手动录入");
assert.equal(refreshed.property.priceSource, undefined, "手动更新不沿用旧价格来源");
assert.deepEqual(refreshed.property.priceHistory.map((p) => p.date), ["2026-11-30", "2026-12-26"], "新单价写入历史");
assert.equal(propertyValuation(refreshed.property, 53000, "2026-12-26").property.priceHistory.length, 2, "当日重复更新替换当日单价");
assert.throws(() => propertyValuation({ ...property, areaSqm: 0 }, 52000, "2026-12-26"), /建筑面积/, "面积缺失时不写入估值");
const january = propertyValuation({ ...property, areaSqm: 144 }, 74900, "2027-01-01");
const backfill = propertyValuation(january.property, 76000, "2026-12-31");
assert.equal(january.value, 10785600);
assert.equal(backfill.value, 10944000, "较早日期的估值使用自己的单价");
assert.equal(backfill.property.unitPrice, 74900, "补录不覆盖日期更新的单价");
assert.equal(backfill.property.priceObservedOn, "2027-01-01");
const propertyBoundary = { accounts: [house, cash], snapshots: [
  { date: "2026-11-30", balances: { house: 10800000 }, touched: ["house"] },
  { date: "2026-12-31", period: "2027-01", accountPeriods: { house: "2027-01" }, balances: { house: backfill.value }, touched: ["house"] },
  { date: "2027-01-01", period: "2026-12", accountPeriods: { house: "2026-12" }, balances: { house: january.value }, touched: ["house"] },
  { date: "2027-01-04", balances: { house: january.value, cash: 10 }, touched: ["cash"] },
] };
const propertyView = compute.buildView(propertyBoundary, { range: "all", selectedId: "house", includeEstate: true });
assert.equal(propertyView.detail.balanceRaw, january.value, "当前估值取日期最新的一次录入");
assert.deepEqual(propertyView.detail.snapshots.map((entry) => entry.rawDate), ["2027-01-01", "2026-11-30"]);
assert.deepEqual(propertyView.detail.changes.map((entry) => entry.text), ["−¥14,400"], "估值变动为本期减上期，不把结转当成新估值");
assert.equal(propertyView.totals.netDelta, "+¥10", "首次出现的账户应计入本期增量");
console.log("资产包历史、不重复计数与趋势测试通过");
