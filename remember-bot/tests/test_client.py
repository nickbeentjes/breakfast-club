import json
import urllib.error

import client


class FakeResponse:
    def __init__(self, body=b"{}"):
        self.body = body

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def capture_urlopen(monkeypatch, body=b'{"ok": true}'):
    requests = []

    def fake_urlopen(req, timeout=None):
        requests.append(req)
        return FakeResponse(body)

    monkeypatch.setattr(client.urllib.request, "urlopen", fake_urlopen)
    return requests


def test_no_authorization_header_without_token(monkeypatch):
    requests = capture_urlopen(monkeypatch)
    assert client.get("/health") == {"ok": True}
    assert requests[0].get_header("Authorization") is None
    assert requests[0].full_url == "http://127.0.0.1:8766/health"


def test_bearer_header_sent_when_token_is_set(monkeypatch):
    monkeypatch.setenv("REMEMBER_BOT_API_TOKEN", "s3cret")
    requests = capture_urlopen(monkeypatch)
    client.post("/observations", {"detail": "x"})
    client.patch("/lrc/1", {"state": "y"})
    client.put("/sessions/1/summary", {"title": "t"})
    assert [r.get_method() for r in requests] == ["POST", "PATCH", "PUT"]
    assert all(r.get_header("Authorization") == "Bearer s3cret" for r in requests)
    assert json.loads(requests[0].data) == {"detail": "x"}


def test_failures_return_empty_dict(monkeypatch):
    def refuse(req, timeout=None):
        raise urllib.error.URLError("connection refused")

    monkeypatch.setattr(client.urllib.request, "urlopen", refuse)
    assert client.get("/lrc") == {}
    assert client.server_healthy() is False


def test_telegram_skipped_when_not_configured(monkeypatch, capsys):
    def must_not_call(*args, **kwargs):
        raise AssertionError("no network call expected")

    monkeypatch.setattr(client.urllib.request, "urlopen", must_not_call)
    assert client.telegram_send("hello") is False
    assert "not configured" in capsys.readouterr().out


def test_telegram_send_uses_configured_credentials(monkeypatch):
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "bot-token")
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "42")
    requests = capture_urlopen(monkeypatch)
    assert client.telegram_send("hello") is True
    assert requests[0].full_url == "https://api.telegram.org/botbot-token/sendMessage"
    assert json.loads(requests[0].data) == {"chat_id": 42, "text": "hello"}
