import type { CSSProperties } from "react";
import { LobbyBrand } from "./lobby-brand";

export function BptPlayerHeader({ teamName, phase, time, progress }: { teamName: string; phase: string; time: string; progress: number }) {
  return <header className="bpt-player-header">
    <div className="bpt-player-topline"><LobbyBrand /><div className="bpt-player-timer" style={{ "--timer-progress": progress * 100 + "%" } as CSSProperties} aria-label={`${phase}, осталось ${time}`}><div><small>{phase}</small><strong>{time}</strong></div></div></div>
    <h1>{teamName}</h1>
  </header>;
}
