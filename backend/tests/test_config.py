from app.config import masked_database_url, normalize_database_url


def test_scheme_and_user_kept():
    u = normalize_database_url("postgresql://postgres.abcd:secret@aws-0-eu-west-1.pooler.supabase.com:5432/postgres")
    assert u == "postgresql+asyncpg://postgres.abcd:secret@aws-0-eu-west-1.pooler.supabase.com:5432/postgres"


def test_special_password_and_brackets():
    u = normalize_database_url(" postgres://postgres.abcd:[p@ss#1/2]@host:5432/postgres ")
    assert u == "postgresql+asyncpg://postgres.abcd:p%40ss%231%2F2@host:5432/postgres"


def test_already_encoded_not_double_encoded():
    u = normalize_database_url("postgresql://u:p%40ss@host/db")
    assert u == "postgresql+asyncpg://u:p%40ss@host/db"


def test_mask():
    assert masked_database_url("postgresql+asyncpg://u:pw@h/db") == "postgresql+asyncpg://u:***@h/db"


def test_sqlite_untouched():
    assert normalize_database_url("sqlite+aiosqlite:///./dev.db") == "sqlite+aiosqlite:///./dev.db"
