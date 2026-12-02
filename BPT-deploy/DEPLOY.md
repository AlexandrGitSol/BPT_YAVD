# Деплой БПТ на Ubuntu VPS

Установите [Docker Engine и плагин Docker Compose](https://docs.docker.com/engine/install/ubuntu/), клонируйте репозиторий и перейдите в его корень. Образы приложений используют Node.js 22 на Debian Bookworm, база — PostgreSQL 15, внутренний прокси — Nginx 1.28.

## Первый запуск

Скопируйте `.env.example` в `.env` и заполните следующие значения.

| Переменная | Значение |
|---|---|
| `POSTGRES_PASSWORD` | Сгенерируйте командой `openssl rand -hex 32`. |
| `DATABASE_URL` | `postgresql://bpt:ПАРОЛЬ@postgres:5432/bpt?schema=public`. Используйте пароль из предыдущей строки. |
| `SESSION_SECRET` | Отдельный секрет из `openssl rand -hex 32`. Сохраните его при обновлениях и восстановлении БД. |
| `PLAYER_JOIN_CODE_PEPPER` | Ещё один секрет из `openssl rand -hex 32`. Сохраните его вместе с `SESSION_SECRET`. |
| `BPT_ORGANIZER_CREATE_CODE` | Закрытый код создания игровых сессий из `openssl rand -hex 16`. |
| `SKYLINE_PUBLIC_BASE_URL` | Внешний HTTPS-адрес, например `https://bpt.example.org`. Для проверки на одной машине используйте `http://localhost:8080`. |

`BPT_HTTP_PORT` и `LOG_LEVEL` по умолчанию равны `8080` и `info`. При смене порта поправьте внешний прокси или локальный URL. Храните `.env` вне Git и ограничьте доступ к файлу через `chmod 600 .env`.

Сборка должна происходить на сервере после создания `.env`. Для первого старта и обновлений выполните:

```bash
docker compose up --build --wait
```

Compose ждёт PostgreSQL, затем контейнер API запускает `prisma migrate deploy` и открывает порт после успешного применения миграций. Данные PostgreSQL и архивы сброса игры хранятся в отдельных именованных томах. При обычном обновлении используйте команду выше. Команда `docker compose down -v` удаляет оба тома.

## Домен и HTTPS

Привяжите DNS-запись к VPS. Встроенный Nginx принимает соединения на `127.0.0.1:8080`. На сервере установите Nginx и Certbot с плагином Nginx. Включите следующий vhost, заменив домен, и выпустите сертификат командой `sudo certbot --nginx -d bpt.example.org --redirect`.

```nginx
map $http_upgrade $bpt_connection_upgrade {
    default upgrade;
    '' close;
}

server {
    listen 80;
    server_name bpt.example.org;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $bpt_connection_upgrade;
        proxy_read_timeout 75s;
        proxy_buffering off;
    }
}
```

Встроенный [конфиг Nginx](./deploy/nginx.conf) направляет `/api/` и `/socket.io/` в NestJS и проксирует WebSocket Upgrade. Next.js получает остальные запросы. HMR используется при разработке.

## Переменные Next.js

Compose передаёт `NEXT_PUBLIC_SAME_ORIGIN=1` через `build.args`. Это единственная используемая клиентская переменная `NEXT_PUBLIC_*`. Фронтенд обращается к `/api` и `/socket.io` на том же домене, с которого загружена страница. Значения `NEXT_PUBLIC_*` встраиваются в `next build`, поэтому изменения клиентских переменных требуют пересборки. Смена домена требует обновления `SKYLINE_PUBLIC_BASE_URL` и внешнего vhost. [Документация Next.js](https://nextjs.org/docs/app/guides/environment-variables).

## Проверка и подготовка игры

```bash
docker compose ps
docker compose exec api ./node_modules/.bin/prisma migrate status
curl -fsS http://127.0.0.1:8080/api/health
curl -fsS 'http://127.0.0.1:8080/socket.io/?EIO=4&transport=polling'
```

Для нового турнира загрузите справочники и создайте игровую сессию. Справочники загружаются из JSON, включённых в образ.

```bash
docker compose exec api node scripts/seed-sheets.mjs
```

Откройте `/admin/login` на своём домене и введите `BPT_ORGANIZER_CREATE_CODE`. Для входа игроков и служб по логину и паролю импортируйте закрытый JSON-список в созданную сессию. Формат описан в [README](./README.md).

```bash
docker compose exec -T api sh -ec 'dir=$(mktemp -d); trap '\''rm -f "$dir/roster.json"; rmdir "$dir"'\'' EXIT; cat > "$dir/roster.json"; node scripts/import-accounts.mjs "$1" "$dir/roster.json"' sh SESSION_ID < roster.json
```

При ошибке запуска проверьте `docker compose logs --tail=100 postgres api web nginx`.
