import importlib
import re
from pathlib import Path

import pytest

import config


def test_env_beats_secrets_file(monkeypatch, tmp_path):
    (tmp_path / "secrets.env").write_text("TELEGRAM_BOT_TOKEN=from-file\n")
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "from-env")
    assert config.get_secret("TELEGRAM_BOT_TOKEN") == "from-env"


def test_secrets_file_is_used_when_env_is_unset(tmp_path):
    (tmp_path / "secrets.env").write_text("TELEGRAM_BOT_TOKEN=from-file\n")
    assert config.get_secret("TELEGRAM_BOT_TOKEN") == "from-file"


def test_parse_secrets_handles_comments_export_and_quotes():
    text = "\n".join([
        "# comment",
        "",
        "not a pair",
        "PLAIN=one",
        "export EXPORTED = two ",
        "QUOTED='three=3'",
        'DOUBLE="four"',
    ])
    assert config.parse_secrets(text) == {
        "PLAIN": "one",
        "EXPORTED": "two",
        "QUOTED": "three=3",
        "DOUBLE": "four",
    }


def test_missing_secret_is_none_and_require_names_variable_and_file(tmp_path):
    assert config.get_secret("TELEGRAM_BOT_TOKEN") is None
    with pytest.raises(RuntimeError) as excinfo:
        config.require_secret("TELEGRAM_BOT_TOKEN")
    message = str(excinfo.value)
    assert "TELEGRAM_BOT_TOKEN" in message
    assert str(tmp_path / "secrets.env") in message


def test_telegram_is_optional(monkeypatch):
    assert config.telegram_credentials() is None
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "token")
    assert config.telegram_credentials() is None  # chat id still missing
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "not-a-number")
    assert config.telegram_credentials() is None
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "12345")
    assert config.telegram_credentials() == ("token", 12345)


def test_importing_scripts_needs_no_configuration():
    # Regression: tuner.py used to read Telegram secrets at import time.
    for name in ("server", "observer", "tuner", "session_agent", "client", "claude_cli"):
        importlib.import_module(name)


def test_defaults(monkeypatch):
    monkeypatch.delenv("REMEMBER_BOT_DB")
    monkeypatch.delenv("REMEMBER_BOT_MEMORY_DIR")
    monkeypatch.delenv("REMEMBER_BOT_SECRETS_FILE")
    assert config.db_path() == config.CODE_DIR / "remember.db"
    assert config.tuner_log_path() == config.CODE_DIR / "tuner-log.md"
    assert config.memory_dir() == Path.home() / ".remember-bot" / "memory"
    assert config.secrets_path() == Path.home() / ".config" / "remember-bot" / "secrets.env"
    assert config.host() == "127.0.0.1"
    assert config.port() == 8766
    assert config.base_url() == "http://127.0.0.1:8766"
    assert config.api_token() is None
    assert config.seed_file() is None
    assert config.work_dir() is None
    assert not config.claude_skip_permissions()
    assert not config.git_commit_enabled()
    assert not config.git_push_enabled()
    assert config.git_remote() is None and config.git_branch() is None


def test_overrides(monkeypatch, tmp_path):
    monkeypatch.setenv("REMEMBER_BOT_HOST", "0.0.0.0")
    monkeypatch.setenv("REMEMBER_BOT_PORT", "9001")
    assert config.host() == "0.0.0.0"
    assert config.base_url() == "http://127.0.0.1:9001"  # clients never dial 0.0.0.0
    monkeypatch.setenv("REMEMBER_BOT_URL", "http://127.0.0.1:9002/")
    assert config.base_url() == "http://127.0.0.1:9002"
    assert config.db_path() == tmp_path / "remember.db"
    assert config.tuner_log_path() == tmp_path / "tuner-log.md"
    monkeypatch.setenv("REMEMBER_BOT_PORT", "http")
    with pytest.raises(RuntimeError, match="REMEMBER_BOT_PORT"):
        config.port()


@pytest.mark.parametrize("value,expected", [("1", True), ("true", True), ("YES", True), ("0", False), ("", False), ("off", False)])
def test_env_flag(monkeypatch, value, expected):
    monkeypatch.setenv("REMEMBER_BOT_GIT_COMMIT", value)
    assert config.git_commit_enabled() is expected


def test_no_absolute_home_path_literal_in_source():
    pattern = re.compile(r"/(Users|home)/[A-Za-z0-9_.-]+")
    offenders = [
        path.name
        for path in config.CODE_DIR.glob("*.py")
        if pattern.search(path.read_text())
    ]
    assert offenders == []
