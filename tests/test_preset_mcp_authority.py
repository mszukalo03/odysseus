"""Fork: persona-allowlisted MCP tools are admitted by request authority."""
from src.agent_runtime.authority import RequestAuthority, create_request_authority
from src.agent_runtime.authority import ExactOperation
from src.tool_policy import ToolPolicy

SUBMIT = "mcp__f4cfa45a__submit_task"
ARGS = '{"kind": "code-pr", "repo": "wimelire", "todo_id": "r0029"}'


def _op(name=SUBMIT):
    return ExactOperation.normalize(name, ARGS)


def _base():
    return create_request_authority("Submit wimelire r0029", owner="michael", session_id="s1")


def test_unlisted_mcp_tool_is_denied_without_grant():
    assert not _base().permits(_op())


def test_preset_grant_admits_allowlisted_mcp_tools():
    auth = _base().grant_mcp_tools({SUBMIT, "mcp__f4cfa45a__agent_status"})
    assert auth.permits(_op())
    assert auth.permits(_op("mcp__f4cfa45a__agent_status"))
    assert not auth.permits(_op("mcp__other__delete_everything"))


def test_grant_ignores_non_mcp_names_and_is_idempotent():
    base = _base()
    auth = base.grant_mcp_tools({"bash", "write_file", "mcp__bad"})
    assert auth is base
    once = base.grant_mcp_tools({SUBMIT})
    assert once.grant_mcp_tools({SUBMIT}).grants == once.grants


def test_denials_and_disable_mcp_still_win():
    auth = _base().grant_mcp_tools({SUBMIT})
    assert not auth.restrict(None, {SUBMIT}).permits(_op())
    assert not auth.restrict(ToolPolicy(disable_mcp=True)).permits(_op())
    assert not RequestAuthority.empty(owner="michael").restrict(
        ToolPolicy(block_all_tool_calls=True)).grant_mcp_tools({SUBMIT}).permits(_op())


class _FakeManager:
    """Stands in for the live MCP manager: one connected HTTP server."""

    def __init__(self):
        from src.agent_runtime.resources import ExternalResource
        self.res = {n: ExternalResource("mcp", "http://100.96.143.85:8096", "f4cfa45a", n, "inc1")
                    for n in ("submit_task", "agent_status")}

    def resource_identity(self, qualified):
        parts = qualified.split("__", 2)
        return self.res.get(parts[2]) if len(parts) == 3 and parts[1] == "f4cfa45a" else None


def test_granted_tools_pass_the_sealed_backend_check(monkeypatch):
    import pytest as _pytest
    import src.tool_execution as te
    from src.agent_runtime.remote_resources import ResourceIdentityError, bind_backend_for_operation

    fake = _FakeManager()
    monkeypatch.setattr(te, "get_mcp_manager", lambda: fake)
    base = _base()
    with _pytest.raises(ResourceIdentityError):
        bind_backend_for_operation(base, _op())
    auth = base.grant_mcp_tools({SUBMIT, "mcp__f4cfa45a__agent_status"})
    assert fake.res["submit_task"] in auth.backend_resources
    bound = bind_backend_for_operation(auth, _op())
    assert bound.resource == fake.res["submit_task"]
    assert bind_backend_for_operation(auth, _op("mcp__f4cfa45a__agent_status")).resource == fake.res["agent_status"]
