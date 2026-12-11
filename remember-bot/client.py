"""Small stdlib HTTP client shared by the scripts that talk to the server.

All calls are best-effort: a failure is printed and an empty dict is returned,
so a scheduled job never crashes because the server is down.
"""

import json
import urllib.error
import urllib.request

import config

TELEGRAM_API = "https://api.telegram.org"


def auth_headers() -> dict[str, str]:
    """Authorization header when REMEMBER_BOT_API_TOKEN is configured."""
    token = config.api_token()
    return {"Authorization": f"Bearer {token}"} if token else {}


def build_request(method: str, path: str, data: dict | None = None) -> urllib.request.Request:
    headers = {"Accept": "application/json", **auth_headers()}
    payload = None
    if data is not None:
        payload = json.dumps(data).encode()
        headers["Content-Type"] = "application/json"
    return urllib.request.Request(
        f"{config.base_url()}{path}", data=payload, headers=headers, method=method
    )


def request(method: str, path: str, data: dict | None = None, timeout: int = 10) -> dict:
    try:
        with urllib.request.urlopen(build_request(method, path, data), timeout=timeout) as resp:
            body = json.loads(resp.read())
    except (urllib.error.URLError, OSError, ValueError) as e:
        print(f"[client] {method} {path} failed: {e}")
        return {}
    return body if isinstance(body, dict) else {"data": body}


def get(path: str, timeout: int = 10) -> dict:
    return request("GET", path, timeout=timeout)


def post(path: str, data: dict | None = None, timeout: int = 10) -> dict:
    return request("POST", path, data or {}, timeout=timeout)


def patch(path: str, data: dict, timeout: int = 10) -> dict:
    return request("PATCH", path, data, timeout=timeout)


def put(path: str, data: dict, timeout: int = 10) -> dict:
    return request("PUT", path, data, timeout=timeout)


def server_healthy() -> bool:
    return get("/health", timeout=5).get("status") == "ok"


def telegram_send(text: str) -> bool:
    """Notify the owner over Telegram. Returns True only if the message was sent.

    Telegram is optional: when the token or chat id is not configured the
    message is skipped with a log line.
    """
    creds = config.telegram_credentials()
    if creds is None:
        print(f"[telegram] not configured, skipping: {text[:80]}")
        return False
    token, chat_id = creds
    req = urllib.request.Request(
        f"{TELEGRAM_API}/bot{token}/sendMessage",
        data=json.dumps({"chat_id": chat_id, "text": text}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10):
            pass
    except (urllib.error.URLError, OSError) as e:
        # str(e) never contains the request URL, so the token is not logged.
        print(f"[telegram] send failed: {e}")
        return False
    return True
