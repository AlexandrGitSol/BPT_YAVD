"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, Check, CircleHelp, Clock3, Info, Link2, ListFilter, Plus, X } from "lucide-react";
import { BuildingArtwork } from "./building-glyph";
import { api, getAccess, type LobbySnapshot } from "../../lib/lobby-client";
import "./bpt-supply-page.css";

type Asset = { id: string; code: string; label: string; teamId: string; teamName: string; quantity: number; firstProductionQuarter: number; incomePerCycle: number };
type Agreement = { id: string; supplierTeamId: string; supplierTeamName: string; recipientTeamId: string; recipientTeamName: string; proposedByTeamId: string; sourceAssetId: string; sourceCode: string; sourceLabel: string; targetAssetId: string; targetCode: string; targetLabel: string; targetUnitIndex: number; pricePerCycle: number; duration: number; proposedQuarter: number; startsQuarter: number | null; endsQuarter: number | null; cancelled: boolean; cancelledByTeamId: string | null; cancellationReason?: string | null; cancellationPenalty: number };
type SupplyView = { assets: Asset[]; agreements: Agreement[]; reservations?: { targetAssetId: string; targetUnitIndex: number; startsQuarter: number | null; endsQuarter: number | null; duration: number }[] };
type Choice = { asset: Asset; unit: number; key: string };
type Filter = "all" | "own" | "other";
type StatusFilter = "all" | "active" | "pending";

const suppliers: Record<string, string> = { HOUSE: "SAWMILL", WORKSHOP: "METAL_PLANT", STORE: "GLASS_PLANT", CAFE: "FOOD_PLANT", BAKERY: "FOOD_PLANT", CINEMA: "POWER_PLANT", HOTEL: "BRICK_PLANT", BUSINESS_CENTER: "POWER_PLANT" };
const factoryNames: Record<string, string> = { SAWMILL: "Лесопилка", METAL_PLANT: "Металлоперерабатывающий завод", GLASS_PLANT: "Стекольный завод", FOOD_PLANT: "Пищевой комбинат", POWER_PLANT: "Электростанция", BRICK_PLANT: "Кирпичный завод" };
const listed: Record<string, number> = { HOUSE: 1500, WORKSHOP: 1500, STORE: 1500, CAFE: 2000, BAKERY: 2000, CINEMA: 3000, HOTEL: 3500, BUSINESS_CENTER: 4000 };
const money = (value: number) => new Intl.NumberFormat("ru-RU").format(value) + " ₽";
const bonus = (code: string) => Math.round((listed[code] ?? 0) / 2);
const cycleWord = (value: number) => value % 10 === 1 && value % 100 !== 11 ? "цикл" : [2, 3, 4].includes(value % 10) && ![12, 13, 14].includes(value % 100) ? "цикла" : "циклов";
const activeIn = (item: Agreement, quarter: number) => item.startsQuarter !== null && item.startsQuarter <= quarter && quarter < item.startsQuarter + item.duration && (item.endsQuarter === null || quarter < item.endsQuarter);
const proposalOpen = (item: Agreement, quarter: number, phase: string | undefined) => item.startsQuarter === null && !item.cancelled && item.proposedQuarter === quarter && phase === "NEGOTIATION";
const agreementEnded = (item: Agreement, quarter: number, phase: string | undefined) => item.startsQuarter === null ? !proposalOpen(item, quarter, phase) : Math.min(item.startsQuarter + item.duration, item.endsQuarter ?? Infinity) <= Math.max(quarter, item.startsQuarter);
const confettiColors = ["#40a89c", "#267a71", "#2785bd", "#f3bd45", "#f27765"];
const confetti = Array.from({ length: 28 }, (_, index) => {
  const angle = index * Math.PI * 2 / 28 - Math.PI / 2;
  const distance = 95 + index % 4 * 18;
  return {
    "--x": `${Math.round(Math.cos(angle) * distance)}px`,
    "--y": `${Math.round(Math.sin(angle) * distance)}px`,
    "--spin": `${(index % 2 ? -1 : 1) * (300 + index % 5 * 75)}deg`,
    "--delay": `${index % 4 * 22}ms`,
    "--color": confettiColors[index % confettiColors.length],
  } as CSSProperties;
});

function Art({ asset }: { asset: Pick<Asset, "code" | "label"> }) {
  return <BuildingArtwork code={asset.code} label={asset.label} className="bpt-supply-art" />;
}

function AgreementCard({ item, assets, quarter, phase, teamId, busy, history, onChange }: { item: Agreement; assets: Asset[]; quarter: number; phase: string | undefined; teamId: string | null; busy: boolean; history?: boolean; onChange: (id: string, action: "accept" | "cancel") => void }) {
  const sourceAsset = assets.find((asset) => asset.id === item.sourceAssetId) ?? { code: item.sourceCode, label: item.sourceLabel };
  const targetAsset = assets.find((asset) => asset.id === item.targetAssetId) ?? { code: item.targetCode, label: item.targetLabel };
  const pending = item.startsQuarter === null;
  const currentProposal = proposalOpen(item, quarter, phase);
  const incoming = currentProposal && item.proposedByTeamId !== teamId;
  const current = activeIn(item, quarter);
  const canCancel = !history && !item.cancelled;
  const cancelledByOther = history && item.cancelled && item.startsQuarter !== null && item.supplierTeamId !== item.recipientTeamId && item.cancelledByTeamId && item.cancelledByTeamId !== teamId;
  const tookEffect = item.startsQuarter !== null && (item.endsQuarter === null || item.endsQuarter > item.startsQuarter);
  const status = item.cancellationReason === "CONTRACT_RESET" ? "Печать не найдена" : history ? pending ? item.cancelled ? "Отменено" : "Не подтверждено" : item.cancelled ? tookEffect ? "Расторгнуто" : "Отменено" : "Завершено" : item.cancelled ? "До конца цикла" : current ? "Активно" : pending ? "Ожидает" : `С цикла ${item.startsQuarter}`;
  const lastQuarter = item.startsQuarter === null ? null : Math.min(item.startsQuarter + item.duration, item.endsQuarter ?? Infinity) - 1;
  return <article className="bpt-supply-link"><div className="bpt-supply-link-source"><Art asset={sourceAsset} /><div><strong>{item.sourceLabel}</strong><small>{item.supplierTeamName}</small></div><span className={`bpt-supply-status${current && !history ? " is-active" : ""}`}>{status}</span></div><div className="bpt-supply-link-target"><ArrowDown size={20} /><Art asset={targetAsset} /><div><strong>{item.targetLabel} №{item.targetUnitIndex}</strong><small>{item.recipientTeamName}</small><small>{lastQuarter === null ? `На ${item.duration} ${cycleWord(item.duration)}` : `До ${lastQuarter}-го цикла`}</small></div><b>{history && <small>{tookEffect ? "Было" : "Планировалось"}</small>}+{money(bonus(targetAsset.code))}<small>/ цикл</small></b></div>{cancelledByOther && <p className="bpt-supply-terminated-note">С ВАМИ РАЗОРВАЛИ КОНТРАКТ{item.cancellationPenalty > 0 ? ` · Получено ${money(item.cancellationPenalty)}` : ""}</p>}{pending && !history && <p className="bpt-supply-link-note">{currentProposal ? incoming ? "Нужно ваше подтверждение" : "Ждёт подтверждения поставщика" : "Раунд переговоров завершён"}</p>}{item.pricePerCycle > 0 && <p className="bpt-supply-link-note">Плата поставщику: {money(item.pricePerCycle)} / цикл</p>}{(incoming || canCancel) && <div className="bpt-supply-link-actions">{incoming && <button type="button" disabled={busy} onClick={() => onChange(item.id, "accept")}>Подтвердить</button>}{canCancel && <button type="button" disabled={busy} onClick={() => onChange(item.id, "cancel")}>{pending ? "Отклонить" : "Расторгнуть"}</button>}</div>}</article>;
}

function SupplySuccess({ agreement, assets, onClose }: { agreement: Agreement; assets: Asset[]; onClose: () => void }) {
  const celebrating = agreement.startsQuarter !== null;
  const source = assets.find((asset) => asset.id === agreement.sourceAssetId) ?? { code: agreement.sourceCode, label: agreement.sourceLabel };
  const target = assets.find((asset) => asset.id === agreement.targetAssetId) ?? { code: agreement.targetCode, label: agreement.targetLabel };
  const amount = bonus(target.code);
  const [displayedBonus, setDisplayedBonus] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? amount : 0);

  useEffect(() => {
    if (!celebrating) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let start = 0;
    const duration = 700;
    const tick = (time: number) => {
      if (!start) start = time;
      const progress = Math.min(1, (time - start) / duration);
      setDisplayedBonus(Math.round(amount * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    const delay = window.setTimeout(() => { frame = requestAnimationFrame(tick); }, 500);
    const finish = window.setTimeout(() => { cancelAnimationFrame(frame); setDisplayedBonus(amount); }, 1300);
    return () => { window.clearTimeout(delay); window.clearTimeout(finish); cancelAnimationFrame(frame); };
  }, [amount, celebrating]);

  return <div className="bpt-supply-overlay"><section className={`bpt-supply-success${celebrating ? " is-celebrating" : ""}`} role="dialog" aria-modal="true" aria-label={celebrating ? "Поставка создана" : "Предложение отправлено"}>
    {celebrating && <div className="bpt-supply-confetti" aria-hidden="true">{confetti.map((style, index) => <i key={index} style={style} />)}</div>}
    <div className="bpt-supply-success-icon"><Check size={30} /></div>
    <div className="bpt-supply-success-flow">
      <div className="bpt-supply-success-end"><Art asset={source} /><span>{agreement.sourceLabel}</span></div>
      <div className="bpt-supply-success-path" aria-hidden="true"><ArrowRight size={20} /></div>
      <div className="bpt-supply-success-end"><Art asset={target} /><span>{agreement.targetLabel} №{agreement.targetUnitIndex}</span></div>
    </div>
    <h2>{celebrating ? "Поставка создана!" : "Предложение отправлено!"}</h2>
    {celebrating && <div className="bpt-supply-success-bonus">+{money(displayedBonus)} <small>/ цикл</small></div>}
    <p>{celebrating ? "Поставка начнёт действовать со следующего цикла." : `Поставка начнёт действовать после подтверждения командой ${agreement.proposedByTeamId === agreement.supplierTeamId ? agreement.recipientTeamName : agreement.supplierTeamName}, со следующего цикла.`}</p>
    <button className="bpt-supply-main-button" type="button" onClick={onClose}>Понятно</button>
  </section></div>;
}

export function BptSupplyPage({ preview, snapshot, phase, onChanged }: { preview: boolean; snapshot: LobbySnapshot; phase: string | undefined; onChanged: () => Promise<void> }) {
  const teamId = snapshot.teamId;
  const [view, setView] = useState<SupplyView>({ assets: [], agreements: [] });
  const [step, setStep] = useState<number | null>(null);
  const [targetKey, setTargetKey] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [duration, setDuration] = useState(2);
  const [price, setPrice] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  const [structureView, setStructureView] = useState<"factories" | "productions">("productions");
  const [factoryId, setFactoryId] = useState<string | null>(null);
  const [wizardFactoryId, setWizardFactoryId] = useState<string | null>(null);
  const [factoryFilter, setFactoryFilter] = useState<"needs" | "all">("needs");
  const [productionFilter, setProductionFilter] = useState<"needs" | "all">("needs");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [success, setSuccess] = useState<Agreement | null>(null);
  const [cancelRequest, setCancelRequest] = useState<Agreement | null>(null);
  const [dismissedNoticeIds, setDismissedNoticeIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operationKey = useRef<{ fingerprint: string; value: string } | null>(null);
  const demoSeeded = useRef(false);

  useEffect(() => {
    if (!teamId) return;
    try { setDismissedNoticeIds(JSON.parse(sessionStorage.getItem(`bpt-supply-notices:${snapshot.sessionId}:${teamId}`) ?? "[]") as string[]); }
    catch { setDismissedNoticeIds([]); }
  }, [snapshot.sessionId, teamId]);

  useEffect(() => {
    if (preview) {
      const ownName = snapshot.teams.find((team) => team.id === teamId)?.name ?? "Команда Альфа";
      const assets: Asset[] = [
        ...(snapshot.assets ?? []).map((asset) => ({ id: asset.id, code: asset.code, label: asset.label ?? asset.code, teamId: teamId ?? "", teamName: ownName, quantity: asset.quantity, firstProductionQuarter: asset.firstProductionQuarter, incomePerCycle: asset.incomePerCycle ?? 0 })),
        { id: "demo-beta-food", code: "FOOD_PLANT", label: "Пищевой комбинат", teamId: "demo-beta", teamName: "Команда Бета", quantity: 1, firstProductionQuarter: 2, incomePerCycle: 2200 },
        { id: "demo-beta-house", code: "HOUSE", label: "Дом", teamId: "demo-beta", teamName: "Команда Бета", quantity: 1, firstProductionQuarter: 2, incomePerCycle: 1300 },
      ];
      const house = assets.find((asset) => asset.code === "HOUSE");
      const sawmill = assets.find((asset) => asset.code === "SAWMILL");
      const cafe = assets.find((asset) => asset.code === "CAFE");
      const initial: Agreement[] = !demoSeeded.current && house && sawmill && cafe ? [
        { id: "demo-house-link", supplierTeamId: teamId ?? "", supplierTeamName: ownName, recipientTeamId: teamId ?? "", recipientTeamName: ownName, proposedByTeamId: teamId ?? "", sourceAssetId: sawmill.id, sourceCode: sawmill.code, sourceLabel: sawmill.label, targetAssetId: house.id, targetCode: house.code, targetLabel: house.label, targetUnitIndex: 1, pricePerCycle: 0, duration: 4, proposedQuarter: 1, startsQuarter: 2, endsQuarter: null, cancelled: false, cancelledByTeamId: null, cancellationPenalty: 0 },
        { id: "demo-cafe-link", supplierTeamId: "demo-beta", supplierTeamName: "Команда Бета", recipientTeamId: teamId ?? "", recipientTeamName: ownName, proposedByTeamId: teamId ?? "", sourceAssetId: "demo-beta-food", sourceCode: "FOOD_PLANT", sourceLabel: "Пищевой комбинат", targetAssetId: cafe.id, targetCode: cafe.code, targetLabel: cafe.label, targetUnitIndex: 1, pricePerCycle: 300, duration: 2, proposedQuarter: 1, startsQuarter: 2, endsQuarter: null, cancelled: false, cancelledByTeamId: null, cancellationPenalty: 0 },
      ] : [];
      demoSeeded.current = true;
      setView((current) => ({ assets, agreements: [...current.agreements, ...initial] }));
      return;
    }
    const token = getAccess()?.token;
    if (token) void api<SupplyView>("/supply", { token }).then(setView).catch((cause) => setError(cause instanceof Error ? cause.message : "Не удалось загрузить поставки"));
  }, [preview, snapshot.sequence, snapshot.assets, snapshot.teams, teamId]);

  const nextQuarter = snapshot.currentQuarter + 1;
  const maxDuration = Math.max(0, snapshot.totalQuarters - snapshot.currentQuarter);
  const canStart = snapshot.status === "ACTIVE" && (phase === "CYCLE" || phase === "NEGOTIATION") && maxDuration > 0;
  const choices: Choice[] = view.assets.filter((asset) => asset.teamId === teamId && suppliers[asset.code]).flatMap((asset) => Array.from({ length: asset.quantity }, (_, index) => ({ asset, unit: index + 1, key: `${asset.id}:${index + 1}` })));
  const factory = view.assets.find((asset) => asset.id === factoryId && asset.teamId === teamId);
  const wizardFactory = view.assets.find((asset) => asset.id === wizardFactoryId && asset.teamId === teamId);
  const factoryChoices: Choice[] = wizardFactory ? view.assets.filter((asset) => suppliers[asset.code] === wizardFactory.code && (phase === "NEGOTIATION" ? asset.teamId !== teamId : asset.teamId === teamId)).flatMap((asset) => Array.from({ length: asset.quantity }, (_, index) => ({ asset, unit: index + 1, key: `${asset.id}:${index + 1}` }))) : [];
  const wizardChoices = wizardFactory ? factoryChoices : choices;
  const target = wizardChoices.find((choice) => choice.key === targetKey);
  const sources = target ? wizardFactory ? [wizardFactory] : view.assets.filter((asset) => asset.code === suppliers[target.asset.code] && (phase === "NEGOTIATION" ? asset.teamId !== teamId : asset.teamId === teamId)) : [];
  const source = sources.find((asset) => asset.id === sourceId);
  const own = !!source && source.teamId === target?.asset.teamId;
  const active = view.agreements.filter((item) => activeIn(item, snapshot.currentQuarter));
  const incoming = view.agreements.filter((item) => proposalOpen(item, snapshot.currentQuarter, phase) && item.proposedByTeamId !== teamId && (item.supplierTeamId === teamId || item.recipientTeamId === teamId));
  const historical = view.agreements.filter((item) => agreementEnded(item, snapshot.currentQuarter, phase));
  const currentAgreements = view.agreements.filter((item) => !agreementEnded(item, snapshot.currentQuarter, phase) && !incoming.includes(item));
  const visible = (historyOpen ? historical : currentAgreements).filter((item) => (filter === "all" || (filter === "own") === (item.supplierTeamId === teamId)) && (historyOpen || statusFilter === "all" || statusFilter === "active" && activeIn(item, snapshot.currentQuarter) || statusFilter === "pending" && item.startsQuarter === null));
  const ownFactories = view.assets.filter((asset) => asset.teamId === teamId && Object.values(suppliers).includes(asset.code));
  const visibleFactories = ownFactories.filter((asset) => factoryFilter === "all" || asset.firstProductionQuarter <= nextQuarter && view.agreements.filter((item) => item.sourceAssetId === asset.id && activeIn(item, nextQuarter)).length < asset.quantity * 2);
  const needsLink = (choice: Choice) => !targetBusy(choice, 1);
  const visibleProductions = choices.filter((choice) => productionFilter === "all" || needsLink(choice));
  const factoryDetailChoices: Choice[] = factory ? view.assets.filter((asset) => suppliers[asset.code] === factory.code && (phase === "NEGOTIATION" ? asset.teamId !== teamId : asset.teamId === teamId)).flatMap((asset) => Array.from({ length: asset.quantity }, (_, index) => ({ asset, unit: index + 1, key: `${asset.id}:${index + 1}` }))) : [];
  const factoryLinks = factory ? view.agreements.filter((item) => item.sourceAssetId === factory.id && (activeIn(item, snapshot.currentQuarter) || activeIn(item, nextQuarter) || proposalOpen(item, snapshot.currentQuarter, phase))) : [];
  const availableFactoryChoices = factoryDetailChoices.filter((choice) => choice.asset.firstProductionQuarter <= nextQuarter && needsLink(choice) && !view.agreements.some((item) => item.targetAssetId === choice.asset.id && item.targetUnitIndex === choice.unit && proposalOpen(item, snapshot.currentQuarter, phase)));
  const extraIncome = active.filter((item) => item.recipientTeamId === teamId).reduce((sum, item) => sum + bonus(view.assets.find((asset) => asset.id === item.targetAssetId)?.code ?? ""), 0);
  const cancellationNotice = view.agreements.find((item) => item.cancelled && item.startsQuarter !== null && item.supplierTeamId !== item.recipientTeamId && item.cancelledByTeamId && item.cancelledByTeamId !== teamId && !dismissedNoticeIds.includes(item.id));
  const cancellationPenalty = cancelRequest?.startsQuarter !== null && cancelRequest?.supplierTeamId !== cancelRequest?.recipientTeamId && nextQuarter < (cancelRequest?.startsQuarter ?? 0) + (cancelRequest?.duration ?? 0) ? 2000 : 0;
  const teamBalance = snapshot.teams.find((team) => team.id === teamId)?.balance ?? 0;

  function targetBusy(choice: Choice, cycles = duration) {
    const quarters = Array.from({ length: cycles }, (_, index) => nextQuarter + index);
    return view.agreements.some((item) => item.targetAssetId === choice.asset.id && item.targetUnitIndex === choice.unit && quarters.some((quarter) => activeIn(item, quarter))) || (view.reservations ?? []).some((item) => item.targetAssetId === choice.asset.id && item.targetUnitIndex === choice.unit && item.startsQuarter !== null && quarters.some((quarter) => item.startsQuarter! <= quarter && quarter < item.startsQuarter! + item.duration && (item.endsQuarter === null || quarter < item.endsQuarter)));
  }

  function sourceAvailable(asset: Asset, cycles = duration) {
    return Array.from({ length: cycles }, (_, index) => nextQuarter + index).every((quarter) => view.agreements.filter((item) => item.sourceAssetId === asset.id && activeIn(item, quarter)).length < asset.quantity * 2);
  }

  function parkBonus(choice: Choice) {
    if (!["HOUSE", "CAFE"].includes(choice.asset.code)) return 0;
    const parks = view.assets.filter((asset) => asset.teamId === choice.asset.teamId && asset.code === "PARK" && asset.firstProductionQuarter <= nextQuarter).reduce((sum, asset) => sum + asset.quantity, 0);
    const rank = view.assets.filter((asset) => asset.teamId === choice.asset.teamId && asset.code === choice.asset.code && asset.firstProductionQuarter <= nextQuarter).flatMap((asset) => Array.from({ length: asset.quantity }, (_, index) => `${asset.id}:${index + 1}`)).findIndex((key) => key === choice.key) + 1;
    return rank <= parks ? 500 : 0;
  }

  function startWizard(selected?: Choice) {
    const first = selected ?? choices.find((choice) => !targetBusy(choice, Math.min(2, maxDuration)));
    if (!canStart || !first || targetBusy(first, Math.min(2, maxDuration))) return;
    setWizardFactoryId(null);
    setTargetKey(first.key); setSourceId(""); setDuration(Math.min(2, maxDuration)); setPrice(0); setError(""); setStep(0);
  }

  function startFactoryWizard(asset: Asset, selected?: Choice) {
    const first = selected ?? factoryDetailChoices.find((choice) => choice.asset.firstProductionQuarter <= nextQuarter && !targetBusy(choice, Math.min(2, maxDuration)));
    if (!canStart || asset.firstProductionQuarter > nextQuarter || !first || targetBusy(first, Math.min(2, maxDuration)) || !sourceAvailable(asset, Math.min(2, maxDuration))) return;
    setWizardFactoryId(asset.id);
    setTargetKey(first.key); setSourceId(asset.id); setDuration(Math.min(2, maxDuration)); setPrice(0); setError(""); setStep(0);
  }

  function requestAgreementChange(id: string, action: "accept" | "cancel") {
    const item = view.agreements.find((agreement) => agreement.id === id);
    if (action === "cancel" && item && item.startsQuarter !== null) { setError(""); setCancelRequest(item); return; }
    void changeAgreement(id, action);
  }

  function dismissCancellationNotice(id: string) {
    const ids = [...dismissedNoticeIds, id];
    setDismissedNoticeIds(ids);
    if (teamId) sessionStorage.setItem(`bpt-supply-notices:${snapshot.sessionId}:${teamId}`, JSON.stringify(ids));
  }

  async function changeAgreement(id: string, action: "accept" | "cancel"): Promise<boolean> {
    if (preview) {
      setView((current) => ({ ...current, agreements: current.agreements.map((item) => item.id === id ? action === "accept" ? { ...item, startsQuarter: nextQuarter } : { ...item, cancelled: true, cancelledByTeamId: teamId, cancellationPenalty: item.startsQuarter !== null && item.supplierTeamId !== item.recipientTeamId && nextQuarter < item.startsQuarter + item.duration ? 2000 : 0, endsQuarter: item.startsQuarter === null ? null : nextQuarter } : item) }));
      if (action === "accept") {
        const accepted = view.agreements.find((item) => item.id === id);
        if (accepted) setSuccess({ ...accepted, startsQuarter: nextQuarter });
      }
      return true;
    }
    const token = getAccess()?.token;
    if (!token) return false;
    setBusy(true); setError("");
    try {
      const result = await api<SupplyView>(`/supply/agreements/${id}/${action}`, { method: "POST", token });
      setView(result);
      if (action === "accept") setSuccess(result.agreements.find((item) => item.id === id) ?? null);
      await onChanged();
      return true;
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось изменить договор"); return false; }
    finally { setBusy(false); }
  }

  async function create() {
    if (!target || !source || targetBusy(target) || !sourceAvailable(source) || !Number.isInteger(duration) || duration < 1 || duration > maxDuration || !Number.isInteger(price) || price < 0 || price > 1_000_000) return;
    const cost = own ? 0 : price;
    const fingerprint = [source.id, target.asset.id, target.unit, duration, cost].join(":");
    if (operationKey.current?.fingerprint !== fingerprint) operationKey.current = { fingerprint, value: crypto.randomUUID() };
    const draft: Agreement = { id: "demo-" + operationKey.current.value, supplierTeamId: source.teamId, supplierTeamName: source.teamName, recipientTeamId: target.asset.teamId, recipientTeamName: target.asset.teamName, proposedByTeamId: teamId ?? "", sourceAssetId: source.id, sourceCode: source.code, sourceLabel: source.label, targetAssetId: target.asset.id, targetCode: target.asset.code, targetLabel: target.asset.label, targetUnitIndex: target.unit, pricePerCycle: cost, duration, proposedQuarter: snapshot.currentQuarter, startsQuarter: own ? nextQuarter : null, endsQuarter: null, cancelled: false, cancelledByTeamId: null, cancellationPenalty: 0 };
    if (preview) {
      setView((current) => ({ ...current, agreements: [draft, ...current.agreements] }));
      setSuccess(draft); setStep(null); operationKey.current = null; return;
    }
    const token = getAccess()?.token;
    if (!token) return;
    setBusy(true); setError("");
    try {
      const result = await api<SupplyView>("/supply/agreements", { method: "POST", token, body: { sourceAssetId: source.id, targetAssetId: target.asset.id, targetUnitIndex: target.unit, duration, pricePerCycle: cost, idempotencyKey: operationKey.current.value } });
      const created = result.agreements.find((item) => item.sourceAssetId === source.id && item.targetAssetId === target.asset.id && item.targetUnitIndex === target.unit && item.proposedQuarter === snapshot.currentQuarter);
      setView(result); setSuccess(created ?? draft); setStep(null); operationKey.current = null; await onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось оформить поставку"); }
    finally { setBusy(false); }
  }

  const validAgreement = !!target && !targetBusy(target) && !!source && sourceAvailable(source) && Number.isInteger(duration) && duration >= 1 && duration <= maxDuration && (own || Number.isInteger(price) && price >= 0 && price <= 1_000_000);
  const canContinue = step === 0 ? !!target && !targetBusy(target) : step === 1 ? !!source && sourceAvailable(source) : validAgreement;
  const titles = ["Выберите здание", "Выберите завод-поставщик", "Срок договора", "Подтверждение"];
  const subtitles = ["Какое здание будет получать поставку?", "Кто будет поставлять ресурсы?", "На сколько циклов заключаем поставку?", "Проверьте условия и создайте поставку"];
  const targetNet = target?.asset.incomePerCycle ?? 0;

  return <section className={`bpt-supply-page${step !== null ? " bpt-supply-wizard" : ""}`} aria-label="Снабжение">
    {step === null ? factory ? <div className="bpt-supply-factory-detail" key={factory.id}>
      <header className="bpt-supply-factory-detail-header"><button type="button" aria-label="Назад к заводам" onClick={() => setFactoryId(null)}><ArrowLeft size={20} />Заводы</button><h2>{factory.label}</h2></header>
      <div className="bpt-supply-factory-detail-overview"><Art asset={factory} /><div><strong>{factory.label}</strong><span>{factory.teamName}</span><b>{factoryLinks.filter((item) => item.startsQuarter !== null).length}/{factory.quantity * 2} связей</b></div></div>
      <section className="bpt-supply-factory-detail-section"><div className="bpt-supply-list-heading"><h3>Связано с заводом</h3><span>{factoryLinks.length}</span></div>{factoryLinks.length ? <div className="bpt-supply-factory-target-list">{factoryLinks.map((item) => <div className="bpt-supply-factory-target" key={item.id}><Art asset={{ code: item.targetCode, label: item.targetLabel }} /><div><strong>{item.targetLabel} №{item.targetUnitIndex}</strong><small>{item.recipientTeamName}</small><span>{item.startsQuarter === null ? "Ожидает подтверждения" : `До ${Math.min(item.startsQuarter + item.duration, item.endsQuarter ?? Infinity) - 1}-го цикла`}</span></div></div>)}</div> : <p className="bpt-supply-empty">Пока нет связей.</p>}</section>
      <section className="bpt-supply-factory-detail-section"><div className="bpt-supply-list-heading"><h3>Связать с предприятием</h3><span>{availableFactoryChoices.length}</span></div><div className="bpt-supply-factory-modes" role="group" aria-label="Доступные команды"><span className={phase === "CYCLE" ? "is-active" : ""}>Мои производства</span><span className={phase === "NEGOTIATION" ? "is-active" : ""}>Другие команды</span></div>{availableFactoryChoices.length ? <div className="bpt-supply-factory-target-list">{availableFactoryChoices.map((choice) => <button type="button" className="bpt-supply-factory-target" key={choice.key} disabled={!canStart || !sourceAvailable(factory, Math.min(2, maxDuration))} onClick={() => startFactoryWizard(factory, choice)}><Art asset={choice.asset} /><span><strong>{choice.asset.label} №{choice.unit}</strong><small>{choice.asset.teamName}</small><em>+{money(bonus(choice.asset.code))} / цикл</em></span><ArrowRight size={18} /></button>)}</div> : <p className="bpt-supply-empty">Подходящих предприятий без связи пока нет.</p>}</section>
      {error && <p className="bpt-supply-error" role="alert">{error}</p>}
    </div> : <>
      <div className="bpt-supply-content"><div className="bpt-supply-section-heading"><h2>Снабжение</h2><button type="button" aria-label="Правила снабжения" title="Правила снабжения" onClick={() => setHelp(true)}><CircleHelp size={19} /></button></div>{cancellationNotice && <div className="bpt-supply-termination-notice" role="alert"><div><strong>С ВАМИ РАЗОРВАЛИ КОНТРАКТ</strong><span>{cancellationNotice.supplierTeamId === teamId ? cancellationNotice.recipientTeamName : cancellationNotice.supplierTeamName}: {cancellationNotice.sourceLabel} → {cancellationNotice.targetLabel} №{cancellationNotice.targetUnitIndex}{cancellationNotice.cancellationPenalty > 0 ? ` · Получено ${money(cancellationNotice.cancellationPenalty)}` : ""}</span></div><button type="button" aria-label="Закрыть уведомление" onClick={() => dismissCancellationNotice(cancellationNotice.id)}><X size={18} /></button></div>}<div className="bpt-supply-stats"><div><strong>{active.length}</strong><span>Активные связи</span></div><div><strong>+{money(extraIncome)}</strong><span>Доп. доход в цикл</span></div></div>
        <button className="bpt-supply-main-button" type="button" disabled={!canStart || !choices.some((choice) => !targetBusy(choice))} onClick={() => startWizard()}><Plus size={20} />Создать поставку</button>
        {incoming.length > 0 && <section className="bpt-supply-incoming" aria-label="На подтверждение"><div className="bpt-supply-list-heading"><h2>На подтверждение</h2><span>{incoming.length}</span></div><div className="bpt-supply-list">{incoming.map((item) => <AgreementCard key={item.id} item={item} assets={view.assets} quarter={snapshot.currentQuarter} phase={phase} teamId={teamId} busy={busy} onChange={requestAgreementChange} />)}</div></section>}
        <section className="bpt-supply-structures" aria-label="Объекты снабжения">
          <div className="bpt-supply-structure-switch" role="group" aria-label="Тип объектов"><button type="button" className={structureView === "factories" ? "is-active" : ""} aria-pressed={structureView === "factories"} onClick={() => setStructureView("factories")}>Заводы</button><button type="button" className={structureView === "productions" ? "is-active" : ""} aria-pressed={structureView === "productions"} onClick={() => setStructureView("productions")}>Производства</button></div>
          {structureView === "factories" ? <div className="bpt-supply-factories">
            <div className="bpt-supply-list-heading"><h2>Мои заводы</h2><span>{visibleFactories.length}</span></div>
            <div className="bpt-supply-production-filters" role="group" aria-label="Фильтр заводов"><button type="button" className={factoryFilter === "needs" ? "is-active" : ""} aria-pressed={factoryFilter === "needs"} onClick={() => setFactoryFilter("needs")}>Требуют связь</button><button type="button" className={factoryFilter === "all" ? "is-active" : ""} aria-pressed={factoryFilter === "all"} onClick={() => setFactoryFilter("all")}>Все</button></div>
            {visibleFactories.length ? <div className="bpt-supply-factory-list">{visibleFactories.map((asset) => { const links = view.agreements.filter((item) => item.sourceAssetId === asset.id && activeIn(item, nextQuarter)); const capacity = asset.quantity * 2; const ready = asset.firstProductionQuarter <= nextQuarter; return <button type="button" className="bpt-supply-factory" key={asset.id} onClick={() => setFactoryId(asset.id)}><Art asset={asset} /><span className="bpt-supply-factory-body"><span className="bpt-supply-factory-top"><strong>{asset.label}{asset.quantity > 1 ? ` · ${asset.quantity} шт.` : ""}</strong><b>{ready ? `${links.length}/${capacity}` : "Строится"}</b></span><span className="bpt-supply-factory-meter" role="progressbar" aria-label={`Загрузка: ${asset.label}`} aria-valuemin={0} aria-valuemax={capacity} aria-valuenow={links.length}><i style={{ width: `${links.length / capacity * 100}%` }} /></span><small>{!ready ? `Работает с ${asset.firstProductionQuarter}-го цикла` : links.length ? links.map((item) => `${item.targetLabel} №${item.targetUnitIndex} · ${item.recipientTeamName}`).join("; ") : "Свободен для поставок"}</small></span><ArrowRight size={17} /></button>; })}</div> : <p className="bpt-supply-empty">{ownFactories.length ? "Нет заводов со свободным местом." : "У команды пока нет заводов."}</p>}
          </div> : <div className="bpt-supply-productions"><div className="bpt-supply-list-heading"><h2>Производства</h2><span>{visibleProductions.length}</span></div><div className="bpt-supply-production-filters" role="group" aria-label="Фильтр производств"><button type="button" className={productionFilter === "needs" ? "is-active" : ""} aria-pressed={productionFilter === "needs"} onClick={() => setProductionFilter("needs")}>Требуют связь</button><button type="button" className={productionFilter === "all" ? "is-active" : ""} aria-pressed={productionFilter === "all"} onClick={() => setProductionFilter("all")}>Все</button></div>{visibleProductions.length ? <div className="bpt-supply-production-list">{visibleProductions.map((choice) => { const linked = view.agreements.find((item) => item.targetAssetId === choice.asset.id && item.targetUnitIndex === choice.unit && activeIn(item, nextQuarter)); const pending = view.agreements.some((item) => item.targetAssetId === choice.asset.id && item.targetUnitIndex === choice.unit && proposalOpen(item, snapshot.currentQuarter, phase)); const ready = choice.asset.firstProductionQuarter <= nextQuarter; const canConnect = canStart && ready && !linked && !pending && !targetBusy(choice, Math.min(2, maxDuration)); return <div className="bpt-supply-production" key={choice.key}><Art asset={choice.asset} /><div><strong>{choice.asset.label} №{choice.unit}</strong><small>{linked ? `Связано: ${linked.sourceLabel}` : `Нужен: ${factoryNames[suppliers[choice.asset.code]]}`}</small><span className={linked ? "is-linked" : ""}>{linked ? "Связано" : pending ? "Ожидает" : ready ? "Нет связи" : "Строится"}</span></div>{!linked && <button type="button" disabled={!canConnect} onClick={() => startWizard(choice)}>Связать</button>}</div>; })}</div> : <p className="bpt-supply-empty">{choices.length ? "Все подходящие производства снабжаются." : "Производств для снабжения пока нет."}</p>}</div>}
        </section>
        <div className="bpt-supply-view-switch" role="group" aria-label="Раздел поставок"><button type="button" className={!historyOpen ? "is-active" : ""} aria-pressed={!historyOpen} onClick={() => { setHistoryOpen(false); setStatusFilter("all"); setFilterOpen(false); }}>Текущие</button><button type="button" className={historyOpen ? "is-active" : ""} aria-pressed={historyOpen} onClick={() => { setHistoryOpen(true); setFilterOpen(false); }}>История <span>{historical.length}</span></button></div>
        <div className={`bpt-supply-toolbar${historyOpen ? " is-history" : ""}`} role="group" aria-label="Фильтр поставок">{[["all", "Все"], ["own", "Мои заводы"], ["other", "Чужие"]].map(([value, label]) => <button key={value} type="button" className={filter === value ? "is-active" : ""} aria-pressed={filter === value} onClick={() => setFilter(value as Filter)}>{label}</button>)}{!historyOpen && <button type="button" className={statusFilter !== "all" ? "is-active" : ""} aria-label="Фильтр по статусу" title="Фильтр по статусу" aria-expanded={filterOpen} onClick={() => setFilterOpen((open) => !open)}><ListFilter size={16} /></button>}</div>
        {filterOpen && !historyOpen && <div className="bpt-supply-status-filter" role="group" aria-label="Статус поставки">{[["all", "Любой статус"], ["active", "Активные"], ["pending", "Ожидают подтверждения"]].map(([value, label]) => <button type="button" key={value} className={statusFilter === value ? "is-active" : ""} aria-pressed={statusFilter === value} onClick={() => { setStatusFilter(value as StatusFilter); setFilterOpen(false); }}>{label}</button>)}</div>}
        <div className="bpt-supply-list-heading"><h2>{historyOpen ? "История договоров" : "Поставки"}</h2><span>{visible.length}</span></div>
        {visible.length ? <div className="bpt-supply-list">{visible.map((item) => <AgreementCard key={item.id} item={item} assets={view.assets} quarter={snapshot.currentQuarter} phase={phase} teamId={teamId} busy={busy} history={historyOpen} onChange={requestAgreementChange} />)}</div> : <p className="bpt-supply-empty">{historyOpen ? "Завершённых договоров пока нет." : filter === "all" ? "Поставок пока нет." : "В этой категории поставок нет."}</p>}
        {error && <p className="bpt-supply-error" role="alert">{error}</p>}
      </div>
    </> : <>
      <header className="bpt-supply-wizard-header"><div><button type="button" aria-label="Назад" onClick={() => { setError(""); setStep(step === 0 ? null : step - 1); }}><ArrowLeft size={23} /></button><h1>Новая поставка</h1><span>{step + 1} из 4</span></div><div className="bpt-supply-progress" aria-label={`Шаг ${step + 1} из 4`}>{[0, 1, 2, 3].map((index) => <i key={index} className={index <= step ? "is-active" : ""} />)}</div></header>
      <div className="bpt-supply-wizard-body" key={step}><h2>{titles[step]}</h2><p className="bpt-supply-subtitle">{subtitles[step]}</p>
        {step === 0 && <div className="bpt-supply-choices">{wizardChoices.map((choice) => { const occupied = targetBusy(choice); const chosen = targetKey === choice.key; return <button type="button" key={choice.key} className={`bpt-supply-choice${chosen ? " is-selected" : ""}`} disabled={occupied} aria-pressed={chosen} onClick={() => { setTargetKey(choice.key); setSourceId(wizardFactory?.id ?? ""); }}><Art asset={choice.asset} /><span><strong>{choice.asset.label} №{choice.unit}</strong><small>{choice.asset.teamName}</small><em>Базовый доход:<b>{money(listed[choice.asset.code] ?? 0)} / цикл</b></em></span><i className="bpt-supply-radio" aria-hidden="true" />{occupied && <span className="bpt-supply-occupied">Уже снабжается</span>}</button>; })}{!wizardChoices.length && <p className="bpt-supply-empty">Подходящих зданий без связи пока нет.</p>}</div>}
        {step === 1 && <>{!wizardFactory && <div className="bpt-supply-source-modes" role="group" aria-label="Чей завод"><button type="button" className={phase === "CYCLE" ? "is-active" : ""} disabled={phase !== "CYCLE"}>Мои заводы</button><button type="button" className={phase === "NEGOTIATION" ? "is-active" : ""} disabled={phase !== "NEGOTIATION"}>Заводы других команд</button></div>}<div className="bpt-supply-choices">{sources.map((asset) => { const available = sourceAvailable(asset); const used = view.agreements.filter((item) => item.sourceAssetId === asset.id && activeIn(item, nextQuarter)).length; const chosen = sourceId === asset.id; return <button type="button" key={asset.id} className={`bpt-supply-choice${chosen ? " is-selected" : ""}`} disabled={!available} aria-pressed={chosen} onClick={() => setSourceId(asset.id)}><Art asset={asset} /><span><strong>{asset.label}</strong><small>{asset.teamName}</small><em className={available ? "bpt-supply-availability" : "bpt-supply-availability is-full"}>{available ? `Доступно ${asset.quantity * 2 - used}/${asset.quantity * 2}` : `Занято ${used}/${asset.quantity * 2}`}</em></span><i className="bpt-supply-radio" aria-hidden="true" /></button>; })}{!sources.length && <p className="bpt-supply-empty">Подходящего завода нет.</p>}</div><p className="bpt-supply-info"><Info size={17} />{wizardFactory && !own ? "Предложение должна подтвердить команда получателя." : phase === "NEGOTIATION" ? "Межкомандную поставку должен подтвердить поставщик." : "Свои заводы можно связать во время цикла."}</p></>}
        {step === 2 && target && <><div className="bpt-supply-duration">{Array.from({ length: Math.min(3, maxDuration) }, (_, index) => index + 1).map((count) => <button type="button" key={count} className={duration === count ? "is-active" : ""} onClick={() => setDuration(count)}><i className="bpt-supply-radio" />{count} {cycleWord(count)}</button>)}</div>{maxDuration > 3 && <label className="bpt-supply-number">Другой срок, циклов<input type="number" min="4" max={maxDuration} step="1" value={duration > 3 ? duration : ""} onChange={(event) => setDuration(Number(event.target.value))} /></label>}{!own && <label className="bpt-supply-number">Цена поставки за цикл, ₽<input type="number" min="0" max="1000000" step="1" value={price} onChange={(event) => setPrice(Number(event.target.value))} /></label>}<div className="bpt-supply-totals"><h3>Итоги поставки</h3><div className="bpt-supply-totals-asset"><Art asset={target.asset} /><div><strong>{target.asset.label} №{target.unit}</strong><small>{target.asset.teamName}</small></div></div><dl><div><dt>Базовый чистый доход</dt><dd>{money(targetNet)}</dd></div><div><dt>Бонус от поставки (+50%)</dt><dd className="is-positive">+{money(bonus(target.asset.code))}</dd></div>{parkBonus(target) > 0 && <div><dt>Бонус парка</dt><dd className="is-positive">+{money(parkBonus(target))}</dd></div>}<div className="bpt-supply-totals-final"><dt>Итого доход за цикл</dt><dd>{money(targetNet + bonus(target.asset.code) + parkBonus(target))}</dd></div></dl></div><p className="bpt-supply-info"><Info size={17} />Поставка начнёт действовать со следующего цикла.</p></>}
        {step === 3 && target && source && <><div className="bpt-supply-confirm"><div className="bpt-supply-confirm-asset"><Art asset={source} /><div><strong>{source.label}</strong><small>{source.teamName}</small><em>{source.teamId === teamId ? "Мой завод" : "Завод другой команды"}</em></div></div><ArrowDown className="bpt-supply-confirm-arrow" size={24} /><div className="bpt-supply-confirm-asset"><Art asset={target.asset} /><div><strong>{target.asset.label} №{target.unit}</strong><small>{target.asset.teamName}</small><em>Услуги</em></div></div><dl><div><dt><Clock3 size={17} />Срок договора</dt><dd>{duration} {cycleWord(duration)}</dd></div><div><dt><Link2 size={17} />Бонус к доходу</dt><dd className="is-positive">+{money(bonus(target.asset.code))} / цикл</dd></div><div><dt><Clock3 size={17} />Завершение</dt><dd>{snapshot.currentQuarter + duration + 1}-й цикл</dd></div>{!own && <div><dt>Плата поставщику</dt><dd>{money(price)} / цикл</dd></div>}</dl></div><p className="bpt-supply-info"><Info size={17} />{own ? "Связь начнёт работать со следующего цикла." : wizardFactory ? "Команда получателя должна подтвердить предложение в этом раунде переговоров." : "Поставщик должен подтвердить предложение в этом раунде переговоров."}</p></>}
        {error && <p className="bpt-supply-error" role="alert">{error}</p>}
      </div><div className="bpt-supply-wizard-footer"><button className="bpt-supply-main-button" type="button" disabled={!canContinue || busy} onClick={() => step === 3 ? void create() : (setError(""), setStep(step + 1))}>{step === 3 ? own ? "Создать поставку" : "Отправить предложение" : "Далее"}{step === 3 ? <Check size={18} /> : <ArrowRight size={18} />}</button></div>
    </>}
    {help && <div className="bpt-supply-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelp(false); }}><section className="bpt-supply-help" role="dialog" aria-modal="true" aria-label="Правила снабжения"><button type="button" aria-label="Закрыть" onClick={() => setHelp(false)}><X size={20} /></button><h2>Правила снабжения</h2><p>Подходящий завод повышает доход здания услуг на 50% от базового дохода до коммуналки. Завод снабжает не более двух зданий. Поставка действует со следующего цикла.</p><p>Свои заводы связываются во время цикла. Договор с другой командой заключается на переговорах и требует её подтверждения.</p></section></div>}
    {cancelRequest && <div className="bpt-supply-overlay"><section className="bpt-supply-termination-dialog" role="dialog" aria-modal="true" aria-label="Расторгнуть договор"><h2>Расторгнуть договор?</h2><p>{cancelRequest.sourceLabel} → {cancelRequest.targetLabel} №{cancelRequest.targetUnitIndex}. Поставка прекратится со следующего цикла.</p>{cancellationPenalty > 0 ? <p className="bpt-supply-penalty">Штраф {money(cancellationPenalty)} будет списан с баланса вашей команды и переведён команде {cancelRequest.supplierTeamId === teamId ? cancelRequest.recipientTeamName : cancelRequest.supplierTeamName}.</p> : <p>Штрафа нет: договор завершится в срок или поставка внутри команды.</p>}{cancellationPenalty > teamBalance && !preview && <p className="bpt-supply-error" role="alert">На балансе недостаточно средств для штрафа.</p>}{error && <p className="bpt-supply-error" role="alert">{error}</p>}<div className="bpt-supply-termination-actions"><button type="button" onClick={() => { setCancelRequest(null); setError(""); }}>Назад</button><button type="button" disabled={busy || cancellationPenalty > teamBalance && !preview} onClick={() => void changeAgreement(cancelRequest.id, "cancel").then((ok) => { if (ok) setCancelRequest(null); })}>Расторгнуть</button></div></section></div>}
    {success && <SupplySuccess key={success.id} agreement={success} assets={view.assets} onClose={() => setSuccess(null)} />}
  </section>;
}
