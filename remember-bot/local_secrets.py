"""Tiny secrets lookup with no third-party dependencies.

Order: the process environment, then a KEY=VALUE file whose path is taken from
the NICK_SECRETS_FILE environment variable (default ~/.config/nick/secrets.env,
expanded at runtime). Raises a clear error naming the variable and the file.
"""
import os
from pathlib import Path

DEFAULT_SECRETS_FILE = "~/.config/nick/secrets.env"


def secrets_path():
    return Path(os.environ.get("NICK_SECRETS_FILE") or DEFAULT_SECRETS_FILE).expanduser()


def get_secret(name):
    """Return os.environ[name] if set, else the value from the secrets file."""
    val = os.environ.get(name)
    if val:
        return val
    path = secrets_path()
    try:
        lines = path.read_text().splitlines()
    except OSError:
        lines = []
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):]
        key, value = line.split("=", 1)
        if key.strip() == name:
            return value.strip().strip("'\"")
    raise RuntimeError(
        "%s is not set: export it, or add a line %s=... to %s "
        "(override the file location with NICK_SECRETS_FILE)" % (name, name, path)
    )
