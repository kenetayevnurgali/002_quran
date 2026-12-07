import httpx
import pytest

from app.config import Settings
from app.main import create_app

from .helpers import BOT_TOKEN, make_init_data

USER = {"id": 7, "first_name": "Нургали", "language_code": "ru"}


class FakeTelegram:
    def __init__(self):
        self.sent = []

    async def send_message(self, chat_id, text, reply_markup=None):
        self.sent.append((chat_id, text, reply_markup))


@pytest.fixture
async def ctx(tmp_path):
    settings = Settings(
        bot_token=BOT_TOKEN,
        webhook_secret="s3cret",
        webapp_url="https://quran.example.app",
        database_url=f"sqlite+aiosqlite:///{tmp_path}/test.db",
        cors_origins=("*",),
        auth_max_age=86400,
        public_url="",
    )
    tg = FakeTelegram()
    app = create_app(settings, telegram=tg)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            yield client, tg


def auth(user=USER):
    return {"Authorization": "tma " + make_init_data(user)}


async def test_health(ctx):
    client, _ = ctx
    assert (await client.get("/health")).json() == {"ok": True}


async def test_first_login_creates_user(ctx):
    client, _ = ctx
    r = await client.post("/api/auth", headers=auth())
    assert r.status_code == 200
    assert r.json() == {
        "id": 7, "first_name": "Нургали", "language": "ru",
        "reciter": "ayyub", "repeats": 5, "start_page": None,
    }


async def test_kazakh_telegram_gets_kazakh(ctx):
    client, _ = ctx
    r = await client.post("/api/auth", headers=auth({"id": 8, "first_name": "А", "language_code": "kk"}))
    assert r.json()["language"] == "kk"


async def test_no_auth_rejected(ctx):
    client, _ = ctx
    assert (await client.get("/api/me")).status_code == 401
    assert (await client.get("/api/me", headers={"Authorization": "tma bad"})).status_code == 401


async def test_update_settings_persist(ctx):
    client, _ = ctx
    r = await client.patch("/api/me", headers=auth(), json={"language": "kk", "reciter": "sudais", "start_page": 8})
    assert r.status_code == 200
    me = (await client.get("/api/me", headers=auth())).json()
    assert (me["language"], me["reciter"], me["start_page"]) == ("kk", "sudais", 8)


async def test_update_rejects_bad_values(ctx):
    client, _ = ctx
    assert (await client.patch("/api/me", headers=auth(), json={"reciter": "nobody"})).status_code == 422
    assert (await client.patch("/api/me", headers=auth(), json={"start_page": 700})).status_code == 422


async def test_users_are_separate(ctx):
    client, _ = ctx
    await client.patch("/api/me", headers=auth(), json={"start_page": 8})
    other = (await client.get("/api/me", headers=auth({"id": 9, "first_name": "B"}))).json()
    assert other["start_page"] is None


async def test_webhook_start_sends_button(ctx):
    client, tg = ctx
    update = {"message": {"text": "/start", "chat": {"id": 7}, "from": {"id": 7, "first_name": "Нургали", "language_code": "kk"}}}
    r = await client.post("/telegram/webhook", json=update, headers={"X-Telegram-Bot-Api-Secret-Token": "s3cret"})
    assert r.status_code == 200
    chat_id, text, markup = tg.sent[0]
    assert chat_id == 7 and "Ассаламу алейкум, Нургали" in text
    assert markup["inline_keyboard"][0][0]["web_app"]["url"] == "https://quran.example.app"


async def test_webhook_rejects_wrong_secret(ctx):
    client, tg = ctx
    r = await client.post("/telegram/webhook", json={}, headers={"X-Telegram-Bot-Api-Secret-Token": "nope"})
    assert r.status_code == 403
    assert tg.sent == []


async def test_startup_registers_webhook(tmp_path):
    class Recorder(FakeTelegram):
        async def setup(self, public_url, secret, webapp_url):
            self.setup_args = (public_url, secret, webapp_url)

    tg = Recorder()
    settings = Settings(
        bot_token=BOT_TOKEN, webhook_secret="s3cret", webapp_url="https://quran.example.app",
        database_url=f"sqlite+aiosqlite:///{tmp_path}/t.db", cors_origins=("*",), auth_max_age=86400,
        public_url="https://api.example.app",
    )
    app = create_app(settings, telegram=tg)
    async with app.router.lifespan_context(app):
        pass
    assert tg.setup_args == ("https://api.example.app", "s3cret", "https://quran.example.app")


async def test_onboarding_marks_known_pages(ctx):
    client, _ = ctx
    r = await client.post("/api/onboarding", headers=auth(), json={"known_pages": [2, 3, 4, 5, 6, 7], "start_page": 8})
    assert r.status_code == 200 and r.json()["start_page"] == 8
    pages = (await client.get("/api/progress", headers=auth())).json()
    assert [p["page"] for p in pages] == [2, 3, 4, 5, 6, 7]
    assert all(p["status"] == "learned" and p["known_before"] for p in pages)


async def test_progress_saves_step_and_finish(ctx):
    client, _ = ctx
    r = await client.put("/api/progress/8", headers=auth(), json={"step": 5})
    assert r.json() == {"page": 8, "status": "learning", "step": 5, "known_before": False}
    r = await client.put("/api/progress/8", headers=auth(), json={"step": 40, "status": "learned"})
    assert r.json()["status"] == "learned"
    pages = (await client.get("/api/progress", headers=auth())).json()
    assert pages == [{"page": 8, "status": "learned", "step": 40, "known_before": False}]


async def test_progress_is_per_user_and_validated(ctx):
    client, _ = ctx
    await client.put("/api/progress/8", headers=auth(), json={"step": 3})
    other = (await client.get("/api/progress", headers=auth({"id": 99, "first_name": "X"}))).json()
    assert other == []
    assert (await client.put("/api/progress/700", headers=auth(), json={"step": 1})).status_code == 422
    assert (await client.put("/api/progress/8", headers=auth(), json={"step": 1, "status": "bad"})).status_code == 422
