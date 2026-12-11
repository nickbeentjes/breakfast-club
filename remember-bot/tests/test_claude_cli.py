import subprocess

import claude_cli


def test_default_command_is_restricted_and_has_no_skip_flag():
    cmd = claude_cli.build_claude_command("claude")
    assert claude_cli.SKIP_PERMISSIONS_FLAG not in cmd
    assert cmd == ["claude", "--print", "--tools", "", "--strict-mcp-config"]


def test_skip_flag_only_with_explicit_opt_in(monkeypatch):
    monkeypatch.setenv("REMEMBER_BOT_CLAUDE_SKIP_PERMISSIONS", "0")
    assert claude_cli.SKIP_PERMISSIONS_FLAG not in claude_cli.build_claude_command("claude")
    monkeypatch.setenv("REMEMBER_BOT_CLAUDE_SKIP_PERMISSIONS", "1")
    assert claude_cli.build_claude_command("claude") == ["claude", "--print", claude_cli.SKIP_PERMISSIONS_FLAG]


def test_run_claude_sends_prompt_on_stdin(monkeypatch):
    calls = []

    def fake_run(cmd, **kwargs):
        calls.append((cmd, kwargs))
        return subprocess.CompletedProcess(cmd, 0, stdout=" answer \n", stderr="")

    monkeypatch.setenv("CLAUDE_BIN", "/nonexistent/claude")
    monkeypatch.setattr(claude_cli.subprocess, "run", fake_run)

    assert claude_cli.run_claude("--looks-like-a-flag") == "answer"
    cmd, kwargs = calls[0]
    assert cmd[0] == "/nonexistent/claude"
    assert "--looks-like-a-flag" not in cmd
    assert kwargs["input"] == "--looks-like-a-flag"
    assert claude_cli.SKIP_PERMISSIONS_FLAG not in cmd


def test_run_claude_returns_empty_on_failure(monkeypatch):
    monkeypatch.setenv("CLAUDE_BIN", "/nonexistent/claude")

    def failing(cmd, **kwargs):
        return subprocess.CompletedProcess(cmd, 1, stdout="partial", stderr="boom")

    monkeypatch.setattr(claude_cli.subprocess, "run", failing)
    assert claude_cli.run_claude("hi") == ""

    def timing_out(cmd, **kwargs):
        raise subprocess.TimeoutExpired(cmd, 1)

    monkeypatch.setattr(claude_cli.subprocess, "run", timing_out)
    assert claude_cli.run_claude("hi") == ""


def test_run_claude_without_binary_does_not_spawn(monkeypatch):
    monkeypatch.setattr(claude_cli.config, "claude_bin", lambda: None)

    def must_not_run(*args, **kwargs):
        raise AssertionError("subprocess.run must not be called")

    monkeypatch.setattr(claude_cli.subprocess, "run", must_not_run)
    assert claude_cli.run_claude("hi") == ""
