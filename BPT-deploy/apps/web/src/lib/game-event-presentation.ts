import type { LobbySnapshot } from "./lobby-client";

export type GameEventView = NonNullable<LobbySnapshot["gameEvents"]>[number];

export const eventPresentation: Record<string, { title: string; image: string; accent: string; intro: string }> = {
  CITY_GRANT: { title: "Городской грант", image: "/generated/events/city-grant.webp", accent: "#148e78", intro: "Каждая команда получает 1 500 ₽." },
  DEVELOPMENT_PROGRAM: { title: "Программа развития", image: "/generated/events/development-program.webp", accent: "#168f69", intro: "Каждой команде начислят по 500 ₽ в конце двух циклов." },
  CITY_PROJECT: { title: "Общий городской проект", image: "/generated/events/city-project.webp", accent: "#147fa6", intro: "Команды вместе собирают средства на строительство города." },
  PERMIT_AUCTION: { title: "Аукцион разрешения", image: "/generated/events/permit-auction.webp", accent: "#bb790e", intro: "Закрытые ставки за право построить объект сверх лимита." },
  INFORMATION_OUTAGE: { title: "Информационный сбой", image: "/generated/events/information-outage.webp", accent: "#7653a9", intro: "Прогноз дохода скрыт на один цикл для всех команд." },
  CONTRACT_RESET: { title: "Печать не найдена", image: "/generated/events/contract-reset.webp", accent: "#bd4650", intro: "Все поставки и связи аннулированы без штрафа." },
};

export function eventSummary(event: GameEventView, teamId?: string | null) {
  switch (event.code) {
    case "CITY_GRANT": return "На баланс каждой команды начислено 1 500 ₽.";
    case "DEVELOPMENT_PROGRAM": return event.status === "DONE" ? "Выплаты по 500 ₽ завершены для всех команд." : "По 500 ₽ каждой команде в конце этого и следующего циклов.";
    case "CITY_PROJECT":
      if (event.status === "DONE") return event.ownAmount ? "Цель собрана. Ваша команда получила разрешение на один объект сверх лимита." : "Цель собрана. Команды-участники получили разрешения на строительство.";
      if (event.status === "CANCELLED") return "Цель не собрана. Все взносы возвращены командам.";
      return `Собрано ${money(event.totalAmount)} из ${money(event.targetAmount ?? 0)} ₽. Участвуют ${event.participants} команд.`;
    case "PERMIT_AUCTION":
      if (event.status === "TIE") return "Ничья. Финалисты могут повысить ставки в течение минуты.";
      if (event.status === "CANCELLED") return "Аукцион завершён без победителя. Ставки возвращены.";
      if (event.status === "DONE") return event.winnerTeamId === teamId ? "Ваша команда выиграла разрешение на один объект сверх лимита." : "Победитель получил разрешение. Остальные ставки возвращены.";
      return `Идут закрытые ставки. Участвуют ${event.participants} команд.`;
    case "INFORMATION_OUTAGE": return "В этом цикле прогноз дохода скрыт. Баланс и операции доступны.";
    case "CONTRACT_RESET": return "Старые договоры аннулированы. Новые связи начнут действовать со следующего цикла.";
    default: return "Городское событие";
  }
}

export function eventStatus(event: GameEventView) {
  if (event.status === "OPEN") return "Идёт";
  if (event.status === "TIE") return "Дополнительный раунд";
  if (event.status === "CANCELLED") return "Не состоялось";
  return "Завершено";
}

export function money(amount: number) { return new Intl.NumberFormat("ru-RU").format(amount); }
