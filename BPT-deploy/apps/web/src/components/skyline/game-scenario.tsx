"use client";

import { CalendarDays, Clock3, LockKeyhole, Settings2, ShieldCheck, Timer, Wallet, Building2 } from "lucide-react";
import type { LobbySnapshot, useMatchClock } from "../../lib/lobby-client";
import { EventTimeline } from "./event-timeline";

type Change = (path: string, method?: string, body?: unknown) => Promise<void>;

export function GameScenario({ snapshot, clock, busy, change }: { snapshot: LobbySnapshot; clock: ReturnType<typeof useMatchClock>; busy: boolean; change: Change }) {
  const minutes = snapshot.quarterDurationSec / 60;
  const negotiations = snapshot.negotiationAfterCycles.length;
  const totalMinutes = snapshot.totalQuarters * minutes + negotiations * 3;
  const roundCategory = new Intl.PluralRules("ru-RU").select(negotiations);
  const roundWord = roundCategory === "one" ? "раунд" : roundCategory === "few" ? "раунда" : "раундов";
  const locked = busy || snapshot.status !== "WAITING";

  return <>
    <div className="organizer-heading">
      <span className="organizer-heading-icon"><Settings2 size={24} /></span>
      <div><h1>Сценарий игры</h1><p>Время матча, события и переговоры в одном плане</p></div>
    </div>

    <section className="organizer-card">
      <div className="organizer-card-title"><Clock3 size={21} /><h2>Время матча</h2></div>
      <p className="organizer-card-intro">Параметры можно менять до запуска. После старта время синхронизируется для всех участников.</p>
      <div className="organizer-settings-grid">
        <div className="organizer-field">
          <label htmlFor="admin-cycles">Количество циклов</label>
          <select id="admin-cycles" value={snapshot.totalQuarters} disabled={locked} onChange={(event) => void change("/admin/settings", "PATCH", { totalQuarters: Number(event.target.value), quarterDurationMin: minutes })}>
            {Array.from({ length: 24 }, (_, index) => index + 7).map((value) => <option value={value} key={value}>{value} циклов</option>)}
          </select>
        </div>
        <div className="organizer-field">
          <label htmlFor="admin-duration">Длительность цикла</label>
          <select id="admin-duration" value={minutes} disabled={locked} onChange={(event) => void change("/admin/settings", "PATCH", { totalQuarters: snapshot.totalQuarters, quarterDurationMin: Number(event.target.value) })}>
            {Array.from({ length: 6 }, (_, index) => index + 5).map((value) => <option value={value} key={value}>{value} минут</option>)}
          </select>
        </div>
      </div>
      <div className="organizer-time-summary">
        <span className="organizer-time-summary-icon"><Timer size={23} /></span>
        <div className="organizer-time-summary-total"><span>Общее время матча</span><strong>{totalMinutes} минут</strong></div>
        <div className="organizer-time-summary-parts">
          <span><Clock3 size={17} />{snapshot.totalQuarters} циклов × {minutes} мин</span>
          <span><CalendarDays size={17} />{negotiations ? `${negotiations} ${roundWord} × 3 мин` : "Без переговоров"}</span>
        </div>
      </div>
    </section>

    <EventTimeline snapshot={snapshot} clock={clock} busy={busy} change={change} embedded />

    <section className="organizer-card">
      <div className="organizer-card-title"><ShieldCheck size={21} /><h2>Правила этого сценария</h2></div>
      <div className="organizer-rule-grid">
        <div><Building2 size={20} /><span>15 типов зданий, по 3 лота каждого типа</span></div>
        <div><Wallet size={20} /><span>Доход в рублях со следующего цикла</span></div>
        <div><LockKeyhole size={20} /><span>Во время переговоров игровые операции приостановлены, доход не начисляется</span></div>
      </div>
    </section>
  </>;
}
