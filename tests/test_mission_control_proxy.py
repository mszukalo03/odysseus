"""Mission Control extension: the proxy adds the agent-loopd key server-side, is admin/scope gated,
relays SSE, and serves the UI module from agent-loopd."""
import hashlib

import httpx
import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from extensions.mission_control import backend


def upstream_handler(seen):
    def handle(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        if req.url.path == "/ui/mc.js":
            return httpx.Response(200, text="export function mount() {}", headers={"content-type": "text/javascript"})
        if req.url.path.endswith("/stream"):
            return httpx.Response(200, content=b'event: state\ndata: {"state":"done"}\n\n',
                                  headers={"content-type": "text/event-stream"})
        if req.headers.get("authorization") not in ("Bearer k-123", "Bearer k-alice", "Bearer k-bob"):
            return httpx.Response(401, json={"detail": "invalid or missing API key"})
        return httpx.Response(200, json={"path": req.url.path, "query": str(req.url.query, "ascii") if isinstance(req.url.query, bytes) else str(req.url.query),
                                         "body": req.content.decode() or None})
    return handle


@pytest.fixture
def client(monkeypatch):
    seen = []
    transport = httpx.MockTransport(upstream_handler(seen))
    real = httpx.AsyncClient
    made = []

    def make_client(*a, **kw):
        made.append(1)
        return real(*a, transport=transport, **{k: v for k, v in kw.items() if k != "transport"})
    monkeypatch.setattr(backend.httpx, "AsyncClient", make_client)
    monkeypatch.setattr(backend, "_client", None)          # one shared client per test
    monkeypatch.setenv("AGENT_LOOP_URL", "http://loopd:8095/")
    monkeypatch.setenv("AGENT_LOOP_API_KEY", "k-123")
    state = {"admin": True, "token": False, "scopes": [], "user": "michael"}
    monkeypatch.setattr(backend, "require_admin", lambda request: None if state["admin"] else (_ for _ in ()).throw(
        backend.HTTPException(403, "Admin only")))
    app = FastAPI()

    @app.middleware("http")
    async def fake_auth(request: Request, call_next):
        request.state.api_token = state["token"]
        request.state.api_token_scopes = state["scopes"]
        request.state.current_user = state["user"]
        return await call_next(request)

    app.include_router(backend.setup())
    state["clients_made"] = made
    return TestClient(app), seen, state


def test_get_adds_key_and_keeps_query(client):
    c, seen, _ = client
    r = c.get("/api/mission-control/api/v1/tasks?limit=5&state=queued")
    assert r.status_code == 200
    assert r.json()["path"] == "/api/v1/tasks"
    assert "limit=5" in r.json()["query"]
    assert seen[-1].headers["authorization"] == "Bearer k-123"


def test_browser_never_sets_the_key(client):
    c, seen, _ = client
    c.get("/api/mission-control/api/v1/workers", headers={"Authorization": "Bearer attacker"})
    assert seen[-1].headers["authorization"] == "Bearer k-123"


def test_post_forwards_body_and_rejects_cross_site(client):
    c, seen, _ = client
    r = c.post("/api/mission-control/api/v1/tasks/3/action", json={"action": "pause"})
    assert r.status_code == 200 and '"pause"' in r.json()["body"]
    r = c.post("/api/mission-control/api/v1/tasks/3/action", json={"action": "pause"}, headers={"Sec-Fetch-Site": "cross-site"})
    assert r.status_code == 403


def test_non_admin_and_unscoped_tokens_are_refused(client):
    c, _, state = client
    state["admin"] = False
    assert c.get("/api/mission-control/api/v1/tasks").status_code == 403
    # Non-admin with a scoped API token must STILL be refused (prevents escalating to the server-side admin key)
    state.update(token=True, scopes=["mission-control:use"])
    assert c.get("/api/mission-control/api/v1/tasks").status_code == 403
    # Admin with unscoped token is refused; admin with scoped token (list or comma-string) succeeds
    state.update(admin=True, token=True, scopes=["ithaca:read"])
    assert c.get("/api/mission-control/api/v1/tasks").status_code == 403
    state["scopes"] = ["mission-control:use"]
    assert c.get("/api/mission-control/api/v1/tasks").status_code == 200
    state["scopes"] = "chat,mission-control:use"
    assert c.get("/api/mission-control/api/v1/tasks").status_code == 200


def test_disabled_by_default_and_scope_registered_when_enabled(monkeypatch):
    from src import extension_host
    ext = next(e for e in extension_host.discover() if e.id == "mission_control")
    assert ext.manifest.get("enabled_by_default") is False
    monkeypatch.setenv("ODYSSEUS_EXTENSIONS_ENABLED", "mission_control")
    from routes.api_token_routes import _allowed_scopes
    assert "mission-control:use" in _allowed_scopes()


def test_stream_is_relayed(client):
    c, _, _ = client
    r = c.get("/api/mission-control/api/v1/tasks/3/stream")
    assert r.status_code == 200 and "event: state" in r.text


def test_ui_module_is_the_vendored_copy_not_what_agent_loopd_serves(client):
    c, seen, _ = client
    ui = c.get("/api/mission-control/ui/mc.js")
    assert ui.status_code == 200 and ui.headers["content-type"].startswith("text/javascript")
    assert ui.content == backend.UI_FILE.read_bytes()
    assert ui.headers["x-ui-sha256"] == hashlib.sha256(ui.content).hexdigest()
    assert b"export function mount" in ui.content
    assert not [r for r in seen if r.url.path == "/ui/mc.js"]          # agent-loopd was never asked for the script


def test_ui_module_fails_closed_when_not_vendored(client, monkeypatch, tmp_path):
    c, _, _ = client
    monkeypatch.setattr(backend, "UI_FILE", tmp_path / "missing.js")
    r = c.get("/api/mission-control/ui/mc.js")
    assert r.status_code == 503 and "vendor" in r.json()["detail"]


def test_ui_module_still_needs_admin(client):
    c, _, state = client
    state["admin"] = False
    assert c.get("/api/mission-control/ui/mc.js").status_code == 403


def test_one_shared_client_for_all_calls(client):
    c, _, state = client
    for _ in range(3):
        assert c.get("/api/mission-control/api/v1/tasks").status_code == 200
    c.get("/api/mission-control/api/v1/tasks/3/stream")
    assert len(state["clients_made"]) == 1


def test_a_silent_stream_gets_a_read_timeout_and_an_error_event(monkeypatch):
    class Hang(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b"event: state\ndata: {}\n\n"
            raise httpx.ReadTimeout("no ping")

    def handle(req):
        return httpx.Response(200, stream=Hang(), headers={"content-type": "text/event-stream"})
    transport = httpx.MockTransport(handle)
    real = httpx.AsyncClient
    monkeypatch.setattr(backend.httpx, "AsyncClient", lambda *a, **kw: real(*a, transport=transport, **kw))
    monkeypatch.setattr(backend, "_client", None)
    monkeypatch.setattr(backend, "require_admin", lambda request: None)
    monkeypatch.setenv("AGENT_LOOP_URL", "http://loopd:8095")
    monkeypatch.setenv("AGENT_LOOP_API_KEY", "k-123")
    app = FastAPI()
    app.include_router(backend.setup())
    r = TestClient(app).get("/api/mission-control/api/v1/tasks/3/stream")
    assert "event: state" in r.text and "event: error" in r.text
    assert backend.SSE_READ_TIMEOUT > 15          # longer than agent-loopd's ping interval


def test_unconfigured_is_a_clear_503(client, monkeypatch):
    c, _, _ = client
    monkeypatch.delenv("AGENT_LOOP_API_KEY")
    r = c.get("/api/mission-control/api/v1/tasks")
    assert r.status_code == 503 and "AGENT_LOOP_API_KEY" in r.json()["detail"]


def test_per_user_key_from_env_and_file(client, monkeypatch, tmp_path):
    c, seen, state = client
    keys_file = tmp_path / "user-keys.json"
    keys_file.write_text('{"alice": "k-alice", "bob": "k-old"}', encoding="utf-8")
    monkeypatch.setenv("AGENT_LOOP_USER_KEYS_FILE", str(keys_file))
    monkeypatch.setenv("AGENT_LOOP_USER_KEYS", '{"bob": "k-bob"}')

    # Non-admin user with a per-user key can access API and UI with their own key (not the admin key)
    state.update(admin=False, user="alice", token=False, scopes=[])
    r = c.get("/api/mission-control/api/v1/tasks")
    assert r.status_code == 200
    assert seen[-1].headers["authorization"] == "Bearer k-alice"
    assert c.get("/api/mission-control/ui/mc.js").status_code == 200

    # Env JSON overrides file JSON for bob
    state["user"] = "bob"
    r = c.get("/api/mission-control/api/v1/tasks")
    assert r.status_code == 200
    assert seen[-1].headers["authorization"] == "Bearer k-bob"

    # API token scope is still enforced for per-user keys
    state.update(token=True, scopes=["chat"])
    assert c.get("/api/mission-control/api/v1/tasks").status_code == 403
    state["scopes"] = ["mission-control:use"]
    assert c.get("/api/mission-control/api/v1/tasks").status_code == 200

    # Non-admin without a per-user key is still refused
    state.update(admin=False, user="charlie", token=False, scopes=[])
    assert c.get("/api/mission-control/api/v1/tasks").status_code == 403

    # Admin without a per-user key falls back to AGENT_LOOP_API_KEY
    state.update(admin=True, user="michael")
    r = c.get("/api/mission-control/api/v1/tasks")
    assert r.status_code == 200
    assert seen[-1].headers["authorization"] == "Bearer k-123"
