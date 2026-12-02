"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Building2, Check, Copy, ExternalLink, MonitorPlay, RefreshCw, UsersRound } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, getAccess, useLobby } from "../../lib/lobby-client";
import { eventPresentation, money } from "../../lib/game-event-presentation";
import { LobbyBrand } from "./lobby-brand";
import "./projector.css";

type Screen = { key: string; label: string };
type EventSpotlight = { key: string; phase: "start" | "tie" | "result"; code: string; cycle: number; status: string; targetAmount: number | null; totalAmount: number; participants: number; winnerTeamName: string | null };
type ProjectorState = {
  sessionId: string;
  screen: string; automatic: boolean; nextSwitchAt: number | null; screens: Screen[];
  status: string; currentQuarter: number; totalQuarters: number; quarterDurationSec: number;
  negotiationAfterCycles: number[];
  startsAt: string | null; pausedAt?: string | null; serverTime: number; displayToken?: string;
  playerJoinCode: string | null;
  joinOrigin: string;
  lobbyTeams: { id: string; name: string; color: string; members: string[] }[];
  spotlight?: EventSpotlight | null;
  receivedAt?: number;
};
type ProjectorData = {
  status: string; quarter: number;
  results: { teamId: string; teamName: string; rank: number; score: number; buildingPoints: number; debt: number; unpaidFines: number; isWinner: boolean }[];
  sectors: { code: string; label: string; objectCodes: string[] }[];
  teams: { id: string; name: string; color: string; avatar: number; production: Record<string, number>; buildings: Record<string, number>; assetsCount: number }[];
  history: { quarter: number; teams: Record<string, number> }[];
};
const emptyData: ProjectorData = { status: "WAITING", quarter: 1, results: [], sectors: [], teams: [], history: [] };

const sectorStyle: Record<string, { color: string }> = {
  CITY: { color: "#40a89c" },
  SERVICES: { color: "#0ad1c9" },
  PRODUCTION: { color: "#e13363" },
};
const format = (value: number) => new Intl.NumberFormat("ru-RU").format(value);
const shortName = (value: string) => value.replace(/^Команда\s+/i, "");

function MatchTime({ state }: { state: ProjectorState }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 250); return () => window.clearInterval(timer); }, []);
  if (!state.startsAt) return <div className="projector-time projector-time-waiting"><small>Матч</small><strong><i aria-hidden="true" />Ожидание</strong></div>;
  const matchNow = state.status === "PAUSED" && state.pausedAt ? new Date(state.pausedAt).getTime() : now + state.serverTime - (state.receivedAt ?? now);
  let elapsed = Math.max(0, matchNow - new Date(state.startsAt).getTime());
  let quarter = state.totalQuarters;
  let remaining = 0;
  let negotiation = false;
  for (let index = 1; index <= state.totalQuarters; index++) {
    const duration = state.quarterDurationSec * 1000;
    if (elapsed < duration) { quarter = index; remaining = duration - elapsed; break; }
    elapsed -= duration;
    if (index < state.totalQuarters && state.negotiationAfterCycles.includes(index)) {
      if (elapsed < 180000) { quarter = index; remaining = 180000 - elapsed; negotiation = true; break; }
      elapsed -= 180000;
    }
  }
  const seconds = state.status === "FINISHED" ? 0 : Math.ceil(remaining / 1000);
  return <div className="projector-time"><small>{state.status === "PAUSED" ? `Пауза · ${negotiation ? "переговоры" : `цикл ${quarter}/${state.totalQuarters}`}` : negotiation ? "Переговоры" : `Цикл ${quarter}/${state.totalQuarters}`}</small><strong>{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</strong></div>;
}

function Donut({ items, total, label, center }: { items: { name: string; value: number; color: string }[]; total: number; label: string; center: string }) {
  return <div className="projector-donut">
    <ResponsiveContainer width="100%" height="100%">
      <PieChart><Pie data={items.filter((item) => item.value > 0)} dataKey="value" nameKey="name" innerRadius="56%" outerRadius="91%" paddingAngle={items.filter((item) => item.value > 0).length > 1 ? 2 : 0} isAnimationActive={false} stroke="none">
        {items.filter((item) => item.value > 0).map((item) => <Cell key={item.name} fill={item.color} />)}
      </Pie><Tooltip formatter={(value, name) => [`${format(Number(value))}`, String(name)]} /></PieChart>
    </ResponsiveContainer>
    <div className="projector-donut-center"><strong>{center}</strong><span>{label}</span></div>
    {total === 0 && <div className="projector-donut-empty" />}
  </div>;
}

function OverviewScene({ data }: { data: ProjectorData }) {
  const rows = data.sectors.map((sector) => ({
    ...sector,
    count: data.teams.reduce((sum, team) => sum + sector.objectCodes.reduce((itemSum, code) => itemSum + (team.buildings[code] ?? 0), 0), 0),
    color: sectorStyle[sector.code]?.color ?? "#61759b",
  })).sort((a, b) => b.count - a.count);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return <div className="projector-scene projector-scene-overview">
    <div className="projector-copy"><span className="projector-eyebrow">Экономика города</span><h1>Предприятия по отраслям</h1><p>{data.teams.length} команд · {total} объектов</p></div>
    <div className="projector-overview-grid">
      <Donut items={rows.map((row) => ({ name: row.label, value: row.count, color: row.color }))} total={total} center={format(total)} label="объектов" />
      <div className="projector-legend">{rows.map((row) => <div className="projector-legend-row" key={row.code}><span className="projector-legend-swatch" style={{ background: row.color }} /><span>{row.label}</span><strong>{row.count}</strong><em>{total ? Math.round(row.count / total * 100) : 0}%</em></div>)}</div>
    </div>
    <div className="projector-ticker"><span />{rows[0]?.count ? `${rows[0].label} — крупнейшая отрасль города` : "Экономика города только начинает развиваться"}</div>
  </div>;
}

function ResourceScene({ data, code }: { data: ProjectorData; code: string }) {
  const sector = data.sectors.find((item) => item.code === code);
  if (!sector) return <OverviewScene data={data} />;
  const rows = data.teams.map((team) => ({ name: shortName(team.name), value: Math.max(0, team.production[code] ?? 0), color: team.color, id: team.id })).sort((a, b) => b.value - a.value);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const style = sectorStyle[code] ?? sectorStyle.SERVICES;
  return <div className="projector-scene projector-scene-resource" style={{ "--scene-accent": style.color } as React.CSSProperties}>
    <div className="projector-copy"><span className="projector-eyebrow">Экономика · доход за цикл</span><h1>{sector.label}</h1><p>Доли команд в доходе отрасли</p></div>
    <div className="projector-resource-grid">
      <Donut items={rows.map((row) => ({ name: row.name, value: Math.max(0, row.value), color: row.color }))} total={total} center={format(total)} label="₽/цикл" />
      <div className="projector-share-list">{rows.map((row, index) => <div className="projector-share-row" key={row.id}><span className="projector-rank">{String(index + 1).padStart(2, "0")}</span><span className="projector-share-name">{row.name}</span><strong>{total ? Math.round(row.value / total * 100) : 0}%</strong><div className="projector-share-track"><span style={{ width: `${total ? row.value / total * 100 : 0}%`, background: row.color }} /></div><small>{format(row.value)} ₽/цикл</small></div>)}</div>
    </div>
  </div>;
}

function TeamScene({ data, teamId }: { data: ProjectorData; teamId: string }) {
  const team = data.teams.find((item) => item.id === teamId);
  if (!team) return <OverviewScene data={data} />;
  const total = data.sectors.reduce((sum, sector) => sum + (team.production[sector.code] ?? 0), 0);
  const rows = data.sectors.map((sector) => ({ name: sector.label, value: team.production[sector.code] ?? 0, fill: sectorStyle[sector.code]?.color ?? "#61759b" })).filter((item) => item.value > 0);
  const history = data.history.map((item) => ({ quarter: `Ц. ${item.quarter}`, value: item.teams[team.id] ?? 0 }));
  return <div className="projector-scene projector-scene-team" style={{ "--scene-accent": team.color } as React.CSSProperties}>
    <div className="projector-copy"><span className="projector-eyebrow">Команда · профиль дохода</span><h1>{team.name}</h1><p>{team.assetsCount} зданий · {format(total)} ₽ за цикл</p></div>
    <div className="projector-team-grid">
      <div className="projector-team-feature"><span className="projector-team-initial">{shortName(team.name).slice(0, 1)}</span><strong>{shortName(team.name)}</strong><span>Участник экономики Я В ДЕЛЕ</span></div>
      <div className="projector-team-charts">
        <section><h2>Доход по отраслям</h2><div className="projector-team-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={rows} layout="vertical" margin={{ top: 0, right: 20, bottom: 0, left: 0 }}><CartesianGrid horizontal={false} stroke="#edf7f5" /><XAxis type="number" hide /><YAxis dataKey="name" type="category" width={90} tick={{ fill: "#61759b", fontSize: 12 }} axisLine={false} tickLine={false} /><Tooltip formatter={(value) => `${format(Number(value))} ₽/цикл`} /><Bar dataKey="value" radius={[0, 5, 5, 0]} isAnimationActive={false}>{rows.map((row) => <Cell key={row.name} fill={row.fill} />)}</Bar></BarChart></ResponsiveContainer></div></section>
        <section><h2>Доход по циклам</h2><div className="projector-team-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={history} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}><CartesianGrid vertical={false} stroke="#edf7f5" /><XAxis dataKey="quarter" tick={{ fill: "#61759b", fontSize: 12 }} axisLine={false} tickLine={false} /><YAxis hide /><Tooltip formatter={(value) => `${format(Number(value))} ₽`} /><Bar dataKey="value" fill={team.color} radius={[5, 5, 0, 0]} isAnimationActive={false} /></BarChart></ResponsiveContainer></div></section>
      </div>
    </div>
  </div>;
}

function ResultsScene({ data }: { data: ProjectorData }) {
  return <div className="projector-scene projector-scene-results">
    <div className="projector-copy"><span className="projector-eyebrow">Матч завершён</span><h1>Итоги игры</h1><p>Стоимость построек за вычетом долга и штрафов</p></div>
    <div className="projector-results-list">{data.results.map((item) => <div key={item.teamId} className={`projector-results-row${item.isWinner ? " winner" : ""}`}>
      <span className="projector-results-rank">{item.rank}</span><strong>{item.teamName}</strong><span className="projector-results-details">Постройки {format(item.buildingPoints)} ₽ · Долг {format(item.debt)} ₽ · Штрафы {format(item.unpaidFines)} ₽</span><b>{format(item.score)} ₽</b>
    </div>)}</div>
  </div>;
}

function WaitingScene({ state }: { state: ProjectorState }) {
  const playerCount = state.lobbyTeams.reduce((total, team) => total + team.members.length, 0);
  const teamWord = state.lobbyTeams.length % 10 === 1 && state.lobbyTeams.length % 100 !== 11 ? "команда" : [2, 3, 4].includes(state.lobbyTeams.length % 10) && ![12, 13, 14].includes(state.lobbyTeams.length % 100) ? "команды" : "команд";
  const playerWord = playerCount % 10 === 1 && playerCount % 100 !== 11 ? "игрок" : [2, 3, 4].includes(playerCount % 10) && ![12, 13, 14].includes(playerCount % 100) ? "игрока" : "игроков";
  const joinUrl = state.playerJoinCode && typeof window !== "undefined"
    ? `${["localhost", "127.0.0.1"].includes(window.location.hostname) ? state.joinOrigin : window.location.origin}/?join=${encodeURIComponent(state.playerJoinCode)}&session=${encodeURIComponent(state.sessionId)}`
    : null;
  return <div className="projector-scene projector-scene-waiting">
    <div className="projector-wait-grid">
      <div className="projector-wait-join">
        <div className="projector-wait-entry">
          <span className="projector-qr-corner top-left" aria-hidden="true" /><span className="projector-qr-corner top-right" aria-hidden="true" />
          {joinUrl ? <QRCodeSVG value={joinUrl} size={360} level="M" marginSize={2} title="Вход игрока в матч" /> : <span>Вход пока недоступен</span>}
          <span className="projector-qr-corner bottom-left" aria-hidden="true" /><span className="projector-qr-corner bottom-right" aria-hidden="true" />
        </div>
        <div className="projector-wait-code-inline" aria-label={`Код входа: ${state.playerJoinCode ?? "недоступен"}`}><strong>{state.playerJoinCode ?? "— — — — —"}</strong></div>
      </div>
      <div className="projector-wait-teams">
        <div className="projector-wait-teams-head"><div><h2>Команды</h2><p>{state.lobbyTeams.length} {teamWord} · {playerCount} {playerWord}</p></div></div>
        {state.lobbyTeams.length ? <div className="projector-wait-team-list">{state.lobbyTeams.map((team) => <div className="projector-wait-team" key={team.id} style={{ "--team-color": team.color } as React.CSSProperties}><span className="projector-wait-team-icon"><Building2 size={25} /></span><div><strong>{team.name}</strong><span>{team.members.length ? team.members.join(" · ") : "Ждём игроков"}</span></div><b><UsersRound size={18} />{team.members.length}</b></div>)}</div> : <div className="projector-wait-empty"><UsersRound size={42} /><strong>Первые команды скоро появятся</strong></div>}
      </div>
    </div>
  </div>;
}

function EventScene({ event }: { event: EventSpotlight }) {
  const presentation = eventPresentation[event.code];
  const result = event.phase === "result";
  const title = event.phase === "tie" ? "Равные ставки"
    : !result ? presentation?.title ?? "Событие города"
    : event.code === "CITY_PROJECT" ? event.status === "DONE" ? "Цель собрана!" : "Цель не достигнута"
    : event.code === "PERMIT_AUCTION" ? event.status === "DONE" ? "Разрешение разыграно" : "Аукцион завершён"
    : event.code === "CITY_GRANT" ? "Грант начислен"
    : event.code === "DEVELOPMENT_PROGRAM" ? "Программа завершена"
    : event.code === "CONTRACT_RESET" ? "Связи аннулированы"
    : "Прогноз временно скрыт";
  const detail = event.phase === "tie" ? "У финалистов есть одна минута, чтобы повысить ставку."
    : !result ? event.code === "CITY_PROJECT" ? `Цель сбора — ${money(event.targetAmount ?? 0)} ₽. Каждая команда может внести свой вклад.` : presentation?.intro ?? "Городское событие"
    : event.code === "CITY_PROJECT" ? event.status === "DONE" ? `${event.participants} команд получили разрешение на строительство сверх лимита.` : "Взносы возвращены командам."
    : event.code === "PERMIT_AUCTION" ? event.winnerTeamName ? `${event.winnerTeamName} получила разрешение. Остальные ставки возвращены.` : "Ставки возвращены командам."
    : event.code === "CITY_GRANT" ? "Каждая команда получила 1 500 ₽ на баланс."
    : event.code === "DEVELOPMENT_PROGRAM" ? "Каждая команда получила две выплаты по 500 ₽."
    : event.code === "CONTRACT_RESET" ? "Новые договоры можно заключить в восстановительном раунде."
    : "Баланс и история операций остаются доступны.";
  const celebration = result && (event.code === "CITY_GRANT" || event.code === "CITY_PROJECT" && event.status === "DONE" || event.code === "PERMIT_AUCTION" && event.status === "DONE");
  return <div className={`projector-scene projector-scene-event${celebration ? " is-celebration" : ""}`} style={{ "--event-accent": presentation?.accent ?? "#40a89c" } as React.CSSProperties}>
    <div className="projector-event-copy"><span className="projector-event-kicker">{event.phase === "start" ? `Событие · цикл ${event.cycle}` : event.phase === "tie" ? "Дополнительный раунд" : "Итог события"}</span><h1>{title}</h1><p>{detail}</p>
      {event.code === "CITY_PROJECT" && <div className="projector-event-progress"><div><span>Собрано</span><strong>{money(event.totalAmount)} <small>из {money(event.targetAmount ?? 0)} ₽</small></strong></div><div className="projector-event-track"><span style={{ width: `${Math.min(100, event.totalAmount / Math.max(1, event.targetAmount ?? 1) * 100)}%` }} /></div></div>}
      {event.code === "PERMIT_AUCTION" && !result && <div className="projector-event-count">Участвуют {event.participants} команд · ставки закрыты</div>}
    </div>
    {presentation && <img className="projector-event-art" src={presentation.image} alt="" />}
    {celebration && <div className="projector-event-confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, index) => <i key={index} style={{ left: `${8 + index * 37 % 84}%`, animationDelay: `${index % 6 * .1}s` }} />)}</div>}
  </div>;
}

function ViewContent({ screen, data, state }: { screen: string; data: ProjectorData; state: ProjectorState }) {
  return screen.startsWith("event:") && state.spotlight ? <EventScene event={state.spotlight} /> : screen === "lobby" ? <WaitingScene state={state} /> : screen === "results" ? <ResultsScene data={data} /> : screen === "overview" ? <OverviewScene data={data} /> : screen.startsWith("sector:") ? <ResourceScene data={data} code={screen.slice(7)} /> : <TeamScene data={data} teamId={screen.slice(5)} />;
}

const ProjectorVisualization = memo(function ProjectorVisualization({ screen, data, state }: { screen: string; data: ProjectorData; state: ProjectorState }) {
  const last = useRef({ screen, data, state });
  const [previous, setPrevious] = useState<{ screen: string; data: ProjectorData; state: ProjectorState } | null>(null);
  useLayoutEffect(() => {
    if (last.current.screen !== screen) {
      setPrevious(last.current);
      last.current = { screen, data, state };
      return;
    }
    last.current = { screen, data, state };
  }, [screen, data, state]);
  useEffect(() => {
    if (!previous) return;
    const timer = window.setTimeout(() => setPrevious(null), 700);
    return () => window.clearTimeout(timer);
  }, [previous]);
  return <div className="projector-stage">
    {previous && <div className="projector-transition projector-exit"><ViewContent screen={previous.screen} data={previous.data} state={previous.state} /></div>}
    <div key={screen} className="projector-transition projector-enter"><ViewContent screen={screen} data={data} state={state} /></div>
  </div>;
});

function ProjectorScene({ screen, data, state, preview = false }: { screen: string; data: ProjectorData | null; state: ProjectorState; preview?: boolean }) {
  const visibleScreen = state.spotlight ? `event:${state.spotlight.key}` : screen;
  return <div className={`projector-frame${preview ? " projector-frame-preview" : ""}`}>
    <header className="projector-header"><LobbyBrand /><div className="projector-header-rule" /><span>{state.spotlight ? "Событие города" : screen === "lobby" ? "Подготовка к матчу" : screen === "results" ? "Итоги матча" : screen === "overview" ? "Экономика города" : screen.startsWith("sector:") ? data?.sectors.find((item) => item.code === screen.slice(7))?.label : data?.teams.find((item) => item.id === screen.slice(5))?.name}</span><MatchTime state={state} /></header>
    <ProjectorVisualization screen={visibleScreen} data={data ?? emptyData} state={state} />
    {state.status === "PAUSED" && <div className="projector-pause" role="status">Матч на паузе</div>}
  </div>;
}

export function ProjectorDisplay() {
  const [token, setToken] = useState("");
  const [code, setCode] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [state, setState] = useState<ProjectorState | null>(null);
  const [data, setData] = useState<ProjectorData | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { setToken(new URLSearchParams(window.location.search).get("key") ?? ""); }, []);
  const refreshState = useCallback(async () => {
    if (!token) return;
    try { const next = await api<ProjectorState>("/projector/state", { token }); setState({ ...next, receivedAt: Date.now() }); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Нет связи с проектором"); }
  }, [token]);
  const refreshData = useCallback(async () => {
    if (!token) return;
    try {
      const next = await api<ProjectorData>("/projector/data", { token });
      setData((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось загрузить данные"); }
  }, [token]);
  useEffect(() => {
    void refreshState(); void refreshData();
    const stateTimer = window.setInterval(() => void refreshState(), 1000);
    const dataTimer = window.setInterval(() => void refreshData(), 10000);
    return () => { window.clearInterval(stateTimer); window.clearInterval(dataTimer); };
  }, [refreshState, refreshData]);
  useEffect(() => { if (state?.status && state.status !== "WAITING") void refreshData(); }, [state?.status, refreshData]);
  async function login(event: FormEvent) {
    event.preventDefault(); setLoggingIn(true); setError("");
    try {
      const access = await api<{ token: string }>("/projector/login", { method: "POST", body: { code } });
      window.history.replaceState(null, "", `/projector?key=${encodeURIComponent(access.token)}`);
      setToken(access.token);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Неверный код проектора"); }
    finally { setLoggingIn(false); }
  }
  if (!token) return <main className="projector-signin"><form onSubmit={(event) => void login(event)}><LobbyBrand /><h1>Проектор</h1><label>Код доступа<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={6} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus /></label>{error && <p role="alert">{error}</p>}<button type="submit" disabled={loggingIn || code.trim().length !== 6}>Открыть экран</button></form></main>;
  if (!state || (state.status !== "WAITING" && !data)) return <div className="projector-loading">{error || "Загрузка проектора..."}</div>;
  return <><ProjectorScene screen={state.screen} state={state} data={data} />{error && <div className="projector-connection">{error}</div>}</>;
}

export function ProjectorControl() {
  const router = useRouter();
  useLobby("ORGANIZER");
  const [state, setState] = useState<ProjectorState | null>(null);
  const [data, setData] = useState<ProjectorData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const token = state?.displayToken;
  useEffect(() => {
    const access = getAccess();
    if (access?.role !== "ORGANIZER") { router.replace("/admin/login"); return; }
    let active = true;
    void api<ProjectorState>("/admin/projector", { token: access.token }).then((next) => { if (active) setState({ ...next, receivedAt: Date.now() }); }).catch((cause) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [router]);
  const refreshState = useCallback(async () => {
    const access = getAccess(); if (!access || !token) return;
    try {
      const nextState = await api<ProjectorState>("/admin/projector/state", { token: access.token });
      setState((current) => current ? { ...nextState, displayToken: current.displayToken, receivedAt: Date.now() } : current);
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Ошибка обновления"); }
  }, [token]);
  const refreshData = useCallback(async () => {
    if (!token) return;
    try {
      const nextData = await api<ProjectorData>("/projector/data", { token });
      setData((current) => JSON.stringify(current) === JSON.stringify(nextData) ? current : nextData);
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Ошибка обновления"); }
  }, [token]);
  useEffect(() => {
    void refreshState(); void refreshData();
    const stateTimer = window.setInterval(() => void refreshState(), 1000);
    const dataTimer = window.setInterval(() => void refreshData(), 10000);
    return () => { window.clearInterval(stateTimer); window.clearInterval(dataTimer); };
  }, [refreshState, refreshData]);
  useEffect(() => { if (state?.status && state.status !== "WAITING") void refreshData(); }, [state?.status, refreshData]);
  async function change(input: { screen?: string; automatic?: boolean }) {
    const access = getAccess(); if (!access) return;
    setBusy(true); setError("");
    try {
      const next = await api<ProjectorState>("/admin/projector", { method: "PATCH", token: access.token, body: input });
      setState((current) => ({ ...next, displayToken: current?.displayToken, receivedAt: Date.now() }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось сменить экран"); }
    finally { setBusy(false); }
  }
  const url = useMemo(() => token && typeof window !== "undefined" ? `${window.location.origin}/projector?key=${encodeURIComponent(token)}` : "", [token]);
  const selected = state?.screens.find((item) => item.key === state.screen)?.label ?? "Ожидание матча";
  return <main className="projector-control">
    <div className="projector-control-shell"><header className="projector-control-top"><LobbyBrand /><span>Панель организатора</span></header>
      <div className="projector-control-body"><div className="projector-control-heading"><button type="button" onClick={() => router.push("/admin/lobby")} title="К управлению сессией" aria-label="К управлению сессией"><ArrowLeft size={20} /></button><div><h1>Проектор</h1><p>Публичный экран игры</p></div></div>
        {error && <p className="projector-control-error" role="alert">{error}</p>}
        {!state && !error && <p>Подключение...</p>}
        {state && <><div className="projector-control-actions"><div><span className="projector-control-kicker">Сейчас на экране</span><strong>{selected}</strong></div><label className="projector-auto"><span>Автоматическое переключение<small>{state.status === "WAITING" ? "Доступно после старта" : "Каждые 15 секунд"}</small></span><input type="checkbox" checked={state.automatic} disabled={busy || state.status === "WAITING"} onChange={(event) => void change({ automatic: event.target.checked })} /><i /></label></div>
          <div className="projector-control-grid"><section className="projector-control-list">{state.status === "WAITING" ? <><h2>Подготовка</h2><button className="active" type="button" disabled><UsersRound size={20} />Код и команды</button><p className="projector-control-wait-note">После запуска матча появятся графики экономики и экран каждой команды.</p></> : <><h2>Город</h2><button className={state.screen === "overview" ? "active" : ""} type="button" disabled={busy} onClick={() => void change({ screen: "overview", automatic: false })}><MonitorPlay size={20} />Предприятия по отраслям</button>
            <h2>Доход по отраслям</h2>{state.screens.filter((item) => item.key.startsWith("sector:")).map((item) => <button className={state.screen === item.key ? "active" : ""} type="button" disabled={busy} key={item.key} onClick={() => void change({ screen: item.key, automatic: false })}><span className="projector-control-dot" style={{ background: sectorStyle[item.key.slice(7)]?.color }} />{item.label}</button>)}
            <h2>Команды</h2>{state.screens.filter((item) => item.key.startsWith("team:")).map((item) => <button className={state.screen === item.key ? "active" : ""} type="button" disabled={busy} key={item.key} onClick={() => void change({ screen: item.key, automatic: false })}><UsersRound size={19} />{item.label}</button>)}
            {state.status === "FINISHED" && <><h2>Финал</h2><button className={state.screen === "results" ? "active" : ""} type="button" disabled={busy} onClick={() => void change({ screen: "results", automatic: false })}><MonitorPlay size={19} />Итоги матча</button></>}</>}</section>
            <section className="projector-control-preview"><div className="projector-preview-label"><span>Предпросмотр</span><span>{state.status === "PAUSED" ? "Матч на паузе" : state.status === "ACTIVE" ? `Цикл ${state.currentQuarter}` : "Ожидание матча"}</span></div><div className="projector-preview-box">{data || state.status === "WAITING" ? <ProjectorScene screen={state.screen} state={state} data={data} preview /> : <span>Загрузка данных...</span>}</div><div className="projector-link-actions"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={18} />Открыть проектор</a><button type="button" title="Скопировать ссылку" aria-label="Скопировать ссылку" onClick={async () => { await navigator.clipboard.writeText(url); setCopied(true); window.setTimeout(() => setCopied(false), 1400); }}>{copied ? <Check size={19} /> : <Copy size={19} />}</button><button type="button" title="Обновить данные" aria-label="Обновить данные" onClick={() => { void refreshState(); void refreshData(); }}><RefreshCw size={19} /></button></div></section></div>
        </>}
      </div>
    </div>
  </main>;
}
