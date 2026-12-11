#!/usr/bin/env python3
"""
remember-bot tuner: weekly script that acts on the observer's findings.

Reads observations from the last 7 days and:
  - repeat_topic: makes sure the topic is listed in MEMORY.md
  - project_thread: generates project_state_<name>.md for threads of 5+ sessions
  - prunes MEMORY.md entries older than 90 days
  - promotes strong LRC candidates and refreshes LRC state summaries

It only writes memory files, its own run log and rows in the database. The
git commit/push of the memory directory and the Telegram summary are opt-in
(see README.md).
"""

import re
import sqlite3
import subprocess
from datetime import UTC, datetime, timedelta

import client
import config
from claude_cli import run_claude

LOG_HEADER = "# remember-bot tuner log"


def get_db():
    conn = sqlite3.connect(str(config.db_path()))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def log_action(observation_type: str, detail: str, action_taken: str):
    client.post("/observations", {
        "observation_type": observation_type,
        "detail": detail,
        "severity": "action_taken",
        "action_taken": action_taken,
    })


def ensure_memory_entry(topic: str) -> bool:
    """Append topic to MEMORY.md if not already present. Returns True if added."""
    memory_file = config.memory_dir() / "MEMORY.md"
    memory_file.parent.mkdir(parents=True, exist_ok=True)
    existing = memory_file.read_text() if memory_file.exists() else ""
    # Simple containment check (case-insensitive)
    if topic.lower() in existing.lower():
        return False
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    entry = f"\n- [{timestamp}] [auto-tuner] {topic}"
    with open(memory_file, "a") as f:
        f.write(entry)
    print(f"[tuner] Added to MEMORY.md: {topic}")
    return True


def generate_project_state(topic: str, session_ids: list, conn) -> str:
    """Use Claude to generate a project_state file from session summaries and turns."""
    # Gather summaries from sessions mentioning this topic
    summaries = []
    for sid in session_ids[:10]:
        row = conn.execute(
            "SELECT title, summary, started_at FROM sessions WHERE id=?", (sid,)
        ).fetchone()
        if row and row["summary"]:
            summaries.append(f"Session {sid} ({row['started_at'][:10]}): {row['title']}\n{row['summary']}")

    # Get a sample of relevant turns
    turns_text = []
    for sid in session_ids[:5]:
        turns = conn.execute(
            """SELECT role, content FROM turns WHERE session_id=? AND role='user'
               ORDER BY id ASC LIMIT 5""",
            (sid,)
        ).fetchall()
        for t in turns:
            turns_text.append(f"[session {sid}] {t['content'][:200]}")

    summaries_block = "\n\n".join(summaries) if summaries else "(no summaries available)"
    turns_block = "\n".join(turns_text[:20]) if turns_text else "(no turns available)"

    prompt = f"""You are helping a developer document a project. Based on the session data below, write a concise project state document.

Topic/Project: "{topic}"
Sessions found: {len(session_ids)} (ids: {session_ids[:10]})

SESSION SUMMARIES:
{summaries_block}

SAMPLE TURNS:
{turns_block}

Write a project_state markdown document with these sections:
# Project: {topic}

## What it is
(1-2 sentences)

## Current status
(what's been built, where things stand)

## Key decisions made
(bullet points)

## Next steps / open questions
(bullet points)

## Sessions
(list the session IDs and dates)

Keep it factual and brief. Only include what's evident from the sessions above. Do not invent details."""

    return run_claude(prompt, timeout=120)


def process_repeat_topics(observations: list) -> list:
    """Ensure repeat topics are in MEMORY.md. Returns list of actions taken."""
    actions = []
    seen_topics = set()

    for obs in observations:
        if obs["observation_type"] != "repeat_topic":
            continue
        # Extract the phrase from detail like: "phrase" appeared in N sessions
        m = re.search(r'"([^"]+)"', obs["detail"])
        if not m:
            continue
        phrase = m.group(1)
        if phrase in seen_topics:
            continue
        seen_topics.add(phrase)

        added = ensure_memory_entry(f'Recurring topic: "{phrase}"')
        if added:
            actions.append(f'Added "{phrase}" to MEMORY.md (repeat topic)')
            log_action("repeat_topic", obs["detail"], f'Added to MEMORY.md: "{phrase}"')

    return actions


def process_project_threads(observations: list, conn) -> list:
    """Generate project_state files for strong project threads. Returns actions taken."""
    actions = []
    seen_topics = set()

    for obs in observations:
        if obs["observation_type"] != "project_thread":
            continue
        # Only act on threads that don't already have a file
        if "already exists" in obs["detail"]:
            continue

        m = re.search(r'"([^"]+)"', obs["detail"])
        if not m:
            continue
        phrase = m.group(1)
        if phrase in seen_topics:
            continue
        seen_topics.add(phrase)

        # Extract session count
        count_m = re.search(r"spans (\d+) sessions", obs["detail"])
        if not count_m or int(count_m.group(1)) < 5:
            continue

        sanitized = re.sub(r"[^\w]", "_", phrase.lower()).strip("_")
        project_file = config.memory_dir() / f"project_state_{sanitized}.md"

        if project_file.exists():
            print(f"[tuner] {project_file.name} already exists, skipping")
            continue

        print(f"[tuner] Generating {project_file.name} for topic: {phrase}")

        # Find all sessions mentioning this phrase
        session_rows = conn.execute(
            """SELECT DISTINCT t.session_id
               FROM turns t
               WHERE LOWER(t.content) LIKE ?
               ORDER BY t.session_id""",
            (f"%{phrase.lower()}%",)
        ).fetchall()
        session_ids = [r["session_id"] for r in session_rows]

        content = generate_project_state(phrase, session_ids, conn)
        if not content or len(content) < 100:
            print(f"[tuner] Claude returned insufficient content for {phrase}, skipping")
            continue

        project_file.parent.mkdir(parents=True, exist_ok=True)
        project_file.write_text(content)
        action_msg = f"Created {project_file.name}"
        actions.append(f"Created {project_file.name} (topic '{phrase}', {len(session_ids)} sessions)")
        log_action("project_thread", obs["detail"], action_msg)

    return actions


def prune_old_memory_entries() -> list:
    """Remove MEMORY.md entries older than 90 days that haven't been referenced recently."""
    memory_file = config.memory_dir() / "MEMORY.md"
    if not memory_file.exists():
        return []

    actions = []
    cutoff = datetime.now() - timedelta(days=90)
    lines = memory_file.read_text().splitlines()
    kept = []
    pruned = []

    for line in lines:
        # Lines with timestamps like [2026-01-15 10:30]
        m = re.search(r'\[(\d{4}-\d{2}-\d{2})', line)
        if m:
            try:
                entry_date = datetime.strptime(m.group(1), "%Y-%m-%d")
                if entry_date < cutoff:
                    pruned.append(line)
                    continue
            except ValueError:
                pass
        kept.append(line)

    if pruned:
        memory_file.write_text("\n".join(kept))
        action_msg = f"Pruned {len(pruned)} entries older than 90 days from MEMORY.md"
        actions.append(action_msg)
        log_action("prune", f"Removed {len(pruned)} old entries", action_msg)
        print(f"[tuner] {action_msg}")

    return actions


def _git(args: list[str], cwd: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)


def git_commit(message: str) -> bool:
    """Commit the memory directory, and optionally push. Both are opt-in.

    REMEMBER_BOT_GIT_COMMIT=1 enables a local commit, made in the repository
    that contains the memory directory and limited to that directory.
    REMEMBER_BOT_GIT_PUSH=1 (legacy alias: REMEMBER_TUNER_PUSH=1) additionally
    pushes, but only to the remote and
    branch named by REMEMBER_BOT_GIT_REMOTE / REMEMBER_BOT_GIT_BRANCH; there
    is no implicit `git push`. Returns True if a commit was created.
    """
    if not config.git_commit_enabled():
        print("[tuner] Git commit disabled (set REMEMBER_BOT_GIT_COMMIT=1 to enable)")
        return False

    memory_dir = config.memory_dir()
    if not memory_dir.is_dir():
        print(f"[tuner] Memory directory {memory_dir} does not exist, nothing to commit")
        return False
    cwd = str(memory_dir)

    try:
        added = _git(["add", "--", "."], cwd)
        if added.returncode != 0:
            print(f"[tuner] Git add failed: {added.stderr.strip()}")
            return False
        committed = _git(["commit", "-m", message, "--", "."], cwd)
        if committed.returncode != 0:
            print(f"[tuner] Git commit failed: {(committed.stderr or committed.stdout).strip()}")
            return False
        print(f"[tuner] Git commit: {message}")

        if not config.git_push_enabled():
            return True
        remote, branch = config.git_remote(), config.git_branch()
        if not remote or not branch:
            print(
                "[tuner] Git push skipped: push is enabled but "
                "REMEMBER_BOT_GIT_REMOTE and REMEMBER_BOT_GIT_BRANCH are not both set"
            )
            return True
        pushed = _git(["push", remote, f"HEAD:refs/heads/{branch}"], cwd)
        if pushed.returncode != 0:
            print(f"[tuner] Git push failed: {pushed.stderr.strip()}")
        else:
            print(f"[tuner] Git push: {remote} {branch}")
        return True
    except OSError as e:
        print(f"[tuner] Git error: {e}")
        return False


def update_run_log(actions: list, observations_summary: list):
    """Prepend an entry for this run to the tuner log.

    The log can contain topics taken from stored conversations, so it lives at
    REMEMBER_BOT_TUNER_LOG (default: tuner-log.md next to the database), which
    is meant to stay out of version control.
    """
    log_file = config.tuner_log_path()
    today = datetime.now().strftime("%Y-%m-%d")

    obs_lines = "\n".join(f"- {o}" for o in observations_summary) if observations_summary else "- No significant observations"
    action_lines = "\n".join(f"- {a}" for a in actions) if actions else "- No changes made"

    entry = f"""## {today} tuner run

### Observations
{obs_lines}

### Actions taken
{action_lines}

---

"""
    existing = log_file.read_text() if log_file.exists() else ""
    if existing.startswith(LOG_HEADER):
        existing = existing[len(LOG_HEADER):].lstrip("\n")
    log_file.parent.mkdir(parents=True, exist_ok=True)
    log_file.write_text(f"{LOG_HEADER}\n\n{entry}{existing}")


def promote_lrc_candidates(conn) -> list:
    """Promote LRC candidates with session_count >= 5 to full LRCs using Claude."""
    actions = []

    rows = conn.execute(
        "SELECT * FROM lrc_candidates WHERE session_count >= 5 AND promoted=0"
    ).fetchall()

    for row in rows:
        topic = row["topic"]
        suggested_type = row["suggested_type"] or "project"

        print(f"[tuner] Promoting LRC candidate: {topic} (type={suggested_type}, sessions={row['session_count']})")

        prompt = f"""You are categorising a recurring topic from a developer's session history.

Topic: "{topic}"
Appears in {row['session_count']} sessions
Suggested type: {suggested_type}

Determine:
1. Is this better as "project" (an ongoing codebase/feature) or "issue" (a recurring bug/problem)?
2. Write a 1-2 sentence description of what this topic likely refers to.

Respond in this exact format (no extra text):
TYPE: project
DESCRIPTION: <your description here>"""

        result = run_claude(prompt, timeout=60)
        lrc_type = suggested_type
        description = None

        if result:
            type_m = re.search(r"^TYPE:\s*(\w+)", result, re.MULTILINE)
            desc_m = re.search(r"^DESCRIPTION:\s*(.+)$", result, re.MULTILINE)
            if type_m:
                lrc_type = type_m.group(1).strip().lower()
                if lrc_type not in ("project", "issue"):
                    lrc_type = suggested_type
            if desc_m:
                description = desc_m.group(1).strip()

        resp = client.post("/lrc", {
            "name": topic,
            "lrc_type": lrc_type,
            "description": description,
            "priority": 6,
            "confirmed_by": "deduction",
        })

        if resp.get("ok"):
            conn.execute(
                "UPDATE lrc_candidates SET promoted=1 WHERE id=?", (row["id"],)
            )
            conn.commit()
            action_msg = f"Promoted LRC candidate '{topic}' -> {lrc_type} (id={resp.get('id')})"
            actions.append(action_msg)
            log_action("lrc_promoted", f"Candidate '{topic}' promoted", action_msg)
            print(f"[tuner] {action_msg}")

    return actions


def update_lrc_states(conn) -> list:
    """Update state summaries for project-type LRCs active this week."""
    actions = []
    now = datetime.now(UTC)
    seven_days_ago = now - timedelta(days=7)
    # Stored timestamps are naive UTC, so compare against a naive UTC string.
    seven_days_ago_iso = seven_days_ago.replace(tzinfo=None).isoformat()

    lrc_rows = conn.execute(
        "SELECT * FROM lrc WHERE status='active' AND lrc_type='project'"
    ).fetchall()

    for lrc_row in lrc_rows:
        lrc = dict(lrc_row)
        lrc_id = lrc["id"]
        lrc_name = lrc["name"]

        # Find sessions linked to this LRC in the last 7 days
        session_rows = conn.execute(
            """SELECT DISTINCT ls.session_id FROM lrc_sessions ls
               JOIN sessions s ON ls.session_id=s.id
               WHERE ls.lrc_id=? AND s.started_at > ?""",
            (lrc_id, seven_days_ago_iso)
        ).fetchall()

        # Also check sessions by keyword if not enough linked ones
        if len(session_rows) < 3:
            keyword_rows = conn.execute(
                """SELECT DISTINCT t.session_id FROM turns t
                   JOIN sessions s ON t.session_id=s.id
                   WHERE LOWER(t.content) LIKE ? AND s.started_at > ?
                   LIMIT 10""",
                (f"%{lrc_name.lower()}%", seven_days_ago_iso)
            ).fetchall()
            all_sids = {r["session_id"] for r in session_rows} | {r["session_id"] for r in keyword_rows}
        else:
            all_sids = {r["session_id"] for r in session_rows}

        if len(all_sids) < 3:
            continue

        print(f"[tuner] Updating state for LRC '{lrc_name}' ({len(all_sids)} sessions this week)")

        # Pull recent turns from these sessions
        turns_text = []
        for sid in sorted(all_sids)[:5]:
            turns = conn.execute(
                """SELECT role, content FROM turns WHERE session_id=?
                   ORDER BY id DESC LIMIT 10""",
                (sid,)
            ).fetchall()
            for t in reversed(turns):
                turns_text.append(f"[{t['role']}]: {t['content'][:300]}")

        turns_block = "\n".join(turns_text[:30]) if turns_text else "(no turns)"
        current_state = lrc.get("state") or "(no previous state)"

        prompt = f"""You are summarising the current status of a recurring project from a developer's session history.

Project/LRC: "{lrc_name}"
Description: {lrc.get('description') or '(none)'}
Previous state: {current_state}

Recent session turns (this week):
{turns_block}

Write a 2-4 sentence plain-English summary of the CURRENT state of this project.
Focus on: what was built/changed this week, what's currently working, what's still open.
Be specific and factual — only include what's evident from the turns above.
Do not start with "I" or "The project". Just write the state directly."""

        result = run_claude(prompt, timeout=90)
        if result and len(result) > 30:
            resp = client.patch(f"/lrc/{lrc_id}", {"state": result})
            if resp.get("ok"):
                action_msg = f"Updated state for LRC '{lrc_name}': {result[:120]}..."
                actions.append(action_msg)
                log_action("lrc_state_updated", f"LRC '{lrc_name}' state updated", action_msg)
                print(f"[tuner] State updated for '{lrc_name}'")

    return actions


def main():
    print(f"[tuner] Starting at {datetime.now(UTC).isoformat()}")

    if not client.server_healthy():
        print("[tuner] Server not reachable or not healthy, exiting")
        return

    # Get observations from last 7 days
    data = client.get("/observations?limit=200")
    all_observations = data.get("observations", [])

    now = datetime.now(UTC)
    seven_days_ago = now - timedelta(days=7)
    # created_at is written by SQLite as "YYYY-MM-DD HH:MM:SS" in UTC
    cutoff = seven_days_ago.strftime("%Y-%m-%d %H:%M:%S")
    recent_obs = [
        o for o in all_observations
        if o.get("created_at", "") > cutoff
    ]
    print(f"[tuner] {len(recent_obs)} observations in last 7 days")

    conn = get_db()
    all_actions = []
    observations_summary = []

    try:
        # Process repeat topics
        topic_actions = process_repeat_topics(recent_obs)
        all_actions.extend(topic_actions)

        # Count repeat topics for summary
        repeat_count = sum(1 for o in recent_obs if o["observation_type"] == "repeat_topic")
        if repeat_count:
            observations_summary.append(f"{repeat_count} repeat topics detected this week")

        # Process project threads
        thread_actions = process_project_threads(recent_obs, conn)
        all_actions.extend(thread_actions)

        thread_count = sum(1 for o in recent_obs if o["observation_type"] == "project_thread")
        if thread_count:
            observations_summary.append(f"{thread_count} project threads detected")

        # Prune old memory entries
        prune_actions = prune_old_memory_entries()
        all_actions.extend(prune_actions)

        # Context gap summary
        gap_count = sum(1 for o in recent_obs if o["observation_type"] == "context_gap")
        if gap_count:
            observations_summary.append(f"{gap_count} context gap events this week")

        # Promote strong LRC candidates
        lrc_promote_actions = promote_lrc_candidates(conn)
        all_actions.extend(lrc_promote_actions)
        if lrc_promote_actions:
            observations_summary.append(f"{len(lrc_promote_actions)} LRC candidate(s) promoted")

        # Update LRC states
        lrc_state_actions = update_lrc_states(conn)
        all_actions.extend(lrc_state_actions)
        if lrc_state_actions:
            observations_summary.append(f"{len(lrc_state_actions)} LRC state(s) updated")

        # LRC candidate summary
        candidate_count = sum(1 for o in recent_obs if o["observation_type"] == "lrc_candidate")
        if candidate_count:
            observations_summary.append(f"{candidate_count} new LRC candidate(s) detected")

    finally:
        conn.close()

    today = datetime.now().strftime("%Y-%m-%d")

    update_run_log(all_actions, observations_summary)

    # Opt-in: commit (and push) the memory directory if anything changed
    if all_actions:
        git_commit(f"tuner: {len(all_actions)} memory update(s) on {today}")

    obs_lines = "\n".join(f"- {o}" for o in observations_summary) if observations_summary else "- Nothing significant this week"
    action_lines = "\n".join(f"- {a}" for a in all_actions) if all_actions else "- No changes made"

    client.telegram_send(
        f"remember-bot weekly tune, {today}\n\n"
        f"Observations this week:\n{obs_lines}\n\n"
        f"Changes made:\n{action_lines}\n\n"
        "Only memory files and the database were updated."
    )
    print(f"[tuner] Done. Actions taken: {len(all_actions)}")


if __name__ == "__main__":
    main()
