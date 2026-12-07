# 002_quran

Telegram Mini App для заучивания Корана по методике «Пять».

План разработки и принятые решения: [PLAN.md](PLAN.md). Запуск: [SETUP.md](SETUP.md).

- `backend/` — сервер (FastAPI): вход через Telegram, профиль, вебхук бота. Тесты: `cd backend && pip install -r requirements-dev.txt && pytest`.
- `webapp/` — Mini App (HTML/JS), казахский и русский. Тесты: `cd webapp && node --test tests/quran.test.js`.
