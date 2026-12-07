"""Checks that Mini App launch data really comes from Telegram.

Telegram signs the data with the bot token
(https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app),
so the user id can be trusted without any password.
"""
import hashlib
import hmac
import json
import time
from dataclasses import dataclass
from urllib.parse import parse_qsl


class InitDataError(ValueError):
    pass


@dataclass(frozen=True)
class TelegramUser:
    id: int
    first_name: str
    username: str | None
    language_code: str | None


def validate_init_data(init_data: str, bot_token: str, max_age: int = 86400, now: float | None = None) -> TelegramUser:
    if not init_data:
        raise InitDataError("empty init data")
    if not bot_token:
        raise InitDataError("bot token is not configured")

    pairs = dict(parse_qsl(init_data, keep_blank_values=True, strict_parsing=False))
    received_hash = pairs.pop("hash", None)
    if not received_hash:
        raise InitDataError("hash missing")

    # Telegram signs every field except "hash", including the newer "signature" field.
    # Older clients sent no "signature"; checking without it as well keeps both working.
    secret = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
    candidates = [pairs]
    if "signature" in pairs:
        candidates.append({k: v for k, v in pairs.items() if k != "signature"})
    for fields in candidates:
        check_string = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
        expected = hmac.new(secret, check_string.encode(), hashlib.sha256).hexdigest()
        if hmac.compare_digest(expected, received_hash):
            break
    else:
        raise InitDataError("bad signature")

    try:
        auth_date = int(pairs.get("auth_date", "0"))
    except ValueError as exc:
        raise InitDataError("bad auth_date") from exc
    current = time.time() if now is None else now
    if max_age and current - auth_date > max_age:
        raise InitDataError("init data expired")

    try:
        user = json.loads(pairs["user"])
        return TelegramUser(
            id=int(user["id"]),
            first_name=str(user.get("first_name", "")),
            username=user.get("username"),
            language_code=user.get("language_code"),
        )
    except (KeyError, ValueError, TypeError) as exc:
        raise InitDataError("user missing") from exc
