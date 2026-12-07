# Запуск (всё с телефона, бесплатно)

Порядок: бот → база → сервер → Mini App. Каждый шаг делается в браузере телефона.

## 1. Бот в Telegram (@BotFather)
1. Откройте в Telegram чат с **@BotFather** (с синей галочкой) и нажмите «Start».
2. Отправьте `/newbot`.
3. Введите имя бота, например: `Хифз Коран`.
4. Введите адрес бота на латинице, он должен заканчиваться на `bot`, например: `hifz_quran_kz_bot`.
5. BotFather пришлёт **токен** вида `1234567890:AAH...`. Это пароль от бота:
   никому его не пересылайте и не отправляйте в чат с Claude. Он понадобится в шаге 3.

## 2. База данных (Supabase)
1. Зарегистрируйтесь на https://supabase.com (можно через GitHub).
2. New project → имя `quran`, придумайте пароль базы (сохраните его), регион — ближайший (например, Frankfurt).
3. Когда проект создан: кнопка **Connect** → вкладка **Session pooler** → скопируйте строку подключения
   (`postgresql://postgres.xxxx:[YOUR-PASSWORD]@...pooler.supabase.com:5432/postgres`)
   и вставьте вместо `[YOUR-PASSWORD]` пароль базы. Это `DATABASE_URL`.

## 3. Сервер (Render)
1. Зарегистрируйтесь на https://render.com через GitHub и дайте доступ к репозиторию `002_quran`.
2. New → **Blueprint** → выберите `002_quran`. Render найдёт файл `render.yaml`.
3. Заполните переменные:
   - `BOT_TOKEN` — токен из шага 1;
   - `DATABASE_URL` — строка из шага 2;
   - `WEBAPP_URL` — адрес Mini App из шага 4 (сначала можно оставить пустым и дописать потом);
   - `CORS_ORIGINS` — тот же адрес Mini App (или `*` на время теста).
   `WEBHOOK_SECRET` и `CRON_SECRET` Render создаст сам.
4. После запуска сервер получит адрес вида `https://quran-api-xxxx.onrender.com`.
   Проверка: откройте `.../health`, должно быть `{"ok":true}`.
   Сервер сам подключит бота к себе при запуске.

## 4. Mini App (Vercel)
1. Зарегистрируйтесь на https://vercel.com через GitHub.
2. Add New → Project → `002_quran` → в **Root Directory** выберите папку `webapp` → Deploy.
3. Получите адрес вида `https://002-quran.vercel.app`.
4. В файле `webapp/config.js` должен стоять адрес сервера из шага 3 (это сделает Claude).
5. Вернитесь в Render и впишите адрес Mini App в `WEBAPP_URL` и `CORS_ORIGINS`, затем Manual Deploy.

## 5. Напоминания (cron-job.org, бесплатно)
Бот рассылает напоминания, когда сервер раз в час получает сигнал. Заодно это не даёт бесплатному серверу засыпать.
1. В Render откройте сервис → Environment → скопируйте значение `CRON_SECRET`.
2. Зарегистрируйтесь на https://cron-job.org.
3. Create cronjob:
   - URL: `https://<адрес сервера>/api/cron/remind?key=<CRON_SECRET>`
   - Schedule: каждый час (Every hour, в 0 минут).
   - Advanced → Request method: `POST`.
4. Сохраните. Время напоминания каждый выбирает сам в настройках приложения (по умолчанию 20:00).

## 6. Проверка
Откройте своего бота в Telegram → `/start` → кнопка «Открыть заучивание».
Должно появиться приветствие и настройки (язык, чтец, стартовая страница).

Бесплатный сервер на Render засыпает без активности: первый ответ после паузы может идти до минуты.

## Если Render пишет «password authentication failed for user postgres»

1. В Supabase: Project Settings → Database → Reset database password. Придумайте пароль из букв и цифр.
2. Supabase → Connect → **Session pooler** → скопируйте строку. Имя пользователя в ней должно быть вида `postgres.<буквы проекта>`, а адрес `...pooler.supabase.com:5432`.
3. Вставьте новый пароль вместо `[YOUR-PASSWORD]` (квадратные скобки можно оставить или убрать, сервер их уберёт сам).
4. Render → Environment → `DATABASE_URL` → вставьте строку → Save → Manual Deploy.
В логе Render при старте видно строку `Database: postgresql+asyncpg://<пользователь>:***@<адрес>`, по ней можно проверить пользователя и адрес.

## Экран «Ученики» (только для владельца)

1. В приложении: главный экран → Настройки, внизу строка «Ваш Telegram ID: …». Запомните число.
2. Render → сервис quran-api → Environment → Add Environment Variable: `ADMIN_IDS` = это число (несколько через запятую).
3. Save Changes, дождаться перезапуска, закрыть и открыть приложение. На главном экране появится кнопка «Ученики».
Доступ проверяет сервер по Telegram ID, другие пользователи этот экран не видят и данные получить не могут.
