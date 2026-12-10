import logging
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from .bot import HttpTelegramClient, TelegramClient, handle_update, pick_language
from .config import Settings, get_settings, masked_database_url
from .db import Database
from .models import LANGUAGES, RECITERS, CheckIn, PageProgress, ReviewLog, User
from .reminders import TEXTS as REMINDER_TEXTS, reminder_text
from .review import RATING_TO_STRENGTH, PageInfo, daily_plan, local_hour, local_today, reminder_level
from .telegram_auth import InitDataError, TelegramUser, validate_init_data


log = logging.getLogger("quran")


class Profile(BaseModel):
    id: int
    first_name: str
    language: str
    reciter: str
    repeats: int
    start_page: int | None
    old_pages_per_day: int
    remind_hour: int
    tz_offset_minutes: int
    reminders_on: bool
    is_admin: bool = False


class ProfileUpdate(BaseModel):
    language: str | None = None
    reciter: str | None = None
    repeats: int | None = Field(default=None, ge=1, le=50)
    start_page: int | None = Field(default=None, ge=1, le=604)
    old_pages_per_day: int | None = Field(default=None, ge=0, le=60)
    remind_hour: int | None = Field(default=None, ge=0, le=23)
    tz_offset_minutes: int | None = Field(default=None, ge=-720, le=840)
    reminders_on: bool | None = None


BUCKETS = "^(0|1-5|5-10|10\\+)$"


class CheckInBody(BaseModel):
    yesterday: str = Field(pattern=BUCKETS)
    old: str = Field(pattern=BUCKETS)


class ReviewBody(BaseModel):
    rating: str = Field(pattern="^(easy|errors|forgot)$")
    repeats: int = Field(default=0, ge=0, le=100)


class PageState(BaseModel):
    page: int
    status: str
    step: int
    known_before: bool


class PageUpdate(BaseModel):
    step: int = Field(ge=0, le=10000)
    status: str = Field(default="learning", pattern="^(learning|learned)$")
    # True when the person marks a page they already knew before using the app.
    known_before: bool | None = None


class Onboarding(BaseModel):
    known_pages: list[int] = Field(default_factory=list, max_length=604)
    start_page: int = Field(ge=1, le=604)


def to_state(p: PageProgress) -> PageState:
    return PageState(page=p.page, status=p.status, step=p.step, known_before=p.known_before)


def valid_unit(unit: int) -> bool:
    """A progress unit is a mushaf page (1–604) or a whole surah stored as 1000 + its number."""
    return 1 <= unit <= 604 or 1001 <= unit <= 1114


def to_profile(user: User, admin_ids: tuple[int, ...] = ()) -> Profile:
    return Profile(
        id=user.id,
        first_name=user.first_name,
        language=user.language,
        reciter=user.reciter,
        repeats=user.repeats,
        start_page=user.start_page,
        old_pages_per_day=user.old_pages_per_day,
        remind_hour=user.remind_hour,
        tz_offset_minutes=user.tz_offset_minutes,
        reminders_on=user.reminders_on,
        is_admin=user.id in admin_ids,
    )


def mark_active(user: User) -> None:
    user.last_active_date = local_today(user.tz_offset_minutes)


def learned_on(p: PageProgress, tz: int):
    if p.known_before or p.learned_at is None:
        return None
    at = p.learned_at if p.learned_at.tzinfo else p.learned_at.replace(tzinfo=timezone.utc)
    return local_today(tz, at)


def create_app(settings: Settings | None = None, telegram: TelegramClient | None = None) -> FastAPI:
    settings = settings or get_settings()
    db = Database(settings.database_url)
    tg = telegram or HttpTelegramClient(settings.bot_token)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        log.info("Database: %s", masked_database_url(settings.database_url))
        try:
            await db.create_tables()
        except Exception as e:
            log.error(
                "Could not connect to the database (%s). Check DATABASE_URL in Render: "
                "Supabase -> Connect -> Session pooler; user must look like postgres.<project-ref>, "
                "and the password must be the database password.", type(e).__name__,
            )
            raise
        if settings.bot_token and settings.public_url and settings.webhook_secret and hasattr(tg, "setup"):
            try:
                await tg.setup(settings.public_url, settings.webhook_secret, settings.webapp_url)
                log.info("Telegram webhook set")
            except Exception:  # the API still works; webhook can be retried by restarting
                log.exception("Could not set Telegram webhook")
        yield
        await db.dispose()

    app = FastAPI(title="002_quran", lifespan=lifespan)
    app.state.db = db
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

    async def session() -> AsyncSession:
        async with db.sessionmaker() as s:
            yield s

    def telegram_user(authorization: Annotated[str | None, Header()] = None) -> TelegramUser:
        # The Mini App sends: Authorization: tma <Telegram.WebApp.initData>
        if not authorization or not authorization.startswith("tma "):
            raise HTTPException(401, "missing Telegram init data")
        try:
            return validate_init_data(authorization[4:], settings.bot_token, settings.auth_max_age)
        except InitDataError as exc:
            log.warning("Mini App login rejected: %s", exc)
            raise HTTPException(401, str(exc)) from exc

    async def current_user(
        tg_user: Annotated[TelegramUser, Depends(telegram_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ) -> User:
        user = await s.get(User, tg_user.id)
        now = datetime.now(timezone.utc)
        if user is None:
            # First visit: the account is created from the Telegram profile.
            user = User(
                id=tg_user.id,
                first_name=tg_user.first_name,
                username=tg_user.username,
                language=pick_language(tg_user.language_code),
                created_at=now,
            )
            s.add(user)
        user.first_name = tg_user.first_name
        user.username = tg_user.username
        user.last_seen_at = now
        await s.commit()
        return user

    @app.get("/health")
    async def health():
        return {"ok": True}

    @app.post("/api/auth", response_model=Profile)
    async def auth(user: Annotated[User, Depends(current_user)]):
        return to_profile(user, settings.admin_ids)

    @app.get("/api/me", response_model=Profile)
    async def me(user: Annotated[User, Depends(current_user)]):
        return to_profile(user, settings.admin_ids)

    @app.patch("/api/me", response_model=Profile)
    async def update_me(
        body: ProfileUpdate,
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        if body.language is not None:
            if body.language not in LANGUAGES:
                raise HTTPException(422, "unknown language")
            user.language = body.language
        if body.reciter is not None:
            if body.reciter not in RECITERS:
                raise HTTPException(422, "unknown reciter")
            user.reciter = body.reciter
        if body.repeats is not None:
            user.repeats = body.repeats
        if body.start_page is not None:
            user.start_page = body.start_page
        for name in ("old_pages_per_day", "remind_hour", "tz_offset_minutes", "reminders_on"):
            value = getattr(body, name)
            if value is not None:
                setattr(user, name, value)
        s.add(user)
        await s.commit()
        return to_profile(user, settings.admin_ids)

    @app.get("/api/progress", response_model=list[PageState])
    async def progress(
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        rows = await s.scalars(select(PageProgress).where(PageProgress.user_id == user.id).order_by(PageProgress.page))
        return [to_state(p) for p in rows]

    @app.put("/api/progress/{page}", response_model=PageState)
    async def save_page(
        page: int,
        body: PageUpdate,
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        if not valid_unit(page):
            raise HTTPException(422, "page out of range")
        now = datetime.now(timezone.utc)
        row = await s.get(PageProgress, (user.id, page))
        if row is None:
            row = PageProgress(user_id=user.id, page=page, started_at=now)
            s.add(row)
        row.step = body.step
        row.updated_at = now
        if body.status == "learned" and row.status != "learned":
            row.learned_at = now
        row.status = body.status
        if body.known_before is not None:
            row.known_before = body.known_before
        mark_active(user)
        s.add(user)
        await s.commit()
        return to_state(row)

    @app.get("/api/admin/users")
    async def admin_users(
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        """Progress of every student. Only for Telegram ids listed in ADMIN_IDS (checked on the server)."""
        if user.id not in settings.admin_ids:
            raise HTTPException(403, "not an admin")
        users = list(await s.scalars(select(User).order_by(User.last_seen_at.desc())))
        pages = list(await s.scalars(select(PageProgress)))
        checkins = list(await s.scalars(select(CheckIn).order_by(CheckIn.day.desc())))
        since = datetime.now(timezone.utc).date() - timedelta(days=14)
        reviews = list(await s.scalars(select(ReviewLog).where(ReviewLog.day >= since).order_by(ReviewLog.created_at.desc())))
        out = []
        for u in users:
            mine = [p for p in pages if p.user_id == u.id]
            learned = sorted(p.page for p in mine if p.status == "learned" and not p.known_before)
            known = sorted(p.page for p in mine if p.known_before)
            learning = sorted(((p.page, p.step, p.updated_at) for p in mine if p.status == "learning"), key=lambda x: x[2], reverse=True)
            out.append({
                "id": u.id,
                "first_name": u.first_name,
                "username": u.username,
                "language": u.language,
                "created_at": u.created_at.isoformat() if u.created_at else None,
                "last_seen_at": u.last_seen_at.isoformat() if u.last_seen_at else None,
                "last_active_date": u.last_active_date.isoformat() if u.last_active_date else None,
                "start_page": u.start_page,
                "known_pages": known,
                "learned_pages": learned,
                "learning": [{"page": p, "step": st} for p, st, _ in learning],
                "checkins": [{"day": c.day.isoformat(), "yesterday": c.yesterday, "old": c.old}
                             for c in checkins if c.user_id == u.id][:7],
                "reviews": [{"day": r.day.isoformat(), "page": r.page, "rating": r.rating, "repeats": r.repeats}
                            for r in reviews if r.user_id == u.id][:20],
            })
        return out

    @app.delete("/api/progress/{page}")
    async def reset_page(
        page: int,
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        """Removes a page mark set by mistake (the page becomes "not started")."""
        row = await s.get(PageProgress, (user.id, page))
        if row is not None:
            await s.delete(row)
            await s.commit()
        return {"ok": True}

    @app.delete("/api/progress")
    async def reset_all(
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        """Fresh start for this person only: page/surah marks, lesson steps, review and check-in history,
        activity and reminder counters are removed. The account and its settings are kept.
        Only for the owner (ADMIN_IDS): students must not wipe months of work by accident."""
        if user.id not in settings.admin_ids:
            raise HTTPException(403, "not an admin")
        pages = (await s.execute(delete(PageProgress).where(PageProgress.user_id == user.id))).rowcount or 0
        reviews = (await s.execute(delete(ReviewLog).where(ReviewLog.user_id == user.id))).rowcount or 0
        checkins = (await s.execute(delete(CheckIn).where(CheckIn.user_id == user.id))).rowcount or 0
        user.last_active_date = None
        user.last_reminded_date = None
        user.reminder_count = 0
        await s.commit()
        return {"ok": True, "removed": pages, "pages": pages, "reviews": reviews, "checkins": checkins}

    @app.post("/api/onboarding", response_model=Profile)
    async def onboarding(
        body: Onboarding,
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        # Can be sent again to correct a mistake: the "known before" pages become exactly this list.
        now = datetime.now(timezone.utc)
        known = set(body.known_pages)
        if any(not 1 <= p <= 604 for p in known):
            raise HTTPException(422, "page out of range")
        old = await s.scalars(select(PageProgress).where(PageProgress.user_id == user.id, PageProgress.known_before.is_(True)))
        for row in old:
            if row.page <= 604 and row.page not in known:  # surahs marked separately are kept
                await s.delete(row)
        for page in sorted(known):
            row = await s.get(PageProgress, (user.id, page))
            if row is None:
                s.add(PageProgress(user_id=user.id, page=page, status="learned", known_before=True,
                                   started_at=now, updated_at=now, learned_at=now))
            elif row.status != "learned":
                row.status, row.known_before, row.learned_at, row.updated_at = "learned", True, now, now
        user.start_page = body.start_page
        s.add(user)
        await s.commit()
        return to_profile(user, settings.admin_ids)

    async def page_infos(s: AsyncSession, user: User) -> dict[int, PageProgress]:
        rows = await s.scalars(
            select(PageProgress).where(PageProgress.user_id == user.id, PageProgress.status == "learned")
        )
        return {r.page: r for r in rows}

    @app.get("/api/today")
    async def today(
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        day = local_today(user.tz_offset_minutes)
        rows = await page_infos(s, user)
        infos = [
            PageInfo(r.page, learned_on(r, user.tz_offset_minutes), r.known_before, r.last_reviewed, r.strength)
            for r in rows.values()
        ]
        plan = daily_plan(infos, day, user.old_pages_per_day)
        checkin = await s.get(CheckIn, (user.id, day))
        items = plan["fresh"] + plan["old"]
        return {
            "date": day.isoformat(),
            "checkin_needed": checkin is None and bool(rows),
            "review_done": all(i["done"] for i in items),
            **plan,
        }

    @app.post("/api/checkin")
    async def checkin(
        body: CheckInBody,
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        day = local_today(user.tz_offset_minutes)
        row = await s.get(CheckIn, (user.id, day))
        if row is None:
            row = CheckIn(user_id=user.id, day=day)
            s.add(row)
        row.yesterday, row.old = body.yesterday, body.old
        mark_active(user)
        s.add(user)
        await s.commit()
        # Quality first: if nothing was repeated, suggest reviewing before new ayahs.
        return {"ok": True, "review_first": body.yesterday == "0" or body.old == "0"}

    @app.post("/api/review/{page}")
    async def review(
        page: int,
        body: ReviewBody,
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        row = await s.get(PageProgress, (user.id, page))
        if row is None or row.status != "learned":
            raise HTTPException(404, "page is not learned yet")
        day = local_today(user.tz_offset_minutes)
        lo = learned_on(row, user.tz_offset_minutes)
        kind = "fresh" if lo is not None and (day - lo).days < 7 else "old"
        row.last_reviewed = day
        row.strength = RATING_TO_STRENGTH[body.rating]
        row.review_count += 1
        s.add(ReviewLog(user_id=user.id, page=page, day=day, kind=kind, rating=body.rating, repeats=body.repeats))
        mark_active(user)
        s.add(user)
        await s.commit()
        return {"page": page, "strength": row.strength, "last_reviewed": day.isoformat()}

    @app.api_route("/api/cron/remind", methods=["GET", "POST"])
    async def remind(key: str = "", x_cron_key: Annotated[str | None, Header()] = None):
        # Called every hour by an external scheduler (cron-job.org). Also keeps the free server awake.
        if not settings.cron_secret or settings.cron_secret not in (key, x_cron_key):
            raise HTTPException(403, "bad key")
        sent = 0
        async with db.sessionmaker() as s:
            users = await s.scalars(select(User).where(User.reminders_on.is_(True), User.start_page.is_not(None)))
            for user in users:
                if local_hour(user.tz_offset_minutes) != user.remind_hour:
                    continue
                day = local_today(user.tz_offset_minutes)
                if user.last_reminded_date == day:
                    continue
                created = local_today(user.tz_offset_minutes, user.created_at if user.created_at.tzinfo
                                      else user.created_at.replace(tzinfo=timezone.utc))
                days, level = reminder_level(user.last_active_date, day, created)
                if level <= 0:
                    continue
                text = reminder_text(user.language, level, user.first_name, days, user.reminder_count)
                markup = None
                if settings.webapp_url:
                    label = REMINDER_TEXTS.get(user.language, REMINDER_TEXTS["ru"])["button"]
                    markup = {"inline_keyboard": [[{"text": label, "web_app": {"url": settings.webapp_url}}]]}
                try:
                    await tg.send_message(user.id, text, markup)
                except Exception:
                    log.exception("reminder to %s failed", user.id)
                    continue
                user.last_reminded_date = day
                user.reminder_count += 1
                sent += 1
            await s.commit()
        return {"sent": sent}

    @app.post("/telegram/webhook")
    async def webhook(request: Request, x_telegram_bot_api_secret_token: Annotated[str | None, Header()] = None):
        if not settings.webhook_secret or x_telegram_bot_api_secret_token != settings.webhook_secret:
            raise HTTPException(403, "bad secret")
        update = await request.json()
        sender = (update.get("message") or {}).get("from") or {}
        lang = None
        if isinstance(sender.get("id"), int):
            async with db.sessionmaker() as s:
                known = await s.get(User, sender["id"])
                lang = known.language if known else None
        await handle_update(update, tg, settings.webapp_url, lang)
        return {"ok": True}

    return app


app = create_app()
