#!/usr/bin/env python3
"""
remember-bot session agent: housekeeping script meant to run every ~10 minutes.

1. Closes the active session when it has been idle for more than 45 minutes
2. Closes the active session when the server tagged it near-context-limit
3. Summarises closed sessions that have no summary (via the Claude CLI)
4. Notifies the owner over Telegram about unrecovered crashes
"""

import json
import re
from datetime import UTC, datetime

import client
from claude_cli import run_claude

IDLE_MINUTES = 45
MAX_SUMMARIES_PER_RUN = 3


def parse_utc(ts: str) -> datetime:
    """Parse an ISO timestamp; assume UTC when it carries no timezone."""
    ts = ts.rstrip("Z")
    if "." in ts:
        ts = ts[:26]  # trim to microseconds
    try:
        dt = datetime.fromisoformat(ts)
    except ValueError:
        dt = datetime.strptime(ts[:19], "%Y-%m-%dT%H:%M:%S")
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt


def check_idle_and_context():
    """Close the active session if it is idle or near the context limit."""
    data = client.get("/sessions/active")
    session = data.get("session")
    if not session:
        print("[idle_check] No active session")
        return

    recent_turns = data.get("recent_turns", [])
    now = datetime.now(UTC)

    if recent_turns:
        last_turn_ts = parse_utc(recent_turns[-1]["ts"])
        idle_minutes = (now - last_turn_ts).total_seconds() / 60
        if idle_minutes > IDLE_MINUTES:
            print(f"[idle_check] Session {session['id']} idle {idle_minutes:.0f}min, closing")
            client.post("/sessions/close", {"reason": "idle"})
            return

    # The server adds this tag once a session passes ~80k estimated tokens.
    tags = json.loads(session.get("tags") or "[]")
    if "near-context-limit" in tags:
        print(f"[idle_check] Session {session['id']} near context limit, closing")
        client.post("/sessions/close", {"reason": "context_limit"})
        return

    print(f"[idle_check] Session {session['id']} still active, no action needed")


def summarize_session(session: dict, turns: list) -> dict:
    """Ask Claude for a JSON summary of a session. Returns {} on any failure."""
    transcript = "\n".join([
        f"[{t['ts']}] {t['role'].upper()}: {t['content'][:300]}"
        for t in turns[:50]
    ])
    prompt = f"""You are summarizing a conversation between a user and an AI assistant.

Session started: {session['started_at']}
Turns: {len(turns)}

TRANSCRIPT:
{transcript}

Respond with a JSON object (no markdown, raw JSON only):
{{
  "title": "short descriptive title (max 60 chars)",
  "summary": "2-4 sentence summary of what was discussed and accomplished",
  "end_reason_guess": "idle|context_limit|completed|abandoned",
  "tags": ["tag1", "tag2"],
  "dev_work": [
    {{"action": "started|completed|modified|discussed", "description": "...", "file_path": "optional"}}
  ],
  "ideas": [
    {{"content": "...", "category": "idea|concept|feature|concern"}}
  ]
}}"""

    output = run_claude(prompt, timeout=60)
    m = re.search(r"\{.*\}", output, re.DOTALL)
    if not m:
        return {}
    try:
        result = json.loads(m.group())
    except json.JSONDecodeError as e:
        print(f"[summarize] Could not parse Claude output as JSON: {e}")
        return {}
    return result if isinstance(result, dict) else {}


def process_pending_summaries():
    """Find closed sessions with no summary and summarise them."""
    sessions = client.get("/sessions?limit=50").get("sessions", [])
    pending = [s for s in sessions if s.get("status") == "closed" and not s.get("summary")]

    if not pending:
        print("[summaries] No pending summaries")
        return

    print(f"[summaries] {len(pending)} session(s) to summarize")

    for session in pending[:MAX_SUMMARIES_PER_RUN]:
        sid = session["id"]
        print(f"[summaries] Summarizing session {sid}...")

        turns = client.get(f"/sessions/{sid}").get("turns", [])
        if not turns:
            print(f"[summaries] Session {sid} has no turns, skipping")
            client.put(f"/sessions/{sid}/summary", {
                "title": "Empty session",
                "summary": "No turns recorded.",
                "end_reason": session.get("end_reason"),
            })
            continue

        result = summarize_session(session, turns)
        if not result:
            print(f"[summaries] Could not summarize session {sid}")
            continue

        tags = result.get("tags")
        client.put(f"/sessions/{sid}/summary", {
            "title": result.get("title"),
            "summary": result.get("summary"),
            "tags": [str(t) for t in tags] if isinstance(tags, list) else [],
            "end_reason": result.get("end_reason_guess") or session.get("end_reason"),
        })

        for dw in result.get("dev_work") or []:
            client.post(f"/sessions/{sid}/dev_work", {
                "action": dw.get("action", "discussed"),
                "description": dw.get("description", ""),
                "file_path": dw.get("file_path"),
            })

        for idea in result.get("ideas") or []:
            client.post(f"/sessions/{sid}/ideas", {
                "content": idea.get("content", ""),
                "category": idea.get("category", "idea"),
            })

        print(f"[summaries] Session {sid} summarized: {result.get('title', '?')}")


def process_crash_notifications():
    """Notify the owner about unrecovered crashes.

    A crash is marked recovered only after its notification was actually sent,
    so with Telegram unconfigured the crashes stay listed as unrecovered.
    """
    crashes = client.get("/crashes?unrecovered_only=true&limit=10").get("crashes", [])

    if not crashes:
        print("[crashes] No unrecovered crashes")
        return

    print(f"[crashes] {len(crashes)} unrecovered crash(es)")

    for crash in crashes:
        msg = (
            f"Crash logged at {crash['ts']}:\n"
            f"{crash.get('error_message') or 'unknown error'}\n\n"
            f"Last context: {(crash.get('context_before') or '')[:200]}"
        )
        if client.telegram_send(msg):
            client.patch(f"/crashes/{crash['id']}/recovered", {})


def main():
    print(f"[session_agent] Starting at {datetime.now(UTC).isoformat()}")

    if not client.server_healthy():
        print("[session_agent] Server not reachable, exiting")
        return

    check_idle_and_context()
    process_pending_summaries()
    process_crash_notifications()

    print("[session_agent] Done")


if __name__ == "__main__":
    main()
