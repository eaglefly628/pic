import React, { useEffect, useMemo, useState } from "react";
import type { AccountMeta, Dataset } from "../data/types";
import type { AccountInput } from "../vault/ops";
import { balanceAt, inAssetPackage, latestPropertyPrice, packageTrend, propertyValuation, type AssetPackageKind } from "../lib/assetPackages";
import { fmt } from "../lib/format";
import { useBreakpoint } from "../lib/breakpoint";
import { Btn, Field, Modal, Select, TextField, card } from "../ui";

type SaveAsset = (id: string | undefined, meta: AccountInput, date: string, value?: number) => void;
const muted: React.CSSProperties = { fontSize: 12, color: "var(--text-tertiary)", lineHeight: 1.6 };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const kinds = [
  { value: "medical", label: "医保个人账户" }, { value: "pension", label: "养老个人账户" },
  { value: "housing_fund", label: "公积金" }, { value: "jewelry", label: "金银首饰" },
  { value: "other", label: "其他资产" },
] as const;

export default function AssetPackages({ dataset, kind, onSave, onOpenAccount }: {
  dataset: Dataset; kind: AssetPackageKind; onSave: SaveAsset; onOpenAccount: (id: string) => void;
}) {
  const phone = useBreakpoint() === "phone";
  const accounts = dataset.accounts.filter((a) => inAssetPackage(a, kind));
  const [editing, setEditing] = useState<AccountMeta | null | undefined>(undefined);
  const [repricing, setRepricing] = useState<AccountMeta | undefined>(undefined);
  const trend = useMemo(() => packageTrend(dataset, kind), [dataset, kind]);
  const latestDate = dataset.snapshots[dataset.snapshots.length - 1]?.date ?? today();
  const valuedCount = accounts.filter((a) => balanceAt(dataset, a.id, latestDate) !== undefined).length;
  const total = accounts.reduce((sum, a) => sum + (balanceAt(dataset, a.id, latestDate) ?? 0), 0);
  const title = kind === "estate" ? "房产资产包" : "其他资产包";
  const financeReadOnly = Boolean((window as any).__PIC_FINANCE_READONLY__);
  return <div style={{ padding: phone ? "18px 14px 34px" : "24px 32px 40px" }}>
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
      <div><h1 style={{ fontSize: phone ? 21 : 25, margin: "0 0 5px", color: "var(--text-primary)" }}>{title}</h1>
        <p style={{ ...muted, margin: 0 }}>{kind === "estate" ? "保存每套房的建筑面积；每次手填单价，自动计算房产估值。" : "归纳医保、养老、公积金与家中其他实物资产；受限资金与可用资金分开标记。"}</p></div>
      <Btn onClick={() => setEditing(null)}>新增{kind === "estate" ? "房产" : "资产"}</Btn>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: phone ? "1fr" : "1fr 2fr", gap: 12, marginBottom: 16 }}>
      <div style={{ ...card, padding: 20 }}><div style={muted}>{title}已估值部分 · {valuedCount}/{accounts.length} 项</div>
        <div style={{ fontSize: 27, fontWeight: 700, color: "var(--text-primary)", marginTop: 8 }}>{valuedCount ? fmt(total) : "待估值"}</div>
        <div style={{ ...muted, marginTop: 8 }}>默认仅在这里统计；可在仪表板选择是否计入总资产。独立运营账户仍按原设置单独列示。</div></div>
      <div style={{ ...card, padding: 20 }}><div style={{ fontWeight: 650, color: "var(--text-primary)", marginBottom: 8 }}>历史估值趋势</div>
        <Trend points={trend} />
      </div>
    </div>
    {kind === "estate" && <p style={{ ...muted, margin: "0 0 14px" }}>{financeReadOnly ? "网页可查看已同步的房产估值；更新面积和单价请在 Mac 版操作。" : "先登记建筑面积。每次点“更新估值”填写当期单价，系统按面积 × 单价记录房产价值和历史趋势；不会自动联网取价。"}</p>}
    <div style={{ ...card, overflow: "hidden" }}>
      {accounts.length ? accounts.map((a) => {
        const value = balanceAt(dataset, a.id, latestDate);
        const p = a.property;
        const latestPrice = p && latestPropertyPrice(p);
        const unitPrice = latestPrice?.unitPrice ?? p?.unitPrice;
        const access = a.otherAsset?.access === "restricted" ? "暂不可提取" : a.otherAsset?.access === "available" ? "可用" : "提取条件未确认";
        return <div key={a.id} style={{ display: "flex", gap: 12, alignItems: "center", padding: "14px 18px", borderTop: "1px solid var(--separator)", flexWrap: phone ? "wrap" : "nowrap" }}>
          <div style={{ flex: 1, minWidth: 160 }}><strong style={{ color: "var(--text-primary)", fontSize: 14 }}>{a.name}</strong>
            <div style={muted}>{p ? `${p.city}${p.district ? ` · ${p.district}` : ""} · ${p.community} · ${p.areaSqm}㎡` : kind === "estate" ? "待补充房屋资料" : `${kinds.find((k) => k.value === a.otherAsset?.kind)?.label ?? a.type} · ${access}`}</div>
            {!!unitPrice && <div style={muted}>最新单价 {Math.round(unitPrice).toLocaleString()} 元/㎡ · {latestPrice?.date ?? "日期未填"}{(latestPrice?.basis ?? p?.priceBasis) === "manual" ? " · 手动录入" : " · 历史参考价"}</div>}
            <div style={muted}>默认仅在{kind === "estate" ? "房产" : "其他"}资产包统计 · 仪表板可选择计入总资产</div>
          </div>
          <div style={{ textAlign: "right", minWidth: 110 }}>{kind === "estate" && value !== undefined && <div style={muted}>最新估值</div>}<strong style={{ color: "var(--text-primary)" }}>{value === undefined ? "待估值" : fmt(value)}</strong></div>
          {kind === "estate" && !financeReadOnly && <Btn variant="soft" disabled={!p?.areaSqm} onClick={() => setRepricing(a)}>更新估值</Btn>}
          <Btn variant="soft" onClick={() => setEditing(a)}>编辑资料</Btn>
          <Btn variant="ghost" onClick={() => onOpenAccount(a.id)}>历史</Btn>
        </div>;
      }) : <div style={{ ...muted, padding: 22 }}>还没有{kind === "estate" ? "房产" : "其他资产"}，可在这里添加；已存在的同类账户会自动列出。</div>}
    </div>
    {editing !== undefined && <AssetEditor key={`${kind}-${editing?.id ?? "new"}`} kind={kind} initial={editing ?? undefined} allAccounts={dataset.accounts}
      onClose={() => setEditing(undefined)} onSave={(meta, date, value) => { onSave(editing?.id, meta, date, value); setEditing(undefined); }} />}
    {repricing?.property && <PriceEditor key={repricing.id} account={repricing} onClose={() => setRepricing(undefined)} onSave={(unitPrice, date) => {
      const valuation = propertyValuation(repricing.property!, unitPrice, date);
      const { id, ...meta } = repricing;
      onSave(id, { ...meta, property: valuation.property }, date, valuation.value);
      setRepricing(undefined);
    }} />}
  </div>;
}

function Trend({ points }: { points: { period: string; date: string; value: number }[] }) {
  if (!points.length) return <div style={muted}>记录估值后显示趋势。</div>;
  const values = points.map((p) => p.value);
  const lo = Math.min(...values), hi = Math.max(...values), span = Math.max(hi - lo, hi * 0.05, 1);
  const coords = points.map((p, i) => ({ x: points.length === 1 ? 50 : 4 + i * 92 / (points.length - 1), y: 84 - (p.value - lo) / span * 68 }));
  return <><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="资产估值趋势" style={{ display: "block", width: "100%", height: 130 }}>
    <line x1="0" y1="85" x2="100" y2="85" stroke="var(--separator-strong)" strokeWidth="0.6" />
    {points.length > 1 && <polyline points={coords.map((c) => `${c.x},${c.y}`).join(" ")} fill="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
    {coords.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r="1.3" fill="var(--accent)" />)}
  </svg><div style={{ ...muted, display: "flex", justifyContent: "space-between" }}><span>{points[0].period} 统计期</span><span>{points.length > 1 ? `${points[points.length - 1].period} 统计期` : ""}</span></div></>;
}

function PriceEditor({ account, onClose, onSave }: { account: AccountMeta; onClose: () => void; onSave: (unitPrice: number, date: string) => void }) {
  const [unitPrice, setUnitPrice] = useState("");
  const [date, setDate] = useState(today());
  const [error, setError] = useState("");
  const area = account.property?.areaSqm ?? 0;
  const price = Number(unitPrice);
  const value = unitPrice.trim() && Number.isFinite(price) && price > 0 ? area * price : undefined;
  const save = () => {
    if (!Number.isFinite(price) || price <= 0 || !unitPrice.trim()) return setError("请填写大于 0 的每平方米单价");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today() || Number.isNaN(Date.parse(date))) return setError("请选择有效且不晚于今天的估值日期");
    onSave(price, date);
  };
  return <Modal open title={`更新估值 · ${account.name}`} onClose={onClose} width={420}
    footer={<><Btn variant="ghost" onClick={onClose}>取消</Btn><Btn onClick={save}>保存本次估值</Btn></>}>
    <p style={{ ...muted, marginTop: 0 }}>已登记建筑面积：{area}㎡。面积有变动可先到“编辑资料”修改。</p>
    <Field label="本次单价（元/㎡）"><TextField value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} inputMode="decimal" autoFocus /></Field>
    <Field label="估值日期"><TextField type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
    {value !== undefined && <p style={muted}>本次房产估值：{fmt(value)} = {area}㎡ × {price.toLocaleString()} 元/㎡</p>}
    {error && <p style={{ color: "var(--red)", fontSize: 12 }}>{error}</p>}
  </Modal>;
}

function AssetEditor({ kind, initial, allAccounts, onClose, onSave }: { kind: AssetPackageKind; initial?: AccountMeta; allAccounts: AccountMeta[]; onClose: () => void; onSave: (meta: AccountInput, date: string, value?: number) => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [city, setCity] = useState(initial?.property?.city ?? "");
  const [district, setDistrict] = useState(initial?.property?.district ?? "");
  const [community, setCommunity] = useState(initial?.property?.community ?? "");
  const [area, setArea] = useState(initial?.property?.areaSqm ? String(initial.property.areaSqm) : "");
  const [certificateNo, setCertificateNo] = useState(initial?.property?.certificateNo ?? "");
  const [unitPrice, setUnitPrice] = useState("");
  const [assetKind, setAssetKind] = useState<NonNullable<AccountMeta["otherAsset"]>["kind"]>(initial?.otherAsset?.kind ?? "other");
  const [access, setAccess] = useState<"restricted" | "available" | "unknown">(initial?.otherAsset?.access ?? "restricted");
  const [note, setNote] = useState(initial?.otherAsset?.note ?? "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today());
  const [error, setError] = useState("");
  useEffect(() => { if (kind === "fixed" && assetKind === "jewelry" && !initial) setAccess("unknown"); }, [assetKind, kind, initial]);
  const estimated = kind === "estate" && Number(area) > 0 && Number(unitPrice) > 0 ? Number(area) * Number(unitPrice) : undefined;
  const save = () => {
    if (!name.trim()) return setError("请填写名称");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today() || Number.isNaN(Date.parse(date))) return setError("请选择有效且不晚于今天的估值日期");
    if (kind === "estate" && (!city.trim() || !community.trim() || !Number.isFinite(Number(area)) || !(Number(area) > 0))) return setError("请填写城市、小区和大于 0 的建筑面积");
    const certificateKey = certificateNo.replace(/\s/g, "").toUpperCase();
    if (certificateKey && allAccounts.some((a) => a.id !== initial?.id && a.property?.certificateNo?.replace(/\s/g, "").toUpperCase() === certificateKey)) return setError("这个房产证号已经登记过，请编辑原房产，避免重复计入");
    if (unitPrice && (!(Number(unitPrice) > 0) || !Number.isFinite(Number(unitPrice)))) return setError("单价必须大于 0");
    if (amount && (!Number.isFinite(Number(amount)) || Number(amount) < 0)) return setError("金额必须是非负数字");
    const value = kind === "estate" ? estimated : amount.trim() ? Number(amount) : undefined;
    const property: NonNullable<AccountMeta["property"]> = { ...initial?.property, city: city.trim(), district: district.trim() || undefined,
      community: community.trim(), areaSqm: Number(area), certificateNo: certificateNo.trim() || undefined };
    const meta: AccountInput = {
      name: name.trim(), cat: initial?.cat ?? kind, type: kind === "estate" ? "房产" : kinds.find((k) => k.value === assetKind)?.label ?? "其他资产",
      comp: kind === "estate" ? "房产" : assetKind === "pension" ? "养老金" : assetKind === "housing_fund" ? "公积金" : "其他固定资产",
      institution: initial?.institution ?? "—", owner: initial?.owner ?? "全家", color: initial?.color ?? (kind === "estate" ? "#005b9b" : "#7d8a1e"), rate: initial?.rate ?? 0,
      ...(kind === "estate" ? { property: estimated !== undefined ? propertyValuation(property, Number(unitPrice), date).property : property } :
        { otherAsset: { kind: assetKind as NonNullable<AccountMeta["otherAsset"]>["kind"], access, note: note.trim() || undefined } }),
    };
    onSave(meta, date, value);
  };
  return <Modal open title={initial ? "编辑资产资料" : kind === "estate" ? "新增房产" : "新增其他资产"} onClose={onClose} width={500}
    footer={<><Btn variant="ghost" onClick={onClose}>取消</Btn><Btn onClick={save}>保存</Btn></>}>
    <Field label={kind === "estate" ? "房产名称" : "资产名称"}><TextField value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "estate" ? "如 自住房" : "如 个人公积金"} autoFocus /></Field>
    {kind === "estate" ? <>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}><Field label="城市"><TextField value={city} onChange={(e) => setCity(e.target.value)} /></Field><Field label="区县（可选）"><TextField value={district} onChange={(e) => setDistrict(e.target.value)} /></Field></div>
      <Field label="小区"><TextField value={community} onChange={(e) => setCommunity(e.target.value)} /></Field>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}><Field label="建筑面积（㎡）"><TextField value={area} onChange={(e) => setArea(e.target.value)} inputMode="decimal" /></Field><Field label="房产证号（可选，加密保存）"><TextField type="password" autoComplete="off" value={certificateNo} onChange={(e) => setCertificateNo(e.target.value)} /></Field></div>
      <Field label={initial ? "本次单价（元/㎡，可选）" : "首次单价（元/㎡，可稍后填）"}><TextField value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} inputMode="decimal" /></Field>
      {estimated !== undefined && <p style={{ ...muted, marginTop: 0 }}>本次估值：{fmt(estimated)} = {area}㎡ × {Number(unitPrice).toLocaleString()} 元/㎡</p>}
      {!!initial?.property?.priceHistory?.length && <div style={{ ...muted, marginBottom: 12 }}>历史单价：{initial.property.priceHistory.slice(-4).map((entry) => `${entry.date} ${Math.round(entry.unitPrice).toLocaleString()}元/㎡`).join(" · ")}</div>}
    </> : <>
      <Field label="资产类型"><Select value={assetKind} onChange={(e) => setAssetKind(e.target.value as typeof assetKind)} options={kinds.map((k) => ({ ...k }))} /></Field>
      <Field label="提取状态"><Select value={access} onChange={(e) => setAccess(e.target.value as typeof access)} options={[{ value: "restricted", label: "暂不可提取" }, { value: "available", label: "可用" }, { value: "unknown", label: "条件未确认" }]} /></Field>
      <Field label="本次金额（可稍后填）"><TextField value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></Field>
      <Field label="备注（可选）"><TextField value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </>}
    <Field label="估值日期"><TextField type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
    {error && <p style={{ color: "var(--red)", fontSize: 12 }}>{error}</p>}
  </Modal>;
}
