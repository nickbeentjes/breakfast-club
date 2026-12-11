import json
import sqlite3

import pytest

import config

AUTH = {"Authorization": "Bearer s3cret"}


# ── Bearer token ───────────────────────────────────────────────────────────────

def test_open_when_token_unset(api):
    assert api.get("/health").status_code == 200
    assert api.get("/lrc").status_code == 200


def test_token_required_when_set(api, monkeypatch):
    monkeypatch.setenv("REMEMBER_BOT_API_TOKEN", "s3cret")
    assert api.get("/health").status_code == 200  # health stays public

    for headers in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "s3cret"}, {"Authorization": "Basic s3cret"}):
        resp = api.get("/lrc", headers=headers)
        assert resp.status_code == 401
        assert resp.headers["WWW-Authenticate"] == "Bearer"

    assert api.post("/turns", json={"role": "user", "content": "hi"}).status_code == 401
    assert api.get("/openapi.json").status_code == 401
    assert api.get("/lrc", headers=AUTH).status_code == 200
    assert api.post("/turns", json={"role": "user", "content": "hi"}, headers=AUTH).status_code == 200


def test_token_can_come_from_secrets_file(api, tmp_path):
    (tmp_path / "secrets.env").write_text("REMEMBER_BOT_API_TOKEN=s3cret\n")
    assert api.get("/lrc").status_code == 401
    assert api.get("/lrc", headers=AUTH).status_code == 200


# ── API smoke tests against a temp DB ──────────────────────────────────────────

def test_database_is_created_at_configured_path(api, tmp_path):
    assert (tmp_path / "remember.db").exists()
    assert config.db_path() == tmp_path / "remember.db"


def test_no_seed_rows_by_default(api):
    assert api.get("/lrc").json() == {"lrcs": []}


def test_turns_sessions_and_search(api):
    first = api.post("/turns", json={"role": "user", "content": "deploy is 100% broken", "source": "test"}).json()
    sid = first["session_id"]
    api.post("/turns", json={"role": "assistant", "content": "looking at deploy_log"})

    active = api.get("/sessions/active").json()
    assert active["session"]["id"] == sid
    assert [t["role"] for t in active["recent_turns"]] == ["user", "assistant"]

    assert api.post(f"/sessions/{sid}/dev_work", json={"action": "modified", "description": "deploy script"}).status_code == 200
    assert api.put(f"/sessions/{sid}/summary", json={"title": "Deploy", "summary": "Fixed it", "tags": ["ops"]}).status_code == 200

    session = api.get(f"/sessions/{sid}").json()
    assert session["session"]["status"] == "closed"
    assert len(session["turns"]) == 2 and len(session["dev_work"]) == 1

    hits = api.get("/search", params={"q": "deploy"}).json()
    assert len(hits["turn_sessions"][0]["turns"]) == 2
    assert len(hits["dev_work"]) == 1
    # LIKE wildcards in the query are matched literally
    assert len(api.get("/search", params={"q": "100%"}).json()["turn_sessions"]) == 1
    assert api.get("/search", params={"q": "d%y"}).json()["turn_sessions"] == []
    assert len(api.get("/search", params={"q": "deploy_log"}).json()["turn_sessions"]) == 1
    assert api.get("/search", params={"q": "deploy_is"}).json()["turn_sessions"] == []


def test_unknown_ids_are_404(api):
    assert api.get("/sessions/999").status_code == 404
    assert api.post("/turns", json={"role": "user", "content": "x", "session_id": 999}).status_code == 404
    assert api.post("/sessions/999/ideas", json={"content": "x"}).status_code == 404
    assert api.post("/sessions/999/dev_work", json={"action": "a", "description": "d"}).status_code == 404
    assert api.patch("/crashes/999/recovered").status_code == 404
    assert api.patch("/lrc/999", json={"state": "x"}).status_code == 404
    assert api.post("/lrc/candidates/999/dismiss").status_code == 404


def test_input_bounds(api):
    assert api.get("/sessions", params={"limit": 0}).status_code == 422
    assert api.get("/sessions", params={"limit": 100000}).status_code == 422
    assert api.get("/search", params={"q": ""}).status_code == 422
    assert api.post("/lrc", json={"name": "x", "priority": 99}).status_code == 422
    assert api.post("/lrc", json={"name": "x", "lrc_type": "other"}).status_code == 422
    assert api.post("/observations", json={"severity": "info"}).status_code == 422


def test_lrc_lifecycle(api):
    created = api.post("/lrc", json={"name": "example-app", "priority": 8, "keywords": ["dashboard", " "]})
    assert created.status_code == 200
    lrc_id = created.json()["id"]
    assert api.post("/lrc", json={"name": "example-app"}).status_code == 409

    assert api.patch(f"/lrc/{lrc_id}", json={"state": "in progress", "end_date": "2030-01-01"}).json() == {"ok": True}
    assert api.post(f"/lrc/{lrc_id}/fix", json={"fix_description": "restart", "outcome": "failed"}).json()["fix_count"] == 1
    assert api.post("/lrc/by-name/EXAMPLE-APP/idea", json={"content": "dark mode"}).json()["lrc_id"] == lrc_id

    lrc = api.get(f"/lrc/{lrc_id}").json()
    assert lrc["state"] == "in progress"
    assert lrc["keywords"] == ["dashboard"]
    assert lrc["known_fixes"][0]["description"] == "restart"
    assert [i["content"] for i in lrc["ideas"]] == ["dark mode"]

    api.patch(f"/lrc/{lrc_id}", json={"status": "archived"})
    assert api.get("/lrc").json()["lrcs"] == []


def test_observations_and_context(api, tmp_path):
    memory = tmp_path / "memory"
    memory.mkdir()
    (memory / "USER.md").write_text("Profile text")
    (memory / "MEMORY.md").write_text("# Memory\n- prefers small commits\n")
    api.post("/lrc", json={"name": "example-app"})
    assert api.post("/observations", json={"observation_type": "repeat_topic", "detail": "d", "ts": "ignored"}).status_code == 200
    assert len(api.get("/observations", params={"observation_type": "repeat_topic"}).json()["observations"]) == 1

    ctx = api.get("/context", params={"source": "pytest"}).json()
    assert ctx["profile"] == "Profile text"
    assert ctx["preferences"] == ["- prefers small commits"]
    assert [lrc["name"] for lrc in ctx["lrcs"]] == ["example-app"]
    assert ctx["source"] == "pytest"


def test_candidate_promotion_returns_existing_lrc(api):
    lrc_id = api.post("/lrc", json={"name": "some topic"}).json()["id"]
    conn = sqlite3.connect(str(config.db_path()))
    conn.execute("INSERT INTO lrc_candidates (topic, session_count) VALUES ('some topic', 5)")
    conn.commit()
    conn.close()
    cand_id = api.get("/lrc/candidates").json()["candidates"][0]["id"]
    assert api.post(f"/lrc/candidates/{cand_id}/promote", json={}).json() == {"ok": True, "lrc_id": lrc_id}
    assert api.get("/lrc/candidates").json()["candidates"] == []


# ── Seed file ──────────────────────────────────────────────────────────────────

@pytest.fixture
def seeded_api(isolated_env, monkeypatch):
    from fastapi.testclient import TestClient

    import server

    seed = isolated_env / "seed.json"
    seed.write_text(json.dumps([
        {"name": "example-app", "priority": 9, "keywords": ["dashboard"]},
        {"name": "bad row", "priority": 1000},
        {"description": "no name"},
    ]))
    monkeypatch.setenv("REMEMBER_BOT_SEED_FILE", str(seed))
    with TestClient(server.app) as test_client:
        yield test_client


def test_seed_file_inserts_valid_rows_only(seeded_api):
    lrcs = seeded_api.get("/lrc").json()["lrcs"]
    assert [(lrc["name"], lrc["priority"], lrc["keywords"]) for lrc in lrcs] == [("example-app", 9, ["dashboard"])]


def test_shipped_seed_example_is_valid():
    import server

    rows = server.load_seed_rows(config.CODE_DIR / "examples" / "seed-lrcs.example.json")
    assert len(rows) == 2
