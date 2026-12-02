"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { api, saveAccess } from "../../lib/lobby-client";

export default function AccountLogin() {
  const router = useRouter();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api<{ token: string; sessionId: string; role: "PLAYER" | "SERVICE" }>("/auth/login", { method: "POST", body: { login, password } });
      saveAccess(result);
      router.replace("/platform");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось войти");
    } finally { setBusy(false); }
  }
  return <main className="grid min-h-svh place-items-center bg-[#f1f5f4] p-4">
    <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-xl border-t-4 border-[#40a89c] bg-white p-6 shadow">
      <h1 className="text-2xl font-bold">БПТ · Вход в платформу</h1>
      <label className="block">Логин<input className="mt-1 block w-full rounded border p-2" autoComplete="username" required value={login} onChange={event => setLogin(event.target.value)} /></label>
      <label className="block">Пароль<input className="mt-1 block w-full rounded border p-2" autoComplete="current-password" type={visible ? "text" : "password"} required value={password} onChange={event => setPassword(event.target.value)} /></label>
      <button type="button" onClick={() => setVisible(!visible)}>{visible ? "Скрыть пароль" : "Показать пароль"}</button>
      {error && <p className="text-rose-700" role="alert">{error}</p>}
      <button className="block w-full rounded bg-[#287f72] p-3 font-semibold text-white" disabled={busy}>Войти</button>
    </form>
  </main>;
}
