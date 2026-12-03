# Kirokucho

**Kirokucho** — личный медиа-трекер (фильмы, сериалы, аниме, манга, ранобэ) с каталогом, подбором, статистикой, экспортом/импортом (Anixart, MAL, Shikimori, Кинопоиск, JSON-бэкапы) и облачной синхронизацией через Firebase.

## Особенности архитектуры

- **Чистый клиентский стек:** Vanilla HTML / CSS / JS (`index.html`, `style.css`, `mobile.css`, `kiroku_engine.js`, `app_*.js`) без тяжёлых runtime-фреймворков.
- **Сборка и тесты:** Vite (`vite.config.ts` с авто-хэшированием версий ассетов `APP_VER` и копированием статических файлов в `dist/`), TypeScript (`tsconfig.json`) для конфигурации и модульных тестов `node:test` (`src/utils/kirokuEngine.test.ts`).
- **Работа без VPN и офлайн-стойкость:** зеркала TMDB с резервными источниками (TVMaze, iTunes), fallback-постеры, неблокирующая загрузка Firebase SDK, локальное хранилище IndexedDB + `localStorage`.
- **Совместимость с GitHub Pages:** относительные пути `./...` и самодостаточная статика в `dist/`.

## Быстрый старт

**Требования:** Node.js 20+. Серверные API-ключи (включая `GEMINI_API_KEY`) **не нужны**.

```bash
npm install
npm run dev
```

Приложение откроется на `http://localhost:3000`.

## Полезные команды

- `npm test` — запуск модульных тестов (`src/utils/kirokuEngine.test.ts`)
- `npm run lint` — проверка TypeScript-конфигурации и тестов (`tsc --noEmit`)
- `npm run build` — сборка статики в `dist/` для публикации (например, на GitHub Pages)
- `npm run preview` — локальный предпросмотр собранного `dist/`
- `npm run clean` — очистка каталога `dist/`

## Конфигурация и документация

- Подробная спецификация, карта модулей и правила проекта находятся в [`docs/project_spec.md`](docs/project_spec.md).
- Настройки переменных окружения разработчика описаны в [`.env.example`](.env.example).
- Правила доступа Firestore зафиксированы в [`firestore.rules`](firestore.rules).
