"""Settings read from environment variables (set them in the hosting dashboard)."""
import os
from dataclasses import dataclass, field


def _database_url() -> str:
    url = os.getenv("DATABASE_URL", "sqlite+aiosqlite:///./dev.db")
    # Supabase / Render give "postgres://" or "postgresql://"; SQLAlchemy async needs the asyncpg driver.
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+asyncpg://" + url[len("postgresql://"):]
    return url


@dataclass(frozen=True)
class Settings:
    bot_token: str = field(default_factory=lambda: os.getenv("BOT_TOKEN", ""))
    # Secret Telegram sends with each webhook call, so nobody else can call our webhook.
    webhook_secret: str = field(default_factory=lambda: os.getenv("WEBHOOK_SECRET", ""))
    # Public HTTPS address of the Mini App (Vercel).
    webapp_url: str = field(default_factory=lambda: os.getenv("WEBAPP_URL", ""))
    # Public HTTPS address of this server. Render sets RENDER_EXTERNAL_URL automatically.
    public_url: str = field(default_factory=lambda: os.getenv("PUBLIC_URL") or os.getenv("RENDER_EXTERNAL_URL", ""))
    database_url: str = field(default_factory=_database_url)
    # Which sites may call the API from the browser (the Mini App address).
    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip())
    )
    # Secret for the hourly reminder call (cron-job.org): /api/cron/remind?key=...
    cron_secret: str = field(default_factory=lambda: os.getenv("CRON_SECRET", ""))
    # How long a Telegram login stays valid, in seconds.
    auth_max_age: int = field(default_factory=lambda: int(os.getenv("AUTH_MAX_AGE", "86400")))


def get_settings() -> Settings:
    return Settings()
