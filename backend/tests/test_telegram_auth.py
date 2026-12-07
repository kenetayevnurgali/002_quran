import time

import pytest

from app.telegram_auth import InitDataError, validate_init_data

from .helpers import BOT_TOKEN, make_init_data

USER = {"id": 42, "first_name": "Нургали", "username": "nurgali", "language_code": "kk"}


def test_valid_init_data():
    user = validate_init_data(make_init_data(USER), BOT_TOKEN)
    assert user.id == 42
    assert user.first_name == "Нургали"
    assert user.language_code == "kk"


def test_wrong_token_rejected():
    with pytest.raises(InitDataError, match="bad signature"):
        validate_init_data(make_init_data(USER, token="999:OTHER"), BOT_TOKEN)


def test_tampered_data_rejected():
    data = make_init_data(USER).replace("42", "43")
    with pytest.raises(InitDataError):
        validate_init_data(data, BOT_TOKEN)


def test_expired_rejected():
    old = int(time.time()) - 2 * 86400
    with pytest.raises(InitDataError, match="expired"):
        validate_init_data(make_init_data(USER, auth_date=old), BOT_TOKEN, max_age=86400)


def test_missing_hash_rejected():
    with pytest.raises(InitDataError, match="hash"):
        validate_init_data("auth_date=1&user=%7B%7D", BOT_TOKEN)


def test_signature_field_is_part_of_signed_data():
    data = make_init_data(USER, signature="ZXhhbXBsZQ")
    assert validate_init_data(data, BOT_TOKEN).id == 42
