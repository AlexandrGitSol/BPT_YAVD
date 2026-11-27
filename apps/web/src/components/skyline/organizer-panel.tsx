"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity, ArrowRight, ArrowUpRight, BadgeCheck, Building2, Check,
  CheckCircle2, ChevronRight, CircleAlert, Clock3, Copy, Flag, KeyRound,
  LayoutDashboard, LockKeyhole, LogOut, MonitorPlay, Pause, Play, Settings2,
  ShieldCheck, Sparkles, Timer, Trophy, UserRoundX, UsersRound, Wallet, type LucideIcon,
} from "lucide-react";
import { LobbyBrand } from "./lobby-brand";
import { api, clearAccess, getAccess, useLobby, useMatchClock, type LobbySnapshot } from "../../lib/lobby-client";
import "./organizer-panel.css";
import { GameScenario } from "./game-scenario";
import { eventPresentation, eventStatus, eventSummary, money, type GameEventView } from "../../lib/game-event-presentation";

export type OrganizerSection = "overview" | "settings" | "teams" | "stations" | "access";

const nav: { key: OrganizerSection; title: string; icon: LucideIcon; href: string }[] = [
  { key: "overview", title: "Обзор", icon: LayoutDashboard, href: "/admin/lobby" },
  { key: "settings", title: "Сценарий игры", icon: Settings2, href: "/admin/lobby/settings" },
  { key: "teams", title: "Игроки и команды", icon: UsersRound, href: "/admin/lobby/teams" },
  { key: "stations", title: "Структуры", icon: Building2, href: "/admin/lobby/stations" },
  { key: "access", title: "Доступы", icon: KeyRound, href: "/admin/lobby/access" },
];
const stationNames: Record<string, string> = {
  BANK: "Банк", CONSTRUCTION: "Строительство", ATM: "Банкомат", PATENT_OFFICE: "Наука",
  MEDICINE: "Медицина", ENTERPRISES: "Предприятия", MAYOR: "Мэр города",
};
const stationIcons: Record<string, LucideIcon> = {
  BANK: Wallet, CONSTRUCTION: Building2, ATM: KeyRound, PATENT_OFFICE: Activity,
  MEDICINE: ShieldCheck, ENTERPRISES: Building2, MAYOR: Flag,
};
const nf = new Intl.NumberFormat("ru-RU");
type Change = (path: string, method?: string, body?: unknown) => Promise<void>;

function SectionHeading({ icon: Icon, title, description, aside }: { icon: LucideIcon; title: string; description: string; aside?: ReactNode }) {
  return <div className="organizer-heading"><span className="organizer-heading-icon"><Icon size={24} /></span><div><h1>{title}</h1><p>{description}</p></div>{aside && <div className="organizer-heading-aside">{aside}</div>}</div>;
}

function PanelCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`organizer-card ${className}`}>{children}</section>;
}

function CodeRow({ label, value, icon: Icon, featured = false }: { label: string; value: string; icon: LucideIcon; featured?: boolean }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }
  return <div className={`organizer-code-row${featured ? " featured" : ""}`}><span className="organizer-code-icon"><Icon size={20} /></span><div className="organizer-code-name"><strong>{label}</strong>{featured && <small>Код для подключения к сессии</small>}</div><button type="button" onClick={() => void copy()} aria-label={`Копировать код: ${label}`} title="Копировать код"><span>{value}</span>{copied ? <Check size={18} /> : <Copy size={18} />}</button></div>;
}

function CurrentEvent({ events }: { events: GameEventView[] }) {
  const event = [...events].sort((a, b) => {
    const aOpen = a.status === "OPEN" || a.status === "TIE";
    const bOpen = b.status === "OPEN" || b.status === "TIE";
    return Number(bOpen) - Number(aOpen) || Date.parse(b.startedAt) - Date.parse(a.startedAt);
  })[0];
  if (!event) return null;
  const presentation = eventPresentation[event.code];
  const isAuction = event.code === "PERMIT_AUCTION";
  const isProject = event.code === "CITY_PROJECT";
  const progress = isProject && event.targetAmount ? Math.min(100, Math.round(event.totalAmount / event.targetAmount * 100)) : 0;
  return <PanelCard className="organizer-current-event" >
    <div className="organizer-current-event-art"><img src={presentation?.image} alt="" /></div>
    <div className="organizer-current-event-body">
      <div className="organizer-current-event-top"><span>Событие · цикл {event.cycle}</span><strong className={event.status === "OPEN" || event.status === "TIE" ? "live" : ""}>{eventStatus(event)}</strong></div>
      <h2>{presentation?.title ?? event.code}</h2>
      <p>{isProject || isAuction ? presentation?.intro : eventSummary(event)}</p>
      {isProject && <div className="organizer-current-event-progress"><div><span>Собрано</span><strong>{money(event.totalAmount)} / {money(event.targetAmount ?? 0)} ₽</strong></div><div className="organizer-current-event-track"><span style={{ width: `${progress}%` }} /></div><small>{event.participants} команд участвуют</small></div>}
      {isAuction && <div className="organizer-current-event-auction"><span>{event.participants} команд участвуют</span><strong>{event.status === "DONE" ? "Итоги открыты" : "Ставки закрыты"}</strong></div>}
    </div>
  </PanelCard>;
}

function Overview({ snapshot, clock, busy, change, onNewSession }: { snapshot: LobbySnapshot; clock: ReturnType<typeof useMatchClock>; busy: boolean; change: Change; onNewSession: () => void }) {
  const players = snapshot.teams.reduce((sum, team) => sum + team.members, 0);
  const required = snapshot.stations.filter((station) => station.enabled);
  const ready = required.filter((station) => station.ready).length;
  const status = snapshot.status === "WAITING" ? "Подготовка к матчу" : snapshot.status === "PAUSED" ? "Матч на паузе" : snapshot.status === "FINISHED" ? "Матч завершён" : clock?.kind === "NEGOTIATION" ? "Идут переговоры" : "Матч идёт";
  const blocker = "Матч можно начать в любой момент по решению администратора.";
  return <>
    <SectionHeading icon={LayoutDashboard} title="Обзор матча" description="Состояние сессии и следующий шаг для организатора" aside={<span className={`organizer-state ${snapshot.status.toLowerCase()}`}><span />{status}</span>} />
    <div className="organizer-hero"><div className="organizer-hero-copy"><span className="organizer-kicker"><Activity size={16} /> Я В ДЕЛЕ · БПТ</span><h2>{snapshot.status === "WAITING" ? "Готовим город к игре" : snapshot.status === "PAUSED" ? "Матч на паузе" : snapshot.status === "FINISHED" ? "Игра завершена" : clock?.kind === "NEGOTIATION" ? "Время переговоров" : `Цикл ${clock?.quarter ?? snapshot.currentQuarter} из ${snapshot.totalQuarters}`}</h2><p>{snapshot.status === "WAITING" ? "Запускайте матч, когда будете готовы. Команды и игротехи могут подключиться позже." : snapshot.status === "PAUSED" ? "Время и игровые операции остановлены до вашего решения." : snapshot.status === "FINISHED" ? "Итоги зафиксированы и доступны всем участникам." : clock?.kind === "NEGOTIATION" ? "Игровые операции возобновятся после трёхминутной паузы." : `До конца текущего цикла ${clock?.text ?? "00:00"}.`}</p></div><div className="organizer-hero-badge"><Timer size={25} /><strong>{clock?.text ?? `${snapshot.quarterDurationSec / 60}:00`}</strong><small>{snapshot.status === "WAITING" ? "минут в цикле" : snapshot.status === "PAUSED" ? "время остановлено" : snapshot.status === "FINISHED" ? "финал" : clock?.kind === "NEGOTIATION" ? "переговоры" : "до конца цикла"}</small></div></div>
    <div className="organizer-metrics"><PanelCard><div className="organizer-metric-icon blue"><UsersRound size={22} /></div><span>Команды и игроки</span><strong>{snapshot.teams.length} <small>команды</small> · {players} <small>игроков</small></strong><Link href="/admin/lobby/teams">Состав <ArrowUpRight size={16} /></Link></PanelCard><PanelCard><div className="organizer-metric-icon green"><BadgeCheck size={22} /></div><span>Структуры готовы</span><strong>{ready} <small>из</small> {required.length}</strong><Link href="/admin/lobby/stations">Подключения <ArrowUpRight size={16} /></Link></PanelCard><PanelCard><div className="organizer-metric-icon violet"><Clock3 size={22} /></div><span>Продолжительность</span><strong>{snapshot.totalQuarters} <small>циклов</small></strong><Link href="/admin/lobby/settings">Параметры <ArrowUpRight size={16} /></Link></PanelCard></div>
    <CurrentEvent events={snapshot.gameEvents ?? []} />
    {snapshot.status === "FINISHED" ? <PanelCard><div className="organizer-card-title"><Trophy size={21} /><h2>Результаты</h2></div><div className="organizer-results">{snapshot.results?.map((team) => <div key={team.teamId}><span className={team.isWinner ? "winner" : ""}>{team.isWinner ? <Trophy size={18} /> : <span>{team.rank}</span>}</span><strong>{team.name}</strong><b>{nf.format(team.score)} очков</b></div>)}</div><button className="organizer-button secondary" onClick={onNewSession}><LogOut size={18} />Выйти и создать новую сессию</button></PanelCard> : <PanelCard className="organizer-next"><div className="organizer-next-copy"><div className="organizer-card-title">{snapshot.status === "WAITING" ? <CheckCircle2 size={22} /> : <Clock3 size={22} />}<h2>{snapshot.status === "WAITING" ? "Запуск матча" : "Управление матчем"}</h2></div><p>{snapshot.status === "WAITING" ? blocker : snapshot.status === "PAUSED" ? "Продолжите матч, когда будете готовы." : "Поставьте матч на паузу или завершите его после игровых действий."}</p></div>{snapshot.status === "WAITING" ? <button className="organizer-button primary" disabled={busy} onClick={() => void change("/admin/start")}><Play size={18} fill="currentColor" />Начать матч</button> : <div className="organizer-match-actions"><button className="organizer-button primary" disabled={busy} onClick={() => void change(snapshot.status === "PAUSED" ? "/admin/resume" : "/admin/pause")}>{snapshot.status === "PAUSED" ? <Play size={18} /> : <Pause size={18} />}{snapshot.status === "PAUSED" ? "Продолжить" : "Пауза"}</button><button className="organizer-button danger" disabled={busy} onClick={() => { if (window.confirm("Завершить текущую сессию?")) void change("/admin/finish"); }}><Flag size={18} />Завершить матч</button></div>}</PanelCard>}
    <div className="organizer-shortcuts"><Link href="/admin/lobby/access"><KeyRound size={19} />Коды доступа<ChevronRight size={17} /></Link><Link href="/platform"><Sparkles size={19} />Платформа (банк, карьера, медиа)<ChevronRight size={17} /></Link><Link href="/admin/projector"><MonitorPlay size={19} />Управление проектором<ChevronRight size={17} /></Link></div>
  </>;
}

function Teams({ snapshot, busy, change }: { snapshot: LobbySnapshot; busy: boolean; change: Change }) {
  const unassigned = snapshot.participants?.filter((person) => !person.teamId && !person.disqualified) ?? [];
  return <><SectionHeading icon={UsersRound} title="Игроки и команды" description="Состав команд и распределение участников" aside={<span className="organizer-count">{snapshot.teams.length} команды · {snapshot.participants?.length ?? 0} игроков</span>} />{!snapshot.teams.length && <PanelCard><p className="organizer-empty">Команд пока нет. Игроки создают их после входа в лобби.</p></PanelCard>}<div className="organizer-team-grid">{snapshot.teams.map((team) => <PanelCard key={team.id}><div className="organizer-team-head"><span className="organizer-team-avatar" style={{ background: `${team.color}1c`, color: team.color }}><UsersRound size={25} /></span><div><h2>{team.name}</h2><p>{team.members} {team.members === 1 ? "игрок" : team.members < 5 ? "игрока" : "игроков"}</p></div><span className="organizer-team-dot" style={{ background: team.color }} /></div><div className="organizer-player-list">{team.participants?.map((person) => <div key={person.id} className="organizer-player"><span className="organizer-player-initial" style={{ background: `${team.color}1c`, color: team.color }}>{person.displayName.slice(0, 1).toUpperCase()}</span><strong>{person.displayName}</strong><select value={team.id} aria-label={`Команда для ${person.displayName}`} disabled={busy || person.disqualified} onChange={(event) => void change(`/admin/players/${person.id}/team`, "PATCH", { teamId: event.target.value })}>{snapshot.teams.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select><button type="button" title={`Дисквалифицировать ${person.displayName}`} aria-label={`Дисквалифицировать ${person.displayName}`} disabled={busy || person.disqualified} onClick={() => { if (window.confirm(`Дисквалифицировать ${person.displayName}?`)) void change(`/admin/players/${person.id}/disqualify`); }}><UserRoundX size={19} /></button></div>)}</div></PanelCard>)}</div>{!!unassigned.length && <PanelCard><div className="organizer-card-title"><CircleAlert size={21} /><h2>Без команды</h2></div><div className="organizer-player-list">{unassigned.map((person) => <div className="organizer-player" key={person.id}><span className="organizer-player-initial">{person.displayName.slice(0, 1).toUpperCase()}</span><strong>{person.displayName}</strong><select defaultValue="" aria-label={`Назначить команду для ${person.displayName}`} disabled={busy} onChange={(event) => void change(`/admin/players/${person.id}/team`, "PATCH", { teamId: event.target.value })}><option value="" disabled>Выбрать команду</option>{snapshot.teams.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}</select><button type="button" title={`Исключить ${person.displayName}`} aria-label={`Исключить ${person.displayName}`} disabled={busy} onClick={() => { if (window.confirm(`Исключить ${person.displayName}?`)) void change(`/admin/players/${person.id}/disqualify`); }}><UserRoundX size={19} /></button></div>)}</div></PanelCard>}</>;
}

function Stations({ snapshot, busy, change }: { snapshot: LobbySnapshot; busy: boolean; change: Change }) {
  return <><SectionHeading icon={Building2} title="Структуры" description="Подключение игротехов и доступность рабочих мест" /><PanelCard><div className="organizer-card-title"><BadgeCheck size={21} /><h2>Рабочие места</h2></div><p className="organizer-card-intro">Игротехи могут подключиться после старта матча. Дополнительные структуры можно оставить выключенными.</p><div className="organizer-station-list">{snapshot.stations.map((station) => { const Icon = stationIcons[station.type] ?? Building2; return <div className="organizer-station" key={station.type}><span className="organizer-station-icon"><Icon size={21} /></span><div className="organizer-station-main"><strong>{stationNames[station.type] ?? station.type}</strong><span className={station.ready ? "online" : station.assigned ? "assigned" : "offline"}>{station.ready ? "Подключён" : station.assigned ? "Назначен, ожидаем подключения" : station.enabled ? "Не подключён" : "Не требуется"}</span></div>{station.assigned && <button className="organizer-icon-button danger" title={`Исключить игротеха: ${stationNames[station.type]}`} aria-label={`Исключить игротеха: ${stationNames[station.type]}`} disabled={busy || snapshot.status !== "WAITING"} onClick={() => { if (window.confirm(`Исключить администратора структуры «${stationNames[station.type]}»? Код входа будет заменён.`)) void change(`/admin/stations/${station.type}/kick`); }}><UserRoundX size={19} /></button>}<label className="organizer-switch" title={station.assigned ? "Сначала исключите игротеха" : "Включить структуру"}><input type="checkbox" checked={station.enabled} disabled={busy || station.assigned || snapshot.status !== "WAITING"} onChange={(event) => void change(`/admin/stations/${station.type}`, "PATCH", { enabled: event.target.checked })} /><span /></label></div>; })}</div></PanelCard></>;
}

function Access({ snapshot }: { snapshot: LobbySnapshot }) {
  return <><SectionHeading icon={KeyRound} title="Доступы" description="Коды входа для администраторов, игроков, проектора и игротехов" />{snapshot.codes ? <><PanelCard><div className="organizer-card-title"><ShieldCheck size={21} /><h2>Администраторы</h2></div><p className="organizer-card-intro">Передайте код другим администраторам. Каждый войдёт в эту же админку со своего устройства. Код действует многократно без ограничения по числу входов.</p><div className="organizer-code-list"><CodeRow label="Вход в админку" value={snapshot.codes.organizer} icon={ShieldCheck} /></div></PanelCard><PanelCard><div className="organizer-card-title"><UsersRound size={21} /><h2>Участники и экран</h2></div><div className="organizer-code-list"><CodeRow label="Игроки" value={snapshot.codes.player} icon={UsersRound} featured /><CodeRow label="Проектор" value={snapshot.codes.projector} icon={MonitorPlay} /></div></PanelCard><PanelCard><div className="organizer-card-title"><LockKeyhole size={21} /><h2>Игротехи</h2></div><div className="organizer-code-list">{snapshot.stations.map((station) => <CodeRow key={station.type} label={stationNames[station.type] ?? station.type} value={snapshot.codes!.staff[station.type]} icon={stationIcons[station.type] ?? Building2} />)}</div></PanelCard></> : <PanelCard><p className="organizer-empty">Коды пока не загружены.</p></PanelCard>}</>;
}

export function OrganizerPanel({ section }: { section: OrganizerSection }) {
  const router = useRouter();
  const { snapshot, error, loading, clockOffset, refresh } = useLobby("ORGANIZER");
  const clock = useMatchClock(snapshot, clockOffset);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const access = getAccess(); if (!access || access.role !== "ORGANIZER") router.replace("/admin/login"); }, [router]);
  async function change(path: string, method = "POST", body?: unknown) {
    const access = getAccess(); if (!access) return;
    setBusy(true); setActionError("");
    try { await api(path, { method, body, token: access.token }); await refresh(); }
    catch (cause) { setActionError(cause instanceof Error ? cause.message : "Операция не выполнена"); }
    finally { setBusy(false); }
  }
  function newSession() { clearAccess(); router.replace("/admin/login"); }
  const current = nav.find((item) => item.key === section) ?? nav[0];
  return <main className="organizer-shell"><aside className="organizer-sidebar"><Link className="organizer-logo" href="/admin/lobby" aria-label="Я В ДЕЛЕ — обзор"><LobbyBrand /></Link><nav className="organizer-nav" aria-label="Разделы организатора">{nav.map(({ key, title, icon: Icon, href }) => <Link key={key} href={href} aria-current={section === key ? "page" : undefined} className={section === key ? "active" : ""}><Icon size={20} strokeWidth={section === key ? 2.4 : 2} /><span>{title}</span></Link>)}</nav><div className="organizer-sidebar-foot"><ShieldCheck size={18} /><span>Панель организатора</span></div></aside><div className="organizer-workspace"><header className="organizer-topbar"><div><strong>{current.title}</strong><span>{snapshot?.status === "ACTIVE" ? `Цикл ${clock?.quarter ?? snapshot.currentQuarter} из ${snapshot.totalQuarters}` : snapshot?.status === "PAUSED" ? "Матч на паузе" : snapshot?.status === "FINISHED" ? "Сессия завершена" : "Подготовка к матчу"}</span></div><div className="organizer-top-actions"><Link href="/admin/projector"><MonitorPlay size={19} />Проектор<ArrowUpRight size={15} /></Link><span className="organizer-admin-avatar">A</span><button type="button" onClick={newSession} title="Выйти" aria-label="Выйти"><LogOut size={19} /></button></div></header><div className="organizer-content">{!snapshot ? <PanelCard><div className="organizer-loading">{loading ? "Загрузка сессии..." : error || "Сессия недоступна"}</div>{!loading && <button className="organizer-button secondary" onClick={() => router.push("/admin/login")}>Войти снова <ArrowRight size={17} /></button>}</PanelCard> : <>{actionError && <p className="organizer-error" role="alert">{actionError}</p>}{section === "overview" && <Overview snapshot={snapshot} clock={clock} busy={busy} change={change} onNewSession={newSession} />}{section === "settings" && <GameScenario snapshot={snapshot} clock={clock} busy={busy} change={change} />}{section === "teams" && <Teams snapshot={snapshot} busy={busy} change={change} />}{section === "stations" && <Stations snapshot={snapshot} busy={busy} change={change} />}{section === "access" && <Access snapshot={snapshot} />}</>}</div></div></main>;
}
