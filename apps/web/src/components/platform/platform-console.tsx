"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, BadgeCheck, Briefcase, Building2, Coins, GraduationCap, Handshake,
  KeyRound, Landmark, Map as MapIcon, Megaphone, Newspaper, RefreshCw, Send,
  ShieldCheck, ShoppingCart, Sparkles, Trophy, Users, Wallet,
} from "lucide-react";
import { api, getAccess, clearAccess } from "../../lib/lobby-client";

type Role = "ORGANIZER" | "PLAYER" | "SERVICE" | "STAFF";
type Access = { token: string; sessionId: string; role: Role };
type ServiceRole =
  | "SUPERADMIN" | "BANK_ADMIN" | "SHOP_ADMIN" | "SCIENCE_ADMIN" | "MEDIA_ADMIN" | "SMM"
  | "CAREER_ADMIN" | "CAREER_HEAD" | "INVESTOR" | "INVESTOR_ADMIN" | "ADMINISTRATION_ADMIN"
  | "CITYBUILD_ADMIN" | "INSPECTOR" | "SERVICE" | "FINANCE";

type TabKey =
  | "bank" | "tenders" | "projects" | "career" | "media" | "shop" | "map"
  | "science" | "professions" | "inspections" | "appeals" | "investments" | "achievements" | "staff"
  | "notifications" | "codes";

const SERVICE_LABELS: Record<ServiceRole, string> = {
  SUPERADMIN: "Супер-администратор",
  BANK_ADMIN: "Банк",
  SHOP_ADMIN: "Магазин",
  SCIENCE_ADMIN: "Наука",
  MEDIA_ADMIN: "Медиа",
  SMM: "SMM",
  CAREER_ADMIN: "Карьера",
  CAREER_HEAD: "Собеседования",
  INVESTOR: "Инвестор",
  INVESTOR_ADMIN: "Фонд инвестиций",
  ADMINISTRATION_ADMIN: "Администрация",
  CITYBUILD_ADMIN: "Градостроительство",
  INSPECTOR: "Инспектор",
  SERVICE: "Городская служба",
  FINANCE: "Финансы",
};

const TABS: { key: TabKey; title: string; icon: typeof Wallet; serviceRoles: ServiceRole[]; player: boolean }[] = [
  { key: "bank", title: "Банк", icon: Landmark, serviceRoles: ["BANK_ADMIN", "SUPERADMIN", "FINANCE"], player: true },
  { key: "tenders", title: "Тендеры", icon: Trophy, serviceRoles: ["ADMINISTRATION_ADMIN", "SUPERADMIN"], player: true },
  { key: "projects", title: "Проекты", icon: Building2, serviceRoles: ["ADMINISTRATION_ADMIN", "CITYBUILD_ADMIN", "SUPERADMIN"], player: true },
  { key: "career", title: "Карьера", icon: GraduationCap, serviceRoles: ["CAREER_ADMIN", "CAREER_HEAD", "SUPERADMIN"], player: true },
  { key: "professions", title: "Профессии", icon: GraduationCap, serviceRoles: ["CAREER_ADMIN", "CAREER_HEAD", "SUPERADMIN"], player: true },
  { key: "media", title: "Медиа", icon: Newspaper, serviceRoles: ["MEDIA_ADMIN", "SMM", "SUPERADMIN"], player: true },
  { key: "shop", title: "Магазин", icon: ShoppingCart, serviceRoles: ["SHOP_ADMIN", "SUPERADMIN"], player: true },
  { key: "map", title: "Карта", icon: MapIcon, serviceRoles: ["CITYBUILD_ADMIN", "SUPERADMIN"], player: true },
  { key: "science", title: "Наука", icon: Sparkles, serviceRoles: ["SCIENCE_ADMIN", "SUPERADMIN"], player: false },
  { key: "inspections", title: "Проверки", icon: ShieldCheck, serviceRoles: ["INSPECTOR", "SUPERADMIN"], player: false },
  { key: "appeals", title: "Обращения", icon: Megaphone, serviceRoles: ["ADMINISTRATION_ADMIN", "SUPERADMIN"], player: true },
  { key: "investments", title: "Инвестиции", icon: Coins, serviceRoles: ["INVESTOR", "INVESTOR_ADMIN", "SUPERADMIN", "FINANCE"], player: true },
  { key: "achievements", title: "Достижения", icon: Trophy, serviceRoles: ["SUPERADMIN"], player: true },
  { key: "staff", title: "Команда", icon: Users, serviceRoles: [], player: false },
  { key: "notifications", title: "Уведомления", icon: Activity, serviceRoles: [], player: true },
  { key: "codes", title: "Коды служб", icon: KeyRound, serviceRoles: [], player: false },
];

const money = (value: number) => new Intl.NumberFormat("ru-RU").format(value) + " ₽";
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

type TeamRow = { id: string; name: string; electronicBalance: number };
type RowItem = {
  id: string;
  teamName?: string;
  status?: string;
  title?: string;
  subject?: string;
  result?: string;
  fineAmount?: number;
  operationType?: string;
  amountSigned?: number;
  body?: string;
  readAt?: string | null;
  createdAt?: string;
  quantity?: number;
  totalPrice?: number;
};
type LoanAppRow = RowItem & { principal: number; quarters: number; rateBasisPoints: number };
type LoanRow = RowItem & { remaining: number };
type TransferRow = RowItem & { fromName: string; toName: string; amount: number; reversedAt: string | null };
type BankData = { applications: LoanAppRow[]; loans: LoanRow[]; transfers: TransferRow[]; settings: { rateBasisPoints?: number; terms?: number[] }; teams: TeamRow[] };
type CareerData = { jobs: (RowItem & { profession: string; level: string; salary: number })[]; applications: RowItem[] };
type OfferRow = RowItem & { fromName: string; toName: string; profession: string; salary: number };
type InterviewRow = RowItem & { profession: string; targetLevel: string };
type MediaData = { prices: Record<string, number>; requests: MediaRequestRow[] };
type ShopData = { products: (RowItem & { name: string; category: string; price: number; stock: number; active: boolean })[]; purchases: PurchaseRow[] };
type MapData = { tiles: { id: string; x: number; y: number; district: string; status: string }[]; placements: (RowItem & { objectTypeCode: string })[] };
type AchievementsData = { items: AchievementRow[]; awards: { achievementId: string }[] };
type CorporationRow = { id: string; name: string; balance: number; members: unknown[] };
type DealRow = RowItem & { amount: number; returnPerCycle: number; cycles: number };
type ServiceCodeRow = { serviceRole: ServiceRole; code: string; used: boolean; online: boolean };
type TenderCatalogRow = {
  id: string; number: number; category: string; title: string; budget: number;
  difficulty: string; task: string; taken: boolean; bidsCount: number;
  myBid: { id: string; status: string; solution: string } | null;
};
type TenderBidRow = {
  id: string; status: string; payout: number; solution: string; teamName: string;
  createdAt: string; reviewerNote: string | null;
  catalog: { number: number; title: string; budget: number } | null;
};
type TenderData = { catalog: TenderCatalogRow[]; bids: TenderBidRow[] };
type ProfessionRow = { id: string; code: string; name: string; category: string; description: string; bonus: string };
type ProfessionTaskRow = { id: string; professionCode: string; professionName: string; level: number; number: number; task: string; answer: string; bonus: string };
type ProfessionsData = { professions: ProfessionRow[]; tasks: ProfessionTaskRow[]; awardedAchievementIds: string[] };
type AchievementRow = { id: string; code: string; title: string; description: string; playerFormula: string; checkMethod: string; confirmedBy: string; awardMode: string; points: number };
type ScienceData = {
  patents: { id: string; teamName: string; name: string; industry: string; duration: number; coefficient: number; registeredQuarter: number; objectLabel: string | null }[];
  objectTypes: { code: string; label: string; category: string; incomePerCycle: number }[];
};
type TxRow = { id: string; teamName: string; operationType: string; amountSigned: number };
type ProjectRow = RowItem & { title: string; teamName: string; budget: number };
type MediaRequestRow = RowItem & { title: string; kind: string; price: number };
type PurchaseRow = { id: string; quantity: number; totalPrice: number };
type InspectionRow = RowItem & { teamName: string; result: string; fineAmount: number };
type AppealRow = RowItem & { subject: string; teamName: string; status: string };
type NotificationRow = { id: string; title: string; body: string; readAt: string | null; createdAt: string };

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-[#e2ecf0] bg-white p-4 shadow-sm ${className}`}>{children}</section>;
}

function Title({ icon: Icon, children, hint }: { icon: typeof Wallet; children: React.ReactNode; hint?: string }) {
  return (
    <div className="mb-3 flex items-start gap-2">
      <Icon size={20} className="mt-0.5 text-[#40a89c]" />
      <div>
        <h2 className="text-base font-bold text-[#071632]">{children}</h2>
        {hint && <p className="text-xs text-[#61759b]">{hint}</p>}
      </div>
    </div>
  );
}

function Field({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-xs font-semibold text-[#61759b]">
      {label}
      <input {...props} className="mt-1 h-10 w-full rounded-lg border border-[#d0e7e3] px-3 text-sm font-medium text-[#071632] outline-none focus:border-[#40a89c]" />
    </label>
  );
}

function Button({ children, tone = "primary", ...props }: { children: React.ReactNode; tone?: "primary" | "ghost" | "danger" } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const tones = {
    primary: "bg-[#40a89c] text-white hover:bg-[#37958a]",
    ghost: "border border-[#d0e7e3] text-[#0b4a44] hover:bg-[#f2faf8]",
    danger: "bg-rose-600 text-white hover:bg-rose-700",
  };
  return <button {...props} className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-bold disabled:opacity-50 ${tones[tone]}`}>{children}</button>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-[#f6faf9] px-3 py-4 text-center text-sm text-[#61759b]">{children}</p>;
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#eef5f4] px-3 py-2 text-sm">{children}</div>;
}

export function PlatformConsole() {
  const [access, setAccess] = useState<Access | null>(null);
  const [serviceRole, setServiceRole] = useState<ServiceRole | null>(null);
  const [tab, setTab] = useState<TabKey>("notifications");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const stored = getAccess();
    if (!stored) { setError("Войдите в сессию"); return; }
    setAccess(stored);
    void api<{ role: Role; serviceRole: ServiceRole | null }>("/auth/me", { token: stored.token })
      .then((state) => {
        setServiceRole(state.serviceRole ?? null);
        if (state.role === "SERVICE" && state.serviceRole) {
          const first = TABS.find((item) => item.serviceRoles.includes(state.serviceRole!));
          if (first) setTab(first.key);
        } else if (state.role === "ORGANIZER") {
          setTab("codes");
        }
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Не удалось загрузить сессию"));
  }, []);

  const call = useCallback(async <T,>(path: string, options: { method?: string; body?: unknown } = {}) => {
    if (!access) throw new Error("Нет доступа");
    setBusy(true); setError("");
    try { return await api<T>(path, { ...options, token: access.token }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Операция не выполнена"); throw cause; }
    finally { setBusy(false); }
  }, [access]);

  const visibleTabs = useMemo(() => {
    if (!access) return [];
    if (access.role === "ORGANIZER") return TABS;
    if (access.role === "PLAYER") return TABS.filter((item) => item.player);
    if (!serviceRole) return [];
    return TABS.filter((item) => item.serviceRoles.includes(serviceRole) || item.key === "notifications");
  }, [access, serviceRole]);

  const caption = access?.role === "ORGANIZER" ? "Организатор" : access?.role === "PLAYER" ? "Игрок" : serviceRole ? SERVICE_LABELS[serviceRole] : "Служба";

  return (
    <main className="min-h-svh bg-[#f1f1f1] text-[#071632]">
      <div className="mx-auto min-h-svh max-w-[900px] bg-[#fbfdfd]">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-[#e2ecf0] bg-white px-4 py-3">
          <div>
            <div className="text-lg font-extrabold leading-none">БПТ</div>
            <div className="text-[11px] font-semibold text-[#61759b]">{caption}</div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => void (access && api("/auth/me", { token: access.token }).then(() => setError(""))) } className="rounded-lg border border-[#d0e7e3] p-2 text-[#0b4a44]" title="Обновить"><RefreshCw size={16} /></button>
            <button onClick={() => { clearAccess(); window.location.href = "/"; }} className="rounded-lg border border-[#d0e7e3] px-3 py-1.5 text-xs font-bold text-[#0b4a44]">Выйти</button>
          </div>
        </header>

        <nav className="flex gap-1 overflow-x-auto border-b border-[#e2ecf0] bg-white px-2 py-2">
          {visibleTabs.map(({ key, title, icon: Icon }) => (
            <button key={key} onClick={() => setTab(key)} className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${tab === key ? "bg-[#40a89c] text-white" : "text-[#61759b] hover:bg-[#f2faf8]"}`}>
              <Icon size={14} />{title}
            </button>
          ))}
        </nav>

        <div className="space-y-4 px-4 py-5">
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
          {!access ? <Card><Empty>Войдите, чтобы открыть панель</Empty></Card> : (
            <>
              {tab === "bank" && <BankSection access={access} call={call} busy={busy} />}
              {tab === "tenders" && <TendersSection access={access} call={call} busy={busy} />}
              {tab === "projects" && <ProjectsSection access={access} call={call} busy={busy} />}
              {tab === "career" && <CareerSection access={access} call={call} busy={busy} />}
              {tab === "professions" && <ProfessionsSection access={access} call={call} />}
              {tab === "media" && <MediaSection access={access} call={call} busy={busy} />}
              {tab === "shop" && <ShopSection access={access} call={call} busy={busy} />}
              {tab === "map" && <MapSection access={access} call={call} busy={busy} />}
              {tab === "science" && <ScienceSection call={call} />}
              {tab === "inspections" && <InspectionSection call={call} busy={busy} />}
              {tab === "appeals" && <AppealsSection access={access} call={call} busy={busy} />}
              {tab === "investments" && <InvestmentSection access={access} call={call} busy={busy} />}
              {tab === "achievements" && <AchievementsSection access={access} call={call} busy={busy} />}
              {tab === "notifications" && <NotificationsSection call={call} />}
              {tab === "codes" && <CodesSection call={call} busy={busy} />}
            </>
          )}
        </div>
      </div>
    </main>
  );
}

type Call = <T,>(path: string, options?: { method?: string; body?: unknown }) => Promise<T>;

/* ---------------- Банк ---------------- */

function BankSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const isStaff = access.role !== "PLAYER";
  const [data, setData] = useState<BankData | null>(null);
  const [principal, setPrincipal] = useState("50000");
  const [quarters, setQuarters] = useState("3");
  const [purpose, setPurpose] = useState("");
  const [rate, setRate] = useState("1000");
  const [fromTeam, setFromTeam] = useState("");
  const [toTeam, setToTeam] = useState("");
  const [amount, setAmount] = useState("10000");

  const load = useCallback(async () => {
    if (!isStaff) return;
    const result = await call<typeof data>("/bank/overview");
    setData(result);
    if (result?.settings?.rateBasisPoints !== undefined) setRate(String(result.settings.rateBasisPoints));
  }, [call, isStaff]);

  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      <Card>
        <Title icon={Landmark} hint={isStaff ? "Заявки, клиенты, ставки и переводы" : "Заявка на кредит и переводы"}>Банк</Title>
        {access.role === "PLAYER" && (
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="Сумма кредита" value={principal} onChange={(event) => setPrincipal(event.target.value)} inputMode="numeric" />
            <Field label="Срок (циклов)" value={quarters} onChange={(event) => setQuarters(event.target.value)} inputMode="numeric" />
            <Field label="Цель" value={purpose} onChange={(event) => setPurpose(event.target.value)} placeholder="Например, расширение" />
          </div>
        )}
        {access.role === "PLAYER" && (
          <div className="mt-3">
            <Button disabled={busy} onClick={() => void call("/bank/applications", { method: "POST", body: { principal: Number(principal), quarters: Number(quarters), purpose, idempotencyKey: uuid() } }).then(() => setPurpose("")).catch(() => {})}>
              <Send size={15} />Отправить заявку
            </Button>
          </div>
        )}
        {isStaff && data && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg bg-[#f6faf9] p-3">
              <div className="text-xs font-semibold text-[#61759b]">Заявок на рассмотрении</div>
              <div className="text-2xl font-extrabold">{data.applications.filter((item) => item.status === "PENDING").length}</div>
            </div>
            <div className="rounded-lg bg-[#f6faf9] p-3">
              <div className="text-xs font-semibold text-[#61759b]">Действующих кредитов</div>
              <div className="text-2xl font-extrabold">{data.loans.filter((item) => item.remaining > 0).length}</div>
            </div>
          </div>
        )}
      </Card>

      {isStaff && data && (
        <>
          <Card>
            <Title icon={BadgeCheck}>Заявки на кредит</Title>
            <div className="space-y-2">
              {!data.applications.length && <Empty>Заявок нет</Empty>}
              {data.applications.map((item) => (
                <Row key={item.id}>
                  <span className="font-semibold">{item.teamName}</span>
                  <span>{money(item.principal)} · {item.quarters} цикл.</span>
                  <span className={`rounded px-2 py-0.5 text-xs font-bold ${item.status === "PENDING" ? "bg-amber-100 text-amber-800" : item.status === "APPROVED" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-700"}`}>{item.status}</span>
                  {item.status === "PENDING" && (
                    <span className="flex gap-1">
                      <Button tone="primary" disabled={busy} onClick={() => void call(`/bank/applications/${item.id}/decide`, { method: "POST", body: { decision: "APPROVE" } }).then(load).catch(() => {})}>Одобрить</Button>
                      <Button tone="danger" disabled={busy} onClick={() => void call(`/bank/applications/${item.id}/decide`, { method: "POST", body: { decision: "REJECT" } }).then(load).catch(() => {})}>Отклонить</Button>
                    </span>
                  )}
                </Row>
              ))}
            </div>
          </Card>

          <Card>
            <Title icon={Activity}>Кредитные ставки</Title>
            <div className="flex items-end gap-2">
              <Field label="Ставка, базисные пункты (1000 = 10%)" value={rate} onChange={(event) => setRate(event.target.value)} inputMode="numeric" />
              <Button disabled={busy} onClick={() => void call("/bank/settings", { method: "PATCH", body: { rateBasisPoints: Number(rate) } }).then(load).catch(() => {})}>Сохранить</Button>
            </div>
            <p className="mt-2 text-xs text-[#61759b]">Действует для новых заявок. Текущая: {((data.settings.rateBasisPoints ?? 1000) / 100).toFixed(1)}% за цикл</p>
          </Card>

          <Card>
            <Title icon={Handshake}>Переводы между счетами</Title>
            <div className="grid gap-2 sm:grid-cols-4">
              <label className="block text-xs font-semibold text-[#61759b]">Списать с
                <select value={fromTeam} onChange={(event) => setFromTeam(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-[#d0e7e3] px-2 text-sm">
                  <option value="">—</option>
                  {data.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
              </label>
              <label className="block text-xs font-semibold text-[#61759b]">Зачислить
                <select value={toTeam} onChange={(event) => setToTeam(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-[#d0e7e3] px-2 text-sm">
                  <option value="">—</option>
                  {data.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
              </label>
              <Field label="Сумма" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="numeric" />
              <div className="flex items-end"><Button disabled={busy || !fromTeam || !toTeam} onClick={() => void call("/transfers", { method: "POST", body: { fromTeamId: fromTeam, toTeamId: toTeam, amount: Number(amount), idempotencyKey: uuid() } }).then(load).catch(() => {})}>Перевести</Button></div>
            </div>
            <div className="mt-3 space-y-2">
              {!data.transfers.length && <Empty>Переводов нет</Empty>}
              {data.transfers.map((item) => (
                <Row key={item.id}>
                  <span>{item.fromName} → {item.toName}</span>
                  <span className="font-semibold">{money(item.amount)}</span>
                  {item.reversedAt ? <span className="text-xs font-bold text-rose-600">отменён</span> : <Button tone="ghost" disabled={busy} onClick={() => void call(`/transfers/${item.id}/reverse`, { method: "POST" }).then(load).catch(() => {})}>Отменить</Button>}
                </Row>
              ))}
            </div>
          </Card>

          <Card>
            <Title icon={Wallet}>Журнал операций</Title>
            <Transactions call={call} />
          </Card>
        </>
      )}
    </>
  );
}

function Transactions({ call }: { call: Call }) {
  const [items, setItems] = useState<TxRow[]>([]);
  useEffect(() => { void call<TxRow[]>("/bank/transactions").then(setItems).catch(() => {}); }, [call]);
  if (!items.length) return <Empty>Операций нет</Empty>;
  return (
    <div className="max-h-72 space-y-1 overflow-y-auto">
      {items.map((item) => (
        <div key={item.id} className="flex items-center justify-between gap-2 border-b border-[#f2f7f6] py-1 text-xs">
          <span className="font-semibold">{item.teamName}</span>
          <span className="text-[#61759b]">{item.operationType}</span>
          <span className={item.amountSigned >= 0 ? "font-bold text-emerald-700" : "font-bold text-rose-600"}>{item.amountSigned >= 0 ? "+" : ""}{money(item.amountSigned)}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------------- Городские тендеры ---------------- */

function TendersSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [data, setData] = useState<TenderData | null>(null);
  const [category, setCategory] = useState("Все");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(() => call<TenderData>("/city-tenders").then(setData), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  const categories = useMemo(() => ["Все", ...new Set((data?.catalog ?? []).map((item) => item.category))], [data]);
  const visible = (data?.catalog ?? []).filter((item) => category === "Все" || item.category === category);
  const pending = (data?.bids ?? []).filter((bid) => bid.status === "PENDING");

  return (
    <>
      {isStaff && (
        <Card>
          <Title icon={Trophy} hint="Заявки компаний на городские тендеры">Заявки на проверке</Title>
          <div className="space-y-2">
            {!pending.length && <Empty>Заявок нет</Empty>}
            {pending.map((bid) => (
              <div key={bid.id} className="rounded-lg border border-[#eef5f4] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm">{bid.teamName}</strong>
                  <span className="text-xs text-[#61759b]">№{bid.catalog?.number} {bid.catalog?.title} · {money(bid.catalog?.budget ?? 0)}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-[#0b4a44]">{bid.solution}</p>
                <div className="mt-2 flex gap-1">
                  <Button disabled={busy} onClick={() => void call("/city-tenders/bids/" + bid.id + "/decide", { method: "POST", body: { decision: "APPROVE" } }).then(load).catch(() => {})}>Выплатить бюджет</Button>
                  <Button tone="danger" disabled={busy} onClick={() => void call("/city-tenders/bids/" + bid.id + "/decide", { method: "POST", body: { decision: "REJECT" } }).then(load).catch(() => {})}>Отклонить</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <Title icon={Trophy} hint="100 тендеров от Администрации города">Каталог тендеров</Title>
        <select value={category} onChange={(event) => setCategory(event.target.value)} className="mb-3 h-9 w-full rounded-lg border border-[#d0e7e3] px-2 text-sm">
          {categories.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <div className="space-y-2">
          {visible.map((item) => (
            <div key={item.id} className="rounded-lg border border-[#eef5f4] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">№{item.number} · {item.title}</strong>
                <span className="rounded bg-[#eef5f4] px-2 py-0.5 text-xs font-bold">{money(item.budget)} · {item.difficulty}</span>
              </div>
              <p className="mt-1 text-xs text-[#61759b]">{item.task}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#61759b]">{item.category}</span>
                {item.taken && <span className="rounded bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">выигран</span>}
                {!item.taken && item.bidsCount > 0 && <span className="rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-800">заявок: {item.bidsCount}</span>}
                {item.myBid && <span className="rounded bg-[#eef5f4] px-2 py-0.5 font-bold">моя заявка: {item.myBid.status}</span>}
              </div>
              {access.role === "PLAYER" && !item.taken && !item.myBid && (
                <div className="mt-2 space-y-2">
                  <textarea
                    value={drafts[item.id] ?? ""}
                    onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                    placeholder="Опишите решение по тендеру"
                    className="h-20 w-full rounded-lg border border-[#d0e7e3] p-2 text-xs outline-none focus:border-[#40a89c]"
                  />
                  <Button
                    disabled={busy || (drafts[item.id] ?? "").trim().length < 10}
                    onClick={() => void call("/city-tenders/bids", { method: "POST", body: { catalogId: item.id, solution: drafts[item.id], idempotencyKey: uuid() } }).then(() => { setDrafts((current) => ({ ...current, [item.id]: "" })); return load(); }).catch(() => {})}
                  >
                    Подать заявку
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Проекты ---------------- */

function ProjectsSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [items, setItems] = useState<ProjectRow[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [budget, setBudget] = useState("50000");
  const [grant, setGrant] = useState("0");
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(() => call<ProjectRow[]>("/projects").then(setItems), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      {access.role === "PLAYER" && (
        <Card>
          <Title icon={Building2} hint="Проект отправляется на рассмотрение администрации">Новый проект</Title>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Название" value={title} onChange={(event) => setTitle(event.target.value)} />
            <Field label="Бюджет" value={budget} onChange={(event) => setBudget(event.target.value)} inputMode="numeric" />
          </div>
          <div className="mt-2"><Field label="Описание" value={description} onChange={(event) => setDescription(event.target.value)} /></div>
          <div className="mt-3"><Button disabled={busy || !title} onClick={() => void call("/projects", { method: "POST", body: { title, description, budget: Number(budget), idempotencyKey: uuid() } }).then(() => { setTitle(""); setDescription(""); return load(); }).catch(() => {})}>Отправить проект</Button></div>
        </Card>
      )}
      <Card>
        <Title icon={Building2}>Реестр проектов</Title>
        <div className="space-y-2">
          {!items.length && <Empty>Проектов нет</Empty>}
          {items.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.title}</span>
              <span className="text-xs text-[#61759b]">{item.teamName} · {money(item.budget)}</span>
              <span className={`rounded px-2 py-0.5 text-xs font-bold ${item.status === "PENDING" ? "bg-amber-100 text-amber-800" : item.status === "APPROVED" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-700"}`}>{item.status}</span>
              {isStaff && item.status === "PENDING" && (
                <span className="flex items-center gap-1">
                  <input value={grant} onChange={(event) => setGrant(event.target.value)} className="h-8 w-20 rounded border border-[#d0e7e3] px-2 text-xs" placeholder="грант" inputMode="numeric" />
                  <Button disabled={busy} onClick={() => void call(`/projects/${item.id}/decide`, { method: "POST", body: { decision: "APPROVE", grantAmount: Number(grant) } }).then(load).catch(() => {})}>Одобрить</Button>
                  <Button tone="danger" disabled={busy} onClick={() => void call(`/projects/${item.id}/decide`, { method: "POST", body: { decision: "REJECT" } }).then(load).catch(() => {})}>Отклонить</Button>
                </span>
              )}
            </Row>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Карьера ---------------- */

function CareerSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [data, setData] = useState<CareerData | null>(null);
  const [offers, setOffers] = useState<OfferRow[]>([]);
  const [interviews, setInterviews] = useState<InterviewRow[]>([]);
  const [title, setTitle] = useState("");
  const [profession, setProfession] = useState("");
  const [salary, setSalary] = useState("20000");
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(async () => {
    setData(await call<CareerData>("/career/jobs"));
    setOffers(await call<OfferRow[]>("/career/offers", { method: "POST", body: {} }));
    setInterviews(await call<InterviewRow[]>("/career/interviews", { method: "POST", body: {} }));
  }, [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      {isStaff && (
        <Card>
          <Title icon={Briefcase}>Новая вакансия</Title>
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="Название" value={title} onChange={(event) => setTitle(event.target.value)} />
            <Field label="Профессия" value={profession} onChange={(event) => setProfession(event.target.value)} />
            <Field label="Зарплата" value={salary} onChange={(event) => setSalary(event.target.value)} inputMode="numeric" />
          </div>
          <div className="mt-3"><Button disabled={busy || !title || !profession} onClick={() => void call("/career/jobs", { method: "POST", body: { title, profession, salary: Number(salary) } }).then(() => { setTitle(""); setProfession(""); return load(); }).catch(() => {})}>Опубликовать</Button></div>
        </Card>
      )}
      <Card>
        <Title icon={GraduationCap}>Вакансии</Title>
        <div className="space-y-2">
          {!data?.jobs.length && <Empty>Вакансий нет</Empty>}
          {data?.jobs.map((job) => (
            <Row key={job.id}>
              <span className="font-semibold">{job.title}</span>
              <span className="text-xs text-[#61759b]">{job.profession} · {job.level} · {money(job.salary)}</span>
              <span className="rounded bg-[#eef5f4] px-2 py-0.5 text-xs font-bold">{job.status}</span>
              {access.role === "PLAYER" && job.status === "OPEN" && (
                <Button disabled={busy} onClick={() => void call(`/career/jobs/${job.id}/apply`, { method: "POST", body: { idempotencyKey: uuid() } }).then(load).catch(() => {})}>Откликнуться</Button>
              )}
            </Row>
          ))}
        </div>
      </Card>
      <Card>
        <Title icon={Users}>Заявки на вакансии</Title>
        <div className="space-y-2">
          {!data?.applications.length && <Empty>Заявок нет</Empty>}
          {data?.applications.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.teamName}</span>
              <span className={`rounded px-2 py-0.5 text-xs font-bold ${item.status === "PENDING" ? "bg-amber-100 text-amber-800" : item.status === "APPROVED" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-700"}`}>{item.status}</span>
              {isStaff && item.status === "PENDING" && (
                <span className="flex gap-1">
                  <Button disabled={busy} onClick={() => void call(`/career/applications/${item.id}/decide`, { method: "POST", body: { decision: "APPROVE" } }).then(load).catch(() => {})}>Принять</Button>
                  <Button tone="danger" disabled={busy} onClick={() => void call(`/career/applications/${item.id}/decide`, { method: "POST", body: { decision: "REJECT" } }).then(load).catch(() => {})}>Отказать</Button>
                </span>
              )}
            </Row>
          ))}
        </div>
      </Card>
      <Card>
        <Title icon={Handshake}>Офферы</Title>
        <div className="space-y-2">
          {!offers.length && <Empty>Офферов нет</Empty>}
          {offers.map((item) => (
            <Row key={item.id}>
              <span>{item.fromName} → {item.toName}</span>
              <span className="text-xs text-[#61759b]">{item.profession} · {money(item.salary)}</span>
              <span className="rounded bg-[#eef5f4] px-2 py-0.5 text-xs font-bold">{item.status}</span>
              {access.role === "PLAYER" && item.status === "PENDING" && (
                <span className="flex gap-1">
                  <Button disabled={busy} onClick={() => void call(`/career/offers/${item.id}/decide`, { method: "POST", body: { decision: "ACCEPT" } }).then(load).catch(() => {})}>Принять</Button>
                  <Button tone="danger" disabled={busy} onClick={() => void call(`/career/offers/${item.id}/decide`, { method: "POST", body: { decision: "DECLINE" } }).then(load).catch(() => {})}>Отклонить</Button>
                </span>
              )}
            </Row>
          ))}
        </div>
      </Card>
      <Card>
        <Title icon={GraduationCap}>Собеседования</Title>
        <div className="space-y-2">
          {!interviews.length && <Empty>Собеседований нет</Empty>}
          {interviews.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.teamName}</span>
              <span className="text-xs text-[#61759b]">{item.profession} → {item.targetLevel}</span>
              <span className="rounded bg-[#eef5f4] px-2 py-0.5 text-xs font-bold">{item.status}</span>
              {isStaff && item.status === "PENDING" && (
                <span className="flex gap-1">
                  <Button disabled={busy} onClick={() => void call(`/career/interviews/${item.id}/decide`, { method: "POST", body: { decision: "PASS" } }).then(load).catch(() => {})}>Сдал</Button>
                  <Button tone="danger" disabled={busy} onClick={() => void call(`/career/interviews/${item.id}/decide`, { method: "POST", body: { decision: "FAIL" } }).then(load).catch(() => {})}>Не сдал</Button>
                </span>
              )}
            </Row>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Профессии и задания ---------------- */

function ProfessionsSection({ access, call }: { access: Access; call: Call }) {
  const [data, setData] = useState<ProfessionsData | null>(null);
  const [professionCode, setProfessionCode] = useState("");
  const [level, setLevel] = useState(0);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(() => {
    return call<ProfessionsData>("/professions", { method: "POST", body: { ...(professionCode ? { professionCode } : {}), ...(level ? { level } : {}) } }).then(setData);
  }, [call, professionCode, level]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  const current = data?.professions.find((p) => p.code === professionCode);

  return (
    <>
      <Card>
        <Title icon={GraduationCap} hint="19 профессий, 380 заданий по уровням">Профессии</Title>
        <select value={professionCode} onChange={(event) => setProfessionCode(event.target.value)} className="mb-2 h-9 w-full rounded-lg border border-[#d0e7e3] px-2 text-sm">
          <option value="">Все профессии</option>
          {data?.professions.map((p) => <option key={p.code} value={p.code}>{p.name} · {p.category}</option>)}
        </select>
        <div className="flex gap-1">
          {[0, 1, 2, 3].map((value) => (
            <button key={value} onClick={() => setLevel(value)} className={`rounded-lg px-3 py-1 text-xs font-bold ${level === value ? "bg-[#40a89c] text-white" : "border border-[#d0e7e3] text-[#61759b]"}`}>
              {value === 0 ? "Все уровни" : `Уровень ${value}`}
            </button>
          ))}
        </div>
        {current && (
          <div className="mt-3 rounded-lg bg-[#f6faf9] p-3 text-xs text-[#0b4a44]">
            <p className="font-semibold">{current.name}</p>
            {current.description && <p className="mt-1 text-[#61759b]">{current.description}</p>}
            {current.bonus && <p className="mt-1"><strong>Усиление:</strong> {current.bonus}</p>}
          </div>
        )}
      </Card>

      <Card>
        <Title icon={Briefcase}>Задания ({data?.tasks.length ?? 0})</Title>
        <div className="space-y-2">
          {!data?.tasks.length && <Empty>Заданий нет</Empty>}
          {data?.tasks.map((t) => (
            <div key={t.id} className="rounded-lg border border-[#eef5f4] p-3">
              <button onClick={() => setOpenTask(openTask === t.id ? null : t.id)} className="flex w-full items-start justify-between gap-2 text-left">
                <span className="text-sm font-semibold text-[#071632]">{t.professionName} · ур.{t.level} · №{t.number}</span>
                <span className="shrink-0 rounded bg-[#eef5f4] px-2 py-0.5 text-[10px] font-bold">{openTask === t.id ? "скрыть" : "открыть"}</span>
              </button>
              <p className="mt-1 text-xs text-[#61759b]">{t.task.slice(0, 160)}{t.task.length > 160 ? "…" : ""}</p>
              {openTask === t.id && (
                <div className="mt-2 space-y-2 border-t border-[#eef5f4] pt-2 text-xs">
                  <p><strong>Задание:</strong> {t.task}</p>
                  {t.answer && <p className="text-[#0b4a44]"><strong>Ответ и критерии:</strong> {t.answer}</p>}
                  {t.bonus && <p className="text-[#61759b]"><strong>Усиление:</strong> {t.bonus}</p>}
                  {isStaff && <p className="text-[10px] text-[#61759b]">Оценку выставляет Карьерный центр</p>}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Медиа ---------------- */

function MediaSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [data, setData] = useState<MediaData | null>(null);
  const [kind, setKind] = useState("post");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [price, setPrice] = useState("5000");
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(() => call<typeof data>("/media").then(setData), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      {access.role === "PLAYER" && (
        <Card>
          <Title icon={Newspaper} hint="Публикация появится после модерации">Заказать публикацию</Title>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-[#61759b]">Тип
              <select value={kind} onChange={(event) => setKind(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-[#d0e7e3] px-2 text-sm">
                {["post", "news", "interview", "report"].map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
            <Field label="Заголовок" value={title} onChange={(event) => setTitle(event.target.value)} />
            <Field label="Текст" value={body} onChange={(event) => setBody(event.target.value)} />
          </div>
          <p className="mt-2 text-xs text-[#61759b]">Стоимость: {money(data?.prices[kind] ?? 0)}</p>
          <div className="mt-3"><Button disabled={busy || !title} onClick={() => void call("/media/requests", { method: "POST", body: { kind, title, body, idempotencyKey: uuid() } }).then(() => { setTitle(""); setBody(""); return load(); }).catch(() => {})}>Отправить</Button></div>
        </Card>
      )}
      {isStaff && (
        <Card>
          <Title icon={Newspaper}>Цены публикаций</Title>
          <div className="flex items-end gap-2">
            <label className="block text-xs font-semibold text-[#61759b]">Тип
              <select value={kind} onChange={(event) => setKind(event.target.value)} className="mt-1 h-10 rounded-lg border border-[#d0e7e3] px-2 text-sm">
                {["post", "news", "interview", "report"].map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
            <Field label="Цена" value={price} onChange={(event) => setPrice(event.target.value)} inputMode="numeric" />
            <Button disabled={busy} onClick={() => void call("/media/prices", { method: "PATCH", body: { kind, price: Number(price) } }).then(load).catch(() => {})}>Сохранить</Button>
          </div>
        </Card>
      )}
      <Card>
        <Title icon={Newspaper}>Заявки и публикации</Title>
        <div className="space-y-2">
          {!data?.requests.length && <Empty>Заявок нет</Empty>}
          {data?.requests.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.title}</span>
              <span className="text-xs text-[#61759b]">{item.teamName} · {item.kind} · {money(item.price)}</span>
              <span className={`rounded px-2 py-0.5 text-xs font-bold ${item.status === "PENDING" ? "bg-amber-100 text-amber-800" : item.status === "PUBLISHED" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-700"}`}>{item.status}</span>
              {isStaff && item.status === "PENDING" && (
                <span className="flex gap-1">
                  <Button disabled={busy} onClick={() => void call(`/media/requests/${item.id}/decide`, { method: "POST", body: { decision: "APPROVE" } }).then(load).catch(() => {})}>Опубликовать</Button>
                  <Button tone="danger" disabled={busy} onClick={() => void call(`/media/requests/${item.id}/decide`, { method: "POST", body: { decision: "REJECT" } }).then(load).catch(() => {})}>Отклонить</Button>
                </span>
              )}
            </Row>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Магазин ---------------- */

function ShopSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [data, setData] = useState<ShopData | null>(null);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("1000");
  const [stock, setStock] = useState("10");
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(() => call<typeof data>("/shop").then(setData), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      {isStaff && (
        <Card>
          <Title icon={ShoppingCart}>Новый товар</Title>
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="Название" value={name} onChange={(event) => setName(event.target.value)} />
            <Field label="Цена" value={price} onChange={(event) => setPrice(event.target.value)} inputMode="numeric" />
            <Field label="Остаток" value={stock} onChange={(event) => setStock(event.target.value)} inputMode="numeric" />
          </div>
          <div className="mt-3"><Button disabled={busy || !name} onClick={() => void call("/shop/products", { method: "POST", body: { name, price: Number(price), stock: Number(stock) } }).then(() => { setName(""); return load(); }).catch(() => {})}>Добавить</Button></div>
        </Card>
      )}
      <Card>
        <Title icon={ShoppingCart}>Витрина</Title>
        <div className="space-y-2">
          {!data?.products.length && <Empty>Товаров нет</Empty>}
          {data?.products.filter((item) => item.active).map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.name}</span>
              <span className="text-xs text-[#61759b]">{item.category} · {money(item.price)} · остаток {item.stock}</span>
              {access.role === "PLAYER" && item.stock > 0 && (
                <Button disabled={busy} onClick={() => void call(`/shop/products/${item.id}/buy`, { method: "POST", body: { quantity: 1, idempotencyKey: uuid() } }).then(load).catch(() => {})}>Купить</Button>
              )}
              {isStaff && <Button tone="ghost" disabled={busy} onClick={() => void call("/shop/products", { method: "POST", body: { action: "DELETE", id: item.id } }).then(load).catch(() => {})}>Снять</Button>}
            </Row>
          ))}
        </div>
      </Card>
      {!!data?.purchases.length && (
        <Card>
          <Title icon={Activity}>Покупки</Title>
          <div className="space-y-1">
            {data.purchases.map((item) => (
              <div key={item.id} className="flex justify-between border-b border-[#f2f7f6] py-1 text-xs">
                <span>{item.quantity} шт.</span><span className="font-bold">{money(item.totalPrice)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

/* ---------------- Карта ---------------- */

function MapSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [data, setData] = useState<MapData | null>(null);
  const [tile, setTile] = useState("");
  const [objectType, setObjectType] = useState("HOUSE");
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(() => call<typeof data>("/map").then(setData), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      {isStaff && (
        <Card>
          <Title icon={MapIcon} hint="Создаёт сетку участков для сессии">Инициализировать карту</Title>
          <Button disabled={busy} onClick={() => void call("/map/seed", { method: "POST", body: {} }).then(load).catch(() => {})}>Создать 8×6</Button>
        </Card>
      )}
      <Card>
        <Title icon={MapIcon}>Участки</Title>
        {!data?.tiles.length ? <Empty>Карта ещё не создана</Empty> : (
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(...data.tiles.map((item) => item.x)) + 1}, minmax(0, 1fr))` }}>
            {data.tiles.map((item) => (
              <button key={item.id} onClick={() => setTile(item.id)} className={`aspect-square rounded border text-[10px] font-bold ${tile === item.id ? "border-[#40a89c] bg-[#e6f6f3]" : item.status === "BUILT" ? "border-emerald-200 bg-emerald-50" : item.status === "RESERVED" ? "border-amber-200 bg-amber-50" : "border-[#e2ecf0] bg-white"}`}>
                {item.x},{item.y}
              </button>
            ))}
          </div>
        )}
      </Card>
      {access.role === "PLAYER" && (
        <Card>
          <Title icon={Building2}>Заявка на размещение</Title>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-[#61759b]">Участок
              <select value={tile} onChange={(event) => setTile(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-[#d0e7e3] px-2 text-sm">
                <option value="">—</option>
                {data?.tiles.filter((item) => item.status === "FREE").map((item) => <option key={item.id} value={item.id}>{item.x},{item.y} · {item.district}</option>)}
              </select>
            </label>
            <Field label="Тип здания" value={objectType} onChange={(event) => setObjectType(event.target.value)} />
            <div className="flex items-end"><Button disabled={busy || !tile} onClick={() => void call("/map/placements", { method: "POST", body: { tileId: tile, objectTypeCode: objectType, idempotencyKey: uuid() } }).then(load).catch(() => {})}>Отправить</Button></div>
          </div>
        </Card>
      )}
      <Card>
        <Title icon={Building2}>Заявки на размещение</Title>
        <div className="space-y-2">
          {!data?.placements.length && <Empty>Заявок нет</Empty>}
          {data?.placements.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.teamName}</span>
              <span className="text-xs text-[#61759b]">{item.objectTypeCode}</span>
              <span className="rounded bg-[#eef5f4] px-2 py-0.5 text-xs font-bold">{item.status}</span>
              {isStaff && item.status === "PENDING" && (
                <span className="flex gap-1">
                  <Button disabled={busy} onClick={() => void call(`/map/placements/${item.id}/decide`, { method: "POST", body: { decision: "APPROVE" } }).then(load).catch(() => {})}>Одобрить</Button>
                  <Button tone="danger" disabled={busy} onClick={() => void call(`/map/placements/${item.id}/decide`, { method: "POST", body: { decision: "REJECT" } }).then(load).catch(() => {})}>Отклонить</Button>
                </span>
              )}
            </Row>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Наука ---------------- */

function ScienceSection({ call }: { call: Call }) {
  const [data, setData] = useState<ScienceData | null>(null);
  const load = useCallback(() => call<ScienceData>("/platform/science").then(setData), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      <Card>
        <Title icon={Sparkles} hint="Патенты, зарегистрированные игротехом науки">Патенты</Title>
        <div className="space-y-2">
          {!data?.patents.length && <Empty>Патентов пока нет</Empty>}
          {data?.patents.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.name}</span>
              <span className="text-xs text-[#61759b]">{item.teamName} · {item.industry} · цикл {item.registeredQuarter}</span>
              <span className="rounded bg-[#eef5f4] px-2 py-0.5 text-xs font-bold">×{(1 + item.coefficient).toFixed(2)}</span>
            </Row>
          ))}
        </div>
      </Card>
      <Card>
        <Title icon={Building2}>Каталог отраслей</Title>
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {data?.objectTypes.map((item) => (
            <div key={item.code} className="flex justify-between border-b border-[#f2f7f6] py-1 text-xs">
              <span className="font-semibold">{item.label || item.code}</span>
              <span className="text-[#61759b]">{item.category} · {money(item.incomePerCycle)}/цикл</span>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Проверки ---------------- */

function InspectionSection({ call, busy }: { call: Call; busy: boolean }) {
  const [items, setItems] = useState<InspectionRow[]>([]);
  const [teamId, setTeamId] = useState("");
  const [result, setResult] = useState("OK");
  const [comment, setComment] = useState("");
  const [fine, setFine] = useState("5000");

  const load = useCallback(async () => {
    setItems(await call<InspectionRow[]>("/inspections", { method: "POST", body: {} }));
  }, [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      <Card>
        <Title icon={ShieldCheck}>Новая проверка</Title>
        <div className="grid gap-2 sm:grid-cols-4">
          <Field label="ID команды" value={teamId} onChange={(event) => setTeamId(event.target.value)} placeholder="uuid" />
          <label className="block text-xs font-semibold text-[#61759b]">Результат
            <select value={result} onChange={(event) => setResult(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-[#d0e7e3] px-2 text-sm">
              <option value="OK">Нарушений нет</option>
              <option value="VIOLATION">Нарушение</option>
            </select>
          </label>
          <Field label="Штраф" value={fine} onChange={(event) => setFine(event.target.value)} inputMode="numeric" />
          <Field label="Комментарий" value={comment} onChange={(event) => setComment(event.target.value)} />
        </div>
        <div className="mt-3"><Button disabled={busy || !teamId} onClick={() => void call("/inspections", { method: "POST", body: { action: "CREATE", teamId, result, comment, fineAmount: Number(fine), idempotencyKey: uuid() } }).then(load).catch(() => {})}>Зафиксировать</Button></div>
      </Card>
      <Card>
        <Title icon={ShieldCheck}>История проверок</Title>
        <div className="space-y-2">
          {!items.length && <Empty>Проверок нет</Empty>}
          {items.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.teamName}</span>
              <span className={`rounded px-2 py-0.5 text-xs font-bold ${item.result === "VIOLATION" ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-800"}`}>{item.result}</span>
              {item.fineAmount > 0 && <span className="text-xs font-bold text-rose-600">−{money(item.fineAmount)}</span>}
            </Row>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Обращения ---------------- */

function AppealsSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [items, setItems] = useState<AppealRow[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(() => call<AppealRow[]>("/appeals", { method: "POST", body: {} }).then(setItems), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      {access.role === "PLAYER" && (
        <Card>
          <Title icon={Megaphone}>Обращение к мэру</Title>
          <Field label="Тема" value={subject} onChange={(event) => setSubject(event.target.value)} />
          <div className="mt-2"><Field label="Текст" value={body} onChange={(event) => setBody(event.target.value)} /></div>
          <div className="mt-3"><Button disabled={busy || !subject} onClick={() => void call("/appeals", { method: "POST", body: { action: "CREATE", subject, body, idempotencyKey: uuid() } }).then(() => { setSubject(""); setBody(""); return load(); }).catch(() => {})}>Отправить</Button></div>
        </Card>
      )}
      <Card>
        <Title icon={Megaphone}>Обращения</Title>
        <div className="space-y-2">
          {!items.length && <Empty>Обращений нет</Empty>}
          {items.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.subject}</span>
              <span className="text-xs text-[#61759b]">{item.teamName}</span>
              <span className={`rounded px-2 py-0.5 text-xs font-bold ${item.status === "PENDING" ? "bg-amber-100 text-amber-800" : item.status === "RESOLVED" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-700"}`}>{item.status}</span>
              {isStaff && item.status === "PENDING" && (
                <span className="flex gap-1">
                  <Button disabled={busy} onClick={() => void call(`/appeals/${item.id}/decide`, { method: "POST", body: { decision: "RESOLVE", response: "Рассмотрено" } }).then(load).catch(() => {})}>Решить</Button>
                  <Button tone="danger" disabled={busy} onClick={() => void call(`/appeals/${item.id}/decide`, { method: "POST", body: { decision: "REJECT", response: "Отклонено" } }).then(load).catch(() => {})}>Отклонить</Button>
                </span>
              )}
            </Row>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Инвестиции ---------------- */

function InvestmentSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [corps, setCorps] = useState<CorporationRow[]>([]);
  const [deals, setDeals] = useState<DealRow[]>([]);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("10000");

  const load = useCallback(async () => {
    setCorps(await call<CorporationRow[]>("/corporations", { method: "POST", body: {} }));
    setDeals(await call<DealRow[]>("/portfolio"));
  }, [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <>
      {access.role === "PLAYER" && (
        <Card>
          <Title icon={Building2}>Создать корпорацию</Title>
          <div className="flex items-end gap-2">
            <Field label="Название" value={name} onChange={(event) => setName(event.target.value)} />
            <Button disabled={busy || !name} onClick={() => void call("/corporations", { method: "POST", body: { action: "CREATE", name } }).then(() => { setName(""); return load(); }).catch(() => {})}>Создать</Button>
          </div>
        </Card>
      )}
      <Card>
        <Title icon={Coins}>Корпорации</Title>
        <div className="space-y-2">
          {!corps.length && <Empty>Корпораций нет</Empty>}
          {corps.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{item.name}</span>
              <span className="text-xs text-[#61759b]">баланс {money(item.balance)} · участников {item.members.length}</span>
              {access.role === "PLAYER" && (
                <span className="flex items-center gap-1">
                  <input value={amount} onChange={(event) => setAmount(event.target.value)} className="h-8 w-24 rounded border border-[#d0e7e3] px-2 text-xs" inputMode="numeric" />
                  <Button disabled={busy} onClick={() => void call("/investments", { method: "POST", body: { corporationId: item.id, amount: Number(amount), idempotencyKey: uuid() } }).then(load).catch(() => {})}>Инвестировать</Button>
                </span>
              )}
            </Row>
          ))}
        </div>
      </Card>
      <Card>
        <Title icon={Coins}>Портфель</Title>
        <div className="space-y-2">
          {!deals.length && <Empty>Инвестиций нет</Empty>}
          {deals.map((item) => (
            <Row key={item.id}>
              <span className="font-semibold">{money(item.amount)}</span>
              <span className="text-xs text-[#61759b]">доход {money(item.returnPerCycle)}/цикл · {item.cycles} цикл.</span>
              <span className="rounded bg-[#eef5f4] px-2 py-0.5 text-xs font-bold">{item.status}</span>
            </Row>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Достижения ---------------- */

function AchievementsSection({ access, call, busy }: { access: Access; call: Call; busy: boolean }) {
  const [data, setData] = useState<AchievementsData | null>(null);
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const isStaff = access.role !== "PLAYER";

  const load = useCallback(() => call<AchievementsData>("/achievements", { method: "POST", body: {} }).then(setData), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);
  useEffect(() => {
    if (!isStaff) return;
    void call<{ teams: { id: string; name: string }[] }>("/bank/overview").then((state) => setTeams(state.teams ?? [])).catch(() => {});
  }, [call, isStaff]);

  return (
    <>
      {isStaff && (
        <Card>
          <Title icon={Trophy} hint="Дополнительное достижение сверх регламента">Новое достижение</Title>
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="Код" value={code} onChange={(event) => setCode(event.target.value)} placeholder="FIRST_BUILD" />
            <Field label="Название" value={title} onChange={(event) => setTitle(event.target.value)} />
            <div className="flex items-end"><Button disabled={busy || !code || !title} onClick={() => void call("/achievements", { method: "POST", body: { action: "CREATE", code, title } }).then(() => { setCode(""); setTitle(""); return load(); }).catch(() => {})}>Создать</Button></div>
          </div>
        </Card>
      )}
      <Card>
        <Title icon={Trophy} hint="Регламент: 14 достижений, подтверждает профильная служба">Достижения</Title>
        <div className="space-y-2">
          {!data?.items.length && <Empty>Достижений нет</Empty>}
          {data?.items.map((item) => {
            const awards = data.awards.filter((award) => award.achievementId === item.id).length;
            return (
              <div key={item.id} className="rounded-lg border border-[#eef5f4] p-3">
                <button onClick={() => setOpen(open === item.id ? null : item.id)} className="flex w-full items-start justify-between gap-2 text-left">
                  <span className="text-sm font-semibold text-[#071632]">{item.title}</span>
                  <span className="shrink-0 rounded bg-[#eef5f4] px-2 py-0.5 text-[10px] font-bold">{item.points} очк. · выдано {awards}</span>
                </button>
                {item.playerFormula && <p className="mt-1 text-xs italic text-[#0b4a44]">{item.playerFormula}</p>}
                {open === item.id && (
                  <div className="mt-2 space-y-1 border-t border-[#eef5f4] pt-2 text-xs text-[#61759b]">
                    {item.checkMethod && <p><strong>Как проверить:</strong> {item.checkMethod}</p>}
                    {item.confirmedBy && <p><strong>Кто подтверждает:</strong> {item.confirmedBy}</p>}
                    {item.awardMode && <p><strong>Зачёт:</strong> {item.awardMode}</p>}
                    {isStaff && (
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <select
                          defaultValue=""
                          disabled={busy}
                          onChange={(event) => {
                            const teamId = event.target.value;
                            if (!teamId) return;
                            void call("/achievements", { method: "POST", body: { action: "AWARD", achievementId: item.id, teamId } }).then(load).catch(() => {});
                          }}
                          className="h-8 rounded-lg border border-[#d0e7e3] px-2 text-xs"
                        >
                          <option value="">Выдать команде…</option>
                          {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </>
  );
}

/* ---------------- Уведомления ---------------- */

function NotificationsSection({ call }: { call: Call }) {
  const [items, setItems] = useState<NotificationRow[]>([]);
  const load = useCallback(() => call<NotificationRow[]>("/notifications").then(setItems), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);
  return (
    <Card>
      <div className="mb-3 flex items-center justify-between">
        <Title icon={Activity}>Уведомления</Title>
        <Button tone="ghost" onClick={() => void call("/notifications/read", { method: "POST" }).then(load).catch(() => {})}>Прочитать все</Button>
      </div>
      <div className="space-y-2">
        {!items.length && <Empty>Уведомлений нет</Empty>}
        {items.map((item) => (
          <div key={item.id} className={`rounded-lg border px-3 py-2 ${item.readAt ? "border-[#eef5f4] bg-white" : "border-[#cdeae4] bg-[#f2faf8]"}`}>
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm">{item.title}</strong>
              <span className="text-[10px] text-[#61759b]">{new Date(item.createdAt).toLocaleString("ru-RU")}</span>
            </div>
            {item.body && <p className="text-xs text-[#61759b]">{item.body}</p>}
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ---------------- Коды служб ---------------- */

function CodesSection({ call, busy }: { call: Call; busy: boolean }) {
  const [items, setItems] = useState<ServiceCodeRow[]>([]);
  const load = useCallback(() => call<ServiceCodeRow[]>("/service/codes").then(setItems), [call]);
  useEffect(() => { void load().catch(() => {}); }, [load]);

  return (
    <Card>
      <Title icon={KeyRound} hint="Передайте код ответственному за службу. Код одноразовый; при перевыпуске старый вход сбрасывается">Коды служб</Title>
      <div className="space-y-2">
        {!items.length && <Empty>Коды не найдены</Empty>}
        {items.map((item) => (
          <Row key={item.serviceRole}>
            <span className="font-semibold">{SERVICE_LABELS[item.serviceRole] ?? item.serviceRole}</span>
            <code className="rounded bg-[#f2faf8] px-2 py-1 font-mono text-sm font-bold tracking-wider">{item.code}</code>
            <span className={`rounded px-2 py-0.5 text-xs font-bold ${item.online ? "bg-emerald-100 text-emerald-800" : item.used ? "bg-amber-100 text-amber-800" : "bg-[#eef5f4] text-[#61759b]"}`}>{item.online ? "в сети" : item.used ? "использован" : "свободен"}</span>
            <Button tone="ghost" disabled={busy} onClick={() => void call(`/service/codes/${item.serviceRole}/rotate`, { method: "POST" }).then(load).catch(() => {})}>Перевыпустить</Button>
          </Row>
        ))}
      </div>
      <p className="mt-3 text-xs text-[#61759b]">Вход службы: /service-login. Организатор видит все службы, каждая служба — только свои разделы.</p>
    </Card>
  );
}




