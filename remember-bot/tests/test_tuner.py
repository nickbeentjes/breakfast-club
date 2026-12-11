import subprocess

import pytest

import config
import tuner


@pytest.fixture
def git_calls(monkeypatch, tmp_path):
    """Record every subprocess call the tuner makes instead of running it."""
    calls = []

    def fake_run(cmd, **kwargs):
        calls.append((cmd, kwargs))
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    monkeypatch.setattr(tuner.subprocess, "run", fake_run)
    (tmp_path / "memory").mkdir()
    return calls


def git_subcommands(calls):
    return [cmd[1] for cmd, _ in calls]


def test_no_git_by_default(git_calls):
    assert tuner.git_commit("tuner: test") is False
    assert git_calls == []


def test_push_flag_alone_does_nothing(monkeypatch, git_calls):
    monkeypatch.setenv("REMEMBER_BOT_GIT_PUSH", "1")
    monkeypatch.setenv("REMEMBER_BOT_GIT_REMOTE", "origin")
    monkeypatch.setenv("REMEMBER_BOT_GIT_BRANCH", "main")
    assert tuner.git_commit("tuner: test") is False
    assert git_calls == []


def test_commit_opt_in_commits_memory_dir_without_pushing(monkeypatch, git_calls, tmp_path):
    monkeypatch.setenv("REMEMBER_BOT_GIT_COMMIT", "1")
    assert tuner.git_commit("tuner: test") is True
    assert git_subcommands(git_calls) == ["add", "commit"]
    assert all(kwargs["cwd"] == str(tmp_path / "memory") for _, kwargs in git_calls)
    assert git_calls[1][0] == ["git", "commit", "-m", "tuner: test", "--", "."]


def test_push_needs_explicit_remote_and_branch(monkeypatch, git_calls):
    monkeypatch.setenv("REMEMBER_BOT_GIT_COMMIT", "1")
    monkeypatch.setenv("REMEMBER_BOT_GIT_PUSH", "1")
    monkeypatch.setenv("REMEMBER_BOT_GIT_REMOTE", "origin")  # branch missing
    tuner.git_commit("tuner: test")
    assert "push" not in git_subcommands(git_calls)


@pytest.mark.parametrize("push_var", ["REMEMBER_BOT_GIT_PUSH", "REMEMBER_TUNER_PUSH"])
def test_push_goes_to_named_remote_and_branch(monkeypatch, git_calls, push_var):
    monkeypatch.setenv("REMEMBER_BOT_GIT_COMMIT", "1")
    monkeypatch.setenv(push_var, "1")
    monkeypatch.setenv("REMEMBER_BOT_GIT_REMOTE", "backup")
    monkeypatch.setenv("REMEMBER_BOT_GIT_BRANCH", "memory")
    tuner.git_commit("tuner: test")
    assert git_subcommands(git_calls) == ["add", "commit", "push"]
    assert git_calls[2][0] == ["git", "push", "backup", "HEAD:refs/heads/memory"]


def test_legacy_push_alias_still_requires_commit_opt_in(monkeypatch, git_calls):
    monkeypatch.setenv("REMEMBER_TUNER_PUSH", "1")
    monkeypatch.setenv("REMEMBER_BOT_GIT_REMOTE", "backup")
    monkeypatch.setenv("REMEMBER_BOT_GIT_BRANCH", "memory")
    assert tuner.git_commit("tuner: test") is False
    assert git_calls == []


def test_no_push_when_commit_fails(monkeypatch, tmp_path):
    calls = []

    def fake_run(cmd, **kwargs):
        calls.append(cmd)
        return subprocess.CompletedProcess(cmd, 1 if cmd[1] == "commit" else 0, stdout="", stderr="nothing to commit")

    monkeypatch.setattr(tuner.subprocess, "run", fake_run)
    (tmp_path / "memory").mkdir()
    monkeypatch.setenv("REMEMBER_BOT_GIT_COMMIT", "1")
    monkeypatch.setenv("REMEMBER_BOT_GIT_PUSH", "1")
    monkeypatch.setenv("REMEMBER_BOT_GIT_REMOTE", "backup")
    monkeypatch.setenv("REMEMBER_BOT_GIT_BRANCH", "memory")
    assert tuner.git_commit("tuner: test") is False
    assert [c[1] for c in calls] == ["add", "commit"]


def test_run_log_goes_to_configured_path_not_changelog(tmp_path):
    tuner.update_run_log(["first action"], ["one observation"])
    tuner.update_run_log([], [])
    log = config.tuner_log_path()
    assert log == tmp_path / "tuner-log.md"
    text = log.read_text()
    assert text.startswith(tuner.LOG_HEADER)
    assert text.count(tuner.LOG_HEADER) == 1
    assert text.index("No changes made") < text.index("first action")  # newest first
    assert not (tmp_path / "CHANGELOG.md").exists()


def test_memory_entry_added_once_and_old_entries_pruned(monkeypatch, tmp_path):
    monkeypatch.setattr(tuner.client, "post", lambda *a, **k: {})
    assert tuner.ensure_memory_entry("Recurring topic: tests") is True
    assert tuner.ensure_memory_entry("recurring topic: TESTS") is False

    memory_file = tmp_path / "memory" / "MEMORY.md"
    memory_file.write_text(memory_file.read_text() + "\n- [2001-01-01 10:00] ancient entry\n- undated entry")
    actions = tuner.prune_old_memory_entries()
    assert len(actions) == 1
    text = memory_file.read_text()
    assert "ancient entry" not in text
    assert "undated entry" in text and "Recurring topic: tests" in text
