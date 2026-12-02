"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronRight,
  Factory,
  HardHat,
  Landmark,
  Search,
  HandCoins,
  Trees,
  X,
} from "lucide-react";
import { AtmScaleFrame } from "../../../components/skyline/atm-scale-frame";
import { BuildingArtwork } from "../../../components/skyline/building-glyph";
import { LobbyBrand } from "../../../components/skyline/lobby-brand";
import { api, getAccess, useLobby, useMatchClock } from "../../../lib/lobby-client";
import { MatchResults } from "../../../components/skyline/match-results";
import { StationAccessState } from "../../../components/skyline/station-access-state";
import "./construction.css";

type Team = {
  id: string;
  name: string;
  balance: number;
  tone: string;
  buildings: Record<string, number>;
};
type Building = {
  id: string;
  code: string;
  name: string;
  category: string;
  currentPrice: number;
  buyoutPrice: number;
  incomePerCycle: number;
  lotLimit: number;
  initialBuilt: number;
};
type View = "catalog" | "form";

const initialTeams: Team[] = [
  {
    id: "alpha",
    name: "Команда Альфа",
    balance: 25000,
    tone: "blue",
    buildings: { HOUSE: 2, SAWMILL: 1, CAFE: 1 },
  },
  {
    id: "beta",
    name: "Команда Бета",
    balance: 40000,
    tone: "violet",
    buildings: { STORE: 1 },
  },
  {
    id: "gamma",
    name: "Команда Гамма",
    balance: 37500,
    tone: "green",
    buildings: { POWER_PLANT: 1 },
  },
  {
    id: "delta",
    name: "Команда Дельта",
    balance: 50000,
    tone: "orange",
    buildings: {},
  },
  {
    id: "epsilon",
    name: "Команда Эпсилон",
    balance: 30000,
    tone: "rose",
    buildings: {},
  },
  {
    id: "zeta",
    name: "Команда Зета",
    balance: 20000,
    tone: "cyan",
    buildings: {},
  },
  {
    id: "eta",
    name: "Команда Эта",
    balance: 25000,
    tone: "amber",
    buildings: {},
  },
  {
    id: "theta",
    name: "Команда Тета",
    balance: 35000,
    tone: "sky",
    buildings: {},
  },
];

const demoRows: [string, string, string, number, number][] = [
  ["PARK", "Парк", "Город", 3000, -100], ["HOUSE", "Дом", "Услуги", 5000, 1300],
  ["WORKSHOP", "Мастерская", "Услуги", 6000, 1300], ["STORE", "Магазин", "Услуги", 6000, 1300],
  ["CAFE", "Кафе", "Услуги", 7000, 1800], ["BAKERY", "Пекарня", "Услуги", 7000, 1800],
  ["CINEMA", "Кинотеатр", "Услуги", 10000, 2700], ["HOTEL", "Отель", "Услуги", 12000, 3100],
  ["BUSINESS_CENTER", "Бизнес-центр", "Услуги", 15000, 3600], ["SAWMILL", "Лесопилка", "Производство", 8000, 1800],
  ["BRICK_PLANT", "Кирпичный завод", "Производство", 9000, 2200], ["GLASS_PLANT", "Стекольный завод", "Производство", 9000, 2200],
  ["FOOD_PLANT", "Пищевой комбинат", "Производство", 9000, 2200], ["POWER_PLANT", "Электростанция", "Производство", 10000, 2200],
  ["METAL_PLANT", "Металлоперерабатывающий завод", "Производство", 10000, 2200],
];
const demoBuildings: Building[] = demoRows.map(([code, name, category, currentPrice, incomePerCycle]) => ({
  id: code, code, name, category, currentPrice, buyoutPrice: Math.round(currentPrice * 0.55 / 100) * 100, incomePerCycle, lotLimit: 3,
  initialBuilt: initialTeams.reduce((sum, team) => sum + (team.buildings[code] ?? 0), 0),
}));

const categoryFilters = [
  { name: "Все", icon: Building2 },
  { name: "Город", icon: Trees },
  { name: "Услуги", icon: Landmark },
  { name: "Производство", icon: Factory },
];

const tones: Record<string, { tile: string; icon: string; bar: string }> = {
  blue: {
    tile: "from-teal-50 to-teal-100",
    icon: "from-teal-400 to-teal-700",
    bar: "bg-teal-600",
  },
  violet: {
    tile: "from-violet-50 to-purple-100",
    icon: "from-violet-400 to-purple-700",
    bar: "bg-violet-600",
  },
  green: {
    tile: "from-emerald-50 to-green-100",
    icon: "from-emerald-400 to-green-700",
    bar: "bg-emerald-600",
  },
  orange: {
    tile: "from-orange-50 to-amber-100",
    icon: "from-orange-400 to-orange-700",
    bar: "bg-orange-500",
  },
  rose: {
    tile: "from-rose-50 to-pink-100",
    icon: "from-rose-400 to-rose-700",
    bar: "bg-rose-500",
  },
  cyan: {
    tile: "from-cyan-50 to-cyan-100",
    icon: "from-cyan-400 to-cyan-700",
    bar: "bg-cyan-600",
  },
  amber: {
    tile: "from-amber-50 to-yellow-100",
    icon: "from-amber-400 to-amber-700",
    bar: "bg-amber-500",
  },
  sky: {
    tile: "from-teal-50 to-teal-100",
    icon: "from-teal-400 to-teal-600",
    bar: "bg-teal-600",
  },
};

const money = (value: number) =>
  `${new Intl.NumberFormat("ru-RU").format(value).replace(/[\u00a0\u202f]/g, " ")} ₽`;
const buildingPlural = new Intl.PluralRules("ru-RU");
function buildingCountLabel(buildings: Record<string, number>) {
  const count = Object.values(buildings).reduce((sum, quantity) => sum + quantity, 0);
  return `${count} ${buildingPlural.select(count) === "one" ? "постройка" : buildingPlural.select(count) === "few" ? "постройки" : "построек"}`;
}

function TeamIcon({ tone }: { tone: string }) {
  return (
    <div
      className={`construction-team-glyph grid size-[82px] place-items-center rounded-[12px] bg-gradient-to-br ${tones[tone].tile}`}
    >
      <div className="flex h-[54px] items-end gap-[4px]">
        {[24, 40, 56, 32].map((height) => (
          <div
            key={height}
            className={`w-[10px] rounded-t-[3px] bg-gradient-to-b ${tones[tone].icon}`}
            style={{ height }}
          />
        ))}
      </div>
    </div>
  );
}

function BuildingArt({ building }: { building: Building }) {
  return <BuildingArtwork code={building.code} label={building.name} className="construction-building-art" iconSize={48} />;
}

export default function Page() { return <ConstructionInterfacePage preview />; }

export function ConstructionInterfacePage({ preview = false }: { preview?: boolean }) {
  const { snapshot, clockOffset, refresh } = useLobby("STAFF", !preview);
  const clock = useMatchClock(snapshot, clockOffset);
  const live = !preview && snapshot?.stationType === "CONSTRUCTION";
  const [demoTeams, setDemoTeams] = useState(initialTeams);
  const [catalog, setCatalog] = useState<{ id: string; code: string; label: string; category: string; currentPrice: number; buyoutPrice: number; incomePerCycle: number; lotLimit: number; builtCount: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const pendingPurchase = useRef<{ fingerprint: string; key: string } | null>(null);
  const pendingSale = useRef<{ fingerprint: string; key: string } | null>(null);
  const teams: Team[] = live ? snapshot.teams.map((item, index) => ({ id: item.id, name: item.name, balance: item.balance, tone: initialTeams[index % initialTeams.length].tone, buildings: item.buildings ?? {} })) : demoTeams;
  const buildings: Building[] = live ? catalog.map((item) => ({ id: item.id, code: item.code, name: item.label, category: item.category, currentPrice: item.currentPrice, buyoutPrice: item.buyoutPrice, incomePerCycle: item.incomePerCycle, lotLimit: item.lotLimit, initialBuilt: item.builtCount })) : demoBuildings;
  const [selectedTeamId, setSelectedTeamId] = useState("alpha");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<View>("catalog");
  const [selectedBuildingId, setSelectedBuildingId] = useState("HOUSE");
  const [demoBuiltCounts, setDemoBuiltCounts] = useState<Record<string, number>>(() =>
    Object.fromEntries(demoBuildings.map((item) => [item.id, item.initialBuilt])),
  );
  const builtCounts = live ? Object.fromEntries(buildings.map((item) => [item.id, item.initialBuilt])) : demoBuiltCounts;
  const [quantityInput, setQuantityInput] = useState("1");
  const [priceInput, setPriceInput] = useState("5000");
  const [notice, setNotice] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saleOpen, setSaleOpen] = useState(false);
  const [saleError, setSaleError] = useState("");
  const [saleQuantityInput, setSaleQuantityInput] = useState("1");
  const [salePriceInput, setSalePriceInput] = useState("");
  const [resourceFilter, setResourceFilter] = useState("Все");
  const [catalogFilter, setCatalogFilter] = useState("Все");

  useEffect(() => {
    if (!live) return;
    const access = getAccess();
    if (!access) return;
    void api<typeof catalog>("/construction/catalog", { token: access.token }).then(setCatalog).catch((error) => setNotice(error.message));
  }, [live, snapshot?.sequence]);

  useEffect(() => {
    if (live && snapshot.teams.length && !snapshot.teams.some((item) => item.id === selectedTeamId)) setSelectedTeamId(snapshot.teams[0].id);
  }, [live, snapshot?.teams, selectedTeamId]);

  useEffect(() => {
    if (live && catalog.length && !catalog.some((item) => item.id === selectedBuildingId)) {
      setSelectedBuildingId(catalog[0].id);
      setPriceInput(String(catalog[0].currentPrice));
    }
  }, [live, catalog, selectedBuildingId]);

  useEffect(() => {
    if (!pickerOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPickerOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [pickerOpen]);

  const team = teams.find((item) => item.id === selectedTeamId) ?? teams[0] ?? initialTeams[0];
  const permitCount = live ? snapshot.permitsByTeam?.[team.id] ?? 0 : 0;
  const building = buildings.find((item) => item.id === selectedBuildingId) ?? buildings[0] ?? demoBuildings[0];
  const ownedCount = team.buildings[building.code] ?? 0;
  const saleQuantity = Number(saleQuantityInput);
  const saleUnitPrice = Number(salePriceInput);
  const saleTotal = saleQuantity * saleUnitPrice;
  const validSale = Number.isInteger(saleQuantity) && saleQuantity >= 1 && saleQuantity <= ownedCount && /^\d+$/.test(salePriceInput.trim()) && Number.isInteger(saleUnitPrice) && saleUnitPrice >= 1 && saleUnitPrice <= 1_000_000 && Number.isSafeInteger(saleTotal);
  const visibleTeams = useMemo(
    () =>
      teams.filter((item) =>
        item.name
          .toLocaleLowerCase("ru")
          .includes(search.trim().toLocaleLowerCase("ru")),
      ),
    [teams, search],
  );
  const marketPrice = building.currentPrice;
  const unitPrice = Number(priceInput);
  const quantity = Number(quantityInput);
  const total = unitPrice * quantity;
  const totalIncome = building.incomePerCycle * quantity;
  const available = Math.max(0, building.lotLimit - (builtCounts[building.id] ?? building.initialBuilt)) + permitCount;
  const validDeal =
    Number.isInteger(quantity) &&
    quantity >= 1 &&
    quantity <= Math.min(100, available) &&
    /^\d+$/.test(priceInput.trim()) &&
    Number.isInteger(unitPrice) &&
    unitPrice > 0 &&
    unitPrice <= 1_000_000 &&
    Number.isSafeInteger(total);

  function selectBuilding(id: string) {
    setSelectedBuildingId(id);
    setQuantityInput("1");
    setPriceInput(String(buildings.find((item) => item.id === id)?.currentPrice ?? 0));
    setNotice("");
    setView("form");
    setPickerOpen(false);
    setSaleOpen(false);
  }

  function openSale() {
    if (!ownedCount) return;
    setSaleQuantityInput("1");
    setSalePriceInput(String(building.buyoutPrice));
    setSaleError("");
    setSaleOpen(true);
    setNotice("");
  }

  async function confirmSale() {
    if (!validSale || busy || (live && clock?.kind !== "CYCLE")) return;
    if (live) {
      const access = getAccess();
      if (!access) return;
      const fingerprint = `${team.id}:${building.id}:${saleQuantity}:${saleUnitPrice}`;
      if (pendingSale.current?.fingerprint !== fingerprint) pendingSale.current = { fingerprint, key: crypto.randomUUID() };
      setBusy(true);
      try {
        await api("/construction/sales", { method: "POST", token: access.token, body: { teamId: team.id, objectTypeId: building.id, quantity: saleQuantity, unitPrice: saleUnitPrice, idempotencyKey: pendingSale.current.key } });
        pendingSale.current = null;
        setSaleOpen(false);
        await refresh();
        setNotice(`${team.name}: продано ${saleQuantity} × ${building.name.toLowerCase()}, выплачено наличными ${money(saleTotal)}`);
      } catch (error) { setSaleError(error instanceof Error ? error.message : "Не удалось оформить продажу"); }
      finally { setBusy(false); }
      return;
    }
    setDemoTeams((current) => current.map((item) => item.id === team.id ? { ...item, buildings: { ...item.buildings, [building.code]: (item.buildings[building.code] ?? 0) - saleQuantity } } : item));
    setDemoBuiltCounts((current) => ({ ...current, [building.id]: (current[building.id] ?? building.initialBuilt) - saleQuantity }));
    setSaleOpen(false);
    setNotice(`${team.name}: продано ${saleQuantity} × ${building.name.toLowerCase()}, выплачено наличными ${money(saleTotal)}`);
  }

  async function confirm() {
    if (!validDeal || busy || (live && clock?.kind !== "CYCLE")) return;
    if (live) {
      if (snapshot.status !== "ACTIVE") { setNotice("Дождитесь начала матча"); return; }
      if (!snapshot.teams.some((item) => item.id === team.id)) { setNotice("Выберите команду"); return; }
      const access = getAccess();
      if (!access || !catalog.some((item) => item.id === building.id)) return;
      const fingerprint = `${team.id}:${building.id}:${quantity}:${unitPrice}`;
      if (pendingPurchase.current?.fingerprint !== fingerprint) pendingPurchase.current = { fingerprint, key: crypto.randomUUID() };
      setBusy(true);
      try {
        await api("/construction/purchases", { method: "POST", token: access.token, body: { teamId: team.id, objectTypeId: building.id, quantity, unitPrice, idempotencyKey: pendingPurchase.current.key } });
        pendingPurchase.current = null;
        await refresh();
        setNotice(`${team.name}: построено ${quantity} × ${building.name.toLowerCase()}, получено наличными ${money(total)}`);
        setQuantityInput("1");
      } catch (error) { setNotice(error instanceof Error ? error.message : "Не удалось оформить строительство"); }
      finally { setBusy(false); }
      return;
    }
    setDemoTeams((current) =>
      current.map((item) =>
        item.id === team.id
          ? {
              ...item,
              buildings: {
                ...item.buildings,
                [building.code]: (item.buildings[building.code] ?? 0) + quantity,
              },
            }
          : item,
      ),
    );
    setDemoBuiltCounts((current) => ({
      ...current,
      [building.id]: (current[building.id] ?? building.initialBuilt) + quantity,
    }));
    setNotice(
      `${team.name}: построено ${quantity} × ${building.name.toLowerCase()}, получено наличными ${money(total)}`,
    );
    setQuantityInput("1");
  }

  if (!preview && snapshot?.status === "FINISHED") return <MatchResults snapshot={snapshot} />;
  if (!preview && (!live || snapshot?.status !== "ACTIVE")) return <StationAccessState waiting={live} paused={snapshot?.status === "PAUSED"} />;
  if (live && !catalog.length) return <main className="min-h-screen bg-white p-8 text-[#071632]">{notice || "Загружаем каталог зданий…"}</main>;
  return (
    <main className="construction-page flex min-h-screen justify-center overflow-auto bg-[#f1f1f1] p-4 text-[#071632]">
      <AtmScaleFrame mobileFluid>
        <header className="construction-header relative h-[136px] border-b border-[#d0e7e3] bg-white">
          <div className="construction-header-inner flex h-full items-center px-[48px]">
            <div className="construction-brand"><LobbyBrand /></div>
            <div className="construction-header-divider ml-[30px] h-[80px] w-px bg-[#d0e7e3]" />
            <div className="construction-header-title ml-[40px]">
              <h1 className="text-[42px] font-black leading-[42px] tracking-[-0.04em]">
                Строительство
              </h1>
              <p className="mt-[10px] text-[28px] font-medium leading-none text-[#61759b]">
                {view === "catalog" ? "Панель игротеха" : "Создание объекта"}
              </p>
            </div>
          </div>
          <div className="construction-clock absolute right-[46px] top-[6px] grid size-[124px] place-items-center rounded-full border-[11px] border-[#edf7f5] border-t-[#40a89c] border-r-[#40a89c] bg-white text-center shadow-[0_10px_24px_rgba(21,72,156,0.1)]">
            <div>
              <p className="text-[13px] leading-none text-[#61759b]">
                Цикл {live ? clock?.quarter ?? snapshot.currentQuarter : 2}
              </p>
              <p className="mt-[6px] text-[24px] font-black leading-none">
                {live ? clock?.text ?? "00:00" : "02:14"}
              </p>
            </div>
          </div>
        </header>
        <section className="construction-layout grid grid-cols-[416px_minmax(0,1fr)] gap-[14px] px-[30px] pt-[28px]">
          <aside
            className="construction-teams h-[858px] overflow-hidden rounded-[14px] border border-[#d0e7e3] bg-white px-[16px] py-[16px]"
            aria-label="Команды"
          >
            <label className="flex h-[56px] items-center gap-[14px] rounded-[12px] bg-[#edf7f5] px-[16px] text-[22px] text-[#61759b]">
              <Search className="size-[28px] shrink-0" strokeWidth={2.5} />
              <input
                className="min-w-0 flex-1 bg-transparent text-[22px] leading-none text-[#61759b] outline-none placeholder:text-[#61759b]"
                placeholder="Поиск команды..."
                aria-label="Поиск команды"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <div className="construction-team-list mt-[16px] h-[750px] overflow-y-auto">
              {visibleTeams.length ? (
                visibleTeams.map((item) => (
                  <button
                    key={item.id}
                    className={`construction-team-row group relative flex h-[91px] w-full cursor-pointer items-center border-b border-[#d0e7e3] text-left transition-colors hover:rounded-[12px] hover:bg-[#edf7f5] ${item.id === team.id ? "rounded-[12px] border-b-0 bg-[#edf7f5]" : ""}`}
                    type="button"
                    onClick={() => {
                      setSelectedTeamId(item.id);
                      setQuantityInput("1");
                      setPriceInput(String(building.currentPrice));
                      setNotice("");
                    }}
                    aria-current={item.id === team.id ? "true" : undefined}
                  >
                    {item.id === team.id && (
                      <span
                        className={`absolute -left-[16px] top-[5px] h-[81px] w-[7px] rounded-full ${tones[item.tone].bar}`}
                      />
                    )}
                    <span className="construction-team-art ml-[16px]">
                      <TeamIcon tone={item.tone} />
                    </span>
                    <span className="construction-team-copy ml-[18px] min-w-0 flex-1">
                      <strong className="block truncate text-[22px] font-black leading-none">
                        {item.name}
                      </strong>
                      <small className="mt-[7px] block truncate text-[18px] leading-none text-[#267a71]">
                        {buildingCountLabel(item.buildings)}
                      </small>
                    </span>
                    <ChevronRight
                      className="construction-team-chevron mr-[12px] size-[34px] shrink-0 text-[#61759b]"
                      strokeWidth={2.4}
                    />
                  </button>
                ))
              ) : (
                <p className="px-[16px] py-[24px] text-[20px] text-[#61759b]">
                  Команды не найдены
                </p>
              )}
            </div>
          </aside>

          <section
            className="construction-workspace h-[858px] overflow-hidden rounded-[14px] border border-[#d0e7e3] bg-white px-[25px] pt-[22px]"
            aria-label="Строительство команды"
          >
            {notice && (
              <div role="status" className="mb-[16px] flex items-start gap-[10px] rounded-[9px] bg-[#e7f9ef] p-[13px] text-[18px] text-[#087f48]">
                <Check className="size-[24px] shrink-0" />
                {notice}
              </div>
            )}
            {view === "catalog" ? (
              <>
                <div className="construction-resource-panel">
                  <h2>Категории зданий</h2>
                  <nav className="construction-picker-filters construction-catalog-filters" aria-label="Фильтр каталога по категории">
                    {categoryFilters.map(({ name, icon: Icon }) => <button key={name} type="button" className={catalogFilter === name ? "is-active" : ""} aria-pressed={catalogFilter === name} onClick={() => setCatalogFilter(name)}><Icon size={24} /><span>{name}</span></button>)}
                  </nav>
                </div>
                <h3 className="text-[27px] font-black">
                  Каталог объектов
                </h3>
                <div className="construction-catalog mt-[15px] grid grid-cols-2 gap-[12px]">
                  {buildings.filter((item) => catalogFilter === "Все" || item.category === catalogFilter).map((item) => {
                    const remaining = Math.max(0, item.lotLimit - (builtCounts[item.id] ?? item.initialBuilt)) + permitCount;
                    const teamCount = team.buildings[item.code] ?? 0;
                    return (
                      <button
                        type="button"
                        key={item.id}
                        className="construction-catalog-item relative flex min-w-0 items-center gap-[14px] rounded-[10px] border border-[#d0e7e3] bg-white px-[12px] text-left hover:border-[#8ccbc4] hover:bg-[#f8fbfa]"
                        onClick={() => selectBuilding(item.id)}
                      >
                        {teamCount > 0 && <span className="construction-owned-badge" aria-label={`У ${team.name}: ${teamCount} шт.`}><Building2 size={17} aria-hidden="true" />{teamCount}</span>}
                        <BuildingArt building={item} />
                        <span className="min-w-0">
                          <strong className="block text-[21px] font-black leading-tight">
                            {item.name}
                          </strong>
                          <b className="mt-[6px] block text-[23px]">
                            {money(item.currentPrice)}
                          </b>
                          <small className="mt-[6px] block text-[16px] text-[#61759b]">
                            {item.category} · {remaining ? `свободно ${remaining} из ${item.lotLimit}` : "лоты закончились"}
                          </small>
                          <small className={`block text-[16px] font-bold ${item.incomePerCycle < 0 ? "text-rose-600" : "text-[#168b55]"}`}>
                            {item.incomePerCycle > 0 ? "+" : ""}{money(item.incomePerCycle)} / цикл
                          </small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="mx-auto max-w-[740px]">
                <div className="construction-form-heading flex items-center gap-[20px]">
                  <button type="button" className="flex items-center gap-[7px] text-[19px] font-bold text-[#40a89c]" onClick={() => setView("catalog")}>
                    <ArrowLeft className="size-[24px]" /> Каталог объектов
                  </button>
                  <h2 className="text-[27px] font-black">Новый объект · {team.name}</h2>
                </div>
                <div className="construction-form mt-[13px] grid gap-[10px]">
                  <div className="construction-type-picker">
                    <span>Тип объекта</span>
                    <button className="construction-selected-type" type="button" onClick={() => { setResourceFilter("Все"); setPickerOpen(true); }} aria-label={`Выбрать тип объекта. Сейчас: ${building.name}`}>
                      <BuildingArt building={building} />
                      <span className="construction-selected-type-copy"><strong>{building.name}</strong><small className={building.incomePerCycle < 0 ? "is-negative" : ""}>{building.incomePerCycle > 0 ? "+" : ""}{money(building.incomePerCycle)} чистого дохода за цикл</small></span>
                      {ownedCount > 0 && <span className="construction-owned-badge construction-owned-badge--selected" aria-label={`У ${team.name}: ${ownedCount} шт.`}><Building2 size={17} aria-hidden="true" />{ownedCount}</span>}
                      <span className="construction-selected-type-action">Изменить <ChevronRight size={22} /></span>
                    </button>
                  </div>
                  <label>
                    <span>Количество</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max={available}
                      step="1"
                      value={quantityInput}
                      onChange={(event) => setQuantityInput(event.target.value)}
                    />
                  </label>
                  <div className="construction-form-row">
                    <span>Доступно лотов</span>
                    <strong>{available}{permitCount ? ` · разрешений ${permitCount}` : ""}</strong>
                  </div>
                  <div className="construction-form-row">
                    <span>Цена по каталогу</span>
                    <strong>{money(marketPrice)}</strong>
                  </div>
                  <label>
                    <span>Цена сделки за объект, ₽</span>
                    <input type="number" inputMode="numeric" min="1" max="1000000" step="1" value={priceInput} aria-label="Цена сделки за объект, рублей" onChange={(event) => { setPriceInput(event.target.value); setNotice(""); }} />
                  </label>
                  <div className="construction-form-row"><span>Чистый доход со следующего цикла</span><strong className={totalIncome < 0 ? "is-negative" : ""}>{validDeal ? `${totalIncome > 0 ? "+" : ""}${money(totalIncome)} / цикл` : "—"}</strong></div>
                </div>
                {building.code === "PARK" && <p className="mt-[9px] text-[16px] text-[#61759b]">Парк также добавляет по 500 ₽ дохода одному Дому и Кафе команды.</p>}
                <div className="construction-total mt-[16px] rounded-[10px] bg-[#edf7f5] p-[16px]">
                  <h4 className="text-[20px] font-black">Расчёт наличными</h4>
                  <div className="mt-[11px] flex items-center justify-between gap-[8px] text-[19px]">
                    <span>
                      {validDeal
                        ? quantity
                        : "—"}{" "}
                      шт. × {money(unitPrice)}
                    </span>
                    <strong className="text-[27px] text-[#40a89c]">
                      {validDeal
                        ? money(total)
                        : "—"}
                    </strong>
                  </div>
                </div>
                <p className="mt-[8px] text-[15px] text-[#61759b]">Электронный баланс команды не списывается.</p>
                {!validDeal && (
                  <p
                    role="alert"
                    className="mt-[10px] text-[17px] text-rose-600"
                  >
                    {available === 0 ? "Лоты этого здания закончились." : !/^\d+$/.test(priceInput.trim()) || unitPrice < 1 || unitPrice > 1_000_000 ? "Укажите цену сделки от 1 до 1 000 000 ₽ за объект." : `Укажите количество от 1 до ${available}.`}
                  </p>
                )}
                {clock?.kind === "NEGOTIATION" && <p className="mt-[10px] text-[17px] text-[#61759b]">Во время переговоров покупки приостановлены.</p>}
                <div className="construction-deal-actions">
                  <button type="button" className="construction-purchase-action" disabled={!validDeal || busy || (live && clock?.kind !== "CYCLE")} onClick={confirm}>
                    <HardHat size={24} /> Подтвердить строительство
                  </button>
                  {ownedCount > 0 && <button type="button" className="construction-sale-action" disabled={busy || (live && clock?.kind !== "CYCLE")} onClick={openSale}>
                    <HandCoins size={24} /> Продать за наличные
                  </button>}
                </div>
              </div>
            )}
          </section>
        </section>
        {pickerOpen && typeof document !== "undefined" && createPortal(
          <div className="construction-picker-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPickerOpen(false); }}>
            <section className="construction-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="construction-picker-title">
              <header className="construction-picker-header">
                <h2 id="construction-picker-title">Выберите объект</h2>
                <button type="button" onClick={() => setPickerOpen(false)} aria-label="Закрыть" title="Закрыть"><X size={24} /></button>
              </header>
              <nav className="construction-picker-filters" aria-label="Фильтр по категории зданий">
                {categoryFilters.map(({ name, icon: Icon }) => <button key={name} type="button" className={resourceFilter === name ? "is-active" : ""} aria-pressed={resourceFilter === name} onClick={() => setResourceFilter(name)}><Icon size={17} /><span>{name}</span></button>)}
              </nav>
              <div className="construction-picker-grid">
                {buildings.filter((item) => resourceFilter === "Все" || item.category === resourceFilter).map((item) => {
                  return <button key={item.id} type="button" className={building.id === item.id ? "is-selected" : ""} aria-pressed={building.id === item.id} onClick={() => selectBuilding(item.id)}>
                    <BuildingArt building={item} />
                    <span><strong>{item.name}</strong><small>{item.category} · доступно {Math.max(0, item.lotLimit - (builtCounts[item.id] ?? item.initialBuilt)) + permitCount} лота</small><b>{money(item.currentPrice)}</b></span>
                    {building.id === item.id && <Check className="construction-picker-check" size={21} />}
                  </button>;
                })}
              </div>
            </section>
          </div>, document.body,
        )}
        {saleOpen && typeof document !== "undefined" && createPortal(
          <div className="construction-picker-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setSaleOpen(false); }}>
            <section className="construction-sale-dialog" role="dialog" aria-modal="true" aria-labelledby="construction-sale-title">
              <header className="construction-picker-header"><h2 id="construction-sale-title">Продажа · {building.name}</h2><button type="button" onClick={() => setSaleOpen(false)} disabled={busy} aria-label="Закрыть" title="Закрыть"><X size={24} /></button></header>
              <p className="construction-sale-team">{team.name} · в собственности {ownedCount} шт.</p>
              <label><span>Количество</span><input type="number" inputMode="numeric" min="1" max={ownedCount} step="1" value={saleQuantityInput} onChange={(event) => { setSaleQuantityInput(event.target.value); setSaleError(""); }} /></label>
              <label><span>Цена за объект, ₽</span><input type="number" inputMode="numeric" min="1" max="1000000" step="1" value={salePriceInput} onChange={(event) => { setSalePriceInput(event.target.value); setSaleError(""); }} /></label>
              <p className="construction-sale-reference">Выкуп по каталогу: {money(building.buyoutPrice)} за объект</p>
              <div className="construction-sale-total"><span>Выплатить наличными</span><strong>{validSale ? money(saleTotal) : "—"}</strong></div>
              <p className="construction-sale-hint">Электронный баланс команды не меняется.</p>
              {saleError && <p role="alert" className="construction-sale-error">{saleError}</p>}
              {!validSale && <p role="alert" className="construction-sale-error">Укажите количество от 1 до {ownedCount} и цену от 1 до 1 000 000 ₽.</p>}
              <button type="button" className="construction-sale-confirm" disabled={!validSale || busy || (live && clock?.kind !== "CYCLE")} onClick={confirmSale}><HandCoins size={22} /> Подтвердить продажу</button>
            </section>
          </div>, document.body,
        )}
      </AtmScaleFrame>
    </main>
  );
}
