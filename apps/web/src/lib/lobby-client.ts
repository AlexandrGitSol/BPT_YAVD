"use client";

import { useEffect, useState } from "react";
import { io } from "socket.io-client";

export type LobbyRole = "ORGANIZER" | "STAFF" | "PLAYER" | "SERVICE";
export type Station = { type: string; enabled: boolean; ready: boolean; assigned: boolean };
export type LobbyPlayer = { id: string; teamId: string | null; displayName: string; disqualified: boolean };
export type LobbyTeam = { id: string; name: string; code: string; color: string; avatar: number; balance: number; assetsCount: number; buildings?: Record<string, number>; members: number; participants?: LobbyPlayer[] };
export type LobbyResult = { teamId: string; name: string; balance: number; assetsCount: number; stockUnits: number; buildingPoints: number; resourcePoints: number; debt: number; debtDeduction: number; unpaidFines?: number; violations?: number; score: number; rank: number; isWinner: boolean };
export type LobbySnapshot = {
  sessionId: string; status: "WAITING" | "ACTIVE" | "FINISHED" | "PAUSED";
  currentQuarter: number; quarterDurationSec: number; totalQuarters: number; startsAt: string | null; pausedAt?: string | null;
  negotiationAfterCycles: number[];
  scheduledEvents?: { cycle: number; code: string; targetAmount?: number }[];
  gameEvents?: { id: string; code: string; cycle: number; status: string; targetAmount: number | null; totalAmount: number; participants: number; ownAmount: number; startedAt: string; settledAt: string | null; tieEndsAt: string | null; recoveryEndsAt: string | null; finalist: boolean; winnerTeamId: string | null }[];
  permitCount?: number;
  permitsByTeam?: Record<string, number>;
  matchPhase?: "WAITING" | "CYCLE" | "NEGOTIATION" | "OVERTIME" | "PAUSED";
  serverTime: number; sequence: number; role: LobbyRole; stationType: string | null;
  participantId: string | null; teamId: string | null; disqualified: boolean;
  teams: LobbyTeam[]; stations: Station[]; participants?: LobbyPlayer[];
  results?: LobbyResult[] | null;
  resultHistory?: (LobbyResult & { phase: "START" | "QUARTER" | "FINAL"; quarter: number; recordedAt: string })[] | null;
  assets?: { id: string; code: string; label?: string; category: string; quantity: number; purchaseTotal?: number; incomePerCycle?: number; builtInQuarter: number; firstProductionQuarter: number; yields: { code: string; label: string; unitsPerQuarter: number }[] }[];
  incomePreview?: number | null;
  resources?: { code: string; label: string; quantity: number }[];
  loan?: { id: string; principal: number; total: number; remaining: number; accruedInterest: number; paymentPerQuarter: number } | null;
  transactions?: { id: string; teamId: string; type: "deposit" | "withdraw"; amount: number; createdAt: string }[];
  codes?: { player: string; organizer: string; projector: string; staff: Record<string, string> };
};
type Access = { token: string; sessionId: string; role: LobbyRole };
const key = "skyline-access-v1";
const deviceKey = "skyline-device-v1";

export function getDeviceId() {
  let id = localStorage.getItem(deviceKey);
  if (!id) {
    if (crypto.randomUUID) id = crypto.randomUUID();
    else {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
    localStorage.setItem(deviceKey, id);
  }
  return id;
}

function parseAccess(stored: string | null): Access | null {
  try {
    if (!stored) return null;
    const value = JSON.parse(stored) as Access;
    return typeof value.token === "string" && typeof value.sessionId === "string" ? value : null;
  } catch { return null; }
}

export function getTabAccess(): Access | null { return parseAccess(sessionStorage.getItem(key)); }

export function getAccess(): Access | null {
  const delegated = parseAccess(sessionStorage.getItem("bpt-service-mode"));
  if (delegated) return delegated;
  const tabValue = sessionStorage.getItem(key);
  if (tabValue !== null) return parseAccess(tabValue);
  const access = parseAccess(localStorage.getItem(key));
  if (access?.role === "ORGANIZER") sessionStorage.setItem(key, JSON.stringify(access));
  return access;
}

export function saveAccess(value: Access) {
  if (value.role === "ORGANIZER") sessionStorage.setItem(key, JSON.stringify(value));
  else { sessionStorage.removeItem(key); localStorage.setItem(key, JSON.stringify(value)); }
}

export function clearAccess() {
  sessionStorage.removeItem("bpt-service-mode");
  const access = getAccess();
  sessionStorage.setItem(key, "");
  if (access && parseAccess(localStorage.getItem(key))?.token === access.token) localStorage.removeItem(key);
}

function origin() {
  if (process.env.NEXT_PUBLIC_SAME_ORIGIN === "1") return "";
  if (typeof window === "undefined") return "";
  if (!["localhost", "127.0.0.1"].includes(window.location.hostname)) return "";
  const apiPort = window.location.port === "3000" ? "3001" : window.location.port === "3002" ? "3003" : null;
  return apiPort ? `${window.location.protocol}//127.0.0.1:${apiPort}` : "";
}

export function platformSocket(token: string) {
  return io(origin() || undefined, { path: "/socket.io", auth: { token, screen: "platform" }, transports: ["websocket", "polling"] });
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const response = await fetch(`${origin()}/api${path}`, {
    method: options.method ?? "GET",
    headers: { ...(options.body === undefined ? {} : { "Content-Type": "application/json" }), ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.message === "string" ? data.message : Array.isArray(data.message) ? data.message.join(", ") : `HTTP ${response.status}`);
  return data as T;
}

export function useLobby(expectedRole?: LobbyRole, enabled = true) {
  const [snapshot, setSnapshot] = useState<LobbySnapshot | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [clockOffset, setClockOffset] = useState(0);
  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    const access = getAccess();
    if (!access || (expectedRole && access.role !== expectedRole)) {
      setLoading(false);
      setError("Войдите в сессию снова");
      return;
    }
    let live = true;
    const accept = (state: LobbySnapshot) => {
      if (!live || state.sessionId !== access.sessionId) return;
      setSnapshot((current) => !current || state.sequence >= current.sequence ? state : current);
      setClockOffset(state.serverTime - Date.now());
      setLoading(false);
    };
    void api<LobbySnapshot>("/auth/me", { token: access.token }).then(accept).catch((cause) => { if (live) { setError(cause.message); setLoading(false); } });
    const socket = io(origin() || undefined, { path: "/socket.io", auth: { token: access.token }, transports: ["websocket", "polling"] });
    socket.on("lobby:snapshot", accept);
    socket.on("match:started", accept);
    socket.on("access:revoked", () => {
      if (!live) return;
      clearAccess();
      setSnapshot(null);
      setError("Доступ администратора структуры отозван");
      socket.disconnect();
    });
    socket.on("connect_error", () => { if (live) setError("Нет соединения с сервером. Повторяем подключение..."); });
    socket.on("connect", () => { if (live) setError(""); });
    const sync = window.setInterval(() => {
      const sent = Date.now();
      socket.timeout(2500).emit("skyline:ping", (err: Error | null, answer: { ok: boolean; serverTime: number }) => {
        if (!err && answer?.ok && live) setClockOffset(answer.serverTime - (sent + Date.now()) / 2);
      });
    }, 10000);
    return () => { live = false; window.clearInterval(sync); socket.disconnect(); };
  }, [expectedRole, enabled]);
  async function refresh() {
    const access = getAccess();
    if (!access) throw new Error("Войдите в сессию снова");
    const state = await api<LobbySnapshot>("/auth/me", { token: access.token });
    setSnapshot(state);
    setClockOffset(state.serverTime - Date.now());
    setError("");
    return state;
  }
  return { snapshot, error, loading, clockOffset, refresh };
}

export function useMatchClock(snapshot: LobbySnapshot | null, offset: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  if (!snapshot?.startsAt) return null;
  let elapsed = (snapshot.status === "PAUSED" && snapshot.pausedAt ? new Date(snapshot.pausedAt).getTime() : now + offset) - new Date(snapshot.startsAt).getTime();
  const cycleDuration = snapshot.quarterDurationSec * 1000;
  for (let quarter = 1; quarter <= snapshot.totalQuarters; quarter++) {
    if (elapsed < cycleDuration) {
      const remaining = Math.max(0, cycleDuration - elapsed);
      const seconds = Math.ceil(remaining / 1000);
      return { quarter, kind: "CYCLE" as const, remaining, fraction: remaining / cycleDuration, text: `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}` };
    }
    elapsed -= cycleDuration;
    if (quarter < snapshot.totalQuarters && snapshot.negotiationAfterCycles.includes(quarter)) {
      const duration = 180000;
      if (elapsed < duration) {
        const remaining = duration - elapsed;
        const seconds = Math.ceil(remaining / 1000);
        return { quarter, kind: "NEGOTIATION" as const, remaining, fraction: remaining / duration, text: `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}` };
      }
      elapsed -= duration;
    }
  }
  return { quarter: snapshot.totalQuarters, kind: "OVERTIME" as const, remaining: 0, fraction: 0, text: "00:00" };
}
