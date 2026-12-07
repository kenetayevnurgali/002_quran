from datetime import datetime, timezone

from sqlalchemy import BigInteger, DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base

RECITERS = ("ayyub", "dosari", "husary", "sudais", "muaiqly")
LANGUAGES = ("ru", "kk")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    # Telegram user id is the account: no login or password.
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    first_name: Mapped[str] = mapped_column(String(128), default="")
    username: Mapped[str | None] = mapped_column(String(64), nullable=True)
    language: Mapped[str] = mapped_column(String(2), default="ru")
    reciter: Mapped[str] = mapped_column(String(16), default="ayyub")
    repeats: Mapped[int] = mapped_column(Integer, default=5)
    # Page the person starts or continues from (1..604). None until onboarding.
    start_page: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
