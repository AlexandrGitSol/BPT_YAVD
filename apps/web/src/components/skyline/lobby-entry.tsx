"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, CircleHelp, X } from "lucide-react";
import { LobbyBrand } from "./lobby-brand";
import { LobbyCityMap } from "./lobby-city-map";
import { api, clearAccess, getAccess, getDeviceId, saveAccess, type LobbySnapshot } from "../../lib/lobby-client";
import "./lobby-entry.css";

export function LobbyEntry() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const autoJoinStarted = useRef(false);
  const [code, setCode] = useState("");
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const join = useCallback(async (joinCode: string, fromQr = false) => {
    setBusy(true); setError("");
    try {
      const result = await api<{ token: string; sessionId: string }>("/lobby/join", { method: "POST", body: { code: joinCode, deviceId: getDeviceId() } });
      saveAccess({ token: result.token, sessionId: result.sessionId, role: "PLAYER" });
      if (fromQr) router.replace("/lobby/choice"); else router.push("/lobby/choice");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось войти"); }
    finally { setBusy(false); }
  }, [router]);

  useEffect(() => {
    if (autoJoinStarted.current) return;
    autoJoinStarted.current = true;
    const params = new URLSearchParams(window.location.search);
    const qrCode = params.get("join");
    const qrSession = params.get("session");
    const access = getAccess();
    const continueWithAccess = (state: LobbySnapshot) => {
      if (state.status === "FINISHED") { clearAccess(); return; }
      if (state.disqualified) return;
      router.replace(state.teamId ? state.status === "ACTIVE" || state.status === "PAUSED" ? "/lobby/game" : "/lobby/waiting" : "/lobby/choice");
    };
    if (qrCode && /^\d{5}$/.test(qrCode)) {
      setCode(qrCode);
      if (access?.role === "PLAYER" && access.sessionId === qrSession) {
        void api<LobbySnapshot>("/auth/me", { token: access.token }).then(continueWithAccess).catch(() => void join(qrCode, true));
      } else void join(qrCode, true);
      return;
    }
    if (access?.role === "PLAYER") void api<LobbySnapshot>("/auth/me", { token: access.token }).then(continueWithAccess).catch(() => {});
  }, [join, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (code.length !== 5) {
      setError("Введите пять цифр кода");
      inputRef.current?.focus();
      return;
    }
    await join(code);
  }

  return (
    <main className="entry-gate">
      <div className="entry-gate-surface">
        <header className="entry-gate-header">
          <LobbyBrand />
          <button className="entry-help" type="button" aria-label="Помощь" title="Помощь" onClick={() => setHelpOpen(true)}>
            <CircleHelp />
          </button>
        </header>

        <LobbyCityMap />

        <section className="entry-gate-bottom">
          <h1>Построй свою<br />историю<span>.</span></h1>
          <form onSubmit={submit}>
            <label className="entry-code-label" htmlFor="lobby-session-code">Код сессии</label>
            <div className={`entry-code-cells ${error ? "entry-code-error" : ""}`} onClick={() => inputRef.current?.focus()}>
              {Array.from({ length: 5 }, (_, index) => (
                <span className={`entry-code-cell ${index === code.length && (focused || code.length === 0) ? "entry-code-active" : ""}`} key={index} aria-hidden="true">
                  {code[index] ?? (index === code.length ? <i className="entry-code-caret" /> : "–")}
                </span>
              ))}
              <input
                ref={inputRef}
                id="lobby-session-code"
                aria-label="Пятизначный код игровой сессии"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={5}
                pattern="[0-9]*"
                value={code}
                onChange={(event) => { setCode(event.target.value.replace(/\D/g, "").slice(0, 5)); setError(""); }}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
              />
            </div>
            <span className="entry-code-message" role="alert">{error}</span>
            <button className="entry-submit" type="submit" disabled={busy}>Войти в лобби <ArrowRight aria-hidden="true" /></button>
          </form>
          <Link className="block py-2 text-center underline" href="/login">Войти по логину и паролю</Link>
        </section>

        {helpOpen && (
          <div className="entry-help-backdrop" role="presentation" onClick={() => setHelpOpen(false)}>
            <div className="entry-help-dialog" role="dialog" aria-modal="true" aria-labelledby="entry-help-title" onClick={(event) => event.stopPropagation()}>
              <button type="button" aria-label="Закрыть" onClick={() => setHelpOpen(false)}><X /></button>
              <h2 id="entry-help-title">Как войти в игру</h2>
              <p>Введите пятизначный код игровой сессии, который выдал организатор.</p>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
