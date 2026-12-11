import pytest

ENV_VARS = [
    "CLAUDE_BIN",
    "REMEMBER_BOT_API_TOKEN",
    "REMEMBER_BOT_CLAUDE_SKIP_PERMISSIONS",
    "REMEMBER_BOT_DB",
    "REMEMBER_BOT_GIT_BRANCH",
    "REMEMBER_BOT_GIT_COMMIT",
    "REMEMBER_BOT_GIT_PUSH",
    "REMEMBER_BOT_GIT_REMOTE",
    "REMEMBER_BOT_HOST",
    "REMEMBER_BOT_MEMORY_DIR",
    "REMEMBER_BOT_PORT",
    "REMEMBER_BOT_SEED_FILE",
    "REMEMBER_BOT_TUNER_LOG",
    "REMEMBER_BOT_URL",
    "REMEMBER_BOT_WORK_DIR",
    "REMEMBER_TUNER_PUSH",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
]


@pytest.fixture(autouse=True)
def isolated_env(monkeypatch, tmp_path):
    """Every test starts from a clean environment that points at tmp_path.

    Nothing can reach a real database, secrets file or memory directory.
    """
    for name in ENV_VARS:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("REMEMBER_BOT_SECRETS_FILE", str(tmp_path / "secrets.env"))
    monkeypatch.setenv("REMEMBER_BOT_DB", str(tmp_path / "remember.db"))
    monkeypatch.setenv("REMEMBER_BOT_MEMORY_DIR", str(tmp_path / "memory"))
    return tmp_path


@pytest.fixture
def api(isolated_env):
    """TestClient against a fresh temp database (no real port is bound)."""
    from fastapi.testclient import TestClient

    import server

    with TestClient(server.app) as test_client:
        yield test_client
