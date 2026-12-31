import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AccountMeta, Dataset } from "../data/types";
import type { AccountInput } from "../vault/ops";
import { balanceAt, inAssetPackage, packageTrend, propertyValuation, type AssetPackageKind } from "../lib/assetPackages";
import { fmt } from "../lib/format";
import { useBreakpoint } from "../lib/breakpoint";
import { Btn, Field, Modal, Select, TextField, card } from "../ui";

type SaveAsset = (id: string | undefined, meta: AccountInput, date: string, value?: number) => void;
const muted: React.CSSProperties = { fontSize: 12, color: "var(--text-tertiary)", lineHeight: 1.6 };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
type PriceQuote = { ok: boolean; unitPrice?: number; sourceCommunity?: string; error?: string };
const fangLink = (url: string) => /^https:\/\/m\.fang\.com\/xiaoqu\/[a-z]{2,12}\/\d+\.html$/i.test(url) ||
  /^https:\/\/fangjia\.fang\.com\/[a-z]{2,12}\/process\/\d+\.htm$/i.test(url);
async function readOnlinePrice(url: string, community: string, city: string): Promise<{ unitPrice: number; sourceCommunity: string }> {
  const response = await fetch(`/api/property/price?url=${encodeURIComponent(url)}&community=${encodeURIComponent(community)}&city=${encodeURIComponent(city)}`, { cache: "no-store" });
  if (!response.ok) throw new Error("价格服务暂时不可用");
  const quote = await response.json() as PriceQuote;
  if (!quote.ok || !quote.unitPrice) throw new Error(quote.error || "没有查到小区参考价");
  return { unitPrice: quote.unitPrice, sourceCommunity: quote.sourceCommunity || "来源页面" };
}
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
  const [priceStatus, setPriceStatus] = useState<Record<string, string>>({});
  const [priceBusy, setPriceBusy] = useState<Record<string, boolean>>({});
  const attempted = useRef(new Set<string>());
  const refreshing = useRef(new Set<string>());
  const trend = useMemo(() => packageTrend(dataset, kind), [dataset, kind]);
  const latestDate = dataset.snapshots[dataset.snapshots.length - 1]?.date ?? today();
  const valuedCount = accounts.filter((a) => balanceAt(dataset, a.id, latestDate) !== undefined).length;
  const total = accounts.reduce((sum, a) => sum + (balanceAt(dataset, a.id, latestDate) ?? 0), 0);
  const title = kind === "estate" ? "房产资产包" : "其他资产包";
  const updatePrice = async (a: AccountMeta, automatic = false) => {
    const p = a.property;
    if (!p || !(p.areaSqm > 0) || !p.priceSource || !fangLink(p.priceSource)) {
      setPriceStatus((s) => ({ ...s, [a.id]: "请先在资料中填写建筑面积和房天下价格来源链接" }));
      return;
    }
    if (refreshing.current.has(a.id)) return;
    refreshing.current.add(a.id);
    setPriceBusy((s) => ({ ...s, [a.id]: true }));
    setPriceStatus((s) => ({ ...s, [a.id]: "正在读取小区参考单价…" }));
    try {
      const { unitPrice, sourceCommunity } = await readOnlinePrice(p.priceSource, p.community, p.city);
      const date = today();
      const valuation = propertyValuation(p, unitPrice, date);
      const { id, ...meta } = a;
      onSave(id, { ...meta, property: valuation.property }, date, valuation.value);
      setPriceStatus((s) => ({ ...s, [a.id]: `已更新：${p.areaSqm}㎡ × ${unitPrice.toLocaleString()} 元/㎡ = ${fmt(valuation.value)} · 来源页面：${sourceCommunity}` }));
    } catch (error) {
      setPriceStatus((s) => ({ ...s, [a.id]: `${automatic ? "自动" : "本次"}更新失败：${String(error instanceof Error ? error.message : error)}；原估值已保留` }));
    } finally {
      refreshing.current.delete(a.id);
      setPriceBusy((s) => ({ ...s, [a.id]: false }));
    }
  };
  useEffect(() => {
    if (kind !== "estate" || (window as any).__PIC_FINANCE_READONLY__) return;
    for (const a of accounts) {
      const p = a.property;
      if (!p?.priceSource || !fangLink(p.priceSource) || p.priceBasis !== "reference" || !p.priceObservedOn ||
          Date.parse(today()) - Date.parse(p.priceObservedOn) < 30 * 86400000) continue;
      const key = `${a.id}:${p.priceObservedOn}`;
      if (attempted.current.has(key)) continue;
      attempted.current.add(key);
      void updatePrice(a, true);
    }
  }, [accounts, kind, onSave]);
  return <div style={{ padding: phone ? "18px 14px 34px" : "24px 32px 40px" }}>
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
      <div><h1 style={{ fontSize: phone ? 21 : 25, margin: "0 0 5px", color: "var(--text-primary)" }}>{title}</h1>
        <p style={{ ...muted, margin: 0 }}>{kind === "estate" ? "按小区、面积与参考单价观察估值；房产证号仅保存在加密金库。" : "归纳医保、养老、公积金与家中其他实物资产；受限资金与可用资金分开标记。"}</p></div>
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
    {kind === "estate" && <p style={{ ...muted, margin: "0 0 14px" }}>填写建筑面积和房天下来源链接后，点“联网更新估值”会重新读取单价，以面积 × 单价记录本次房产价值。价格超过 30 天时，Mac 打开本页也会尝试自动更新；查不到就保留旧值。网页价格是小区参考价，不是实际成交价；房产证号不会发给行情网站。</p>}
    <div style={{ ...card, overflow: "hidden" }}>
      {accounts.length ? accounts.map((a) => {
        const value = balanceAt(dataset, a.id, latestDate);
        const p = a.property;
        const access = a.otherAsset?.access === "restricted" ? "暂不可提取" : a.otherAsset?.access === "available" ? "可用" : "提取条件未确认";
        return <div key={a.id} style={{ display: "flex", gap: 12, alignItems: "center", padding: "14px 18px", borderTop: "1px solid var(--separator)", flexWrap: phone ? "wrap" : "nowrap" }}>
          <div style={{ flex: 1, minWidth: 160 }}><strong style={{ color: "var(--text-primary)", fontSize: 14 }}>{a.name}</strong>
            <div style={muted}>{p ? `${p.city}${p.district ? ` · ${p.district}` : ""} · ${p.community} · ${p.areaSqm}㎡` : kind === "estate" ? "待补充房屋资料" : `${kinds.find((k) => k.value === a.otherAsset?.kind)?.label ?? a.type} · ${access}`}</div>
            {p?.unitPrice && <div style={muted}>参考 {Math.round(p.unitPrice).toLocaleString()} 元/㎡ · {p.priceObservedOn ?? "日期未填"} · {p.priceBasis === "transaction" ? "成交" : p.priceBasis === "listing" ? "挂牌" : p.priceBasis === "reference" ? "小区参考价" : "手工估值"}</div>}
            <div style={muted}>默认仅在{kind === "estate" ? "房产" : "其他"}资产包统计 · 仪表板可选择计入总资产</div>
            {p?.priceObservedOn && Date.parse(today()) - Date.parse(p.priceObservedOn) > 30 * 86400000 && <div style={{ ...muted, color: "var(--orange)" }}>参考价格已超过 30 天，请更新来源与单价</div>}
            {priceStatus[a.id] && <div style={{ ...muted, color: priceStatus[a.id].includes("失败") ? "var(--orange)" : "var(--accent)" }}>{priceStatus[a.id]}</div>}
            {p?.priceSource && /^https?:\/\//i.test(p.priceSource) && <a href={p.priceSource} target="_blank" rel="noreferrer" style={{ ...muted, color: "var(--accent)" }}>查看估值来源 ↗</a>}
          </div>
          <div style={{ textAlign: "right", minWidth: 110 }}><strong style={{ color: "var(--text-primary)" }}>{value === undefined ? "待估值" : fmt(value)}</strong></div>
          {kind === "estate" && <Btn variant="soft" disabled={!!priceBusy[a.id] || !p?.areaSqm || !p.priceSource || !fangLink(p.priceSource)} onClick={() => void updatePrice(a)}>{priceBusy[a.id] ? "正在更新…" : "联网更新估值"}</Btn>}
          <Btn variant="soft" onClick={() => setEditing(a)}>资料 / 估值</Btn>
          <Btn variant="ghost" onClick={() => onOpenAccount(a.id)}>历史</Btn>
        </div>;
      }) : <div style={{ ...muted, padding: 22 }}>还没有{kind === "estate" ? "房产" : "其他资产"}，可在这里添加；已存在的同类账户会自动列出。</div>}
    </div>
    {editing !== undefined && <AssetEditor key={`${kind}-${editing?.id ?? "new"}`} kind={kind} initial={editing ?? undefined} allAccounts={dataset.accounts}
      onClose={() => setEditing(undefined)} onSave={(meta, date, value) => { onSave(editing?.id, meta, date, value); setEditing(undefined); }} />}
  </div>;
}

function Trend({ points }: { points: { date: string; value: number }[] }) {
  if (!points.length) return <div style={muted}>记录估值后显示趋势。</div>;
  const values = points.map((p) => p.value);
  const lo = Math.min(...values), hi = Math.max(...values), span = Math.max(hi - lo, hi * 0.05, 1);
  const coords = points.map((p, i) => ({ x: points.length === 1 ? 50 : 4 + i * 92 / (points.length - 1), y: 84 - (p.value - lo) / span * 68 }));
  return <><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="资产估值趋势" style={{ display: "block", width: "100%", height: 130 }}>
    <line x1="0" y1="85" x2="100" y2="85" stroke="var(--separator-strong)" strokeWidth="0.6" />
    {points.length > 1 && <polyline points={coords.map((c) => `${c.x},${c.y}`).join(" ")} fill="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
    {coords.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r="1.3" fill="var(--accent)" />)}
  </svg><div style={{ ...muted, display: "flex", justifyContent: "space-between" }}><span>{points[0].date}</span><span>{points[points.length - 1]?.date}</span></div></>;
}

function AssetEditor({ kind, initial, allAccounts, onClose, onSave }: { kind: AssetPackageKind; initial?: AccountMeta; allAccounts: AccountMeta[]; onClose: () => void; onSave: (meta: AccountInput, date: string, value?: number) => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [city, setCity] = useState(initial?.property?.city ?? "");
  const [district, setDistrict] = useState(initial?.property?.district ?? "");
  const [community, setCommunity] = useState(initial?.property?.community ?? "");
  const [area, setArea] = useState(initial?.property?.areaSqm ? String(initial.property.areaSqm) : "");
  const [certificateNo, setCertificateNo] = useState(initial?.property?.certificateNo ?? "");
  const [unitPrice, setUnitPrice] = useState("");
  const [source, setSource] = useState(initial?.property?.priceSource ?? "");
  const [basis, setBasis] = useState<"transaction" | "listing" | "reference" | "manual">(initial?.property?.priceBasis ?? "manual");
  const [assetKind, setAssetKind] = useState<NonNullable<AccountMeta["otherAsset"]>["kind"]>(initial?.otherAsset?.kind ?? "other");
  const [access, setAccess] = useState<"restricted" | "available" | "unknown">(initial?.otherAsset?.access ?? "restricted");
  const [note, setNote] = useState(initial?.otherAsset?.note ?? "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today());
  const [error, setError] = useState("");
  const [fetching, setFetching] = useState(false);
  const [sourceCommunity, setSourceCommunity] = useState("");
  useEffect(() => { if (kind === "fixed" && assetKind === "jewelry" && !initial) setAccess("unknown"); }, [assetKind, kind, initial]);
  const estimated = kind === "estate" && Number(area) > 0 && Number(unitPrice) > 0 ? Number(area) * Number(unitPrice) : undefined;
  const save = () => {
    if (!name.trim()) return setError("请填写名称");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today() || Number.isNaN(Date.parse(date))) return setError("请选择有效且不晚于今天的估值日期");
    if (kind === "estate" && (!city.trim() || !community.trim() || !(Number(area) > 0))) return setError("请填写城市、小区和大于 0 的建筑面积");
    const certificateKey = certificateNo.replace(/\s/g, "").toUpperCase();
    if (certificateKey && allAccounts.some((a) => a.id !== initial?.id && a.property?.certificateNo?.replace(/\s/g, "").toUpperCase() === certificateKey)) return setError("这个房产证号已经登记过，请编辑原房产，避免重复计入");
    if (unitPrice && (!(Number(unitPrice) > 0) || !Number.isFinite(Number(unitPrice)))) return setError("参考单价必须大于 0");
    if (unitPrice && basis !== "manual" && !source.trim()) return setError("选择成交或挂牌口径时，请附上价格来源链接");
    if (amount && (!Number.isFinite(Number(amount)) || Number(amount) < 0)) return setError("金额必须是非负数字");
    if (source.trim() && !/^https?:\/\//i.test(source.trim())) return setError("来源链接需以 http:// 或 https:// 开头");
    const value = kind === "estate" ? estimated : amount.trim() ? Number(amount) : undefined;
    const meta: AccountInput = {
      name: name.trim(), cat: initial?.cat ?? kind, type: kind === "estate" ? "房产" : kinds.find((k) => k.value === assetKind)?.label ?? "其他资产",
      comp: kind === "estate" ? "房产" : assetKind === "pension" ? "养老金" : assetKind === "housing_fund" ? "公积金" : "其他固定资产",
      institution: initial?.institution ?? "—", owner: initial?.owner ?? "全家", color: initial?.color ?? (kind === "estate" ? "#005b9b" : "#7d8a1e"), rate: initial?.rate ?? 0,
      ...(kind === "estate" ? { property: { city: city.trim(), district: district.trim() || undefined, community: community.trim(), areaSqm: Number(area), certificateNo: certificateNo.trim() || undefined,
        unitPrice: estimated !== undefined ? Number(unitPrice) : initial?.property?.unitPrice, priceObservedOn: estimated !== undefined ? date : initial?.property?.priceObservedOn,
        priceSource: source.trim() || undefined, priceBasis: estimated !== undefined ? basis : initial?.property?.priceBasis,
        priceHistory: estimated !== undefined ? [...(initial?.property?.priceHistory ?? []).filter((entry) => entry.date !== date), { date, unitPrice: Number(unitPrice), source: source.trim() || undefined, basis }].sort((a, b) => a.date.localeCompare(b.date)) : initial?.property?.priceHistory } } :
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
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}><Field label="参考单价（元/㎡，可稍后填）"><TextField value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} inputMode="decimal" /></Field><Field label="价格口径"><Select value={basis} onChange={(e) => setBasis(e.target.value as typeof basis)} options={[{ value: "transaction", label: "小区成交参考" }, { value: "listing", label: "挂牌参考" }, { value: "reference", label: "小区参考价" }, { value: "manual", label: "手工估值" }]} /></Field></div>
      <Field label="价格来源链接（可选）"><TextField value={source} onChange={(e) => setSource(e.target.value)} placeholder="https://..." /></Field>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
        <Btn variant="soft" disabled={fetching} onClick={async () => {
          setError("");
          if (!fangLink(source.trim())) return setError("请先粘贴房天下小区详情或查房价页面链接");
          if (!community.trim()) return setError("请先填写小区名称");
          setFetching(true);
          try { const quote = await readOnlinePrice(source.trim(), community.trim(), city.trim()); setUnitPrice(String(quote.unitPrice)); setSourceCommunity(quote.sourceCommunity); setBasis("reference"); setDate(today()); }
          catch (e) { setError(String(e instanceof Error ? e.message : e)); }
          finally { setFetching(false); }
        }}>{fetching ? "正在读取…" : "读取网上参考价"}</Btn>
        <span style={muted}>支持 m.fang.com/xiaoqu 和 fangjia.fang.com/.../process 链接；Mac 版每 30 天可自动查一次。网页版可预览价格，保存请在 Mac 操作。</span>
      </div>
      {sourceCommunity && <p style={{ ...muted, marginTop: -6 }}>来源页面：{sourceCommunity} · 小区参考价（非成交价）</p>}
      {estimated !== undefined && <p style={{ ...muted, marginTop: 0 }}>本次估值：{fmt(estimated)} = {area}㎡ × {Number(unitPrice).toLocaleString()} 元/㎡</p>}
      {!!initial?.property?.priceHistory?.length && <div style={{ ...muted, marginBottom: 12 }}>历史参考单价：{initial.property.priceHistory.slice(-4).map((entry) => `${entry.date} ${Math.round(entry.unitPrice).toLocaleString()}元/㎡`).join(" · ")}</div>}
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
