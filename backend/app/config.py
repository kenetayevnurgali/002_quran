"""Settings read from environment variables (set them in the hosting dashboard)."""
import os
from dataclasses import dataclass, field
from urllib.parse import quote, unquote


def normalize_database_url(url: str) -> str:
    """Make a pasted Postgres URL safe for SQLAlchemy + asyncpg.

    - postgres:// or postgresql:// -> postgresql+asyncpg://
    - stray spaces / quotes removed
    - "[password]" brackets left from the Supabase template removed
    - special characters in the password (@ # / ? : %) percent-encoded
    The username is kept exactly as given (Supabase pooler needs "postgres.<project-ref>").
    """
    url = url.strip().strip('"').strip("'")
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+asyncpg://" + url[len("postgresql://"):]
    if not url.startswith("postgresql+asyncpg://"):
        return url
    scheme, rest = url.split("://", 1)
    if "@" not in rest:
        return url
    # The host part never contains "@", so the last "@" separates credentials from host.
    creds, host = rest.rsplit("@", 1)
    if ":" not in creds:
        return url
    user, password = creds.split(":", 1)
    if password.startswith("[") and password.endswith("]"):
        password = password[1:-1]
    password = quote(unquote(password), safe="")
    return f"{scheme}://{user}:{password}@{host}"


def masked_database_url(url: str) -> str:
    """The URL without the password, safe to print in logs."""
    if "://" not in url or "@" not in url:
        return url
    scheme, rest = url.split("://", 1)
    creds, host = rest.rsplit("@", 1)
    user = creds.split(":", 1)[0]
    return f"{scheme}://{user}:***@{host}"


def _database_url() -> str:
    return normalize_database_url(os.getenv("DATABASE_URL", "sqlite+aiosqlite:///./dev.db"))


@dataclass(frozen=True)
class Settings:
    bot_token: str = field(default_factory=lambda: os.getenv("BOT_TOKEN", "").strip())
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
    # Telegram user ids that may open the "Students" screen, comma separated (ADMIN_IDS=123,456).
    admin_ids: tuple[int, ...] = field(
        default_factory=lambda: tuple(int(x) for x in os.getenv("ADMIN_IDS", "").replace(" ", "").split(",") if x.isdigit())
    )
    # How long a Telegram login stays valid, in seconds.
    auth_max_age: int = field(default_factory=lambda: int(os.getenv("AUTH_MAX_AGE", "86400")))


def get_settings() -> Settings:
    return Settings()
