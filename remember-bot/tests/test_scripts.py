"""Observer and session-agent logic, with the HTTP client and Claude mocked."""
from datetime import UTC, datetime, timedelta

import observer
import session_agent


def test_observer_links_sessions_by_lrc_keywords(api):
    api.post("/lrc", json={"name": "example-app", "keywords": ["dashboard", "c++"]})
    api.post("/lrc", json={"name": "no-keywords"})
    matching = api.post("/turns", json={"role": "user", "content": "The Dashboard is slow"}).json()["session_id"]
    api.post("/sessions/new", json={})
    api.post("/turns", json={"role": "user", "content": "unrelated dashboards talk"})  # no word-boundary match

    conn = observer.get_db()
    try:
        since = datetime.now(UTC) - timedelta(days=7)
        observer.detect_lrc_membership(conn, since=since)
        observer.detect_lrc_membership(conn, since=since)  # idempotent
        rows = conn.execute("SELECT lrc_id, session_id FROM lrc_sessions").fetchall()
    finally:
        conn.close()
    assert [tuple(r) for r in rows] == [(1, matching)]


def test_observer_archives_expired_lrcs(monkeypatch):
    patched, notified = [], []
    lrcs = [
        {"id": 1, "name": "old", "status": "active", "end_date": "2001-01-01"},
        {"id": 2, "name": "future", "status": "active", "end_date": "2999-01-01"},
        {"id": 3, "name": "open-ended", "status": "active", "end_date": None},
        {"id": 4, "name": "garbage", "status": "active", "end_date": "soon"},
    ]
    monkeypatch.setattr(observer.client, "get", lambda path, **k: {"lrcs": lrcs})
    monkeypatch.setattr(observer.client, "patch", lambda path, data, **k: patched.append((path, data)) or {"ok": True})
    monkeypatch.setattr(observer.client, "post", lambda path, data=None, **k: {"ok": True})
    monkeypatch.setattr(observer.client, "telegram_send", lambda text: notified.append(text) or False)

    observer.check_lrc_expirations()
    assert patched == [("/lrc/1", {"status": "archived"})]
    assert len(notified) == 1


def test_session_agent_summary_parsing(monkeypatch):
    session = {"started_at": "2026-01-01T00:00:00"}
    turns = [{"ts": "2026-01-01T00:00:01", "role": "user", "content": "hello"}]

    monkeypatch.setattr(session_agent, "run_claude", lambda prompt, timeout=60: 'Sure:\n{"title": "T", "tags": ["a"]}')
    assert session_agent.summarize_session(session, turns) == {"title": "T", "tags": ["a"]}

    for bad in ("", "no json here", "{not json}", "{[1, 2]}"):
        monkeypatch.setattr(session_agent, "run_claude", lambda prompt, timeout=60, out=bad: out)
        assert session_agent.summarize_session(session, turns) == {}


def test_crash_marked_recovered_only_after_notification(monkeypatch):
    patched = []
    crashes = {"crashes": [{"id": 7, "ts": "t", "error_message": None, "context_before": None}]}
    monkeypatch.setattr(session_agent.client, "get", lambda path, **k: crashes)
    monkeypatch.setattr(session_agent.client, "patch", lambda path, data, **k: patched.append(path) or {})

    monkeypatch.setattr(session_agent.client, "telegram_send", lambda text: False)
    session_agent.process_crash_notifications()
    assert patched == []

    monkeypatch.setattr(session_agent.client, "telegram_send", lambda text: True)
    session_agent.process_crash_notifications()
    assert patched == ["/crashes/7/recovered"]


def test_parse_utc_assumes_utc():
    assert session_agent.parse_utc("2026-01-01T10:00:00.123456789Z") == datetime(2026, 1, 1, 10, 0, 0, 123456, tzinfo=UTC)
    assert session_agent.parse_utc("2026-01-01T10:00:00").tzinfo is UTC
