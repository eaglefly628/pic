#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const file = path.join(__dirname, "../src/lib/assetPackages.ts");
const source = fs.readFileSync(file, "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", js)(mod, mod.exports);
const { balanceAt, inAssetPackage, packageTrend } = mod.exports;
function loadTs(relative, resolve) {
  const text = fs.readFileSync(path.join(__dirname, "../src", relative), "utf8");
  const code = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const loaded = { exports: {} };
  new Function("module", "exports", "require", code)(loaded, loaded.exports, resolve);
  return loaded.exports;
}
const stat = loadTs("lib/statMonth.ts", require);
const ops = loadTs("vault/ops.ts", (name) => name === "../ui" ? { uid: () => "new-asset" } : stat);
const compute = loadTs("lib/compute.ts", () => ({}));

const house = { id: "house", name: "自住房", cat: "estate", type: "房产" };
const jewelry = { id: "jewelry", name: "首饰", cat: "fixed", type: "金银首饰", otherAsset: { kind: "jewelry" } };
const pension = { id: "pension", name: "养老金", cat: "invest", type: "养老金" };
const ds = { accounts: [house, jewelry, pension], snapshots: [
  { date: "2026-10-31", balances: { house: 3000000, pension: 100000 }, touched: ["house", "pension"] },
  { date: "2026-11-15", balances: { house: 3000000, pension: 100000, jewelry: 50000 }, touched: ["jewelry"] },
  { date: "2026-11-29", balances: { house: 3200000, pension: 100000, jewelry: 50000 }, touched: ["house"] },
] };
assert.equal(compute.countsInTotal(ds, house), false, "旧房产默认仅在房产资产包统计");
assert.equal(compute.countsInTotal(ds, { ...house, includeInTotal: true }), true, "明确开启后房产计入家庭总资产");
assert.equal(compute.countsInTotal({ ...ds, features: { trust: false } }, house), false, "关掉信托功能不改变房产的独立统计设置");
assert.equal(compute.countsInTotal(ds, jewelry), true, "其他资产仍按原规则计入");
assert.equal(balanceAt(ds, "jewelry", "2026-10-31"), undefined, "新资产不倒填旧月份");
assert.equal(inAssetPackage(pension, "fixed"), true, "已有养老金账户在资产包里出现");
assert.deepEqual(packageTrend(ds, "estate"), [
  { date: "2026-10-31", value: 3000000 }, { date: "2026-11-29", value: 3200000 },
], "房产趋势仅在录入房产估值时产生新点");
assert.deepEqual(packageTrend({ ...ds, snapshots: [...ds.snapshots, { date: "2026-11-30", balances: { house: 3300000 }, touched: ["house"] }] }, "estate"), [
  { date: "2026-10-31", value: 3000000 }, { date: "2026-11-30", value: 3300000 },
], "同月多次重估时趋势取当月最后一次");
assert.deepEqual(packageTrend(ds, "fixed"), [
  { date: "2026-10-31", value: 100000 }, { date: "2026-11-15", value: 150000 },
], "原有养老金与新增首饰只各计一次");
const historical = { accounts: [house], snapshots: [
  { date: "2026-10-31", balances: { house: 3000000 }, touched: ["house"] },
  { date: "2026-11-29", balances: { house: 3000000 }, touched: [] },
] };
ops.addAssetValuation(historical, "house", "2026-11-10", 3100000);
assert.equal(historical.snapshots[0].balances.house, 3000000, "补录不改写更早的估值");
assert.equal(historical.snapshots[2].balances.house, 3100000, "补录结转到尚无新估值的后续快照");
ops.deleteAssetValuation(historical, "house", "2026-11-10");
assert.equal(historical.snapshots[1].balances.house, 3000000, "撤销估值后恢复此前的结转金额");
console.log("资产包历史、不重复计数与趋势测试通过");
