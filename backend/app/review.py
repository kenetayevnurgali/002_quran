"""Daily review plan (fresh + old pages) and reminder levels. Pure functions, easy to test."""
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

FRESH_DAYS = 7
RATING_TO_STRENGTH = {"easy": "strong", "errors": "medium", "forgot": "weak"}


def local_today(tz_offset_minutes: int, now: datetime | None = None) -> date:
    now = now or datetime.now(timezone.utc)
    return (now + timedelta(minutes=tz_offset_minutes)).date()


def local_hour(tz_offset_minutes: int, now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)
    return (now + timedelta(minutes=tz_offset_minutes)).hour


@dataclass
class PageInfo:
    page: int
    learned_on: date | None  # local date the page was learned (None for pages known before)
    known_before: bool
    last_reviewed: date | None
    strength: str


def is_fresh(p: PageInfo, today: date) -> bool:
    return (not p.known_before) and p.learned_on is not None and (today - p.learned_on).days < FRESH_DAYS


def daily_plan(pages: list[PageInfo], today: date, old_per_day: int) -> dict:
    """Fresh pages every day; old pages in rotation (least recently repeated first),
    plus every weak page that was not repeated today. Pages learned today are not reviewed yet."""
    fresh = [p for p in pages if is_fresh(p, today) and p.learned_on != today]
    old = [p for p in pages if not is_fresh(p, today)]

    def due_key(p: PageInfo):
        return (p.last_reviewed or date.min, p.page)

    # Pages already repeated today stay in today's plan, so the list doesn't shift after each review.
    fixed = [p for p in old if p.strength == "weak" or p.last_reviewed == today]
    rest = sorted((p for p in old if p not in fixed), key=due_key)
    chosen = list(fixed)
    for p in rest:
        if len(chosen) >= old_per_day:
            break
        chosen.append(p)

    def item(p: PageInfo, kind: str) -> dict:
        return {"page": p.page, "kind": kind, "done": p.last_reviewed == today, "strength": p.strength}

    return {
        "fresh": [item(p, "fresh") for p in sorted(fresh, key=lambda p: p.page)],
        "old": [item(p, "old") for p in sorted(chosen, key=lambda p: p.page)],
    }


def reminder_level(last_active: date | None, today: date, created: date) -> tuple[int, int]:
    """Returns (days_missed, level). Level: 0 none needed (active today), 1 daily nudge,
    2 after 3-4 missed days (hadith), 3 after 5 missed days (ayah + hadith + small step),
    4 weekly after that. Missed days count from the last active day (or sign-up)."""
    base = last_active or created
    missed = (today - base).days
    if last_active == today:
        return 0, 0
    if missed >= 6:
        return missed, 4 if (missed - 5) % 7 == 0 else -1  # -1: skip today (weekly only)
    if missed == 5:
        return missed, 3
    if missed >= 3:
        return missed, 2
    return missed, 1
