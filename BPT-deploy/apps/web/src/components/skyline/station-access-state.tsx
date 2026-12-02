import Link from "next/link";
import { LobbyBrand } from "./lobby-brand";

export function StationAccessState({ waiting, paused }: { waiting?: boolean; paused?: boolean }) {
  return <main className="mx-auto min-h-svh max-w-[430px] bg-white px-5 py-7 text-[#071632]">
    <LobbyBrand />
    <p className="mt-10 text-lg font-semibold">{paused ? "Матч на паузе" : waiting ? "Ожидание начала матча" : "Нужен вход игротеха"}</p>
    {paused && <p className="mt-2 text-sm text-[#61759b]">Время остановлено. Операции продолжатся после возобновления матча.</p>}
    {!waiting && !paused && <Link className="mt-5 inline-flex h-11 items-center rounded-[7px] bg-[#40a89c] px-5 font-semibold text-white" href="/admin/login">Войти</Link>}
  </main>;
}
