"use client";

import { ArrowRight, ChevronRight } from "lucide-react";
import type { LobbySnapshot } from "../../lib/lobby-client";
import { eventPresentation, eventStatus, eventSummary, money } from "../../lib/game-event-presentation";
import { BptEventContribution } from "./bpt-event-contribution";
import "./bpt-news.css";

export function BptNews({ snapshot, phase, refresh, onEvents, onSupply }: { snapshot: LobbySnapshot; phase?: string; refresh: () => Promise<unknown>; onEvents: () => void; onSupply: () => void }) {
  const events = [...(snapshot.gameEvents ?? [])].reverse();
  return <section className="bpt-news bpt-player-section" aria-label="Новости города">
    <div className="bpt-player-section-heading"><h2>Новости города</h2><button type="button" onClick={onEvents}>Все <ChevronRight size={17} /></button></div>
    {!events.length && <p className="bpt-player-empty">Событий пока нет.</p>}
    <div className="bpt-news-list">{events.map((event, index) => {
      const presentation = eventPresentation[event.code];
      const active = snapshot.status === "ACTIVE" && phase === "CYCLE" && snapshot.currentQuarter === event.cycle;
      const tieOpen = event.status === "TIE" && event.finalist && !!event.tieEndsAt && Date.now() < new Date(event.tieEndsAt).getTime();
      const canContribute = event.code === "CITY_PROJECT" && active && event.status === "OPEN" || event.code === "PERMIT_AUCTION" && (active && event.status === "OPEN" || tieOpen);
      return <article className={`bpt-news-item${index === 0 ? " is-latest" : ""}`} key={event.id} style={{ "--news-accent": presentation?.accent ?? "#40a89c", animationDelay: `${Math.min(index, 5) * 60}ms` } as React.CSSProperties}>
        <img src={presentation?.image} alt="" />
        <div className="bpt-news-body"><div className="bpt-news-meta"><span>Цикл {event.cycle}</span><span>{eventStatus(event)}</span></div><h3>{presentation?.title ?? event.code}</h3><p>{eventSummary(event, snapshot.teamId)}</p>
          {event.code === "CITY_PROJECT" && <div className="bpt-news-progress" role="progressbar" aria-label="Сбор на общий проект" aria-valuenow={event.totalAmount} aria-valuemin={0} aria-valuemax={event.targetAmount ?? 0}><span style={{ width: `${Math.min(100, event.totalAmount / Math.max(1, event.targetAmount ?? 1) * 100)}%` }} /></div>}
          {event.ownAmount > 0 && <small className="bpt-news-own">{event.code === "CITY_PROJECT" ? "Ваш взнос" : "Ваша ставка"}: {money(event.ownAmount)} ₽</small>}
          {event.code === "CONTRACT_RESET" && snapshot.status === "ACTIVE" && <button type="button" className="bpt-news-link" onClick={onSupply}>Восстановить связи <ArrowRight size={16} /></button>}
        </div>
        {canContribute && <div className="bpt-news-action"><BptEventContribution event={event} refresh={refresh} /></div>}
      </article>;
    })}</div>
  </section>;
}
