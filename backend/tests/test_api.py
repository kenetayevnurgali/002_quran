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
        cron_secret="cronkey",
        admin_ids=(99,),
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
        "old_pages_per_day": 2, "remind_hour": 20, "tz_offset_minutes": 300, "reminders_on": True, "is_admin": False,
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
    assert (await client.patch("/api/me", headers=auth(), json={"reciter": "abkar"})).json()["reciter"] == "abkar"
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


async def test_today_plan_checkin_and_review(ctx):
    client, _ = ctx
    await client.post("/api/onboarding", headers=auth(), json={"known_pages": [2, 3, 4], "start_page": 5})
    today = (await client.get("/api/today", headers=auth())).json()
    assert today["checkin_needed"] is True
    assert today["fresh"] == []
    assert [p["page"] for p in today["old"]] == [2, 3]
    assert today["review_done"] is False

    r = await client.post("/api/checkin", headers=auth(), json={"yesterday": "0", "old": "5-10"})
    assert r.json() == {"ok": True, "review_first": True}
    assert (await client.post("/api/checkin", headers=auth(), json={"yesterday": "7", "old": "0"})).status_code == 422

    r = await client.post("/api/review/2", headers=auth(), json={"rating": "forgot", "repeats": 5})
    assert r.json()["strength"] == "weak"
    await client.post("/api/review/3", headers=auth(), json={"rating": "easy", "repeats": 5})
    today = (await client.get("/api/today", headers=auth())).json()
    assert today["checkin_needed"] is False
    assert today["review_done"] is True
    assert (await client.post("/api/review/40", headers=auth(), json={"rating": "easy"})).status_code == 404


async def test_newly_learned_page_is_fresh_next_day(ctx):
    client, _ = ctx
    await client.post("/api/onboarding", headers=auth(), json={"known_pages": [], "start_page": 2})
    await client.put("/api/progress/2", headers=auth(), json={"step": 30, "status": "learned"})
    today = (await client.get("/api/today", headers=auth())).json()
    assert today["fresh"] == []  # learned today: review starts tomorrow
    assert today["old"] == []


async def test_cron_remind_sends_once_at_hour(ctx):
    from datetime import datetime, timezone
    client, tg = ctx
    hour = (datetime.now(timezone.utc).hour + 5) % 24  # local hour at UTC+5
    await client.post("/api/onboarding", headers=auth(), json={"known_pages": [], "start_page": 2})
    await client.patch("/api/me", headers=auth(), json={"remind_hour": hour, "tz_offset_minutes": 300})
    # The person was active today (onboarding doesn't count, saving a step does) -> no reminder
    await client.put("/api/progress/2", headers=auth(), json={"step": 1})
    assert (await client.post("/api/cron/remind?key=cronkey")).json() == {"sent": 0}

    # Another user, not active, should get exactly one reminder today
    other = auth({"id": 50, "first_name": "Али", "language_code": "kk"})
    await client.post("/api/onboarding", headers=other, json={"known_pages": [], "start_page": 2})
    await client.patch("/api/me", headers=other, json={"remind_hour": hour, "tz_offset_minutes": 300})
    tg.sent.clear()
    assert (await client.post("/api/cron/remind?key=cronkey")).json() == {"sent": 1}
    chat_id, text, markup = tg.sent[0]
    assert chat_id == 50 and "Али" in text
    assert markup["inline_keyboard"][0][0]["text"] == "Жалғастыру"
    assert (await client.post("/api/cron/remind?key=cronkey")).json() == {"sent": 0}
    assert (await client.post("/api/cron/remind?key=wrong")).status_code == 403


async def test_onboarding_can_be_corrected_and_pages_reset(ctx):
    client, _ = ctx
    h = auth({"id": 99, "first_name": "X"})  # owner: only ADMIN_IDS may reset everything
    await client.post("/api/auth", headers=h)
    await client.post("/api/onboarding", json={"known_pages": [2, 3, 4, 5, 6, 7], "start_page": 8}, headers=h)
    await client.put("/api/progress/8", json={"step": 4}, headers=h)
    r = await client.post("/api/onboarding", json={"known_pages": [2, 3, 4, 5, 6, 7, 8], "start_page": 9}, headers=h)
    assert r.json()["start_page"] == 9
    pages = {p["page"]: p for p in (await client.get("/api/progress", headers=h)).json()}
    assert pages[8]["status"] == "learned" and pages[8]["known_before"]
    r = await client.post("/api/onboarding", json={"known_pages": [2, 3], "start_page": 4}, headers=h)
    pages = {p["page"] for p in (await client.get("/api/progress", headers=h)).json()}
    assert pages == {2, 3}
    await client.put("/api/progress/10", json={"step": 0, "status": "learned", "known_before": True}, headers=h)
    await client.delete("/api/progress/10", headers=h)
    pages = {p["page"] for p in (await client.get("/api/progress", headers=h)).json()}
    assert pages == {2, 3}
    r = await client.delete("/api/progress", headers=h)
    assert r.json()["removed"] == 2
    assert (await client.get("/api/progress", headers=h)).json() == []


async def test_admin_students_only_for_admin_ids(ctx):
    client, _ = ctx
    h = auth()
    await client.post("/api/auth", headers=h)
    await client.post("/api/onboarding", json={"known_pages": [2, 3], "start_page": 4}, headers=h)
    await client.put("/api/progress/4", json={"step": 7}, headers=h)
    await client.post("/api/checkin", json={"yesterday": "1-5", "old": "5-10"}, headers=h)
    assert (await client.get("/api/admin/users", headers=h)).status_code == 403
    admin = auth({"id": 99, "first_name": "Admin"})
    r = await client.post("/api/auth", headers=admin)
    assert r.json()["is_admin"] is True
    rows = (await client.get("/api/admin/users", headers=admin)).json()
    student = next(x for x in rows if x["id"] == 7)
    assert student["known_pages"] == [2, 3]
    assert student["learning"] == [{"page": 4, "step": 7}]
    assert student["checkins"][0]["yesterday"] == "1-5"


async def test_short_surahs_are_units_1000_plus_number(ctx):
    client, _ = ctx
    h = auth()
    await client.post("/api/auth", headers=h)
    assert (await client.put("/api/progress/1114", json={"step": 3}, headers=h)).status_code == 200
    await client.put("/api/progress/1112", json={"step": 0, "status": "learned", "known_before": True}, headers=h)
    assert (await client.put("/api/progress/1115", json={"step": 0}, headers=h)).status_code == 422
    assert (await client.put("/api/progress/700", json={"step": 0}, headers=h)).status_code == 422
    # correcting al-Baqarah pages does not remove surahs marked as known
    await client.post("/api/onboarding", json={"known_pages": [2, 3], "start_page": 4}, headers=h)
    pages = {p["page"] for p in (await client.get("/api/progress", headers=h)).json()}
    assert pages == {2, 3, 1112, 1114}
    # a known surah takes part in the review plan like a page
    await client.patch("/api/me", json={"old_pages_per_day": 10}, headers=h)
    plan = (await client.get("/api/today", headers=h)).json()
    assert 1112 in [i["page"] for i in plan["old"]] or 1112 in [i["page"] for i in plan["fresh"]]


async def test_bot_uses_language_chosen_in_app(ctx):
    client, tg = ctx
    await client.post("/api/auth", headers=auth())
    await client.patch("/api/me", json={"language": "kk"}, headers=auth())
    update = {"message": {"text": "/start", "chat": {"id": 7}, "from": {"id": 7, "first_name": "Н", "language_code": "ru"}}}
    await client.post("/telegram/webhook", json=update, headers={"X-Telegram-Bot-Api-Secret-Token": "s3cret"})
    assert "Ассаламу алейкум" in tg.sent[-1][1]
    assert tg.sent[-1][2]["inline_keyboard"][0][0]["text"] == "Жаттауды ашу"


async def test_reset_all_is_a_fresh_start_for_the_owner_only(ctx):
    client, _ = ctx
    owner = auth({"id": 99, "first_name": "X"})  # in ADMIN_IDS
    student = auth()
    for h in (owner, student):
        await client.post("/api/auth", headers=h)
        await client.patch("/api/me", json={"reciter": "husary", "old_pages_per_day": 4}, headers=h)
        await client.post("/api/onboarding", json={"known_pages": [2, 3], "start_page": 4}, headers=h)
        await client.put("/api/progress/4", headers=h, json={"step": 7})
        await client.post("/api/checkin", headers=h, json={"yesterday": "0", "old": "1-5"})
        await client.post("/api/review/2", headers=h, json={"rating": "easy", "repeats": 5})
    # a student cannot wipe their progress (no button, and the server refuses)
    assert (await client.delete("/api/progress", headers=student)).status_code == 403
    r = (await client.delete("/api/progress", headers=owner)).json()
    assert r == {"ok": True, "removed": 3, "pages": 3, "reviews": 1, "checkins": 1}
    assert (await client.get("/api/progress", headers=owner)).json() == []
    again = (await client.delete("/api/progress", headers=owner)).json()
    assert again == {"ok": True, "removed": 0, "pages": 0, "reviews": 0, "checkins": 0}
    me = (await client.get("/api/me", headers=owner)).json()
    assert me["reciter"] == "husary" and me["old_pages_per_day"] == 4
    # the student keeps everything
    assert len((await client.get("/api/progress", headers=student)).json()) == 3
    assert (await client.get("/api/today", headers=student)).json()["checkin_needed"] is False
