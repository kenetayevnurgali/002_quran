from datetime import date, timedelta

from app.review import PageInfo, daily_plan, reminder_level

T = date(2026, 12, 10)


def page(n, learned_days_ago=None, known=False, reviewed_days_ago=None, strength="medium"):
    return PageInfo(
        page=n,
        learned_on=None if learned_days_ago is None else T - timedelta(days=learned_days_ago),
        known_before=known,
        last_reviewed=None if reviewed_days_ago is None else T - timedelta(days=reviewed_days_ago),
        strength=strength,
    )


def test_fresh_pages_every_day_old_in_rotation():
    pages = [
        page(2, known=True, reviewed_days_ago=1),
        page(3, known=True, reviewed_days_ago=3),
        page(4, known=True),  # never reviewed: first in line
        page(5, known=True, reviewed_days_ago=2),
        page(8, learned_days_ago=2),
        page(9, learned_days_ago=6),
        page(10, learned_days_ago=8),  # older than 7 days -> old
        page(11, learned_days_ago=0),  # learned today -> not reviewed yet
    ]
    plan = daily_plan(pages, T, old_per_day=2)
    assert [p["page"] for p in plan["fresh"]] == [8, 9]
    assert [p["page"] for p in plan["old"]] == [4, 10]


def test_weak_pages_always_come_back():
    pages = [page(2, known=True, reviewed_days_ago=0, strength="weak"), page(3, known=True, reviewed_days_ago=5),
             page(4, known=True, reviewed_days_ago=9)]
    plan = daily_plan(pages, T, old_per_day=1)
    assert [p["page"] for p in plan["old"]] == [2]
    assert plan["old"][0]["done"] is True
    plan = daily_plan(pages, T, old_per_day=2)
    assert [p["page"] for p in plan["old"]] == [2, 4]


def test_reminder_levels():
    created = T - timedelta(days=30)
    assert reminder_level(T, T, created) == (0, 0)
    assert reminder_level(T - timedelta(days=1), T, created) == (1, 1)
    assert reminder_level(T - timedelta(days=3), T, created) == (3, 2)
    assert reminder_level(T - timedelta(days=4), T, created) == (4, 2)
    assert reminder_level(T - timedelta(days=5), T, created) == (5, 3)
    assert reminder_level(T - timedelta(days=6), T, created)[1] == -1
    assert reminder_level(T - timedelta(days=12), T, created) == (12, 4)
    assert reminder_level(T - timedelta(days=19), T, created) == (19, 4)
    assert reminder_level(None, T, T) == (0, 1)
