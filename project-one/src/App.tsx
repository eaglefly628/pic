import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVault } from "./vault/VaultContext";
import { useTheme } from "./lib/theme";
import { buildView, trustEnabled, type RangeKey } from "./lib/compute";
import { accountPeriodForDate } from "./lib/statMonth";
import { useBreakpoint } from "./lib/breakpoint";
import { isEmbedded, goHomeHub } from "./lib/embed";
import type { VaultData } from "./vault/types";
import type { LiquidityPlan } from "./data/types";
import { addAccount, addSnapshot, addAssetValuation, addTrackedAsset, deleteAccount, deleteAssetValuation, deleteSnapshotEntry, updateAccount } from "./vault/ops";
import {
  IconShield, IconDashboard, IconCard, IconLock, IconUser, IconImport, IconGear, IconChevron, IconSearch, IconKey,
  IconPercent, IconWallet, IconChartUp, IconMarkets,
} from "./icons";
import Unlock from "./screens/Unlock";
import Dashboard from "./screens/Dashboard";
import Accounts, { type AccMode } from "./screens/Accounts";
import Detail from "./screens/Detail";
import Passwords from "./screens/Passwords";
import Info from "./screens/Info";
import ImportData from "./screens/ImportData";
import Settings from "./screens/Settings";
import Interest from "./screens/Interest";
import Income from "./screens/Income";
import Budget from "./screens/Budget";
import Markets from "./screens/Markets";
import Pension from "./screens/Pension";
import Liquidity, { MaturityNotice } from "./screens/Liquidity";
import AssetPackages from "./screens/AssetPackages";
import Secret from "./screens/Secret";
import { AccountEditor, SnapshotEditor } from "./screens/editors";
import Search, { type SearchTarget } from "./screens/Search";

type Screen =
  | "dashboard" | "accounts" | "detail" | "passwords" | "info" | "import"
  | "settings" | "interest" | "income" | "budget" | "markets" | "pension" | "liquidity" | "estateAssets" | "otherAssets"
  | "more";   // 仅手机：装下 Tab Bar 放不下的入口

const glass: React.CSSProperties = {
  backdropFilter: "blur(40px) saturate(180%)", WebkitBackdropFilter: "blur(40px) saturate(180%)",
};
const groupLabel: React.CSSProperties = { fontSize: 11, fontWeight: 600, color: "var(--text-tertiary)", padding: "14px 10px 4px", letterSpacing: "0.02em" };

function navStyle(active: boolean, collapsed: boolean): React.CSSProperties {
  return {
    position: "relative", zIndex: 1,
    display: "flex", alignItems: "center", gap: 10, width: "100%",
    justifyContent: collapsed ? "center" : "flex-start",
    textAlign: "left", border: "none",
    cursor: "pointer", fontSize: 13.5, fontWeight: 500,
    padding: collapsed ? "9px 0" : "7px 10px", borderRadius: 8, marginBottom: 1,
    background: "transparent", color: active ? "#fff" : "var(--text-secondary)",
  };
}

export default function App() {
  const { status, data } = useVault();
  const { theme } = useTheme();

  if (status === "loading") {
    return <div className="fv-root" data-theme={theme} style={{ minHeight: "100vh", background: "var(--wallpaper)" }} />;
  }
  if (status !== "unlocked" || !data) {
    return <div className="fv-root" data-theme={theme}><Unlock /></div>;
  }
  return <div className="fv-root" data-theme={theme}><Shell data={data} /></div>;
}

/** 某账户真正记录过的日期 → 当时余额。snapshots 里每期都会给所有账户结转余额，
 *  所以不能只看 balances 有没有值；touched 才是「这一期确实记了这个账户」。 */
function recordedDatesOf(snaps: { date: string; balances: Record<string, number | null>; touched?: string[] }[], accId?: string) {
  const m = new Map<string, number>();
  if (!accId) return m;
  for (const s of snaps) {
    const v = s.balances[accId];
    if (v == null) continue;
    const touched = s.touched ? s.touched.includes(accId) : true;
    if (touched) m.set(s.date, v);
  }
  return m;
}

function Shell({ data }: { data: VaultData }) {
  const { update, lock } = useVault();
  const { theme, toggle } = useTheme();
  const bp = useBreakpoint();
  const isPhone = bp === "phone";
  const isTablet = bp === "tablet";
  const embedded = isEmbedded();          // 嵌在大厅 iframe 里跑 → 才有「上一层」可回

  // 导航栈：返回要回到「真正的来路」，而不是一张写死的映射表
  // （比如预算与预测既能从「收支」下钻、也能从「更多」进，写死就会指错）。
  const [stack, setStack] = useState<Screen[]>(["dashboard"]);
  const screen = stack[stack.length - 1];
  const push = (s: Screen) => setStack((st) => (st[st.length - 1] === s ? st : [...st, s]));
  const setScreen = (s: Screen) => setStack([s]);          // 一级入口：清栈重来
  const pop = () => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
  const [selectedId, setSelectedId] = useState<string>(data.dataset.accounts[0]?.id ?? "");
  const [range, setRange] = useState<RangeKey>("1y");
  const [includeEstate, setIncludeEstate] = useState(false);
  const [includeOther, setIncludeOther] = useState(false);
  const [accMode, setAccMode] = useState<AccMode>("group"); // 提到这一层，进详情页再退出不会丢排序方式
  const [railOpen, setRailOpen] = useState(false);          // 平板：侧栏是否展开
  const collapsed = isTablet && !railOpen;

  const navRef = useRef<HTMLElement>(null);
  const [navInd, setNavInd] = useState<{ top: number; height: number; left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = navRef.current?.querySelector('[data-active="1"]') as HTMLElement | null;
    if (el) setNavInd({ top: el.offsetTop, height: el.offsetHeight, left: el.offsetLeft, width: el.offsetWidth });
    else setNavInd(null);
  }, [screen, collapsed, bp]);

  const [accEditor, setAccEditor] = useState<{ open: boolean; editing: boolean }>({ open: false, editing: false });
  const [snapEditor, setSnapEditor] = useState(false);
  const [secretOpen, setSecretOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [displayVersion, setDisplayVersion] = useState("版本信息");
  React.useEffect(() => {
    let active = true;
    fetch("/api/version", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((info) => {
        if (active && typeof info?.version === "string" && /^\d+\.\d+\.\d+/.test(info.version)) {
          setDisplayVersion(`v${info.version}`);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  // ⌘K / Ctrl+K 全局呼出搜索。之前顶栏那个搜索框只是个样子，角标写着 ⌘K 却什么都不做。
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearchOpen((v) => !v); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const onSearchGo = (t: SearchTarget) => {
    if (t.kind === "account") open(t.id);
    else if (t.kind === "income") setScreen("income");
    else if (t.kind === "expense") setScreen("budget");
    else if (t.kind === "password") setScreen("passwords");
    else setScreen("info");
  };
  const clicksRef = useRef(0);
  const lastClickRef = useRef(0);
  const onSecretTap = () => {
    const now = Date.now();
    clicksRef.current = now - lastClickRef.current < 1500 ? clicksRef.current + 1 : 1;
    lastClickRef.current = now;
    if (clicksRef.current >= 5) { clicksRef.current = 0; setSecretOpen(true); }
  };

  const view = useMemo(() => buildView(data.dataset, {
    range, selectedId,
    includeEstate: screen === "dashboard" && includeEstate,
    includeOther: screen === "dashboard" && includeOther,
  }), [data.dataset, range, selectedId, screen, includeEstate, includeOther]);
  const userInitial = (view.meta.userName.slice(0, 1) || "U").toUpperCase();
  const currentAcc = data.dataset.accounts.find((a) => a.id === view.detail.id);
  const snapRecorded = useMemo(
    () => recordedDatesOf(data.dataset.snapshots, currentAcc?.id),
    [data.dataset.snapshots, currentAcc?.id]
  );

  const open = (id: string) => { setSelectedId(id); push("detail"); };

  const TITLES: Record<Screen, string> = {
    dashboard: "仪表盘", accounts: "资金账户", detail: view.detail.name, passwords: "密码保险箱",
    info: "个人信息", import: "导入 / 导出", settings: "设置", interest: "利息预测",
    income: "收入情况", budget: "预算与预测", markets: "财经行情", pension: "养老金测算", liquidity: "资金安排", estateAssets: "房产资产包", otherAssets: "其他资产包", more: "更多",
  };
  const pageTitle = TITLES[screen];

  // 返回目标 = 栈里的上一层。桌面/平板有常驻侧栏，只有账户详情需要返回。
  const back: Screen | undefined = isPhone
    ? (stack.length > 1 ? stack[stack.length - 2] : undefined)
    : (screen === "detail" ? stack[stack.length - 2] ?? "accounts" : screen === "liquidity" ? "accounts" : undefined);

  const sidebarW = collapsed ? 68 : 236;

  const content = (
    <>
      {screen === "dashboard" && <><div style={{ padding: isPhone ? "14px 14px 0" : "18px 32px 0" }}><MaturityNotice dataset={data.dataset} onOpen={() => push("liquidity")} /></div><Dashboard view={view} onOpen={open} range={range} setRange={setRange} includeEstate={includeEstate} setIncludeEstate={setIncludeEstate} includeOther={includeOther} setIncludeOther={setIncludeOther} /></>}
      {screen === "accounts" && <Accounts view={view} mode={accMode} onModeChange={setAccMode} onOpen={open} onAddAccount={() => setAccEditor({ open: true, editing: false })} onLiquidity={() => push("liquidity")} />}
      {screen === "detail" && (
        <Detail
          view={view}
          account={currentAcc}
          onSaveLiquidity={(plan: LiquidityPlan[] | undefined) => update((d) => {
            const account = d.dataset.accounts.find((a) => a.id === currentAcc?.id);
            if (account) { if (plan) account.liquidity = plan; else delete account.liquidity; }
          })}
          onAddSnapshot={() => setSnapEditor(true)}
          onEditAccount={() => setAccEditor({ open: true, editing: true })}
          onDeleteAccount={() => {
            if (currentAcc && confirm(`删除账户「${currentAcc.name}」？\n\n它在所有历史月份里的余额也会一并删掉——净资产曲线会整体重算，不会在删除的那个月出现断崖。此操作不可撤销。`)) {
              update((d) => deleteAccount(d.dataset, currentAcc.id));
              setScreen("accounts");
            }
          }}
          onDeleteSnapshot={(date) => { if (currentAcc) update((d) => currentAcc.cat === "estate" || currentAcc.cat === "fixed" || currentAcc.property || currentAcc.otherAsset
            ? deleteAssetValuation(d.dataset, currentAcc.id, date) : deleteSnapshotEntry(d.dataset, currentAcc.id, date)); }}
        />
      )}
      {screen === "passwords" && <Passwords />}
      {screen === "info" && <Info />}
      {screen === "import" && <ImportData />}
      {screen === "settings" && <Settings />}
      {screen === "interest" && <Interest />}
      {screen === "income" && <Income />}
      {screen === "budget" && <Budget />}
      {screen === "markets" && <Markets />}
      {screen === "pension" && <Pension />}
      {screen === "liquidity" && <Liquidity dataset={data.dataset} onOpen={open} />}
      {(screen === "estateAssets" || screen === "otherAssets") && <AssetPackages dataset={data.dataset} kind={screen === "estateAssets" ? "estate" : "fixed"}
        onOpenAccount={open}
        onSave={(id, meta, date, value) => update((d) => {
          const accountId = id ?? addTrackedAsset(d.dataset, meta, date);
          if (id) updateAccount(d.dataset, id, meta);
          if (value !== undefined) addAssetValuation(d.dataset, accountId, date, value);
        })} />}
      {screen === "more" && <More onGo={push} onLock={lock} embedded={embedded} accounts={view.meta.accountCount} pwCount={data.passwords.length} />}
    </>
  );

  // 窗口容器：桌面是浮在壁纸上的固定尺寸「窗口」，平板/手机直接铺满视口
  const frame: React.CSSProperties = bp === "desktop"
    ? { position: "relative", width: 1200, height: 800, maxWidth: "100%", borderRadius: 13, overflow: "hidden", boxShadow: "var(--win-shadow)", display: "flex", background: "var(--bg-content)", border: "0.5px solid var(--separator-strong)" }
    : { position: "relative", width: "100%", height: "100%", borderRadius: 0, overflow: "hidden", display: "flex", background: "var(--bg-content)", border: "none" };

  return (
    <div className={bp === "desktop" ? "fv-wallpaper" : undefined}
      style={{
        minHeight: "100vh", width: "100%", display: "flex",
        alignItems: "center", justifyContent: "center",
        padding: bp === "desktop" ? 32 : 0,
        height: bp === "desktop" ? undefined : "100vh",
        background: bp === "desktop" ? undefined : "var(--bg-content)",
      }}>
      <div style={frame}>
        {/* 侧栏：手机不要，改用底部 Tab Bar */}
        {!isPhone && (
          <aside style={{ width: sidebarW, flex: "none", background: "var(--bg-sidebar)", ...glass, borderRight: "0.5px solid var(--separator)", display: "flex", flexDirection: "column", transition: "width .28s cubic-bezier(.2,.7,.3,1)" }}>
            {bp === "desktop" && (
              <div style={{ height: 52, flex: "none", display: "flex", alignItems: "center", gap: 8, padding: "0 20px" }}>
                {["#FF5F57", "#FEBC2E", "#28C840"].map((c) => (
                  <span key={c} style={{ width: 12, height: 12, borderRadius: "50%", background: c, boxShadow: "inset 0 0 0 0.5px rgba(0,0,0,0.12)" }} />
                ))}
              </div>
            )}
            <div style={{ padding: collapsed ? "12px 0 14px" : "4px 16px 16px", display: "flex", alignItems: "center", justifyContent: collapsed ? "center" : "flex-start", gap: 11 }}>
              {/* 平板：品牌盾牌兼作折叠开关 */}
              <button
                onClick={() => isTablet && setRailOpen((v) => !v)}
                title={isTablet ? (railOpen ? "收起侧栏" : "展开侧栏") : undefined}
                className={isTablet ? "fv-press" : undefined}
                style={{
                  width: 34, height: 34, flex: "none", borderRadius: 9, border: "none", padding: 0,
                  background: "linear-gradient(160deg,var(--accent),#b08a5e)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  boxShadow: "0 2px 6px var(--accent-soft)", cursor: isTablet ? "pointer" : "default",
                }}>
                <IconShield size={18} />
              </button>
              {!collapsed && (
                <div style={{ lineHeight: 1.2, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{view.meta.vaultName}</div>
                  <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>本地加密 · 已解锁</div>
                </div>
              )}
            </div>

            <nav ref={navRef} className="fv-scroll" style={{ flex: 1, overflowY: "auto", padding: collapsed ? "4px 10px" : "4px 12px", position: "relative" }}>
              {navInd && <div aria-hidden className="fv-navhi" style={{ position: "absolute", top: navInd.top, left: navInd.left, width: navInd.width, height: navInd.height, background: "var(--accent)", borderRadius: 8, boxShadow: "0 2px 8px var(--accent-soft)", zIndex: 0 }} />}
              {!collapsed && <div style={{ ...groupLabel, padding: "8px 10px 4px" }}>概览</div>}
              <NavBtn c={collapsed} active={screen === "dashboard"} onClick={() => setScreen("dashboard")} icon={<IconDashboard />} label="仪表盘" />
              <NavBtn c={collapsed} active={screen === "markets"} onClick={() => setScreen("markets")} icon={<IconMarkets />} label="财经行情" />
              {!collapsed && <div style={groupLabel}>资金</div>}
              <NavBtn c={collapsed} active={screen === "accounts" || screen === "detail"} onClick={() => setScreen("accounts")} icon={<IconCard />} label="资金账户" badge={String(view.meta.accountCount)} />
              {!collapsed && <div style={groupLabel}>家庭资产包</div>}
              <NavBtn c={collapsed} active={screen === "estateAssets"} onClick={() => setScreen("estateAssets")} icon={<IconDashboard />} label="房产资产" />
              <NavBtn c={collapsed} active={screen === "otherAssets"} onClick={() => setScreen("otherAssets")} icon={<IconWallet />} label="其他资产" />
              {!collapsed && <div style={groupLabel}>资金安排</div>}
              <NavBtn c={collapsed} active={screen === "liquidity"} onClick={() => setScreen("liquidity")} icon={<IconWallet />} label="资金安排" />
              <NavBtn c={collapsed} active={screen === "interest"} onClick={() => setScreen("interest")} icon={<IconPercent />} label="利息预测" />
              <NavBtn c={collapsed} active={screen === "pension"} onClick={() => setScreen("pension")} icon={<IconChartUp />} label="养老金测算" />
              <NavBtn c={collapsed} active={screen === "import"} onClick={() => setScreen("import")} icon={<IconImport />} label="导入 / 导出" />
              {!collapsed && <div style={groupLabel}>收支</div>}
              <NavBtn c={collapsed} active={screen === "income"} onClick={() => setScreen("income")} icon={<IconWallet />} label="收入情况" />
              <NavBtn c={collapsed} active={screen === "budget"} onClick={() => setScreen("budget")} icon={<IconChartUp />} label="预算与预测" />
              {!collapsed && <div style={groupLabel}>安全</div>}
              <NavBtn c={collapsed} active={screen === "passwords"} onClick={() => setScreen("passwords")} icon={<IconKey />} label="密码保险箱" badge={String(data.passwords.length)} />
              <NavBtn c={collapsed} active={screen === "info"} onClick={() => setScreen("info")} icon={<IconUser />} label="个人信息" />
              {!collapsed && <div style={groupLabel}>其他</div>}
              <NavBtn c={collapsed} active={screen === "settings"} onClick={() => setScreen("settings")} icon={<IconGear />} label="设置" />
            </nav>

            <div style={{ padding: collapsed ? "10px 10px 12px" : "10px 12px 12px", borderTop: "0.5px solid var(--separator)" }}>
              <button onClick={() => setScreen("info")} className={"fv-nav" + (screen === "info" ? " active" : "")}
                title={collapsed ? view.meta.userName : undefined}
                style={{ display: "flex", alignItems: "center", justifyContent: collapsed ? "center" : "flex-start", gap: 9, width: "100%", border: "none", cursor: "pointer", padding: collapsed ? "6px 0" : "6px 9px", borderRadius: 9, background: screen === "info" ? "var(--accent-soft)" : "transparent" }}>
                <span style={{ width: 28, height: 28, borderRadius: "50%", flex: "none", display: "flex", alignItems: "center", justifyContent: "center", background: "linear-gradient(160deg,var(--accent),#b08a5e)", color: "#fff", fontSize: 12, fontWeight: 700 }}>{userInitial}</span>
                {!collapsed && (
                  <>
                    <div style={{ lineHeight: 1.25, minWidth: 0, textAlign: "left" }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{view.meta.userName}</div>
                      <div style={{ fontSize: 10.5, color: "var(--text-tertiary)" }}>户主 · 管理员</div>
                    </div>
                    <span style={{ marginLeft: "auto", flex: "none" }}><IconChevron /></span>
                  </>
                )}
              </button>
            </div>
          </aside>
        )}

        {/* MAIN */}
        <main style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", background: "var(--bg-content)" }}>
          <div style={{ height: 52, flex: "none", display: "flex", alignItems: "center", gap: isPhone ? 8 : 12, padding: isPhone ? "0 12px" : "0 18px", background: "var(--bg-toolbar)", ...glass, borderBottom: "0.5px solid var(--separator)", zIndex: 5 }}>
            {/* 手机竖版：大厅那排 tab 太挤，应用内自己给一个回首页的口子 */}
            {isPhone && embedded && !back && (
              <button onClick={goHomeHub} title="返回我家里的一切" className="fv-icnbtn"
                style={{ width: 34, height: 34, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 8, marginLeft: -4, background: "var(--fill-quaternary)", border: "0.5px solid var(--separator)", cursor: "pointer", color: "var(--text-secondary)" }}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3.5 11.2 12 4l8.5 7.2" /><path d="M5.8 9.6V19a1 1 0 0 0 1 1h10.4a1 1 0 0 0 1-1V9.6" />
                </svg>
              </button>
            )}
            {back && (
              <button onClick={() => (isPhone ? pop() : setScreen(back))} className="fv-tap" style={{ display: "flex", alignItems: "center", gap: 3, background: "none", border: "none", cursor: "pointer", color: "var(--accent)", fontSize: 13.5, fontWeight: 500, padding: "5px 7px", marginLeft: -7, borderRadius: 7, minHeight: isPhone ? 44 : undefined }}>
                <span style={{ transform: "rotate(180deg)", display: "inline-flex" }}><IconChevron size={17} stroke="var(--accent)" /></span>
                {TITLES[back]}
              </button>
            )}
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{pageTitle}</div>
            <div style={{ flex: 1 }} />
            {/* 搜索框在手机上占不下，收掉 */}
            {isPhone ? (
              <button onClick={() => setSearchOpen(true)} title="搜索" className="fv-icnbtn"
                style={{ width: 36, height: 36, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 8, background: "var(--fill-quaternary)", border: "0.5px solid var(--separator)", cursor: "pointer", color: "var(--text-secondary)" }}>
                <IconSearch size={16} stroke="currentColor" />
              </button>
            ) : (
              <button onClick={() => setSearchOpen(true)} title="搜索全部（⌘K）" className="fv-tap"
                style={{ display: "flex", alignItems: "center", gap: 6, width: isTablet ? 130 : 188, height: 30, padding: "0 10px", borderRadius: 8, background: "var(--fill-quaternary)", border: "0.5px solid var(--separator)", cursor: "pointer", color: "var(--text-tertiary)" }}>
                <IconSearch />
                <span style={{ fontSize: 12.5, whiteSpace: "nowrap" }}>搜索全部</span>
                {!isTablet && <span style={{ marginLeft: "auto", fontSize: 11, border: "0.5px solid var(--separator-strong)", borderRadius: 4, padding: "1px 4px" }}>⌘K</span>}
              </button>
            )}
            <button onClick={toggle} title="切换外观" className="fv-icnbtn" style={{ width: isPhone ? 36 : 30, height: isPhone ? 36 : 30, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 8, background: "var(--fill-quaternary)", border: "0.5px solid var(--separator)", cursor: "pointer", color: "var(--text-secondary)" }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round">
                {theme === "light"
                  ? <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.6 8.6 0 1 0 10.2 10.2Z" />
                  : <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.2M12 19.3v2.2M4.2 4.2l1.6 1.6M18.2 18.2l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.2 19.8l1.6-1.6M18.2 5.8l1.6-1.6" /></>}
              </svg>
            </button>
            {/* 手机把「锁定」收进「更多」，顶栏留给标题 */}
            {!isPhone && (
              <button onClick={lock} className="fv-btn" style={{ display: "flex", alignItems: "center", gap: 6, height: 30, padding: "0 12px", borderRadius: 8, background: "var(--accent)", border: "none", cursor: "pointer", color: "#fff", fontSize: 12.5, fontWeight: 500 }}>
                <IconLock size={14} stroke="currentColor" />锁定
              </button>
            )}
          </div>

          <div className="fv-scroll fv-page" key={screen} style={{ flex: 1, overflowY: "auto" }}>
            {content}
          </div>

          {isPhone && <TabBar screen={screen} onGo={setScreen} />}
        </main>

        {/* 编辑器 */}
        <AccountEditor
          open={accEditor.open}
          initial={accEditor.editing ? currentAcc : undefined}
          trustOn={trustEnabled(data.dataset)}
          onClose={() => setAccEditor({ open: false, editing: false })}
          onSubmit={(meta, balance) => {
            if (accEditor.editing && currentAcc) update((d) => updateAccount(d.dataset, currentAcc.id, meta));
            else update((d) => addAccount(d.dataset, meta, balance));
          }}
        />
        <SnapshotEditor
          open={snapEditor}
          accountName={currentAcc?.name ?? ""}
          recorded={snapRecorded}
          periodForDate={(date) => currentAcc ? accountPeriodForDate(data.dataset.snapshots, currentAcc.id, date) : date.slice(0, 7)}
          onClose={() => setSnapEditor(false)}
          onSubmit={(date, amount) => { if (currentAcc) update((d) => addSnapshot(d.dataset, currentAcc.id, date, amount)); }}
        />

        <Search data={data} open={searchOpen} onClose={() => setSearchOpen(false)} onGo={onSearchGo} />

        {/* 隐藏入口：右下角无反馈小字，连点 5 下进入「私房钱」 */}
        <span onClick={onSecretTap} title="" style={{ position: "absolute", bottom: isPhone ? 88 : 4, right: 10, fontSize: 10.5, color: "var(--text-tertiary)", opacity: 0.6, userSelect: "none", zIndex: 30, padding: "4px 6px" }}>{displayVersion}</span>
        {secretOpen && <Secret onExit={() => setSecretOpen(false)} />}
      </div>
    </div>
  );
}

function NavBtn({ active, onClick, icon, label, badge, c }: {
  active: boolean; onClick: () => void; icon: React.ReactNode; label: string; badge?: string; c: boolean;
}) {
  return (
    <button onClick={onClick} data-active={active ? "1" : undefined} title={c ? label : undefined}
      className={"fv-nav" + (active ? " active" : "")} style={navStyle(active, c)}>
      {icon}
      {!c && <span>{label}</span>}
      {!c && badge != null && <span style={{ marginLeft: "auto", fontSize: 11, color: active ? "rgba(255,255,255,0.85)" : "var(--text-tertiary)", fontVariantNumeric: "tabular-nums" }}>{badge}</span>}
    </button>
  );
}

/* ── 手机底部 Tab Bar ──────────────────────────────────────────
   5 个标签，高 83px（含安全区）。10 个侧栏入口收成：4 个常用 + 「更多」。 */
const TABS: { key: Screen; label: string; icon: React.ReactNode; owns: Screen[] }[] = [
  { key: "dashboard", label: "仪表盘", icon: <IconDashboard size={21} />, owns: ["dashboard"] },
  { key: "accounts", label: "账户", icon: <IconCard size={21} />, owns: ["accounts", "detail", "liquidity"] },
  { key: "income", label: "收支", icon: <IconWallet size={21} />, owns: ["income", "budget"] },
  { key: "passwords", label: "保险箱", icon: <IconKey size={21} />, owns: ["passwords"] },
  { key: "more", label: "更多", icon: <IconGear size={21} />, owns: ["more", "interest", "pension", "markets", "import", "info", "settings", "estateAssets", "otherAssets"] },
];

function TabBar({ screen, onGo }: { screen: Screen; onGo: (s: Screen) => void }) {
  return (
    <nav style={{
      flex: "none", height: 83, paddingBottom: "env(safe-area-inset-bottom, 0px)",
      display: "flex", alignItems: "flex-start",
      background: "var(--bg-toolbar)", ...glass,
      borderTop: "0.5px solid var(--separator)", zIndex: 6,
    }}>
      {TABS.map((t) => {
        const on = t.owns.includes(screen);
        return (
          <button key={t.key} onClick={() => onGo(t.key)} className="fv-press"
            style={{
              flex: 1, minHeight: 56, display: "flex", flexDirection: "column",
              alignItems: "center", justifyContent: "center", gap: 3,
              padding: "9px 0 0", border: "none", background: "transparent", cursor: "pointer",
              color: on ? "var(--accent)" : "var(--text-tertiary)",
            }}>
            {t.icon}
            <span style={{ fontSize: 10, fontWeight: on ? 600 : 500 }}>{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/* ── 手机「更多」页：Tab Bar 放不下的入口都在这 ── */
function More({ onGo, onLock, accounts, pwCount, embedded }: {
  onGo: (s: Screen) => void; onLock: () => void; accounts: number; pwCount: number; embedded: boolean;
}) {
  const rows: { key: Screen; label: string; icon: React.ReactNode; note?: string }[] = [
    { key: "estateAssets", label: "房产资产包", icon: <IconDashboard /> },
    { key: "otherAssets", label: "其他资产包", icon: <IconWallet /> },
    { key: "interest", label: "利息预测", icon: <IconPercent /> },
    { key: "pension", label: "养老金测算", icon: <IconChartUp /> },
    { key: "liquidity", label: "资金安排", icon: <IconWallet /> },
    { key: "budget", label: "预算与预测", icon: <IconChartUp /> },
    { key: "markets", label: "财经行情", icon: <IconMarkets /> },
    { key: "import", label: "导入 / 导出", icon: <IconImport /> },
    { key: "info", label: "个人信息", icon: <IconUser /> },
    { key: "settings", label: "设置", icon: <IconGear /> },
  ];
  return (
    <div style={{ padding: "16px 14px 28px", display: "flex", flexDirection: "column", gap: 14 }}>
      {embedded && (
        <button onClick={goHomeHub} className="fv-row"
          style={{ flex: "none", display: "flex", alignItems: "center", gap: 12, width: "100%", minHeight: 52, padding: "0 16px", border: "0.5px solid var(--separator)", borderRadius: 14, cursor: "pointer", background: "var(--bg-card)", boxShadow: "var(--card-shadow)", color: "var(--text-primary)", fontSize: 14, textAlign: "left" }}>
          <span style={{ color: "var(--accent)", display: "inline-flex" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
              <path d="M3.5 11.2 12 4l8.5 7.2" /><path d="M5.8 9.6V19a1 1 0 0 0 1 1h10.4a1 1 0 0 0 1-1V9.6" />
            </svg>
          </span>
          <span>返回「我家里的一切」</span>
          <span style={{ marginLeft: "auto", display: "inline-flex" }}><IconChevron /></span>
        </button>
      )}

      <div style={{ flex: "none", background: "var(--bg-card)", borderRadius: 16, boxShadow: "var(--card-shadow)", overflow: "hidden" }}>
        {rows.map((r, i) => (
          <button key={r.key} onClick={() => onGo(r.key)} className="fv-row"
            style={{
              display: "flex", alignItems: "center", gap: 12, width: "100%", minHeight: 48,
              padding: "0 16px", border: "none", cursor: "pointer", background: "transparent",
              borderTop: i ? "0.5px solid var(--separator)" : "none",
              color: "var(--text-primary)", fontSize: 14, textAlign: "left",
            }}>
            <span style={{ color: "var(--text-secondary)", display: "inline-flex" }}>{r.icon}</span>
            <span>{r.label}</span>
            <span style={{ marginLeft: "auto", display: "inline-flex" }}><IconChevron /></span>
          </button>
        ))}
      </div>

      <div style={{ flex: "none", fontSize: 11.5, color: "var(--text-tertiary)", padding: "0 4px", fontVariantNumeric: "tabular-nums" }}>
        {accounts} 个账户 · {pwCount} 条密码
      </div>

      <button onClick={onLock} className="fv-btn"
        style={{ flex: "none", minHeight: 48, borderRadius: 14, border: "none", cursor: "pointer", background: "var(--accent)", color: "#fff", fontSize: 14, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
        <IconLock size={16} stroke="currentColor" />立即锁定
      </button>
    </div>
  );
}
