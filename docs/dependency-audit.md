# Зависимости FileUpra 0.25.1

[Манифест](../package.json) · [Lock-файл](../pnpm-lock.yaml) · [Настройки pnpm](../pnpm-workspace.yaml)

Проверено 21 декабря 2026 года на Node 24.24.0 и pnpm 11.29.1. Для повторной проверки выполните `pnpm install --frozen-lockfile`, `pnpm deps:report`, `pnpm outdated` и `pnpm audit`. При обновлении сверяйте импорты, CLI и ресурсы, которые сборщик находит через `createRequire`.

## Зависимости приложения

| Пакет | В манифесте | В lock-файле | Подтверждение |
| --- | --- | --- | --- |
| `@simplewebauthn/server` | `^14.2.1` | `14.2.1` | [server/webauthn.mjs](../server/webauthn.mjs) переэкспортирует функции регистрации и входа для [access.js](../server/access.js) |
| `@tesseract.js-data/rus` | `^1.0.0` | `1.0.0` | [schedule-ocr-assets.js](../scripts/schedule-ocr-assets.js) находит `4.0.0_best_int/rus.traineddata.gz` и включает словарь в сборку |
| `react` | `19.3.1` | `19.3.1` | Хуки и Fragment в компонентах JSX, в том числе [прогнозе](../src/forecast-view.jsx) и [конструкторе](../src/salary-planner.jsx) |
| `react-dom` | `19.3.1` | `19.3.1` | `createRoot` из `react-dom/client` в тех же двух точках входа |
| `tesseract.js` | `^7.0.0` | `7.0.0` | [schedule-image-names.js](../src/schedule-image-names.js) загружает библиотеку по требованию. Сборка также использует её worker |

## Зависимости разработки

| Пакет | В манифесте | В lock-файле | Подтверждение |
| --- | --- | --- | --- |
| `@eslint/js` | `10.0.1` | `10.0.1` | Базовые правила в [eslint.config.js](../eslint.config.js) |
| `@vitejs/plugin-react` | `6.3.1` | `6.3.1` | `react()` в [vite.config.js](../vite.config.js) |
| `eslint` | `10.17.0` | `10.17.0` | Команда `lint` и [Verify FileUpra](../.github/workflows/ci.yml) |
| `eslint-plugin-react-hooks` | `7.1.1` | `7.1.1` | `rules-of-hooks` и `exhaustive-deps` для `src/**/*.jsx` |
| `globals` | `17.15.0` | `17.15.0` | Имена браузера и Node в [eslint.config.js](../eslint.config.js) |
| `playwright` | `^1.66.1` | `1.66.1` | [Приложение](../scripts/browser-smoke.mjs), [прогноз](../scripts/forecast-smoke.mjs), [зарплата](../scripts/salary-smoke.mjs) |
| `typescript` | `7.1.2` | `7.1.2` | `typecheck` вызывает `tsc -p tsconfig.strict.json` для JS с JSDoc |
| `vite` | `^8.4.5` | `8.4.5` | `dev`, `preview`, `build`, [упаковка WebAuthn](../scripts/pack-server.mjs) и [тест прогноза](../scripts/forecast-smoke.mjs) |
| `vite-plugin-pwa` | `^2.0.0` | `2.0.0` | `VitePWA`, манифест приложения и кэширование в [vite.config.js](../vite.config.js) |
| `vitest` | `^5.1.2` | `5.1.2` | Команда `test` и импорты в 16 [тестовых файлах](../test/) |

## Почему некоторые пакеты отсутствуют в корне

- **Ядро OCR.** [Сборщик ресурсов](../scripts/schedule-ocr-assets.js) создаёт функцию разрешения путей относительно `tesseract.js/package.json`. Она находит `tesseract.js-core@7.0.0` из зависимостей `tesseract.js@7.0.0`. При обновлении важны совместимость и наличие файла `tesseract-core-lstm.wasm.js` по ожидаемому пути. Проверяйте сборку и `test:browser`. Дублировать ядро в корне оснований нет.
- **Workbox и glob.** У `vite-plugin-pwa@2.0.0` разрешены `workbox-build@7.4.1` и `workbox-window@7.4.1`. Для ветки `workbox-build@7.4.1>glob` задано `14.0.7` в `pnpm-workspace.yaml` и в lock-файле. В разделе `allowBuilds` файла `pnpm-workspace.yaml` для `tesseract.js` указано `false`. Фактическая сборка и повторный импорт скриншота без сети прошли с этими настройками. При смене версии Workbox нужно заново проверить применимость точечного переопределения.
- **Среда установки.** `node:sqlite`, `node:http` и другие `node:*` входят в Node.js. PM2 и `termux-wake-lock` используются [скриптом устройства](../scripts/start-termux.sh), Tailscale настраивается отдельно. Chromium — исполняемый файл для Playwright. `FILEUPRA_AXE_PATH` указывает на необязательный локальный скрипт. В поставке нет обязательного импорта `axe-core`.
- **Vite.** pnpm добавил исключение минимального возраста только для версии `8.4.5`. При обновлении Vite пересмотрите эту запись.

## Проверка типов

Команда `pnpm typecheck` запускает TypeScript без генерации файлов. [Конфигурация](../tsconfig.strict.json) охватывает общий календарь, анализ продаж, сводку и модель прогноза, его таблицу в обзоре, форматирование прогноза и зарплаты, распознавание сетки и смен графика и вспомогательные функции интерфейса. Строгая проверка распространяется только на перечисленные модули и их импорты. Остальные файлы проверяются линтером и тестами в пределах их покрытия.
