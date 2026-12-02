"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Building2,
  Check,
  ChevronRight,
  Clock3,
  FileCheck2,
  FileText,
  Info,
  ListFilter,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import { AtmScaleFrame } from "../../../components/skyline/atm-scale-frame";
import { BuildingArtwork, BuildingGlyph } from "../../../components/skyline/building-glyph";
import { LobbyBrand } from "../../../components/skyline/lobby-brand";
import { api, getAccess, useLobby, useMatchClock } from "../../../lib/lobby-client";
import { MatchResults } from "../../../components/skyline/match-results";
import { StationAccessState } from "../../../components/skyline/station-access-state";
import "./patents.css";

type Team = { id: string; name: string; tone: string };
type Patent = {
  id: string;
  teamId: string;
  ownedObjectId?: string | null;
  objectLabel?: string | null;
  name: string;
  industry: string;
  duration: number;
  coefficient: number;
  registeredQuarter: number;
};
type PatentForm = { name: string; duration: number };
type ScienceAsset = { id: string; code: string; label: string; category: string; quantity: number; builtInQuarter: number; incomePerCycle: number; listedIncome: number };

const CURRENT_QUARTER = 2;
const demoTeams: Team[] = [
  { id: "alpha", name: "Команда Альфа", tone: "blue" },
  { id: "beta", name: "Команда Бета", tone: "violet" },
  { id: "gamma", name: "Команда Гамма", tone: "green" },
  { id: "delta", name: "Команда Дельта", tone: "orange" },
  { id: "epsilon", name: "Команда Эпсилон", tone: "rose" },
  { id: "zeta", name: "Команда Зета", tone: "cyan" },
  { id: "eta", name: "Команда Эта", tone: "amber" },
  { id: "theta", name: "Команда Тета", tone: "sky" },
];
const emptyPatentForm: PatentForm = { name: "", duration: 2 };
const demoAssets: ScienceAsset[] = [
  { id: "demo-house", code: "HOUSE", label: "Дом", category: "Услуги", quantity: 2, builtInQuarter: 1, incomePerCycle: 1300, listedIncome: 1500 },
  { id: "demo-sawmill", code: "SAWMILL", label: "Лесопилка", category: "Производство", quantity: 1, builtInQuarter: 1, incomePerCycle: 1800, listedIncome: 2000 },
  { id: "demo-cafe", code: "CAFE", label: "Кафе", category: "Услуги", quantity: 1, builtInQuarter: 2, incomePerCycle: 1800, listedIncome: 2000 },
];
const demoAssetsByTeam: Record<string, ScienceAsset[]> = {
  alpha: demoAssets,
  beta: [{ id: "demo-beta-store", code: "STORE", label: "Магазин", category: "Услуги", quantity: 1, builtInQuarter: 1, incomePerCycle: 1300, listedIncome: 1500 }],
  gamma: [{ id: "demo-gamma-power", code: "POWER_PLANT", label: "Электростанция", category: "Производство", quantity: 1, builtInQuarter: 2, incomePerCycle: 2200, listedIncome: 2500 }],
};
const rub = new Intl.NumberFormat("ru-RU");

function patentIsActive(patent: Patent, quarter: number) {
  return quarter <= patent.registeredQuarter + patent.duration;
}

function TeamIcon({ tone }: { tone: string }) {
  return <span className={`science-team-icon science-team-icon--${tone}`}><Building2 size={38} strokeWidth={2.6} /></span>;
}

export default function Page() { return <PatentsInterfacePage preview />; }

export function PatentsInterfacePage({ preview = false }: { preview?: boolean }) {
  const { snapshot, clockOffset } = useLobby("STAFF", !preview);
  const clock = useMatchClock(snapshot, clockOffset);
  const live = !preview && snapshot?.stationType === "PATENT_OFFICE";
  const teams: Team[] = live ? snapshot.teams.map((team, index) => ({ id: team.id, name: team.name, tone: demoTeams[index % demoTeams.length].tone })) : demoTeams;
  const currentQuarter = live ? snapshot.currentQuarter : CURRENT_QUARTER;
  const [selectedTeamId, setSelectedTeamId] = useState("alpha");
  const [search, setSearch] = useState("");
  const [patents, setPatents] = useState<Patent[]>([]);
  const [teamAssets, setTeamAssets] = useState<ScienceAsset[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [ownedObjectId, setOwnedObjectId] = useState("");
  const [form, setForm] = useState<PatentForm>(emptyPatentForm);
  const [coefficientInput, setCoefficientInput] = useState("1.20");
  const [notice, setNotice] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [buildingPickerOpen, setBuildingPickerOpen] = useState(false);
  const [listSearch, setListSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  const buildingTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (live && teams.length && !teams.some((team) => team.id === selectedTeamId)) setSelectedTeamId(teams[0].id);
  }, [live, snapshot?.teams, selectedTeamId]);
  useEffect(() => {
    if (!live) return;
    const access = getAccess();
    if (access) void api<Patent[]>("/science/patents", { token: access.token }).then(setPatents).catch((error) => setNotice(error.message));
  }, [live, snapshot?.sequence]);
  useEffect(() => {
    if (!live || !selectedTeamId || !snapshot.teams.some((team) => team.id === selectedTeamId)) return;
    const access = getAccess();
    if (!access) return;
    let cancelled = false;
    setAssetsLoading(true);
    void api<ScienceAsset[]>(`/science/team-assets/${selectedTeamId}`, { token: access.token }).then((assets) => {
      if (cancelled) return;
      const eligible = assets.filter((asset) => asset.incomePerCycle > 0);
      setTeamAssets(eligible);
      setOwnedObjectId((current) => eligible.some((asset) => asset.id === current) ? current : "");
      setAssetsLoading(false);
    }).catch((error) => { if (!cancelled) { setAssetsLoading(false); setNotice(error.message); } });
    return () => { cancelled = true; };
  }, [live, selectedTeamId, snapshot?.sequence]);

  useEffect(() => {
    if (!listOpen && !buildingPickerOpen) return;
    const onEscape = (event: KeyboardEvent) => { if (event.key === "Escape") { setListOpen(false); setBuildingPickerOpen(false); buildingTriggerRef.current?.focus(); } };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [listOpen, buildingPickerOpen]);

  const selectedTeam = teams.find((team) => team.id === selectedTeamId) ?? teams[0];
  const eligibleAssets = live ? teamAssets : demoAssetsByTeam[selectedTeamId] ?? [];
  const selectedAsset = eligibleAssets.find((asset) => asset.id === ownedObjectId);
  const visibleTeams = teams.filter((team) => team.name.toLocaleLowerCase("ru").includes(search.trim().toLocaleLowerCase("ru")));
  const activeCount = patents.filter((patent) => patent.teamId === selectedTeamId && patentIsActive(patent, currentQuarter)).length;
  const assetHasPatent = patents.some((patent) => patent.teamId === selectedTeamId && patent.ownedObjectId === ownedObjectId && patentIsActive(patent, currentQuarter));
  const coefficientRaw = Number(coefficientInput.trim().replace(",", "."));
  const coefficientValid = coefficientInput.trim() !== "" && Number.isFinite(coefficientRaw) && coefficientRaw >= 1 && coefficientRaw <= 2;
  const coefficientHundredths = coefficientValid ? Math.round((coefficientRaw + Number.EPSILON) * 100) : 0;
  const coefficient = coefficientHundredths / 100;
  const bonus = selectedAsset && coefficientValid ? Math.round(selectedAsset.listedIncome * (coefficientHundredths - 100) / 100) : 0;
  const validForm = form.name.trim().length >= 3 && form.name.trim().length <= 80 && form.duration >= 1 && form.duration <= 4 && coefficientValid && !!selectedAsset && !assetHasPatent && (!live || clock?.kind === "CYCLE");
  const visiblePatents = patents.filter((patent) => patentIsActive(patent, currentQuarter) && (patent.name.toLocaleLowerCase("ru").includes(listSearch.trim().toLocaleLowerCase("ru")) || teams.find((team) => team.id === patent.teamId)?.name.toLocaleLowerCase("ru").includes(listSearch.trim().toLocaleLowerCase("ru"))));

  function selectTeam(teamId: string) {
    setSelectedTeamId(teamId);
    setTeamAssets([]);
    setOwnedObjectId("");
    setForm(emptyPatentForm);
    setCoefficientInput("1.20");
    setBuildingPickerOpen(false);
    setNotice("");
  }

  function changeForm(patch: Partial<PatentForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setNotice("");
  }

  function closeBuildingPicker() {
    setBuildingPickerOpen(false);
    requestAnimationFrame(() => buildingTriggerRef.current?.focus());
  }

  async function registerPatent() {
    if (!validForm || activeCount >= 2 || busy || !selectedTeam) return;
    if (live) {
      const access = getAccess();
      if (!access) return;
      const fingerprint = JSON.stringify({ selectedTeamId, ownedObjectId, form, coefficient });
      if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, key: crypto.randomUUID() };
      setBusy(true);
      try {
        setPatents(await api<Patent[]>("/science/patents", { method: "POST", token: access.token, body: { teamId: selectedTeamId, ownedObjectId, ...form, coefficient, idempotencyKey: pending.current.key } }));
        pending.current = null;
        setNotice(`Патент «${form.name.trim()}» зарегистрирован для команды ${selectedTeam.name}`);
        setForm(emptyPatentForm);
        setCoefficientInput("1.20");
      } catch (error) { setNotice(error instanceof Error ? error.message : "Не удалось зарегистрировать патент"); }
      finally { setBusy(false); }
      return;
    }
    setPatents((current) => [{
      id: `patent-${Date.now()}`,
      teamId: selectedTeamId,
      ownedObjectId,
      objectLabel: selectedAsset?.label,
      name: form.name.trim(),
      industry: selectedAsset?.category ?? "",
      duration: form.duration,
      coefficient,
      registeredQuarter: currentQuarter,
    }, ...current]);
    setNotice(`Патент «${form.name.trim()}» зарегистрирован для команды ${selectedTeam.name}`);
    setForm(emptyPatentForm);
    setCoefficientInput("1.20");
  }

  if (snapshot?.status === "FINISHED") return <MatchResults snapshot={snapshot} />;
  if (!preview && (!live || snapshot?.status !== "ACTIVE")) return <StationAccessState waiting={live} paused={snapshot?.status === "PAUSED"} />;
  return <main className="science-page">
    <AtmScaleFrame mobileFluid>
      <header className="science-header">
        <div className="science-brand"><LobbyBrand /></div>
        <div className="science-header-divider" />
        <div className="science-header-title"><h1>Наука</h1><span>Патенты</span></div>
        <div className="science-clock"><span>Цикл {currentQuarter}</span><strong>{live ? clock?.text ?? "00:00" : "02:14"}</strong></div>
      </header>

      <div className="science-layout">
        <aside className="science-teams" aria-label="Команды">
          <label className="science-search"><Search size={25} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Поиск команды..." aria-label="Поиск команды" /></label>
          <div className="science-team-list">
            {visibleTeams.map((team) => {
              const count = patents.filter((patent) => patent.teamId === team.id && patentIsActive(patent, currentQuarter)).length;
              return <button type="button" key={team.id} className={`science-team-row ${team.id === selectedTeamId ? "is-selected" : ""}`} aria-current={team.id === selectedTeamId ? "true" : undefined} onClick={() => selectTeam(team.id)}>
                <TeamIcon tone={team.tone} />
                <span><strong>{team.name}</strong><small>{count ? `${count} ${count === 1 ? "активный патент" : "активных патента"}` : "Патентов нет"}</small></span>
                <ChevronRight size={24} />
              </button>;
            })}
            {!visibleTeams.length && <p className="science-empty">Команды не найдены</p>}
          </div>
        </aside>

        <section className="science-workspace" aria-label="Патент команды">
          <div className="science-team-heading">
            <img src="/generated/structure-patent.png" alt="" />
            <div><h2>{selectedTeam?.name ?? "Выберите команду"}</h2><span><Check size={17} /> Выбрана команда</span></div>
          </div>
          {notice && <div className="science-notice" role="status"><Check size={22} />{notice}</div>}
          <div className="science-form">
            <label><span>Название патента</span><input value={form.name} maxLength={80} onChange={(event) => changeForm({ name: event.target.value })} placeholder="Название разработки" /></label>
            <div className="science-building-field"><span><Building2 size={18} /> Постройка команды</span><button ref={buildingTriggerRef} type="button" className="science-building-trigger" aria-haspopup="dialog" aria-expanded={buildingPickerOpen} disabled={assetsLoading || !eligibleAssets.length} onClick={() => setBuildingPickerOpen(true)}><BuildingGlyph code={selectedAsset?.code ?? ""} size={21} /><span>{assetsLoading ? "Загружаем постройки…" : selectedAsset ? `${selectedAsset.label} · цикл ${selectedAsset.builtInQuarter} · ${selectedAsset.quantity} шт.` : eligibleAssets.length ? "Выберите постройку" : "Нет доходных построек"}</span><ChevronRight size={20} /></button></div>
            <label><span>Срок действия, циклы</span><input type="number" min="1" max="4" step="1" value={form.duration} onChange={(event) => changeForm({ duration: Number(event.target.value) })} /></label>
            <label className="science-coefficient-row"><span>Коэффициент дохода</span><span className="science-coefficient-field"><span aria-hidden="true">×</span><input type="text" inputMode="decimal" autoComplete="off" aria-label="Коэффициент дохода от 1 до 2" aria-invalid={!coefficientValid} value={coefficientInput} onChange={(event) => { setCoefficientInput(event.target.value); setNotice(""); }} onBlur={() => { if (coefficientValid) setCoefficientInput(coefficient.toFixed(2)); }} /><small>От 1,00 до 2,00 · шаг 0,01</small></span></label>
            <div className="science-form-row"><span>Действующих патентов у команды</span><strong><FileText size={20} /> {activeCount} из 2</strong></div>
          </div>

          <div className="science-parameters"><h3>Параметры патента</h3><div><span><Clock3 size={25} /><small>Срок действия</small><strong>{form.duration} {form.duration === 1 ? "цикл" : form.duration < 5 ? "цикла" : "циклов"}</strong></span><span><TrendingUp size={25} /><small>Бонус одному зданию</small><strong>{selectedAsset ? `+${rub.format(bonus)} ₽/цикл` : "—"}</strong></span><span><FileCheck2 size={25} /><small>Лимит команды</small><strong>2 патента</strong></span></div></div>
          {!assetsLoading && !eligibleAssets.length && <p className="science-error" role="status">У команды нет доходных зданий для патента.</p>}
          {clock?.kind === "NEGOTIATION" && <p className="science-error" role="status">Раунд переговоров. Регистрация патентов возобновится в следующем цикле.</p>}
          {activeCount >= 2 && <p className="science-error" role="alert">У команды уже два действующих патента.</p>}
          {assetHasPatent && <p className="science-error" role="alert">Это здание уже усилено действующим патентом.</p>}
          {!coefficientValid && <p className="science-error" role="alert">Введите коэффициент от 1 до 2.</p>}
          {!validForm && form.name.trim() && !assetHasPatent && <p className="science-error" role="alert">Проверьте название, постройку, срок и коэффициент.</p>}
          <div className="science-actions"><button type="button" className="is-primary" onClick={registerPatent} disabled={!validForm || activeCount >= 2 || busy || !selectedTeam}>Зарегистрировать патент</button><button type="button" onClick={() => { setListSearch(""); setListOpen(true); }}><ListFilter size={19} /> Патенты</button></div>
        </section>

        <aside className="science-sidebar" aria-label="Информация о патентах">
          <div className="science-info"><h3><Info size={27} /> О патентах</h3><p>Не более 2 действующих патентов на команду.</p><p>Усиливается одно здание из выбранной партии, даже если в партии несколько объектов.</p><p>Коэффициент от ×1,00 до ×2,00 с точностью до сотых.</p><p>Прибавка считается от дохода до вычета коммуналки и начисляется со следующего цикла.</p><p>Срок задаётся в циклах: от 1 до 4.</p></div>
          <div className="science-registered"><h3><FileText size={26} /> Зарегистрированные патенты</h3><div>{patents.filter((patent) => patentIsActive(patent, currentQuarter)).slice(0, 5).map((patent) => <div key={patent.id}><strong>{patent.name}</strong><small>{teams.find((team) => team.id === patent.teamId)?.name} · {patent.objectLabel ?? patent.industry}</small><b>×{patent.coefficient.toFixed(2)}</b></div>)}{!patents.some((patent) => patentIsActive(patent, currentQuarter)) && <p className="science-empty">Патентов пока нет</p>}</div></div>
        </aside>
      </div>
    </AtmScaleFrame>
    {buildingPickerOpen && typeof document !== "undefined" && createPortal(<div className="science-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeBuildingPicker(); }}><section className="science-building-dialog" role="dialog" aria-modal="true" aria-labelledby="science-building-dialog-title"><header><div><h2 id="science-building-dialog-title">Выберите постройку</h2><p>{selectedTeam?.name} · патент усилит одно здание из выбранной партии</p></div><button type="button" aria-label="Закрыть выбор постройки" onClick={closeBuildingPicker} autoFocus><X size={23} /></button></header><div className="science-building-options">{eligibleAssets.map((asset) => { const hasPatent = patents.some((patent) => patent.teamId === selectedTeamId && patent.ownedObjectId === asset.id && patentIsActive(patent, currentQuarter)); return <button key={asset.id} type="button" className={asset.id === ownedObjectId ? "is-selected" : ""} disabled={hasPatent} aria-pressed={asset.id === ownedObjectId} onClick={() => { setOwnedObjectId(asset.id); setNotice(""); closeBuildingPicker(); }}><span className="science-building-option-icon"><BuildingArtwork code={asset.code} label={asset.label} className="science-building-option-art" iconSize={30} /></span><span className="science-building-option-copy"><strong>{asset.label}</strong><small>Цикл {asset.builtInQuarter} · партия {asset.quantity} шт.</small><small>{hasPatent ? "Уже усилена патентом" : `Доход одного здания +${rub.format(asset.incomePerCycle)} ₽/цикл`}</small></span>{asset.id === ownedObjectId && !hasPatent && <Check size={20} />}</button>; })}</div></section></div>, document.body)}
    {listOpen && typeof document !== "undefined" && createPortal(<div className="science-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setListOpen(false); }}><section className="science-dialog" role="dialog" aria-modal="true" aria-labelledby="science-dialog-title"><div className="science-dialog-header"><h2 id="science-dialog-title">Действующие патенты</h2><button type="button" aria-label="Закрыть" title="Закрыть" onClick={() => setListOpen(false)}><X size={23} /></button></div><label><ListFilter size={20} /><input value={listSearch} onChange={(event) => setListSearch(event.target.value)} placeholder="Поиск патента или команды" aria-label="Поиск патента или команды" /></label><div className="science-dialog-list">{visiblePatents.map((patent) => <article key={patent.id}><div><strong>{patent.name}</strong><small>{teams.find((team) => team.id === patent.teamId)?.name} · {patent.objectLabel ?? patent.industry}</small></div><span>×{patent.coefficient.toFixed(2)} · {patent.duration} циклов</span></article>)}{!visiblePatents.length && <p>Патенты не найдены</p>}</div></section></div>, document.body)}
  </main>;
}
