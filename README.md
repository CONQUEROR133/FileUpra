# Одностраничный сайт

Статическая HTML-страница. Для разработки и сборки используется Vite.

## Локальный запуск

Нужны Node.js 24 и pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Сайт откроется по адресу [http://127.0.0.1:5173](http://127.0.0.1:5173). Страница находится в `index.html`.

## Сборка

```sh
pnpm build
pnpm preview
```

Сборка сохраняется в `dist/`. Для её просмотра откройте [http://127.0.0.1:4173](http://127.0.0.1:4173).

## GitHub Pages

После загрузки проекта в репозиторий выберите **GitHub Actions** в **Settings → Pages → Build and deployment → Source**. Затем запустите **Publish to GitHub Pages** вручную во вкладке **Actions** из основной ветки. [Документация GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site#publishing-with-a-custom-github-actions-workflow).

Vite использует относительную базу `./`, поэтому сборка подходит для адреса с именем репозитория в пути. [Документация Vite](https://vite.dev/guide/build#relative-base).
