import type { View } from "../lib/compute";
import { Btn, card, Segmented } from "../ui";
import { fmt } from "../lib/format";
import { useCountUp, rise } from "../lib/anim";
import { useBreakpoint } from "../lib/breakpoint";
import { IconChevron, IconPlus } from "../icons";

type AccVM = View["groups"][number]["accounts"][number];
export type AccMode = "group" | "flat" | "updated";

// mode 由外层(Shell)托管、当 props 传进来——账户列表进详情页再退出时组件会被卸载重挂载，
// 排序方式如果放在这个组件自己的 state 里就会跟着丢、变回默认"按分类"，这里改成受控。
export default function Accounts({ view, mode, onModeChange, onOpen, onAddAccount, onLiquidity }: {
  view: View; mode: AccMode; onModeChange: (m: AccMode) => void; onOpen: (id: string) => void; onAddAccount: () => void; onLiquidity: () => void;
}) {
  const phone = useBreakpoint() === "phone";
  const t = view.totals;
  const netA = useCountUp(t.netRaw);
  const aA = useCountUp(t.assetsRaw);
  const lA = useCountUp(t.liabRaw);

  return (
    <div style={{ padding: phone ? "16px 14px 28px" : "24px 32px 40px" }}>
      {/* 手机：汇总条竖过来（净资产整行 + 总资产/总负债并排），新增账户降到下面整行 */}
      <div className="fv-rise" style={{ ...rise(0), display: "flex", flexDirection: phone ? "column" : "row", alignItems: phone ? "stretch" : "center", gap: phone ? 10 : 16, marginBottom: phone ? 14 : 18 }}>
        <div style={{ flex: 1, ...card, padding: phone ? "14px 16px" : "16px 22px", display: "flex", flexDirection: phone ? "column" : "row", alignItems: phone ? "stretch" : "center", gap: phone ? 12 : 28, minWidth: 0 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>净资产</div>
            <div style={{ fontSize: phone ? 26 : 22, fontWeight: 700, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{fmt(netA)}</div>
          </div>
          {phone
            ? <div style={{ height: 0.5, background: "var(--separator-strong)" }} />
            : <div style={{ width: 0.5, height: 34, background: "var(--separator-strong)" }} />}
          <div className="fv-keep-cols" style={{ display: phone ? "grid" : "contents", gridTemplateColumns: "1fr 1fr", gap: 12, minWidth: 0 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>总资产</div>
              <div style={{ fontSize: 16, fontWeight: 600, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums", marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{fmt(aA)}</div>
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>总负债</div>
              <div style={{ fontSize: 16, fontWeight: 600, color: "var(--red)", fontVariantNumeric: "tabular-nums", marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{fmt(lA)}</div>
            </div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: phone ? "column" : "row", gap: 8 }}>
          <Btn variant="soft" onClick={onLiquidity} style={{ height: phone ? 44 : 36, width: phone ? "100%" : undefined }}>查看可调资金与到期</Btn>
          <Btn onClick={onAddAccount} style={{ height: phone ? 44 : 36, width: phone ? "100%" : undefined, flex: "none" }}><IconPlus />新增账户</Btn>
        </div>
      </div>

      <div className="fv-rise" style={{ ...rise(70), display: "flex", alignItems: "center", marginBottom: 16 }}>
        <Segmented value={mode} onChange={(m) => onModeChange(m as AccMode)} style={{ width: phone ? "100%" : 300 }}
          options={[{ value: "group", label: "按分类" }, { value: "flat", label: "全部排序" }, { value: "updated", label: "按更新时间" }]} />
      </div>

      {mode === "group" ? (
        view.groups.map((grp, gi) => (
          <div key={grp.cat} className="fv-rise" style={{ ...rise(140 + gi * 70), marginBottom: 22 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", padding: "0 4px 9px" }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", letterSpacing: "0.01em" }}>{grp.title}</div>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: grp.subtotalColor, fontVariantNumeric: "tabular-nums" }}>{grp.subtotal}</div>
            </div>
            <div style={{ ...card, overflow: "hidden" }}>
              {grp.accounts.map((acc) => <AccountRow key={acc.id} acc={acc} onOpen={onOpen} />)}
            </div>
          </div>
        ))
      ) : (
        <div className="fv-rise" style={{ ...rise(140), ...card, overflow: "hidden" }}>
          {(mode === "flat" ? view.flatAccounts : view.byUpdated).map((acc) => <AccountRow key={acc.id} acc={acc} onOpen={onOpen} showCat />)}
        </div>
      )}
    </div>
  );
}

function AccountRow({ acc, onOpen, showCat }: { acc: AccVM; onOpen: (id: string) => void; showCat?: boolean }) {
  const phone = useBreakpoint() === "phone";
  // 手机上 390 宽塞不下七列。按交接说明取舍：只留「头像 · 名称/副标题 · 余额/较上次 · chevron」，
  // 占比进度条、更新时间两列、超时角标都去掉（超时信息进详情页还看得到）。
  if (phone) {
    return (
      <div onClick={() => onOpen(acc.id)} className="fv-row" style={{ display: "flex", alignItems: "center", gap: 11, padding: "12px 14px", borderTop: acc.border, cursor: "pointer", minHeight: 60 }}>
        <span style={{ width: 34, height: 34, borderRadius: 9, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", background: `color-mix(in srgb, ${acc.color} 15%, transparent)`, color: acc.color }}>
          <span style={{ fontSize: 12.5, fontWeight: 700 }}>{acc.initial}</span>
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{acc.name}</div>
          <div style={{ fontSize: 11, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            <span style={{ color: "var(--text-tertiary)" }}>{showCat ? acc.catTitle : acc.type} · </span>
            {acc.estateSeparate || acc.otherSeparate
              ? <span style={{ color: "var(--accent)", fontWeight: 500 }}>{acc.estateSeparate ? "房产" : "其他资产"}单独统计</span>
              : acc.offBalance
              ? <span style={{ color: "var(--accent)", fontWeight: 500 }}>独立运营{acc.lock && !acc.lock.unlocked ? ` · ${acc.lock.label}` : ""}</span>
              : <span style={{ color: acc.overdue ? "var(--red)" : acc.stale ? "var(--orange)" : "var(--text-tertiary)", fontWeight: 400 }}>{acc.ago}</span>}
          </div>
        </div>
        <div style={{ textAlign: "right", flex: "none", minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: acc.amountColor, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{acc.balance}</div>
          <div style={{ fontSize: 10.5, color: acc.deltaColor, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{acc.deltaText}</div>
        </div>
        <span style={{ flex: "none" }}><IconChevron size={15} /></span>
      </div>
    );
  }
  return (
    <div onClick={() => onOpen(acc.id)} className="fv-row" style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 20px", borderTop: acc.border, cursor: "pointer" }}>
      <span style={{ width: 38, height: 38, borderRadius: 10, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", background: `color-mix(in srgb, ${acc.color} 15%, transparent)`, color: acc.color }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>{acc.initial}</span>
      </span>
      <div style={{ minWidth: 0, width: 150 }}>
        <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{acc.name}</div>
        <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{acc.sub}</div>
      </div>
      <span style={{ fontSize: 11, color: "var(--text-secondary)", background: "var(--fill-quaternary)", padding: "3px 9px", borderRadius: 6, whiteSpace: "nowrap" }}>{showCat ? acc.catTitle : acc.type}</span>
      {acc.offBalance && (
        <span title="不计入家庭总资产，在仪表盘「独立运营资产」里单独列示" style={{ fontSize: 11, fontWeight: 600, color: "var(--accent)", background: "var(--accent-soft)", padding: "3px 9px", borderRadius: 6, whiteSpace: "nowrap" }}>
          独立运营{acc.lock && !acc.lock.unlocked ? ` · ${acc.lock.label}` : ""}
        </span>
      )}
      {(acc.estateSeparate || acc.otherSeparate) && <span title="默认在资产包单独统计；仪表板可选择计入总资产" style={{ fontSize: 11, fontWeight: 600, color: "var(--accent)", background: "var(--accent-soft)", padding: "3px 9px", borderRadius: 6, whiteSpace: "nowrap" }}>{acc.estateSeparate ? "房产" : "其他资产"}单独统计</span>}
      <div style={{ flex: 1, minWidth: 20, maxWidth: 64 }}>
        <div style={{ height: 5, borderRadius: 3, background: "var(--track)", overflow: "hidden" }}>
          <div style={{ height: "100%", width: acc.pctWidth, background: acc.color, borderRadius: 3 }} />
        </div>
      </div>
      <div style={{ textAlign: "right", width: 88 }} title={`更新于 ${acc.updated}`}>
        <div style={{ fontSize: 11.5, fontWeight: 500, color: acc.stale ? "var(--orange)" : "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>{acc.ago}</div>
        <div style={{ fontSize: 10.5, color: acc.stale ? "var(--orange)" : "var(--text-tertiary)", fontVariantNumeric: "tabular-nums" }}>{acc.updated}</div>
      </div>
      <div style={{ textAlign: "right", width: 112 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: acc.amountColor, fontVariantNumeric: "tabular-nums" }}>{acc.balance}</div>
        <div style={{ fontSize: 11, color: acc.deltaColor, fontVariantNumeric: "tabular-nums" }} title={acc.prevDate ? `较上次（${acc.prevDate}）` : "首次记录"}>较上次 {acc.deltaText}</div>
      </div>
      <span style={{ flex: "none" }}><IconChevron size={16} /></span>
      <span style={{ width: 62, flex: "none", display: "flex", justifyContent: "flex-end" }}>
        {acc.overdue && <span style={{ fontSize: 10, fontWeight: 600, color: "var(--red)", background: "color-mix(in srgb, var(--red) 15%, transparent)", padding: "2px 6px", borderRadius: 5, whiteSpace: "nowrap" }}>超时更新</span>}
      </span>
    </div>
  );
}
