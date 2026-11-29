"""Mission Control extension: the proxy adds the agent-loopd key server-side, is admin/scope gated,
relays SSE, and serves the UI module from agent-loopd."""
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
        if req.headers.get("authorization") != "Bearer k-123":
            return httpx.Response(401, json={"detail": "invalid or missing API key"})
        return httpx.Response(200, json={"path": req.url.path, "query": str(req.url.query, "ascii") if isinstance(req.url.query, bytes) else str(req.url.query),
                                         "body": req.content.decode() or None})
    return handle


@pytest.fixture
def client(monkeypatch):
    seen = []
    transport = httpx.MockTransport(upstream_handler(seen))
    real = httpx.AsyncClient
    monkeypatch.setattr(backend.httpx, "AsyncClient", lambda *a, **kw: real(*a, transport=transport, **{k: v for k, v in kw.items() if k != "transport"}))
    monkeypatch.setenv("AGENT_LOOP_URL", "http://loopd:8095/")
    monkeypatch.setenv("AGENT_LOOP_API_KEY", "k-123")
    state = {"admin": True, "token": False, "scopes": []}
    monkeypatch.setattr(backend, "require_admin", lambda request: None if state["admin"] else (_ for _ in ()).throw(
        backend.HTTPException(403, "Admin only")))
    app = FastAPI()

    @app.middleware("http")
    async def fake_auth(request: Request, call_next):
        request.state.api_token = state["token"]
        request.state.api_token_scopes = state["scopes"]
        return await call_next(request)

    app.include_router(backend.setup())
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


def test_stream_and_ui_module(client):
    c, _, _ = client
    r = c.get("/api/mission-control/api/v1/tasks/3/stream")
    assert r.status_code == 200 and "event: state" in r.text
    ui = c.get("/api/mission-control/ui/mc.js")
    assert ui.status_code == 200 and ui.headers["content-type"].startswith("text/javascript")


def test_unconfigured_is_a_clear_503(client, monkeypatch):
    c, _, _ = client
    monkeypatch.delenv("AGENT_LOOP_API_KEY")
    r = c.get("/api/mission-control/api/v1/tasks")
    assert r.status_code == 503 and "AGENT_LOOP_API_KEY" in r.json()["detail"]
