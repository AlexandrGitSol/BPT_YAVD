"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, Building2, Check, ChevronRight, Clock3, Factory, Link2, Pause,
  Landmark, LayoutDashboard, Plus, Sparkles, Store, Trees, Wallet, X,
} from "lucide-react";
import { BuildingArtwork } from "./building-glyph";
import { BptPlayerHeader } from "./bpt-player-header";
import { BptSupplyPage } from "./bpt-supply-page";
import { BptEventsPage } from "./bpt-events-page";
import { BptNews } from "./bpt-news";
import { LobbyBrand } from "./lobby-brand";
import { MatchResults } from "./match-results";
import { api, getAccess, useLobby, useMatchClock, type LobbySnapshot } from "../../lib/lobby-client";
import "./bpt-player-home.css";

type CatalogItem = {
  id: string; code: string; label: string; category: string; currentPrice: number;
  buyoutPrice: number; incomePerCycle: number; lotLimit: number; builtCount: number;
};
type Asset = NonNullable<LobbySnapshot["assets"]>[number];
type Tab = "overview" | "buildings" | "supply" | "market" | "events";
const rub = new Intl.NumberFormat("ru-RU");
const money = (value: number) => rub.format(value) + " ₽";

const catalogRows: [string, string, string, number, number, number][] = [
  ["PARK", "Парк", "Город", 3000, -100, 1],
  ["HOUSE", "Дом", "Услуги", 5000, 1300, 2],
  ["WORKSHOP", "Мастерская", "Услуги", 6000, 1300, 1],
  ["STORE", "Магазин", "Услуги", 6000, 1300, 0],
  ["CAFE", "Кафе", "Услуги", 7000, 1800, 1],
  ["BAKERY", "Пекарня", "Услуги", 7000, 1800, 0],
  ["CINEMA", "Кинотеатр", "Услуги", 10000, 2700, 0],
  ["HOTEL", "Отель", "Услуги", 12000, 3100, 0],
  ["BUSINESS_CENTER", "Бизнес-центр", "Услуги", 15000, 3600, 0],
  ["SAWMILL", "Лесопилка", "Производство", 8000, 1800, 1],
  ["BRICK_PLANT", "Кирпичный завод", "Производство", 9000, 2200, 0],
  ["GLASS_PLANT", "Стекольный завод", "Производство", 9000, 2200, 0],
  ["FOOD_PLANT", "Пищевой комбинат", "Производство", 9000, 2200, 0],
  ["POWER_PLANT", "Электростанция", "Производство", 10000, 2200, 1],
  ["METAL_PLANT", "Металлоперерабатывающий завод", "Производство", 10000, 2200, 0],
];
const initialDemoCatalog: CatalogItem[] = catalogRows.map(([code, label, category, currentPrice, incomePerCycle, builtCount]) => ({
  id: code, code, label, category, currentPrice, buyoutPrice: 0, incomePerCycle, lotLimit: 3, builtCount,
}));
const initialDemoAssets: Asset[] = [
  { id: "demo-house", code: "HOUSE", label: "Дом", category: "Услуги", quantity: 2, purchaseTotal: 10000, incomePerCycle: 1300, builtInQuarter: 1, firstProductionQuarter: 2, yields: [] },
  { id: "demo-sawmill", code: "SAWMILL", label: "Лесопилка", category: "Производство", quantity: 1, purchaseTotal: 8000, incomePerCycle: 1800, builtInQuarter: 1, firstProductionQuarter: 2, yields: [] },
  { id: "demo-cafe", code: "CAFE", label: "Кафе", category: "Услуги", quantity: 1, purchaseTotal: 7000, incomePerCycle: 1800, builtInQuarter: 1, firstProductionQuarter: 2, yields: [] },
  { id: "demo-park", code: "PARK", label: "Парк", category: "Город", quantity: 1, purchaseTotal: 3000, incomePerCycle: -100, builtInQuarter: 1, firstProductionQuarter: 2, yields: [] },
];
const initialDemoSnapshot: LobbySnapshot = {
  sessionId: "player-preview", status: "ACTIVE", currentQuarter: 2, quarterDurationSec: 300,
  totalQuarters: 10, startsAt: null, negotiationAfterCycles: [2, 4, 6],
  serverTime: 0, sequence: 1, role: "PLAYER", stationType: null,
  participantId: "demo-player", teamId: "demo-alpha", disqualified: false,
  teams: [{ id: "demo-alpha", name: "Команда Альфа", code: "ALPHA", color: "#40a89c", avatar: 0, balance: 28000, assetsCount: 5, members: 4 }],
  stations: [], assets: initialDemoAssets,
  gameEvents: [{ id: "demo-grant", code: "CITY_GRANT", cycle: 1, status: "DONE", targetAmount: null, totalAmount: 0, participants: 0, ownAmount: 0, startedAt: "2026-11-02T12:00:00.000Z", settledAt: "2026-11-02T12:00:00.000Z", tieEndsAt: null, recoveryEndsAt: null, finalist: false, winnerTeamId: null }],
  loan: { id: "demo-loan", principal: 10000, total: 12500, remaining: 7000, accruedInterest: 500, paymentPerQuarter: 2500 },
};
const filters = [
  { label: "Все", icon: Building2 },
  { label: "Город", icon: Trees },
  { label: "Услуги", icon: Store },
  { label: "Производство", icon: Factory },
];
const tabs: { id: Tab; label: string; icon: typeof Building2 }[] = [
  { id: "overview", label: "Обзор", icon: LayoutDashboard },
  { id: "buildings", label: "Активы", icon: Building2 },
  { id: "supply", label: "Снабжение", icon: Link2 },
  { id: "market", label: "Каталог", icon: Store },
  { id: "events", label: "События", icon: Sparkles },
];

function previewIncome(assets: Asset[], quarter: number) {
  const active = assets.filter((asset) => asset.firstProductionQuarter <= quarter);
  const count = (code: string) => active.filter((asset) => asset.code === code).reduce((sum, asset) => sum + asset.quantity, 0);
  const base = active.reduce((sum, asset) => sum + (asset.incomePerCycle ?? 0) * asset.quantity, 0);
  return base + 500 * (Math.min(count("PARK"), count("HOUSE")) + Math.min(count("PARK"), count("CAFE")));
}

function Art({ code, label, className = "" }: { code: string; label: string; className?: string }) {
  return <BuildingArtwork code={code} label={label} className={"bpt-player-art " + className} />;
}

export function BptPlayerHome({ preview = false }: { preview?: boolean }) {
  const { snapshot: liveSnapshot, error, loading, clockOffset, refresh } = useLobby("PLAYER", !preview);
  const liveClock = useMatchClock(preview ? null : liveSnapshot, clockOffset);
  const [demoSnapshot, setDemoSnapshot] = useState(initialDemoSnapshot);
  const [demoCatalog, setDemoCatalog] = useState(initialDemoCatalog);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [tab, setTab] = useState<Tab>("overview");
  const [assetFilter, setAssetFilter] = useState<"all" | "operating" | "building">("all");
  const [category, setCategory] = useState("Все");
  const [selected, setSelected] = useState<CatalogItem | null>(null);
  const [loanOpen, setLoanOpen] = useState(false);
  const [repayment, setRepayment] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const purchaseKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const paymentKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const snapshot = preview ? demoSnapshot : liveSnapshot;
  const clock = preview ? { quarter: 2, kind: "CYCLE" as const, fraction: 0.45, text: "02:14" } : liveClock;
  const team = snapshot?.teams.find((item) => item.id === snapshot.teamId);
  const canAct = snapshot?.status === "ACTIVE" && clock?.kind === "CYCLE";
  const visibleCatalog = preview ? demoCatalog : catalog;

  useEffect(() => {
    if (preview || !liveSnapshot || tab !== "market") return;
    const token = getAccess()?.token;
    if (token) void api<CatalogItem[]>("/market/catalog", { token }).then(setCatalog).catch((cause) => setMessage(cause.message));
  }, [preview, liveSnapshot?.sequence, tab]);

  useEffect(() => {
    if (!selected) return;
    const onEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setSelected(null); };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [selected]);

  async function buy(item: CatalogItem) {
    if (!snapshot || !team || !canAct || busy || item.builtCount >= item.lotLimit && !snapshot.permitCount || item.currentPrice > team.balance) return;
    if (preview) {
      setDemoSnapshot((current) => ({
        ...current, sequence: current.sequence + 1,
        teams: current.teams.map((entry) => entry.id === current.teamId ? { ...entry, balance: entry.balance - item.currentPrice, assetsCount: entry.assetsCount + 1 } : entry),
        assets: [...(current.assets ?? []), { id: "demo-" + item.code + "-" + current.sequence, code: item.code, label: item.label, category: item.category, quantity: 1, purchaseTotal: item.currentPrice, incomePerCycle: item.incomePerCycle, builtInQuarter: current.currentQuarter, firstProductionQuarter: current.currentQuarter + 1, yields: [] }],
      }));
      setDemoCatalog((current) => current.map((entry) => entry.id === item.id ? { ...entry, builtCount: entry.builtCount + 1 } : entry));
      setSelected(null);
      setMessage(item.label + " куплен. Доход появится со следующего цикла.");
      return;
    }
    const token = getAccess()?.token;
    if (!token) return;
    const fingerprint = item.id + ":" + snapshot.teamId;
    if (purchaseKey.current?.fingerprint !== fingerprint) purchaseKey.current = { fingerprint, key: crypto.randomUUID() };
    setBusy(true);
    try {
      await api("/market/purchases", { method: "POST", token, body: { objectTypeId: item.id, quantity: 1, idempotencyKey: purchaseKey.current.key } });
      purchaseKey.current = null;
      setSelected(null);
      setMessage(item.label + " куплен. Доход появится со следующего цикла.");
      await refresh();
      setCatalog(await api<CatalogItem[]>("/market/catalog", { token }));
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Не удалось купить здание"); }
    finally { setBusy(false); }
  }

  async function payLoan() {
    const amount = Number(repayment);
    if (!snapshot?.loan || !team || !canAct || busy || !Number.isInteger(amount) || amount < 1 || amount > Math.min(snapshot.loan.remaining, team.balance)) return;
    if (preview) {
      setDemoSnapshot((current) => ({
        ...current, sequence: current.sequence + 1,
        teams: current.teams.map((entry) => entry.id === current.teamId ? { ...entry, balance: entry.balance - amount } : entry),
        loan: current.loan && current.loan.remaining > amount ? { ...current.loan, remaining: current.loan.remaining - amount } : null,
      }));
      setLoanOpen(false);
      setRepayment("");
      setMessage("Платёж по кредиту проведён.");
      return;
    }
    const token = getAccess()?.token;
    if (!token) return;
    const fingerprint = snapshot.loan.id + ":" + amount;
    if (paymentKey.current?.fingerprint !== fingerprint) paymentKey.current = { fingerprint, key: crypto.randomUUID() };
    setBusy(true);
    try {
      await api("/bank/loans/" + snapshot.loan.id + "/payments", { method: "POST", token, body: { amount, idempotencyKey: paymentKey.current.key } });
      paymentKey.current = null;
      setLoanOpen(false);
      setRepayment("");
      setMessage("Платёж по кредиту проведён.");
      await refresh();
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Не удалось провести платёж"); }
    finally { setBusy(false); }
  }

  if (!snapshot) return <main className="bpt-player bpt-player-state"><LobbyBrand /><p role={error ? "alert" : undefined}>{error || (loading ? "Загрузка матча…" : "Нет данных матча")}</p></main>;
  if (snapshot.status === "FINISHED") return <MatchResults snapshot={snapshot} />;
  if (!team || snapshot.disqualified) return <main className="bpt-player bpt-player-state"><LobbyBrand /><p>Доступ к команде недоступен.</p></main>;

  const assets = snapshot.assets ?? [];
  const income = preview ? previewIncome(assets, snapshot.currentQuarter) : snapshot.incomePreview ?? 0;
  const incomeHidden = !preview && snapshot.incomePreview === null;
  const recovery = snapshot.status === "ACTIVE" && clock?.kind === "CYCLE" && snapshot.gameEvents?.some((event) => event.code === "CONTRACT_RESET" && event.cycle === clock.quarter && event.recoveryEndsAt && new Date(event.recoveryEndsAt).getTime() > Date.now() + clockOffset);
  const recent = assets.slice(-3).reverse();
  const visibleAssets = assets.filter((asset) => assetFilter === "all" || (asset.firstProductionQuarter <= snapshot.currentQuarter) === (assetFilter === "operating"));
  const filteredCatalog = visibleCatalog.filter((item) => category === "Все" || item.category === category);
  const repaymentAmount = Number(repayment);
  const validPayment = Number.isInteger(repaymentAmount) && repaymentAmount >= 1 && repaymentAmount <= Math.min(snapshot.loan?.remaining ?? 0, team.balance);
  const phase = snapshot.status === "PAUSED" ? "Пауза" : clock?.kind === "NEGOTIATION" ? "Переговоры" : clock?.kind === "CYCLE" ? "Цикл " + clock.quarter + " / " + snapshot.totalQuarters : "Ожидание итогов";

  return <main className="bpt-player">
    <BptPlayerHeader teamName={team.name} phase={phase} time={clock?.text ?? "00:00"} progress={clock?.fraction ?? 0} />

    {snapshot.status === "PAUSED" && <div className="bpt-player-phase" role="status"><Pause size={18} /><span>Матч на паузе. Время и операции остановлены.</span></div>}

    {tab !== "supply" && clock?.kind === "NEGOTIATION" && <div className="bpt-player-phase"><Clock3 size={18} /><span>Идут переговоры. Покупки и платежи откроются в следующем цикле.</span></div>}
    {message && <div className="bpt-player-notice" role="status"><Check size={18} /><span>{message}</span><button type="button" aria-label="Закрыть сообщение" onClick={() => setMessage("")}><X size={17} /></button></div>}

    {tab === "overview" && <div className="bpt-player-content">
      <section className="bpt-player-finances" aria-label="Финансы команды">
        <div className="bpt-player-balance"><div className="bpt-player-balance-icon"><Wallet size={26} /></div><div className="bpt-player-balance-total"><span>Баланс команды</span><strong>{money(team.balance)}</strong></div><span className={"bpt-player-income" + (income < 0 ? " is-negative" : "")}>{incomeHidden ? "Прогноз скрыт" : <>{income > 0 ? "+" : ""}{money(income)} за цикл</>}</span></div>
        <div className={"bpt-player-metrics" + (snapshot.loan ? "" : " is-loan-free")}>
          {snapshot.loan && <div className="bpt-player-loan"><Landmark size={20} /><span>Кредит к погашению</span><div className="bpt-player-loan-line"><strong>{money(snapshot.loan.remaining)}</strong><button type="button" onClick={() => setLoanOpen((open) => !open)} disabled={!canAct}>{loanOpen ? "Скрыть" : "Погасить"}</button></div></div>}
          <div><Building2 size={20} /><span>Построено</span><strong>{team.assetsCount} шт.</strong></div>
        </div>
        {loanOpen && snapshot.loan && <div className="bpt-player-payment"><label htmlFor="bpt-repayment">Сумма платежа, ₽</label><div><input id="bpt-repayment" inputMode="numeric" type="number" min="1" max={Math.min(snapshot.loan.remaining, team.balance)} step="1" value={repayment} onChange={(event) => setRepayment(event.target.value)} /><button type="button" onClick={() => setRepayment(String(Math.min(snapshot.loan!.remaining, team.balance)))}>Всё</button></div><button type="button" className="bpt-player-primary" disabled={!validPayment || !canAct || busy} onClick={() => void payLoan()}>Внести платёж <ArrowRight size={18} /></button></div>}
      </section>
      <BptNews snapshot={snapshot} phase={clock?.kind} refresh={refresh} onEvents={() => setTab("events")} onSupply={() => setTab("supply")} />
      <section className="bpt-player-section"><div className="bpt-player-section-heading"><h2>Последние здания</h2><button type="button" onClick={() => setTab("buildings")}>Все <ChevronRight size={17} /></button></div><div className="bpt-player-list">{recent.map((asset) => <article className="bpt-player-asset-row" key={asset.id}><Art code={asset.code} label={asset.label ?? asset.code} /><div><strong>{asset.label ?? asset.code}</strong><small>{asset.quantity} шт. · {asset.category}</small></div><b>{(asset.incomePerCycle ?? 0) >= 0 ? "+" : ""}{money((asset.incomePerCycle ?? 0) * asset.quantity)}<small>за цикл</small></b></article>)}{!recent.length && <p className="bpt-player-empty">Зданий пока нет.</p>}</div></section>
    </div>}

    {tab === "buildings" && <div className="bpt-player-content"><div className="bpt-player-section-heading"><h2>Ваши активы</h2><span>{team.assetsCount} шт.</span></div><div className="bpt-player-asset-filters" role="group" aria-label="Фильтр активов">{[["all", "Все"], ["operating", "Доходные"], ["building", "Строятся"]].map(([id, label]) => <button key={id} type="button" className={assetFilter === id ? "is-active" : ""} aria-pressed={assetFilter === id} onClick={() => setAssetFilter(id as typeof assetFilter)}>{label}</button>)}</div><div className="bpt-player-building-list">{visibleAssets.map((asset) => <article className="bpt-player-building" key={asset.id}><Art code={asset.code} label={asset.label ?? asset.code} /><div className="bpt-player-building-body"><div><strong>{asset.label ?? asset.code}</strong><span>{asset.quantity} шт.</span></div><small>{asset.category}</small><p className={(asset.incomePerCycle ?? 0) < 0 ? "is-negative" : ""}>{asset.firstProductionQuarter <= snapshot.currentQuarter ? "Работает" : "Строится · доход с цикла " + asset.firstProductionQuarter} · {(asset.incomePerCycle ?? 0) > 0 ? "+" : ""}{money((asset.incomePerCycle ?? 0) * asset.quantity)} / цикл</p>{asset.code === "PARK" && <small>Даёт бонус одному Дому и Кафе команды.</small>}</div></article>)}{!visibleAssets.length && <p className="bpt-player-empty">{assetFilter === "all" ? "Активов пока нет. Посмотрите каталог." : "Активов в этой категории пока нет."}</p>}</div></div>}

    {tab === "supply" && <BptSupplyPage preview={preview} snapshot={snapshot} phase={recovery ? "NEGOTIATION" : clock?.kind} onChanged={async () => { if (!preview) await refresh(); }} />}

    {tab === "events" && <BptEventsPage snapshot={snapshot} phase={clock?.kind} refresh={refresh} onSupply={() => setTab("supply")} />}

    {tab === "market" && <div className="bpt-player-content"><div className="bpt-player-section-heading"><h2>Каталог зданий</h2><span>Баланс {money(team.balance)}</span></div>{!!snapshot.permitCount && <p className="bpt-player-permit-notice">Универсальных разрешений: {snapshot.permitCount}. Ими можно купить объект сверх лимита.</p>}<div className="bpt-player-filters" role="group" aria-label="Категории зданий">{filters.map(({ label, icon: Icon }) => <button type="button" key={label} className={category === label ? "is-active" : ""} aria-pressed={category === label} onClick={() => setCategory(label)}><Icon size={17} />{label}</button>)}</div><div className="bpt-player-market-list">{filteredCatalog.map((item) => { const remaining = Math.max(0, item.lotLimit - item.builtCount); const affordable = item.currentPrice <= team.balance; const permitted = remaining === 0 && !!snapshot.permitCount; return <article className="bpt-player-market-item" key={item.id}><Art code={item.code} label={item.label} /><div className="bpt-player-market-body"><div className="bpt-player-market-title"><strong>{item.label}</strong><b>{money(item.currentPrice)}</b></div><small>{item.category} · осталось {remaining} из {item.lotLimit}</small><div className="bpt-player-market-bottom"><span className={item.incomePerCycle < 0 ? "is-negative" : ""}>{item.incomePerCycle > 0 ? "+" : ""}{money(item.incomePerCycle)} / цикл</span><button type="button" disabled={!canAct || busy || remaining === 0 && !permitted || !affordable} onClick={() => setSelected(item)}><Plus size={16} />{remaining === 0 && !permitted ? "Нет лотов" : !affordable ? "Не хватает ₽" : permitted ? "По разрешению" : "Купить"}</button></div></div></article>; })}{!filteredCatalog.length && <p className="bpt-player-empty">{preview ? "Зданий в категории нет." : "Загрузка каталога…"}</p>}</div></div>}

    <nav className="bpt-player-nav" aria-label="Разделы игры">{tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={tab === id ? "is-active" : ""} aria-current={tab === id ? "page" : undefined} onClick={() => { setTab(id); setMessage(""); }}><Icon size={22} /><span>{label}</span></button>)}</nav>

    {selected && <div className="bpt-player-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><section className="bpt-player-dialog" role="dialog" aria-modal="true" aria-labelledby="bpt-purchase-title"><div className="bpt-player-dialog-head"><h2 id="bpt-purchase-title">Покупка здания</h2><button type="button" aria-label="Закрыть" onClick={() => setSelected(null)}><X size={21} /></button></div><div className="bpt-player-dialog-object"><Art code={selected.code} label={selected.label} /><div><strong>{selected.label}</strong><small>{selected.category}</small></div></div><dl><div><dt>Цена</dt><dd>{money(selected.currentPrice)}</dd></div><div><dt>Доход со следующего цикла</dt><dd className={selected.incomePerCycle < 0 ? "is-negative" : ""}>{selected.incomePerCycle > 0 ? "+" : ""}{money(selected.incomePerCycle)}</dd></div><div><dt>Баланс после покупки</dt><dd>{money(team.balance - selected.currentPrice)}</dd></div>{selected.builtCount >= selected.lotLimit && <div><dt>Разрешение</dt><dd>Будет использовано 1</dd></div>}</dl><div className="bpt-player-dialog-actions"><button type="button" onClick={() => setSelected(null)}>Отмена</button><button type="button" className="bpt-player-primary" disabled={!canAct || busy || selected.builtCount >= selected.lotLimit && !snapshot.permitCount || selected.currentPrice > team.balance} onClick={() => void buy(selected)}>{busy ? "Покупаем…" : "Подтвердить"} <ArrowRight size={18} /></button></div></section></div>}
  </main>;
}
