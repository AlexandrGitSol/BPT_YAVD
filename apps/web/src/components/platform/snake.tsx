"use client";

import { useEffect, useRef, useState } from "react";

type Point = { x: number; y: number };
const size = 16;
const vectors: Record<string, Point> = { ArrowRight: { x: 1, y: 0 }, ArrowLeft: { x: -1, y: 0 }, ArrowDown: { x: 0, y: 1 }, ArrowUp: { x: 0, y: -1 } };
const initial = () => ({ body: [{ x: 4, y: 8 }, { x: 3, y: 8 }, { x: 2, y: 8 }], food: { x: 10, y: 8 }, running: false, finished: false });
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

export function Snake({ account }: { account: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const direction = useRef(vectors.ArrowRight);
  const queued = useRef(vectors.ArrowRight);
  const [game, setGame] = useState(initial);
  const [record, setRecord] = useState(0);
  const [open, setOpen] = useState(false);
  const key = "bpt-snake-best:" + account;
  const score = game.body.length - 3;
  const turn = (vector: Point) => {
    if (vector.x !== -direction.current.x || vector.y !== -direction.current.y) queued.current = vector;
  };
  const reset = () => { direction.current = queued.current = vectors.ArrowRight; setGame({ ...initial(), running: true }); };
  useEffect(() => {
    if (!open || !game.running) return;
    const timer = window.setInterval(() => {
      const step = queued.current;
      direction.current = step;
      setGame(previous => {
        if (!previous.running) return previous;
        const head = { x: previous.body[0].x + step.x, y: previous.body[0].y + step.y };
        const grows = same(head, previous.food);
        const tail = grows ? previous.body : previous.body.slice(0, -1);
        if (head.x < 0 || head.x >= size || head.y < 0 || head.y >= size || tail.some(p => same(p, head))) return { ...previous, running: false, finished: true };
        const body = [head, ...tail];
        if (!grows) return { ...previous, body };
        const free = Array.from({ length: size * size }, (_, i) => ({ x: i % size, y: Math.floor(i / size) })).filter(p => !body.some(segment => same(p, segment)));
        if (!free.length) return { ...previous, body, running: false, finished: true };
        return { ...previous, body, food: free[Math.floor(Math.random() * free.length)] };
      });
    }, 170);
    return () => window.clearInterval(timer);
  }, [open, game.running]);
  useEffect(() => {
    if (score > record) { setRecord(score); localStorage.setItem(key, String(score)); }
  }, [key, record, score]);
  return <>
    <button className="fixed bottom-2 left-2 z-20 rounded-full bg-[#287f72] px-3 py-2 text-white shadow" aria-label="Открыть змейку" onClick={() => {
      setRecord(Number(localStorage.getItem(key)) || 0); setOpen(true); dialog.current?.showModal();
    }}>🐍</button>
    <dialog ref={dialog} aria-label="Змейка" className="m-auto w-[min(94vw,360px)] rounded-xl bg-white p-4 shadow-xl backdrop:bg-black/40" onClose={() => {
      setOpen(false); setGame(g => ({ ...g, running: false }));
    }} onKeyDown={e => { if (vectors[e.key]) { e.preventDefault(); turn(vectors[e.key]); } }}>
      <div className="flex items-center justify-between"><strong>Змейка</strong><button onClick={() => dialog.current?.close()}>Закрыть</button></div>
      <p>Счёт {score} · Рекорд {record}</p>
      <div className="relative my-2 aspect-square rounded bg-[#0d302d]" aria-label="Игровое поле">
        {[...game.body, game.food].map((p, i) => <i key={i} className={i === game.body.length ? "absolute rounded-full bg-rose-400" : "absolute rounded-sm bg-teal-300"} style={{ left: p.x * 100 / size + "%", top: p.y * 100 / size + "%", width: 100 / size + "%", height: 100 / size + "%" }} />)}
      </div>
      {game.finished && <p role="status">Игра окончена</p>}
      <div className="flex justify-between"><button onClick={() => game.finished ? reset() : setGame(g => ({ ...g, running: !g.running }))}>{game.running ? "Пауза" : "Старт"}</button><button onClick={reset}>Сначала</button></div>
      <div className="mt-2 flex justify-center gap-2">{Object.entries(vectors).map(([name, v]) => <button key={name} className="rounded border px-3 py-2" onClick={() => turn(v)} aria-label={{ ArrowUp: "Вверх", ArrowDown: "Вниз", ArrowLeft: "Влево", ArrowRight: "Вправо" }[name]}>{v.x === 1 ? "→" : v.x === -1 ? "←" : v.y === 1 ? "↓" : "↑"}</button>)}</div>
    </dialog>
  </>;
}
