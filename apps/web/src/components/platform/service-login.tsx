"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { api, getAccess, saveAccess, clearAccess } from "../../lib/lobby-client";

type LoginResponse = { token: string; sessionId: string; role: "SERVICE"; serviceRole: string };

export function ServiceLogin() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const access = getAccess();
    if (!access) return;
    void api<{ role: string }>("/auth/me", { token: access.token })
      .then((state) => { if (state.role === "SERVICE") router.replace("/platform"); })
      .catch(() => clearAccess());
  }, [router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const result = await api<LoginResponse>("/service/login", { method: "POST", body: { code } });
      saveAccess({ token: result.token, sessionId: result.sessionId, role: "SERVICE" });
      router.replace("/platform");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось войти");
    } finally { setBusy(false); }
  }

  return (
    <main className="min-h-svh bg-[#f1f1f1] text-[#071632]">
      <div className="mx-auto min-h-svh max-w-[430px] bg-white shadow-sm">
        <header className="flex items-center justify-between border-b border-[#edf7f5] px-4 py-3">
          <span className="text-lg font-extrabold">БПТ</span>
          <span className="text-xs font-semibold text-[#61759b]">Служба</span>
        </header>
        <form className="space-y-5 px-6 pt-12" onSubmit={submit}>
          <div>
            <ShieldCheck className="mb-3 size-9 text-[#40a89c]" />
            <h1 className="text-[26px] font-extrabold">Вход службы</h1>
            <p className="mt-1 text-sm text-[#61759b]">Введите шестизначный код вашей службы</p>
          </div>
          <label className="block text-sm font-semibold text-[#61759b]">Код службы
            <input
              className="mt-2 h-12 w-full rounded-[7px] border border-[#d0e7e3] px-4 text-lg font-bold uppercase tracking-[0.3em] outline-none focus:border-[#40a89c]"
              value={code}
              onChange={(event) => { setCode(event.target.value.toUpperCase()); setError(""); }}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              maxLength={6}
            />
          </label>
          {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
          <button className="flex h-13 w-full items-center justify-center gap-2 rounded-[7px] bg-[#40a89c] font-bold text-white disabled:opacity-50" disabled={busy || code.length < 6} type="submit">
            Войти <ArrowRight size={19} />
          </button>
        </form>
      </div>
    </main>
  );
}
