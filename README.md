# Я В ДЕЛЕ — БПТ (Бизнес-платформа)

Игровая платформа для бизнес-турнира: команды управляют компаниями, взаимодействуют
с городскими службами (банк, биржа, медиа, наука, карьера, градостроительство),
выполняют городские тендеры и получают достижения.

## Стек

- **apps/api** — NestJS + Prisma + PostgreSQL + Socket.IO (порт 3001)
- **apps/web** — Next.js 16 (App Router) + Tailwind (порт 3002)
- **packages/shared** — общие zod-схемы
- **scripts** — dev-прокси, сиды, интеграционные тесты, публичный туннель

## Быстрый старт

Самый простой путь — **`start-game.bat`** (двойной клик): поднимет базу, приложение и
туннель, создаст сессию, если её нет, и напечатает ссылку и коды всех ролей.

Остановить: **`stop-game.bat`**. Только коды (без запуска): **`admin-code.bat`**.

Вручную:

```bash
npm install
copy .env.example .env      # затем заполнить SESSION_SECRET и PLAYER_JOIN_CODE_PEPPER
docker start skyline-pg     # PostgreSQL на localhost:5432
npm run db:create           # создать skyline_dev / skyline_test / skyline_shadow
npm run prisma:generate
npm run prisma:migrate
npm run dev                 # api + web + proxy
```

Открыть: **http://localhost:8080**

## Роли и вход

| Роль | Вход | Код |
|---|---|---|
| Организатор | `/admin/login` | команда `create` |
| Игроки | `/` | 5-значный код сессии |
| Игротехи станций | `/admin/login` | 6-значный код станции |
| Службы платформы | `/service-login` | 6-значный код службы |
| Проектор | `/projector/login` | 6-значный код проектора |

Коды организатора и служб — в панели организатора, раздел «Доступы» / вкладка «Коды служб».
Восстановить код админа из БД: `npm run codes:admin` (или `admin-code.bat`).

## Полезные команды

```bash
npm run codes            # все коды активной сессии
npm run codes:admin      # только код админа
npm run access           # ссылка + коды всех ролей
npm run start:game       # запуск без bat-файла
npm run stop:game        # остановка без bat-файла
npm run data:import      # перечитать тендеры из Google Docs
npm run data:sheets      # перечитать профессии/достижения/здания из таблицы
npm run data:sheets:seed # залить справочники в БД
npm run test:platform    # интеграционный тест всех модулей платформы
npm run test:tenders     # интеграционный тест городских тендеров
npm run test:sheets      # проверка данных из таблицы
npm run public           # публичный доступ через Cloudflare-туннель
npm run db:reset-sessions
```

## Данные из регламента

`scripts/data/*.json` — выгрузка из Google-таблицы организаторов:

- `city-tenders.json` — 100 городских тендеров (10 категорий, бюджеты 1500/2500/4000)
- `professions.json` — 19 профессий
- `profession-tasks.json` — 380 заданий (5 + 8 + 7 по уровням)
- `achievements.json` — 14 достижений с формулировками и способом проверки
- `trends.json` — 8 «трендов» магазина
- `team-names.json` — 52 названия команд
- `buildings.json` — 15 зданий: цена, доход, коммуналка, поставщик, лимит города

## Проверка качества

```bash
npm run lint && npm run typecheck && npm test
```
