# Как развернуть Версию Сани на VPS XDataPlus

Сценарий рассчитан на новый VPS с Ubuntu 24.04 LTS x86‑64, публичным IPv4 и доступом по SSH. С Windows вы отправите файлы игры по зашифрованному соединению. Docker соберёт приложение на VPS и запустит его вместе с PostgreSQL 16. Для игроков Caddy откроет HTTPS на вашем домене. После запуска домашний компьютер можно выключить.

**Главная развилка — шаг 5.** Если хотите сохранить партию и уже выданные пароли, перенесите данные до первого запуска приложения. В пустой базе приложение автоматически создаст новую игру.

Выполняйте блоки по порядку. При ошибке остановитесь на текущем шаге. Держите два окна PowerShell — одно для команд Windows, другое для SSH.

## 1 Подготовьте сервер и домен

На странице XDataPlus выберите «Вектор» для первого развёртывания и репетиции. На момент проверки он стоит 1 050 ₽ в месяц и включает 2 ядра, 4 ГБ RAM, 50 ГБ NVMe и канал 1 Гбит/с. При заказе выберите Ubuntu 24.04 LTS без панели управления. Если сервер уже арендован, проверьте установленную ОС. Следующие команды рассчитаны на чистую Ubuntu. [XDataPlus](https://xdataplus.ru/products/vps_servers/)

Сохраните IP, логин, порт SSH и способ входа из данных заказа. В DNS своего домена создайте запись типа A для поддомена game с IPv4 сервера. Запись AAAA используйте только при настроенном IPv6 на этом VPS. Если в панели есть сетевой фильтр, разрешите входящие TCP на порт SSH, 80 и 443. Порты 31842 и 5432 оставьте закрытыми извне.

Без домена можно пройти шаги 2–6 и проверить игру через SSH.

## 2 Отправьте файлы с Windows

В первом PowerShell заполните переменные. Команды используют встроенные ssh, scp и tar.

```powershell
Set-Location 'D:\Downloads\Go fr\ЯВД\Версия Сани'
$ip = Read-Host 'IPv4 сервера'
$login = Read-Host 'Логин SSH'
$port = [int](Read-Host 'Порт SSH, обычно 22')
$vps = "$login@$ip"
$archive = Join-Path $env:TEMP 'bpt-sanya.tar.gz'

tar -czf $archive Dockerfile compose.yaml .dockerignore package.json package-lock.json server.mjs engine.mjs storage.mjs game-actions.mjs migrate.mjs online.js bpt_platform_exchange_v12.html fonts
if ($LASTEXITCODE -ne 0) { throw 'Ошибка упаковки' }
scp -P $port $archive "${vps}:bpt-sanya.tar.gz"
```

При первом соединении сверьте отпечаток SSH-ключа с данными сервера через консоль провайдера. В архив входят локальные шрифты. База, пароли и файлы соседнего проекта исключены.

Во втором окне войдите на VPS. Подставьте свои значения вместо PORT, LOGIN и IP.

```powershell
ssh -p PORT LOGIN@IP
```

Далее команды с пометкой **VPS** выполняйте в этом SSH-окне. Используйте учётную запись с sudo. Если вошли как root и sudo отсутствует, опускайте слово sudo.

## 3 Установите Docker на VPS

Если `sudo docker compose version` уже работает и Docker Engine установлен, пропустите установку Docker. На чистой Ubuntu выполните следующие команды. [Установка Docker Engine](https://docs.docker.com/engine/install/ubuntu/)

```bash
sudo apt update
sudo apt install -y ca-certificates curl openssl ufw
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
```

На новом VPS разрешите текущий порт SSH до включения файрвола. Последнее число в SSH_CONNECTION — порт на сервере. Оставьте SSH-окно открытым и проверьте повторный вход после включения.

```bash
ssh_port=${SSH_CONNECTION##* }
sudo ufw allow "${ssh_port:?}/tcp" && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
sudo ufw status
```

## 4 Соберите игру и запустите только базу

**VPS.** Пароль базы генерируется один раз. Сохраните файл .env в закрытом хранилище. При обновлениях используйте прежний пароль.

```bash
mkdir -p ~/bpt-sanya
chmod 700 ~/bpt-sanya
cd ~/bpt-sanya
tar -xzf ~/bpt-sanya.tar.gz
(umask 077; set -C; printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)" > .env)
sudo docker compose config --quiet
sudo docker compose build app
sudo docker compose up -d --wait db
sudo docker compose ps
```

Ожидаемый результат — db в состоянии healthy. Если .env уже существует, команда создания откажется его перезаписать.

## 5 Выберите источник партии

### Новая игра

Перейдите к шагу 6. При первом запуске сервер создаст аккаунты и новые пароли.

### Существующая игра в SQLite

Остановите старый сервер на компьютере. Сохраните исходную папку data. Убедитесь, что актуальная партия действительно в game.sqlite. Если игру уже продолжали в PostgreSQL, используйте следующий вариант.

**Windows, первое окно.** Отправьте копию базы и журнал WAL, если он есть.

```powershell
ssh -p $port $vps 'mkdir -m 700 ~/bpt-sanya/legacy'
if ($LASTEXITCODE -ne 0) { throw 'Проверьте каталог legacy на сервере' }
$files = @('.\data\game.sqlite')
if (Test-Path '.\data\game.sqlite-wal') { $files += '.\data\game.sqlite-wal' }
scp -P $port @files "${vps}:bpt-sanya/legacy/"
```

**VPS.** Дайте пользователю контейнера доступ к копии и запустите перенос.

```bash
cd ~/bpt-sanya
sudo chown -R 1000:1000 legacy
sudo docker compose run --rm -v "$PWD/legacy:/legacy" -e BPT_SQLITE=/legacy/game.sqlite app node migrate.mjs
```

Дождитесь сообщения «Перенесена ревизия» с номером. Аккаунты, пароли и состояние партии сохраняются. Если в PostgreSQL уже есть партия, перенос остановится. Сначала сохраните её по шагу 8. Не удаляйте тома для повторной попытки.

### Существующая игра в PostgreSQL

Если локальная партия работает в Compose из этой папки, остановите приложение и создайте дамп. **Windows, первое окно**.

```powershell
docker compose stop app
docker compose exec -T db pg_dump -U bpt -d bpt -Fc -f /tmp/party.dump
docker compose cp db:/tmp/party.dump .\data\party.dump
scp -P $port .\data\party.dump "${vps}:bpt-sanya/party.dump"
```

Для PostgreSQL вне Docker создайте дамп отдельной базы игры командой pg_dump в формате custom и отправьте его тем же scp. **VPS, только в пустую базу**.

```bash
cd ~/bpt-sanya
chmod 600 party.dump
sudo docker compose exec -T db pg_restore --single-transaction --no-owner --no-acl -U bpt -d bpt < party.dump
```

## 6 Запустите приложение и проверьте вход

**VPS.** Если в перенесённой партии истёк таймер, сервер завершит цикл после запуска.

```bash
cd ~/bpt-sanya
sudo docker compose up -d --wait
sudo docker compose ps
curl -fsS http://127.0.0.1:31842/health
```

Оба контейнера должны показывать healthy, проверка — `{"ok":true}`. Для новой партии посмотрите пароль ADMIN в личном терминале.

```bash
sudo docker compose exec app node -p "require('./data/organizer.json').find(u=>u.id==='ADMIN').password"
```

**Windows, первое окно.** Для закрытой проверки запустите туннель и откройте в браузере `http://127.0.0.1:43919`. Войдите и сверьте номер цикла, баланс и последнюю сделку. Затем закройте туннель сочетанием Ctrl+C.

```powershell
ssh -p $port -N -L 127.0.0.1:43919:127.0.0.1:31842 $vps
```

## 7 Откройте игру по HTTPS

**VPS.** Введите своё полное доменное имя, например game.example.ru, без https и пути. Проверьте, что DNS возвращает IPv4 вашего VPS.

```bash
read -rp 'Домен игры: ' domain
getent ahostsv4 "$domain"
```

На чистом сервере установите Caddy. Команды заменят стандартный конфигурационный файл с сохранением копии. Если VPS уже обслуживает сайты, добавьте блок reverse_proxy в действующую конфигурацию отдельно.

```bash
sudo apt install -y caddy
sudo cp -n /etc/caddy/Caddyfile /etc/caddy/Caddyfile.initial
printf '%s {\n    reverse_proxy 127.0.0.1:31842\n}\n' "${domain:?}" | sudo tee /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl enable --now caddy && sudo systemctl reload caddy
curl -fsS "https://$domain/health"
```

Для выпуска сертификата Caddy нужны корректные DNS и доступ снаружи на 80 и 443. При первом запуске повторите проверку через минуту. [Автоматический HTTPS в Caddy](https://caddyserver.com/docs/automatic-https)

Откройте адрес игры с телефона через мобильную сеть. Проверьте вход игрока, меню «Ещё», «Карьеру» и обе карты. Выдавайте каждому игроку только его доступ. Полный экспорт содержит пароли всех аккаунтов.

## 8 Сохраняйте данные и обновляйте приложение

**VPS.** Перед мероприятием и каждым обновлением создавайте дамп. Проверка списка содержимого помогает обнаружить ошибки чтения. Полное восстановление проверяйте на отдельной пустой базе по шагу 5.

```bash
cd ~/bpt-sanya
umask 077
backup="bpt-$(date +%Y%m%d-%H%M%S).dump"
sudo docker compose exec -T db pg_dump -U bpt -Fc bpt > "$backup" &&
sudo docker compose exec -T db pg_restore --list < "$backup" > /dev/null &&
echo "$backup"
```

**Windows.** Скачайте дамп в закрытую папку и сохраните копию вне VPS.

```powershell
$backup = Read-Host 'Имя файла, выведенное сервером'
scp -P $port "${vps}:bpt-sanya/$backup" ".\data\$backup"
```

Для обновления повторите упаковку и отправку из шага 2. На VPS выполните следующие команды вне активной игры. После перезапуска игроки входят заново.

```bash
cd ~/bpt-sanya
tar -xzf ~/bpt-sanya.tar.gz
sudo docker compose build app
sudo docker compose up -d --wait --no-deps app
curl -fsS http://127.0.0.1:31842/health
```

**Команда docker compose down -v удаляет тома с партией.** Для паузы используйте `sudo docker compose stop app`. Таймер активного цикла привязан к реальному времени. Для одной базы запускайте один экземпляр app.

## Если игра не открывается

- **Ошибка сборки или отсутствуют шрифты.** Проверьте, что в ~/bpt-sanya есть fonts/fonts.css, файлы woff2, package-lock.json и .dockerignore.
- **Контейнер перезапускается или возвращается 502.** Из ~/bpt-sanya выполните `sudo docker compose logs --tail=80 app db` и повторите локальную проверку /health.
- **Локальная проверка проходит, HTTPS недоступен.** Проверьте записи A и AAAA, порты 80 и 443, затем `sudo journalctl -u caddy -n 60 --no-pager`.
- **Появилась новая партия вместо прежней.** Остановите app, сохраните дамп и проверьте источник переноса. Исходная SQLite на компьютере остаётся доступной.

