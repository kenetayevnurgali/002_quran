import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .bot import HttpTelegramClient, TelegramClient, handle_update, pick_language
from .config import Settings, get_settings
from .db import Database
from .models import LANGUAGES, RECITERS, PageProgress, User
from .telegram_auth import InitDataError, TelegramUser, validate_init_data


log = logging.getLogger("quran")


class Profile(BaseModel):
    id: int
    first_name: str
    language: str
    reciter: str
    repeats: int
    start_page: int | None


class ProfileUpdate(BaseModel):
    language: str | None = None
    reciter: str | None = None
    repeats: int | None = Field(default=None, ge=1, le=50)
    start_page: int | None = Field(default=None, ge=1, le=604)


class PageState(BaseModel):
    page: int
    status: str
    step: int
    known_before: bool


class PageUpdate(BaseModel):
    step: int = Field(ge=0, le=10000)
    status: str = Field(default="learning", pattern="^(learning|learned)$")


class Onboarding(BaseModel):
    known_pages: list[int] = Field(default_factory=list, max_length=604)
    start_page: int = Field(ge=1, le=604)


def to_state(p: PageProgress) -> PageState:
    return PageState(page=p.page, status=p.status, step=p.step, known_before=p.known_before)


def to_profile(user: User) -> Profile:
    return Profile(
        id=user.id,
        first_name=user.first_name,
        language=user.language,
        reciter=user.reciter,
        repeats=user.repeats,
        start_page=user.start_page,
    )


def create_app(settings: Settings | None = None, telegram: TelegramClient | None = None) -> FastAPI:
    settings = settings or get_settings()
    db = Database(settings.database_url)
    tg = telegram or HttpTelegramClient(settings.bot_token)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        await db.create_tables()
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
        allow_methods=["GET", "POST", "PATCH"],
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
        return to_profile(user)

    @app.get("/api/me", response_model=Profile)
    async def me(user: Annotated[User, Depends(current_user)]):
        return to_profile(user)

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
        s.add(user)
        await s.commit()
        return to_profile(user)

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
        if not 1 <= page <= 604:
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
        await s.commit()
        return to_state(row)

    @app.post("/api/onboarding", response_model=Profile)
    async def onboarding(
        body: Onboarding,
        user: Annotated[User, Depends(current_user)],
        s: Annotated[AsyncSession, Depends(session)],
    ):
        now = datetime.now(timezone.utc)
        for page in sorted(set(body.known_pages)):
            if not 1 <= page <= 604:
                raise HTTPException(422, "page out of range")
            row = await s.get(PageProgress, (user.id, page))
            if row is None:
                s.add(PageProgress(user_id=user.id, page=page, status="learned", known_before=True,
                                   started_at=now, updated_at=now, learned_at=now))
        user.start_page = body.start_page
        s.add(user)
        await s.commit()
        return to_profile(user)

    @app.post("/telegram/webhook")
    async def webhook(request: Request, x_telegram_bot_api_secret_token: Annotated[str | None, Header()] = None):
        if not settings.webhook_secret or x_telegram_bot_api_secret_token != settings.webhook_secret:
            raise HTTPException(403, "bad secret")
        await handle_update(await request.json(), tg, settings.webapp_url)
        return {"ok": True}

    return app


app = create_app()
