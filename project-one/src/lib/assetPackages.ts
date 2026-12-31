import type { AccountMeta, Dataset } from "../data/types";

export type AssetPackageKind = "estate" | "fixed";

/** 每次取得新的小区单价后，以房屋面积计算当日估值并保留单价历史。 */
export function propertyValuation(property: NonNullable<AccountMeta["property"]>, unitPrice: number, date: string) {
  if (!Number.isFinite(property.areaSqm) || property.areaSqm <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw new Error("请先填写有效的建筑面积和小区参考单价");
  }
  return {
    value: property.areaSqm * unitPrice,
    property: {
      ...property, unitPrice, priceObservedOn: date, priceBasis: "reference" as const,
      priceHistory: [...(property.priceHistory ?? []).filter((entry) => entry.date !== date),
        { date, unitPrice, source: property.priceSource, basis: "reference" as const }].sort((a, b) => a.date.localeCompare(b.date)),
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
  const dates = [...new Set(ds.snapshots.filter((s) => [...ids].some((id) => s.balances[id] != null && (!s.touched || s.touched.includes(id)))).map((s) => s.date))].sort();
  const monthEnds = new Map<string, string>();
  for (const date of dates) monthEnds.set(date.slice(0, 7), date);
  return [...monthEnds.values()].map((date) => ({ date, value: [...ids].reduce((sum, id) => sum + (balanceAt(ds, id, date) ?? 0), 0) }));
}
