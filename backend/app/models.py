from datetime import date, datetime, timezone

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base

RECITERS = ("ayyub", "dosari", "husary", "sudais", "muaiqly", "abkar")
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
    # Review: how many old pages to repeat per day.
    old_pages_per_day: Mapped[int] = mapped_column(Integer, default=2)
    # Reminders: local hour (0-23) and the phone's offset from UTC in minutes (e.g. +300 for UTC+5).
    remind_hour: Mapped[int] = mapped_column(Integer, default=20)
    tz_offset_minutes: Mapped[int] = mapped_column(Integer, default=300)
    reminders_on: Mapped[bool] = mapped_column(Boolean, default=True)
    # Last local date with any study (lesson step, review or check-in).
    last_active_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    last_reminded_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    reminder_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PageProgress(Base):
    """One row per user and mushaf page."""

    __tablename__ = "page_progress"

    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    page: Mapped[int] = mapped_column(Integer, primary_key=True)
    # "learning" while the lesson is in progress, "learned" when finished.
    status: Mapped[str] = mapped_column(String(16), default="learning")
    # Index of the next lesson step, so the person continues where they stopped.
    step: Mapped[int] = mapped_column(Integer, default=0)
    # True when the person marked the page as already known at sign-up.
    known_before: Mapped[bool] = mapped_column(Boolean, default=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    learned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Review state: last local date repeated and how it went ("strong", "medium", "weak").
    last_reviewed: Mapped[date | None] = mapped_column(Date, nullable=True)
    strength: Mapped[str] = mapped_column(String(8), default="medium")
    review_count: Mapped[int] = mapped_column(Integer, default=0)


class ReviewLog(Base):
    """Each repetition of a page, for statistics after the test week."""

    __tablename__ = "review_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), index=True)
    page: Mapped[int] = mapped_column(Integer)
    day: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(String(8))  # "fresh" or "old"
    rating: Mapped[str] = mapped_column(String(8))  # "easy", "errors", "forgot"
    repeats: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CheckIn(Base):
    """Daily question before the lesson: how many times did you repeat?"""

    __tablename__ = "checkins"

    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    yesterday: Mapped[str] = mapped_column(String(8))  # "0", "1-5", "5-10", "10+"
    old: Mapped[str] = mapped_column(String(8))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
