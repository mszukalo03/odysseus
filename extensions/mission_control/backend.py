"""Mission Control: a same-origin proxy from Odysseus to agent-loopd (the agent task engine).

The UI is written in omega-code (agent-loop/agentloop/ui/mc.js). A copy of it is vendored next to this file
(static/mc.js, see scripts/vendor_mission_control.py) and served from there: the page runs inside Odysseus's admin
origin with an admin session, so whatever script it loads must be code this repo reviewed, not whatever agent-loopd
answers with today. /api/v1 calls are forwarded with the agent-loopd API key added here, server-side. That keeps the
key out of the browser and avoids mixed content (Odysseus is https behind Tailscale Serve, agent-loopd is plain http
on the tailnet).

Env (Odysseus .env):
  AGENT_LOOP_URL             agent-loopd base URL, e.g. http://100.96.143.85:8095
  AGENT_LOOP_API_KEY         fallback agent-loopd key for admins without a per-user key (`agent-loop keygen <user>`)
  AGENT_LOOP_USER_KEYS       optional JSON object mapping Odysseus username -> agent-loopd API key
  AGENT_LOOP_USER_KEYS_FILE  optional path to a JSON file with the same username -> API key mapping

Per-user identity: when the signed-in Odysseus user has a key in AGENT_LOOP_USER_KEYS[_FILE], every
proxied call acts as that user's own agent-loopd identity (even for non-admin Odysseus users).
Users without a per-user key must be Odysseus admins and fall back to AGENT_LOOP_API_KEY.
API tokens always need the mission-control:use scope.
"""
import hashlib
import json
import logging
import os
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response, StreamingResponse

from core.middleware import reject_cross_site, require_admin

logger = logging.getLogger(__name__)

SCOPES = {"mission-control:use"}
FORWARD_HEADERS = ("content-type", "last-event-id")
MAX_BODY = 256 * 1024
UI_FILE = Path(__file__).with_name("static") / "mc.js"
CONNECT_TIMEOUT = 10
REQUEST_TIMEOUT = 30
SSE_READ_TIMEOUT = 60   # agent-loopd sends a ping every 15 s on an idle stream; silence for 60 s means it is gone

_client: httpx.AsyncClient | None = None


def _http() -> httpx.AsyncClient:
    """One client (one connection pool) for every proxied call; per-call timeouts are passed with the request."""
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=httpx.Timeout(REQUEST_TIMEOUT, connect=CONNECT_TIMEOUT),
                                    limits=httpx.Limits(max_connections=40, max_keepalive_connections=10))
    return _client


async def close() -> None:
    global _client
    client, _client = _client, None
    if client is not None:
        await client.aclose()


def _user_keys() -> dict[str, str]:
    """Per-user Odysseus username -> agent-loopd API key mapping from file and/or env JSON."""
    out: dict[str, str] = {}
    keys_file = os.environ.get("AGENT_LOOP_USER_KEYS_FILE", "").strip()
    if keys_file:
        try:
            raw = json.loads(Path(keys_file).expanduser().read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                out.update({str(k).strip(): str(v).strip() for k, v in raw.items() if str(k).strip() and str(v).strip()})
        except (OSError, ValueError) as exc:
            logger.warning("Mission Control failed to read AGENT_LOOP_USER_KEYS_FILE: %s", exc)
    raw_env = os.environ.get("AGENT_LOOP_USER_KEYS", "").strip()
    if raw_env:
        try:
            raw = json.loads(raw_env)
            if isinstance(raw, dict):
                out.update({str(k).strip(): str(v).strip() for k, v in raw.items() if str(k).strip() and str(v).strip()})
        except ValueError as exc:
            logger.warning("Mission Control failed to parse AGENT_LOOP_USER_KEYS: %s", exc)
    return out


def _base_url() -> str:
    base = os.environ.get("AGENT_LOOP_URL", "").rstrip("/")
    if not base:
        raise HTTPException(503, "Mission Control isn't configured: set AGENT_LOOP_URL in Odysseus's .env")
    return base


def _guard(request: Request, mutating: bool = False) -> str | None:
    """Authorize the request and return the resolved per-user key (or None to use the admin fallback).

    A user with their own entry in AGENT_LOOP_USER_KEYS[_FILE] acts as that agent-loopd identity
    without needing Odysseus admin. Everyone else must be an Odysseus admin (never escalating a
    non-admin to AGENT_LOOP_API_KEY). API tokens always need mission-control:use.
    """
    user = getattr(request.state, "current_user", None)
    user_key = _user_keys().get(user) if isinstance(user, str) and user else None
    if not user_key:
        require_admin(request)
    if getattr(request.state, "api_token", False):
        raw = getattr(request.state, "api_token_scopes", []) or []
        scopes = {s.strip() for s in (raw.split(",") if isinstance(raw, str) else raw) if s and s.strip()}
        if not scopes.intersection(SCOPES):
            raise HTTPException(403, "API token missing required scope: mission-control:use")
    if mutating:
        reject_cross_site(request)
    return user_key


def _config(user_key: str | None = None) -> tuple[str, str]:
    base = _base_url()
    key = user_key or os.environ.get("AGENT_LOOP_API_KEY", "")
    if not key:
        raise HTTPException(503, "Mission Control isn't configured: set AGENT_LOOP_API_KEY or AGENT_LOOP_USER_KEYS in Odysseus's .env")
    return base, key


def setup() -> APIRouter:
    router = APIRouter(prefix="/api/mission-control", tags=["mission-control"])

    router.add_event_handler("shutdown", close)

    @router.get("/ui/mc.js")
    async def ui_module(request: Request):
        _guard(request)
        try:
            body = UI_FILE.read_bytes()
        except OSError:
            raise HTTPException(503, "Mission Control's UI isn't vendored: run scripts/vendor_mission_control.py") from None
        return Response(body, media_type="text/javascript",
                        headers={"Cache-Control": "no-cache", "X-UI-SHA256": hashlib.sha256(body).hexdigest()})

    @router.api_route("/api/v1/{path:path}", methods=["GET", "POST"])
    async def proxy(path: str, request: Request):
        user_key = _guard(request, mutating=request.method != "GET")
        if ".." in path.split("/"):
            raise HTTPException(400, "invalid path")
        base, key = _config(user_key)
        url = f"{base}/api/v1/{path}"
        headers = {k: v for k, v in request.headers.items() if k.lower() in FORWARD_HEADERS}
        headers["Authorization"] = f"Bearer {key}"
        body = await request.body()
        if len(body) > MAX_BODY:
            raise HTTPException(413, "request too large")
        params = list(request.query_params.multi_items())

        if request.method == "GET" and path.endswith("/stream"):
            client = _http()
            sse_timeout = httpx.Timeout(REQUEST_TIMEOUT, connect=CONNECT_TIMEOUT, read=SSE_READ_TIMEOUT)
            try:
                upstream = await client.send(client.build_request("GET", url, headers=headers, params=params, timeout=sse_timeout),
                                             stream=True)
            except httpx.HTTPError as exc:
                raise HTTPException(502, f"agent-loopd unreachable ({exc.__class__.__name__})")
            if upstream.status_code != 200:
                content = await upstream.aread()
                await upstream.aclose()
                return Response(content, status_code=upstream.status_code, media_type=upstream.headers.get("content-type"))

            async def relay():
                try:
                    async for chunk in upstream.aiter_bytes():
                        if await request.is_disconnected():
                            break
                        yield chunk
                except httpx.ReadTimeout:      # nothing, not even a ping, for SSE_READ_TIMEOUT: tell the page to reconnect
                    yield b"event: error\ndata: {\"error\": \"agent-loopd stopped answering\"}\n\n"
                except httpx.HTTPError:
                    pass
                finally:
                    await upstream.aclose()

            return StreamingResponse(relay(), media_type="text/event-stream",
                                     headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

        try:
            r = await _http().request(request.method, url, headers=headers, params=params, content=body or None)
        except httpx.HTTPError as exc:
            raise HTTPException(502, f"agent-loopd unreachable ({exc.__class__.__name__})")
        return Response(r.content, status_code=r.status_code, media_type=r.headers.get("content-type", "application/json"))

    return router
