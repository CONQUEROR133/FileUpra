# УПРА на GitHub Pages через Tailscale

GitHub Pages отдаёт интерфейс. Планшет выполняет расчёты, хранит данные в SQLite и принимает запросы браузера через Tailscale Serve. Локальный сайт на порту 8080 доступен в PhoneBox и по USB.

На сервере добавьте в локальный `.env` параметры для удалённого доступа. Укажите адрес страницы без пути к репозиторию и имя своей учётной записи Tailscale.

```dotenv
FILEUPRA_REMOTE_PORT=8081
FILEUPRA_WEB_ORIGIN=https://conqueror133.github.io
FILEUPRA_TAILSCALE_USER=you@example.com
```

Запустите сервер из папки проекта командой `node --env-file-if-exists=.env server/index.js`. Порт 8081 доступен только на loopback и рассчитан на прокси Tailscale Serve, который подставляет проверенное имя учётной записи.

```sh
tailscale serve --bg http://127.0.0.1:8081
```

В настройках GitHub добавьте переменную репозитория `VITE_API_URL` с HTTPS-адресом из вывода Serve, без суффикса `/api`. Затем запустите **Publish to GitHub Pages** во вкладке Actions. На другом устройстве войдите в Tailscale под указанной учётной записью и откройте страницу УПРА. Если браузер запросит доступ к локальной сети, разрешите его для этой страницы.
