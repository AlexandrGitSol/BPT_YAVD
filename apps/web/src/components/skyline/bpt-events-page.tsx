"use client";

import { ArrowRight, Ticket } from "lucide-react";
import type { LobbySnapshot } from "../../lib/lobby-client";
import { eventPresentation, eventStatus, money } from "../../lib/game-event-presentation";
import { BptEventContribution } from "./bpt-event-contribution";
import "./bpt-events-page.css";

export function BptEventsPage({ snapshot, phase, refresh, onSupply }: { snapshot: LobbySnapshot; phase?: string; refresh: () => Promise<unknown>; onSupply: () => void }) {
  const events = [...(snapshot.gameEvents ?? [])].reverse();
  const active = snapshot.status === "ACTIVE";
  return <div className="bpt-events-page bpt-player-content">
    <div className="bpt-player-section-heading"><h2>События города</h2><span>{events.length}</span></div>
    {!events.length && <p className="bpt-player-empty">Событий пока нет.</p>}
    {events.map((event) => {
      const open = active && event.status === "OPEN" && phase === "CYCLE" && snapshot.currentQuarter === event.cycle;
      const tieOpen = active && event.status === "TIE" && event.finalist && !!event.tieEndsAt && Date.now() < new Date(event.tieEndsAt).getTime();
      const canContribute = event.code === "CITY_PROJECT" && open || event.code === "PERMIT_AUCTION" && (open || tieOpen);
      return <article className="bpt-events-card" key={event.id}>
        <div className="bpt-events-card-head"><img className="bpt-events-art" src={eventPresentation[event.code]?.image} alt="" /><div><small>Цикл {event.cycle}</small><h3>{eventPresentation[event.code]?.title ?? event.code}</h3></div><span className="bpt-events-state">{eventStatus(event)}</span></div>
        {event.code === "CITY_GRANT" && <p>Каждая команда получила <strong>+1 500 ₽</strong>.</p>}
        {event.code === "DEVELOPMENT_PROGRAM" && <p>Каждая команда получает <strong>+500 ₽</strong> при закрытии этого и следующего циклов.</p>}
        {event.code === "INFORMATION_OUTAGE" && <p>Прогноз дохода скрыт на один цикл. Баланс и проведённые операции доступны.</p>}
        {event.code === "CONTRACT_RESET" && <><p>Все прежние связи и договоры аннулированы без штрафа. Восстановительный раунд открыт на три минуты; новые связи действуют со следующего цикла.</p><button type="button" className="bpt-events-link" onClick={onSupply}>Перейти к снабжению <ArrowRight size={17} /></button></>}
        {event.code === "CITY_PROJECT" && <><p>Соберите <strong>{money(event.targetAmount ?? 0)} ₽</strong> вместе до конца цикла. При успехе каждый участник получит универсальное разрешение; при неудаче взносы вернутся.</p><div className="bpt-events-progress"><div style={{ width: `${Math.min(100, event.totalAmount / Math.max(1, event.targetAmount ?? 1) * 100)}%` }} /></div><small>Собрано {money(event.totalAmount)} ₽ · участников {event.participants}</small>{event.ownAmount > 0 && <p className="bpt-events-own">Ваш взнос: {money(event.ownAmount)} ₽</p>}</>}
        {event.code === "PERMIT_AUCTION" && <><p>Закрытые ставки за одно разрешение построить любой объект сверх лимита. Победитель платит свою ставку, остальные получают деньги обратно.</p>{event.ownAmount > 0 && <p className="bpt-events-own">Ваша ставка: {money(event.ownAmount)} ₽</p>}{event.status === "TIE" && <p>Ничья. Финалисты могут повысить ставки в течение минуты; при повторной ничьей деньги вернутся всем.</p>}{event.status === "DONE" && <p>{event.winnerTeamId === snapshot.teamId ? "Вы выиграли разрешение." : "Аукцион завершён."}</p>}</>}
        {canContribute && <BptEventContribution event={event} refresh={refresh} />}
      </article>;
    })}
    {!!snapshot.permitCount && <div className="bpt-events-permits"><Ticket size={21} /><span>Универсальных разрешений: <strong>{snapshot.permitCount}</strong></span></div>}
  </div>;
}
