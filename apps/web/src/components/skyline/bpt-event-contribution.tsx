"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { api, getAccess } from "../../lib/lobby-client";
import type { GameEventView } from "../../lib/game-event-presentation";

export function BptEventContribution({ event, refresh }: { event: GameEventView; refresh: () => Promise<unknown> }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const amount = Number(value);
  const minimum = Math.max(500, event.ownAmount + 500);
  const maximum = event.code === "CITY_PROJECT" ? event.targetAmount ?? 0 : 100000;
  const valid = Number.isInteger(amount) && amount >= minimum && amount <= maximum && amount % 500 === 0;
  async function submit() {
    const token = getAccess()?.token;
    if (!token || !valid || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/events/${event.id}/contribute`, { token, method: "POST", body: { amount } });
      await refresh();
      setValue("");
      setNotice(event.code === "CITY_PROJECT" ? "Взнос принят. Итог после завершения цикла." : "Ставка принята. Она скрыта от других команд.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось отправить сумму"); }
    finally { setBusy(false); }
  }
  return <div className="bpt-events-form">
    <label htmlFor={`event-amount-${event.id}`}>{event.code === "CITY_PROJECT" ? "Ваш общий взнос, ₽" : "Ваша общая ставка, ₽"}</label>
    <div><input id={`event-amount-${event.id}`} type="number" inputMode="numeric" min={minimum} max={maximum} step="500" value={value} onChange={(change) => setValue(change.target.value)} /><button type="button" disabled={!valid || busy} onClick={() => void submit()}><Plus size={17} />{event.ownAmount ? "Увеличить" : "Отправить"}</button></div>
    {notice && <p className="bpt-events-notice" role="status">{notice}</p>}
    {error && <p className="bpt-events-error" role="alert">{error}</p>}
  </div>;
}
