import type { AccountMeta, Dataset } from "../data/types";
import { statisticalMonthKey } from "./statMonth";

export type AssetPackageKind = "estate" | "fixed";

type Property = NonNullable<AccountMeta["property"]>;
type PropertyPrice = NonNullable<Property["priceHistory"]>[number];

export function latestPropertyPrice(property: Property): PropertyPrice | undefined {
  const legacy = property.unitPrice && property.priceObservedOn
    ? { date: property.priceObservedOn, unitPrice: property.unitPrice, source: property.priceSource, basis: property.priceBasis ?? "reference" as const }
    : undefined;
  return (property.priceHistory ?? []).reduce<PropertyPrice | undefined>((latest, entry) =>
    !latest || entry.date >= latest.date ? entry : latest, legacy);
}

/** 每次手填单价后，以房屋面积计算当日估值并保留单价历史。 */
export function propertyValuation(property: Property, unitPrice: number, date: string) {
  if (!Number.isFinite(property.areaSqm) || property.areaSqm <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw new Error("请先填写有效的建筑面积和本次单价");
  }
  const previous = latestPropertyPrice(property);
  const history = [...(property.priceHistory ?? [])];
  if (previous && !history.some((entry) => entry.date === previous.date)) history.push(previous);
  const priceHistory = [...history.filter((entry) => entry.date !== date),
    { date, unitPrice, basis: "manual" as const }].sort((a, b) => a.date.localeCompare(b.date));
  const latest = priceHistory[priceHistory.length - 1];
  return {
    value: property.areaSqm * unitPrice,
    property: {
      ...property, unitPrice: latest.unitPrice, priceObservedOn: latest.date, priceBasis: latest.basis,
      priceSource: latest.source, priceHistory,
    },
  };
}

/** 旧账户沿用原 ID，只在资产包里增加一个观察入口，不复制金额。 */
export function inAssetPackage(a: AccountMeta, kind: AssetPackageKind): boolean {
  if (kind === "estate") return a.cat === "estate" || !!a.property;
  return a.cat === "fixed" || !!a.otherAsset || (a.cat !== "debt" && /医保|养老|公积金/.test(`${a.type} ${a.name}`));
}

export function balanceAt(ds: Dataset, id: string, date: string): number | undefined {
  let value: number | undefined;
  for (const snap of ds.snapshots) if (snap.date <= date && snap.balances[id] != null) value = snap.balances[id]!;
  return value;
}

/** 只以确实录入过资产估值的日期作为趋势点；其它账户的结转不冒充新估值。 */
export function packageTrend(ds: Dataset, kind: AssetPackageKind) {
  const ids = new Set(ds.accounts.filter((a) => inAssetPackage(a, kind)).map((a) => a.id));
  const monthEnds = new Map<string, string>();
  for (const snap of ds.snapshots) {
    for (const id of ids) {
      if (snap.balances[id] == null || (snap.touched && !snap.touched.includes(id))) continue;
      // 资产包是全家汇总；跨年 1–3 日补录与 12 月末合为同一个月度点。
      // 各账户自己的 25 天周期仍保存在 accountPeriods，不在此改写。
      const period = statisticalMonthKey(snap.date);
      if (!monthEnds.has(period) || snap.date > monthEnds.get(period)!) monthEnds.set(period, snap.date);
    }
  }
  return [...monthEnds.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, date]) => ({
    period, date, value: [...ids].reduce((sum, id) => sum + (balanceAt(ds, id, date) ?? 0), 0),
  }));
}
