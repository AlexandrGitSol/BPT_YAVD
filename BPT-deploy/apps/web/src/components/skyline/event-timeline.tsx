"use client";

import { useEffect, useState, type DragEvent } from "react";
import { CalendarDays, ChevronDown, EyeOff, Gift, Gavel, GripVertical, Link2Off, RotateCcw, Timer, TrendingUp, UsersRound, X, type LucideIcon } from "lucide-react";
import type { LobbySnapshot } from "../../lib/lobby-client";

type Change = (path: string, method?: string, body?: unknown) => Promise<void>;
type DragItem = { kind: "event"; code: string } | { kind: "negotiation"; after?: number };
const catalog: { code: string; title: string; description: string; icon: LucideIcon; tone: string }[] = [
  { code: "CITY_GRANT", title: "Городской грант", description: "В начале цикла каждой команде один раз начисляется 1 500 ₽.", icon: Gift, tone: "green" },
  { code: "DEVELOPMENT_PROGRAM", title: "Программа развития", description: "Каждая команда получает по 500 ₽ в конце этого и следующего циклов.", icon: TrendingUp, tone: "green" },
  { code: "CITY_PROJECT", title: "Общий городской проект", description: "Команды вносят деньги до конца цикла. Если цель собрана, каждый участник получает разрешение на один объект сверх лимита. Иначе взносы возвращаются.", icon: UsersRound, tone: "blue" },
  { code: "PERMIT_AUCTION", title: "Аукцион разрешения", description: "Команды делают закрытые ставки. Победитель получает разрешение на один объект сверх лимита, остальные получают деньги обратно. При ничьей будет минутный раунд.", icon: Gavel, tone: "amber" },
  { code: "INFORMATION_OUTAGE", title: "Информационный сбой", description: "На один цикл у всех команд скрывается прогноз дохода. Баланс и операции остаются видны.", icon: EyeOff, tone: "violet" },
  { code: "CONTRACT_RESET", title: "Печать не найдена", description: "У всех команд аннулируются поставки и связи без штрафа. На три минуты открываются переговоры для новых договоров.", icon: Link2Off, tone: "red" },
];

export function EventTimeline({ snapshot, clock, busy, change, embedded = false }: { snapshot: LobbySnapshot; clock: { kind: string; quarter: number; text: string } | null; busy: boolean; change: Change; embedded?: boolean }) {
  const [selected, setSelected] = useState<DragItem | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [projectTarget, setProjectTarget] = useState(12000);
  const locked = busy || snapshot.status !== "WAITING";
  const negotiations = snapshot.negotiationAfterCycles;
  const events = snapshot.scheduledEvents ?? [];
  const validProjectTarget = Number.isInteger(projectTarget) && projectTarget >= 1000 && projectTarget <= 100000 && projectTarget % 500 === 0;
  useEffect(() => {
    const target = events.find((event) => event.code === "CITY_PROJECT")?.targetAmount;
    if (target) setProjectTarget(target);
  }, [snapshot.scheduledEvents]);
  const roundWord = new Intl.PluralRules("ru-RU").select(negotiations.length) === "one" ? "раунд" : new Intl.PluralRules("ru-RU").select(negotiations.length) === "few" ? "раунда" : "раундов";
  const save = (nextNegotiations: number[], nextEvents: typeof events) => change("/admin/timeline", "PATCH", { negotiationAfterCycles: nextNegotiations, scheduledEvents: nextEvents });
  const move = (item: DragItem, target: "cycle" | "after", cycle: number) => {
    if (locked || (item.kind === "event" && target !== "cycle") || (item.kind === "negotiation" && target !== "after")) return;
    if (item.kind === "event") {
      if (["DEVELOPMENT_PROGRAM", "CITY_PROJECT", "PERMIT_AUCTION", "CONTRACT_RESET"].includes(item.code) && cycle === snapshot.totalQuarters) return;
      if (item.code === "CITY_PROJECT" && !validProjectTarget) return;
      const next = events.filter((event) => event.code !== item.code && event.cycle !== cycle);
      next.push({ cycle, code: item.code, ...(item.code === "CITY_PROJECT" ? { targetAmount: projectTarget } : {}) });
      void save(negotiations, next.sort((a, b) => a.cycle - b.cycle));
    } else if (item.after === undefined) {
      if (negotiations.includes(cycle)) return;
      void save([...negotiations, cycle].sort((a, b) => a - b), events);
    } else {
      if (item.after === cycle) return;
      const next = negotiations.map((after) => after === item.after ? cycle : after === cycle ? item.after! : after);
      void save(next.sort((a, b) => a - b), events);
    }
    setSelected(null);
    setExpanded(null);
    setOver(null);
  };
  const onDragStart = (event: DragEvent<HTMLElement>, item: DragItem) => {
    if (locked) { event.preventDefault(); return; }
    event.dataTransfer.setData("application/x-skyline-timeline", JSON.stringify(item));
    event.dataTransfer.effectAllowed = "move";
    setSelected(item);
  };
  const onDrop = (event: DragEvent<HTMLElement>, target: "cycle" | "after", cycle: number) => {
    event.preventDefault();
    const raw = event.dataTransfer.getData("application/x-skyline-timeline");
    try {
      const item = JSON.parse(raw) as DragItem;
      if (item.kind === "event" && catalog.some((entry) => entry.code === item.code) || item.kind === "negotiation" && (item.after === undefined || typeof item.after === "number" && negotiations.includes(item.after))) move(item, target, cycle);
    } catch { /* A drag from another page has no timeline item. */ }
    setOver(null);
  };
  const targetProps = (target: "cycle" | "after", cycle: number) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => { if (!locked) { event.preventDefault(); setOver(`${target}:${cycle}`); } },
    onDragLeave: () => setOver(null),
    onDrop: (event: DragEvent<HTMLElement>) => onDrop(event, target, cycle),
    onClick: () => { if (selected) move(selected, target, cycle); },
  });
  return <>
    <div className={embedded ? "organizer-scenario-subhead" : "organizer-heading"}><span className="organizer-heading-icon"><CalendarDays size={24} /></span><div>{embedded ? <h2>События и переговоры</h2> : <h1>События и переговоры</h1>}<p>Перетащите карточку на цикл или выберите её и нажмите на место в плане</p></div><span className="organizer-count">{events.length} событий · {negotiations.length} {roundWord}</span></div>
    <div className="organizer-timeline-layout">
      <section className="organizer-card organizer-timeline-panel"><div className="organizer-timeline-head"><div><h2><CalendarDays size={20} /> План циклов</h2><p>Переговоры идут после выбранного цикла и длятся 3 минуты</p></div><button type="button" disabled={locked || !events.length} onClick={() => void save(negotiations, [])}><RotateCcw size={16} /> Очистить события</button></div>
        <div className="organizer-timeline-scroll"><div className="organizer-timeline-grid" style={{ gridTemplateColumns: `repeat(${snapshot.totalQuarters}, minmax(96px, 1fr))` }}>
          {Array.from({ length: snapshot.totalQuarters }, (_, index) => index + 1).map((cycle) => {
            const planned = events.find((event) => event.cycle === cycle);
            const entry = catalog.find((event) => event.code === planned?.code);
            const Icon = entry?.icon;
            const after = negotiations.includes(cycle);
            const round = [...negotiations].sort((a, b) => a - b).indexOf(cycle) + 1;
            const active = snapshot.status === "ACTIVE" && clock?.quarter === cycle;
            return <div className={`organizer-timeline-cycle${active ? " current" : ""}`} key={cycle}>
              <div className="organizer-timeline-cycle-head"><strong>Цикл {cycle}</strong><small>{snapshot.quarterDurationSec / 60} мин</small></div>
              <div className={`organizer-timeline-slot${over === `cycle:${cycle}` ? " over" : ""}${entry ? ` ${entry.tone}` : ""}${selected?.kind === "event" && selected.code === entry?.code ? " selected" : ""}`} {...targetProps("cycle", cycle)} draggable={!!entry && !locked} onDragStart={(event) => { if (entry) onDragStart(event, { kind: "event", code: entry.code }); }} onClick={() => { if (selected) move(selected, "cycle", cycle); else if (entry && !locked) setSelected({ kind: "event", code: entry.code }); }} role="button" tabIndex={locked ? -1 : 0} aria-label={`Событие в цикле ${cycle}`} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (selected) move(selected, "cycle", cycle); else if (entry && !locked) setSelected({ kind: "event", code: entry.code }); } }}>
                {entry && Icon ? <><span className="organizer-timeline-event-icon"><Icon size={23} /></span><strong>{entry.title}</strong><button type="button" className="organizer-timeline-remove" disabled={locked} onClick={(event) => { event.stopPropagation(); void save(negotiations, events.filter((item) => item.cycle !== cycle)); }} aria-label={`Убрать событие из цикла ${cycle}`}><X size={14} /></button><span className="organizer-timeline-drag" draggable={!locked} onDragStart={(event) => onDragStart(event, { kind: "event", code: entry.code })} title="Перетащить событие"><GripVertical size={16} /></span></> : <><CalendarDays size={18} /><span>Нет события</span></>}
              </div>
              {cycle < snapshot.totalQuarters && <div className={`organizer-timeline-after${over === `after:${cycle}` ? " over" : ""}${after ? " filled" : ""}${selected?.kind === "negotiation" && selected.after === cycle ? " selected" : ""}`} {...targetProps("after", cycle)} draggable={after && !locked} onDragStart={(event) => { if (after) onDragStart(event, { kind: "negotiation", after: cycle }); }} role="button" tabIndex={locked ? -1 : 0} aria-label={`Переговоры после цикла ${cycle}`} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (selected) move(selected, "after", cycle); else if (after && !locked) setSelected({ kind: "negotiation", after: cycle }); } }}>
                {after ? <><span title={`Раунд ${round} · 3 минуты`} draggable={!locked} onDragStart={(event) => onDragStart(event, { kind: "negotiation", after: cycle })} onClick={(event) => { event.stopPropagation(); setSelected({ kind: "negotiation", after: cycle }); }}><Timer size={16} /><b>Переговоры</b><small>3 минуты</small></span><button type="button" className="organizer-timeline-remove negotiation" disabled={locked} onClick={(event) => { event.stopPropagation(); setSelected(null); void save(negotiations.filter((afterCycle) => afterCycle !== cycle), events); }} aria-label={`Удалить переговоры после цикла ${cycle}`}><X size={14} /></button></> : <small>После цикла</small>}
              </div>}
            </div>;
          })}
        </div></div>
        <p className="organizer-timeline-hint">{selected ? selected.kind === "negotiation" && selected.after === undefined ? "Выбран новый раунд: нажмите на свободное место после цикла." : `Выбрано: ${selected.kind === "event" ? catalog.find((event) => event.code === selected.code)?.title : "раунд переговоров"}. Нажмите на новое место.` : locked ? "После старта расписание фиксируется." : "Карточки можно перетаскивать. Переговоры размещаются между циклами."}</p>
      </section>
      <aside className="organizer-card organizer-event-library">
        <div className="organizer-timeline-head"><div><h2><CalendarDays size={20} /> Библиотека событий</h2><p>Перетащите карточку на план</p></div></div>
        <div className="organizer-event-library-list">
          <div className="organizer-library-entry negotiation">
            <button type="button" className="organizer-library-item" draggable={!locked && negotiations.length < snapshot.totalQuarters - 1} onDragStart={(event) => onDragStart(event, { kind: "negotiation" })} onClick={() => setExpanded((current) => current === "negotiation" ? null : "negotiation")} aria-expanded={expanded === "negotiation"} aria-controls="organizer-library-negotiation">
              <span className="organizer-library-icon"><Timer size={21} /></span>
              <span className="organizer-library-copy"><strong>Раунд переговоров</strong></span>
              <ChevronDown size={18} className="organizer-library-chevron" />
              <GripVertical size={16} />
            </button>
            {expanded === "negotiation" && <div className="organizer-library-details" id="organizer-library-negotiation"><p>После выбранного цикла команды 3 минуты могут заключать межкомандные договоры.</p>{!locked && negotiations.length < snapshot.totalQuarters - 1 && <button type="button" onClick={() => setSelected({ kind: "negotiation" })}>Выбрать для плана</button>}</div>}
          </div>
          {catalog.map((entry) => {
            const Icon = entry.icon;
            const planned = events.find((event) => event.code === entry.code);
            return <div className={`organizer-library-entry ${entry.tone}${planned ? " planned" : ""}`} key={entry.code}>
              <button type="button" className="organizer-library-item" draggable={!locked} onDragStart={(event) => onDragStart(event, { kind: "event", code: entry.code })} onClick={() => setExpanded((current) => current === entry.code ? null : entry.code)} aria-expanded={expanded === entry.code} aria-controls={`organizer-library-${entry.code}`}>
                <span className="organizer-library-icon"><Icon size={21} /></span>
                <span className="organizer-library-copy"><span className="organizer-library-title"><strong>{entry.title}</strong>{planned && <em>Цикл {planned.cycle}</em>}</span></span>
                <ChevronDown size={18} className="organizer-library-chevron" />
                <GripVertical size={16} />
              </button>
              {expanded === entry.code && <div className="organizer-library-details" id={`organizer-library-${entry.code}`}>
                <p>{entry.description}</p>
                {entry.code === "CITY_PROJECT" && <div className="organizer-event-target">
                  <label htmlFor="city-project-target">Цель сбора, ₽</label>
                  <div className="organizer-event-target-controls">
                    <input id="city-project-target" type="number" min="1000" max="100000" step="500" disabled={locked} aria-invalid={!validProjectTarget} aria-describedby="city-project-target-hint" value={projectTarget} onChange={(event) => setProjectTarget(Number(event.target.value))} />
                    {planned && <button type="button" disabled={locked || !validProjectTarget || planned.targetAmount === projectTarget} onClick={() => void save(negotiations, events.map((event) => event.code === "CITY_PROJECT" ? { ...event, targetAmount: projectTarget } : event))}>Сохранить</button>}
                  </div>
                  <small id="city-project-target-hint">От 1 000 до 100 000 ₽, шаг 500 ₽</small>
                </div>}
                {!locked && <button type="button" disabled={entry.code === "CITY_PROJECT" && !validProjectTarget} onClick={() => setSelected({ kind: "event", code: entry.code })}>Выбрать для плана</button>}
              </div>}
            </div>;
          })}
        </div>
      </aside>
    </div>
  </>;
}
