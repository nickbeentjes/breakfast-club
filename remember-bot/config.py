"""Configuration for remember-bot, read lazily from the environment.

Every setting is a function so that importing any module in this package has
no side effects and never fails because a variable is missing.

Secrets (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, REMEMBER_BOT_API_TOKEN) are
looked up in the process environment first and then in a KEY=VALUE file whose
path comes from REMEMBER_BOT_SECRETS_FILE. All other settings are read from
the environment only.
"""

import os
import shutil
from pathlib import Path

CODE_DIR = Path(__file__).resolve().parent

DEFAULT_SECRETS_FILE = "~/.config/remember-bot/secrets.env"
DEFAULT_MEMORY_DIR = "~/.remember-bot/memory"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8766

_TRUE_VALUES = {"1", "true", "yes", "on"}


def env_flag(name: str) -> bool:
    """True only when the variable is set to 1/true/yes/on (case-insensitive)."""
    return os.environ.get(name, "").strip().lower() in _TRUE_VALUES


def _env_path(name: str, default: Path | str) -> Path:
    return Path(os.environ.get(name) or default).expanduser()


# ── Secrets ────────────────────────────────────────────────────────────────────

def secrets_path() -> Path:
    return _env_path("REMEMBER_BOT_SECRETS_FILE", DEFAULT_SECRETS_FILE)


def parse_secrets(text: str) -> dict[str, str]:
    """Parse KEY=VALUE lines. Blank lines, comments and `export ` are tolerated."""
    values: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):]
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip("'\"")
    return values


def get_secret(name: str) -> str | None:
    """Return the environment value if set, else the secrets-file value, else None."""
    value = os.environ.get(name)
    if value:
        return value
    try:
        text = secrets_path().read_text()
    except OSError:
        return None
    return parse_secrets(text).get(name) or None


def require_secret(name: str) -> str:
    """Like get_secret, but raise an error naming the variable and the file."""
    value = get_secret(name)
    if value is None:
        raise RuntimeError(
            f"{name} is not set: export it, or add a line {name}=... to "
            f"{secrets_path()} (override the file location with "
            "REMEMBER_BOT_SECRETS_FILE)"
        )
    return value


def api_token() -> str | None:
    """Shared bearer token for the HTTP API, or None when auth is disabled."""
    return get_secret("REMEMBER_BOT_API_TOKEN")


def telegram_credentials() -> tuple[str, int] | None:
    """(bot token, chat id) when both are configured and valid, else None."""
    token = get_secret("TELEGRAM_BOT_TOKEN")
    chat_id = get_secret("TELEGRAM_CHAT_ID")
    if not token or not chat_id:
        return None
    try:
        return token, int(chat_id)
    except ValueError:
        print("[config] TELEGRAM_CHAT_ID is not an integer; Telegram disabled")
        return None


# ── Paths ──────────────────────────────────────────────────────────────────────

def db_path() -> Path:
    return _env_path("REMEMBER_BOT_DB", CODE_DIR / "remember.db")


def data_dir() -> Path:
    """Directory holding the database; other runtime files default to it."""
    return db_path().parent


def memory_dir() -> Path:
    """Directory of flat memory files (USER.md, MEMORY.md, project_state_*.md)."""
    return _env_path("REMEMBER_BOT_MEMORY_DIR", DEFAULT_MEMORY_DIR)


def tuner_log_path() -> Path:
    return _env_path("REMEMBER_BOT_TUNER_LOG", data_dir() / "tuner-log.md")


def seed_file() -> Path | None:
    """Optional JSON file of LRC rows inserted when the lrc table is empty."""
    value = os.environ.get("REMEMBER_BOT_SEED_FILE")
    return Path(value).expanduser() if value else None


# ── HTTP API ───────────────────────────────────────────────────────────────────

def host() -> str:
    return os.environ.get("REMEMBER_BOT_HOST") or DEFAULT_HOST


def port() -> int:
    value = os.environ.get("REMEMBER_BOT_PORT")
    if not value:
        return DEFAULT_PORT
    try:
        return int(value)
    except ValueError:
        raise RuntimeError(f"REMEMBER_BOT_PORT must be an integer, got {value!r}") from None


def base_url() -> str:
    """URL the clients (observer, tuner, session agent, MCP wrapper) call."""
    explicit = os.environ.get("REMEMBER_BOT_URL")
    if explicit:
        return explicit.rstrip("/")
    client_host = host()
    if client_host == "0.0.0.0":  # a bind address, not a destination
        client_host = DEFAULT_HOST
    return f"http://{client_host}:{port()}"


# ── Claude CLI ─────────────────────────────────────────────────────────────────

def claude_bin() -> str | None:
    return os.environ.get("CLAUDE_BIN") or shutil.which("claude")


def claude_skip_permissions() -> bool:
    return env_flag("REMEMBER_BOT_CLAUDE_SKIP_PERMISSIONS")


def work_dir() -> str | None:
    """Working directory for the Claude subprocess; None inherits the caller's."""
    value = os.environ.get("REMEMBER_BOT_WORK_DIR")
    return str(Path(value).expanduser()) if value else None


# ── Git (tuner) ────────────────────────────────────────────────────────────────

def git_commit_enabled() -> bool:
    return env_flag("REMEMBER_BOT_GIT_COMMIT")


def git_push_enabled() -> bool:
    """REMEMBER_TUNER_PUSH is accepted as a legacy alias of REMEMBER_BOT_GIT_PUSH."""
    return env_flag("REMEMBER_BOT_GIT_PUSH") or env_flag("REMEMBER_TUNER_PUSH")


def git_remote() -> str | None:
    return os.environ.get("REMEMBER_BOT_GIT_REMOTE") or None


def git_branch() -> str | None:
    return os.environ.get("REMEMBER_BOT_GIT_BRANCH") or None
