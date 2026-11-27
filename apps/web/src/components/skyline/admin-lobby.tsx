"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, LogIn, Shield } from "lucide-react";
import { LobbyBrand } from "./lobby-brand";
import { MatchResults } from "./match-results";
import { BptPlayerHome } from "./bpt-player-home";
import { api, clearAccess, getAccess, getTabAccess, saveAccess, useLobby, useMatchClock, type LobbySnapshot } from "../../lib/lobby-client";

const labels: Record<string, string> = {
  BANK: "Банк", CONSTRUCTION: "Строительство", ATM: "Банкомат", PATENT_OFFICE: "Наука",
  MEDICINE: "Медицина", ENTERPRISES: "Предприятия", MAYOR: "Мэр города",
};
type LoginResponse = { token: string; sessionId: string; role: "ORGANIZER" | "STAFF"; stationType?: string; snapshot: LobbySnapshot };

function Header({ caption }: { caption: string }) {
  return <header className="flex items-center justify-between border-b border-[#edf7f5] bg-white px-4 py-3"><LobbyBrand /><span className="text-xs font-semibold text-[#61759b]">{caption}</span></header>;
}

function ErrorText({ value }: { value: string }) { return value ? <p className="text-sm text-rose-600" role="alert">{value}</p> : null; }

export function AdminLogin() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const access = getTabAccess();
    if (!access || access.role === "PLAYER") return;
    void api<LobbySnapshot>("/auth/me", { token: access.token }).then((state) => {
      if (state.status === "FINISHED") { clearAccess(); return; }
      router.replace(state.role === "ORGANIZER" ? "/admin/lobby" : `/admin/station/${state.stationType?.toLowerCase()}`);
    }).catch(() => clearAccess());
  }, [router]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setBusy(true);
    try {
      const result = await api<LoginResponse>("/admin/login", { method: "POST", body: { code } });
      saveAccess({ token: result.token, sessionId: result.sessionId, role: result.role });
      router.replace(result.role === "ORGANIZER" ? "/admin/lobby" : `/admin/station/${result.stationType?.toLowerCase()}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось войти"); }
    finally { setBusy(false); }
  }
  return <main className="min-h-svh bg-[#f1f1f1] text-[#071632]"><div className="mx-auto min-h-svh max-w-[430px] bg-white shadow-sm"><Header caption="Администратор" />
    <form className="space-y-5 px-6 pt-12" onSubmit={submit}>
      <div><Shield className="mb-3 size-9 text-[#40a89c]" /><h1 className="text-[26px] font-extrabold">Вход администратора</h1><p className="mt-1 text-sm text-[#61759b]">Введите create, код структуры или многоразовый код организатора</p></div>
      <label className="block text-sm font-semibold text-[#61759b]">Команда или код<input className="mt-2 h-12 w-full rounded-[7px] border border-[#d0e7e3] px-4 text-lg font-bold outline-none focus:border-[#40a89c]" value={code} onChange={(event) => { setCode(event.target.value); setError(""); }} autoCapitalize="none" autoComplete="off" spellCheck={false} /></label>
      <ErrorText value={error} />
      <button className="flex h-13 w-full items-center justify-center gap-2 rounded-[7px] bg-[#40a89c] font-bold text-white disabled:opacity-50" disabled={busy || !code} type="submit">Войти <LogIn size={19} /></button>
    </form></div></main>;
}

export function StationScreen({ type }: { type: string }) {
  const router = useRouter();
  const { snapshot, error, clockOffset } = useLobby("STAFF");
  const clock = useMatchClock(snapshot, clockOffset);
  useEffect(() => {
    if (!getAccess()) router.replace("/admin/login");
    else if (snapshot?.stationType && snapshot.stationType.toLowerCase() !== type) router.replace(`/admin/station/${snapshot.stationType.toLowerCase()}`);
  }, [snapshot, type, router, error]);
  if (snapshot?.status === "FINISHED") return <MatchResults snapshot={snapshot} />;
  return <main className="min-h-svh bg-[#f1f1f1] text-[#071632]"><div className="mx-auto min-h-svh max-w-[430px] bg-white"><Header caption="Администратор структуры" /><div className="space-y-5 px-5 py-8"><h1 className="text-2xl font-extrabold">{labels[snapshot?.stationType ?? type.toUpperCase()] ?? "Структура"}</h1><ErrorText value={error} /><p className="text-[#61759b]">{snapshot?.status === "ACTIVE" ? `Квартал ${clock?.quarter ?? snapshot.currentQuarter} · ${clock?.text ?? "00:00"}` : "Ожидание старта матча"}</p>{snapshot?.status === "ACTIVE" && (type === "atm" || type === "bank") && <button type="button" className="flex items-center gap-2 font-bold text-[#40a89c]" onClick={() => router.push("/atm")}>Открыть банкомат <ArrowRight size={18} /></button>}{snapshot?.status === "ACTIVE" && type === "bank" && <button type="button" className="flex items-center gap-2 font-bold text-[#40a89c]" onClick={() => router.push("/bank")}>Открыть банк <ArrowRight size={18} /></button>}{snapshot?.status === "ACTIVE" && type === "construction" && <button type="button" className="flex items-center gap-2 font-bold text-[#40a89c]" onClick={() => router.push("/construction")}>Открыть строительство <ArrowRight size={18} /></button>}{snapshot?.status === "ACTIVE" && type === "patent_office" && <button type="button" className="flex items-center gap-2 font-bold text-[#40a89c]" onClick={() => router.push("/patents")}>Открыть Науку <ArrowRight size={18} /></button>}{snapshot?.status === "ACTIVE" && type === "medicine" && <button type="button" className="flex items-center gap-2 font-bold text-[#40a89c]" onClick={() => router.push("/medicine")}>Открыть Медицину <ArrowRight size={18} /></button>}{snapshot?.status === "ACTIVE" && type === "mayor" && <button type="button" className="flex items-center gap-2 font-bold text-[#40a89c]" onClick={() => router.push("/mayor")}>Открыть панель мэра <ArrowRight size={18} /></button>}</div></div></main>;
}

export function PlayerGame() {
  return <BptPlayerHome />;
}
