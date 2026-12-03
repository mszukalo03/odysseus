"""Mission Control: a same-origin proxy from Odysseus to agent-loopd (the agent task engine).

The UI itself lives in agent-loopd (omega-code agent-loop/agentloop/ui/mc.js) so there is one copy;
this extension serves it from agent-loopd and forwards /api/v1 calls with the agent-loopd API key
added here, server-side. That keeps the key out of the browser and avoids mixed content (Odysseus is
https behind Tailscale Serve, agent-loopd is plain http on the tailnet).

Env (Odysseus .env):
  AGENT_LOOP_URL       agent-loopd base URL, e.g. http://100.96.143.85:8095
  AGENT_LOOP_API_KEY   an agent-loopd user key (`agent-loop keygen <user>` on the daemon host)

Admin-only: every call acts as that one agent-loopd user. API tokens need the mission-control:use scope.
"""
import logging
import os

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response, StreamingResponse

from core.middleware import reject_cross_site, require_admin

logger = logging.getLogger(__name__)

SCOPES = {"mission-control:use"}
FORWARD_HEADERS = ("content-type", "last-event-id")
MAX_BODY = 256 * 1024


def _config():
    base = os.environ.get("AGENT_LOOP_URL", "").rstrip("/")
    key = os.environ.get("AGENT_LOOP_API_KEY", "")
    if not base or not key:
        raise HTTPException(503, "Mission Control isn't configured: set AGENT_LOOP_URL and AGENT_LOOP_API_KEY in Odysseus's .env")
    return base, key


def _guard(request: Request, mutating: bool = False) -> None:
    require_admin(request)
    if getattr(request.state, "api_token", False):
        raw = getattr(request.state, "api_token_scopes", []) or []
        scopes = {s.strip() for s in (raw.split(",") if isinstance(raw, str) else raw) if s and s.strip()}
        if not scopes.intersection(SCOPES):
            raise HTTPException(403, "API token missing required scope: mission-control:use")
    if mutating:
        reject_cross_site(request)


def setup() -> APIRouter:
    router = APIRouter(prefix="/api/mission-control", tags=["mission-control"])

    @router.get("/ui/mc.js")
    async def ui_module(request: Request):
        _guard(request)
        base, _ = _config()
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                r = await client.get(f"{base}/ui/mc.js")
        except httpx.HTTPError as exc:
            raise HTTPException(502, f"agent-loopd unreachable ({exc.__class__.__name__})")
        if r.status_code != 200:
            raise HTTPException(502, f"agent-loopd returned {r.status_code} for the UI")
        return Response(r.content, media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @router.api_route("/api/v1/{path:path}", methods=["GET", "POST"])
    async def proxy(path: str, request: Request):
        _guard(request, mutating=request.method != "GET")
        if ".." in path.split("/"):
            raise HTTPException(400, "invalid path")
        base, key = _config()
        url = f"{base}/api/v1/{path}"
        headers = {k: v for k, v in request.headers.items() if k.lower() in FORWARD_HEADERS}
        headers["Authorization"] = f"Bearer {key}"
        body = await request.body()
        if len(body) > MAX_BODY:
            raise HTTPException(413, "request too large")
        params = list(request.query_params.multi_items())

        if request.method == "GET" and path.endswith("/stream"):
            client = httpx.AsyncClient(timeout=httpx.Timeout(10, read=None))
            try:
                upstream = await client.send(client.build_request("GET", url, headers=headers, params=params), stream=True)
            except httpx.HTTPError as exc:
                await client.aclose()
                raise HTTPException(502, f"agent-loopd unreachable ({exc.__class__.__name__})")
            if upstream.status_code != 200:
                content = await upstream.aread()
                await upstream.aclose(); await client.aclose()
                return Response(content, status_code=upstream.status_code, media_type=upstream.headers.get("content-type"))

            async def relay():
                try:
                    async for chunk in upstream.aiter_bytes():
                        if await request.is_disconnected():
                            break
                        yield chunk
                finally:
                    await upstream.aclose()
                    await client.aclose()

            return StreamingResponse(relay(), media_type="text/event-stream",
                                     headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

        try:
            async with httpx.AsyncClient(timeout=30) as client:
                r = await client.request(request.method, url, headers=headers, params=params, content=body or None)
        except httpx.HTTPError as exc:
            raise HTTPException(502, f"agent-loopd unreachable ({exc.__class__.__name__})")
        return Response(r.content, status_code=r.status_code, media_type=r.headers.get("content-type", "application/json"))

    return router
