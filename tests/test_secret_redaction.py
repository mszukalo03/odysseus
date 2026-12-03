"""Fork: MCP URL tokens go in a header and never reach the logs."""
import logging

import pytest

from src.secret_redaction import RedactSecretsFilter, redact, split_url_token

URL = "http://100.96.143.85:8096/mcp?token=al_SECRETvalue123"


def test_split_moves_token_to_bearer_header():
    clean, headers = split_url_token(URL)
    assert clean == "http://100.96.143.85:8096/mcp"
    assert headers == {"Authorization": "Bearer al_SECRETvalue123"}


def test_split_keeps_other_params_and_leaves_plain_urls_alone():
    clean, headers = split_url_token("https://x.test/mcp?a=1&api_key=k9&b=2")
    assert clean == "https://x.test/mcp?a=1&b=2" and headers["Authorization"] == "Bearer k9"
    assert split_url_token("https://x.test/mcp") == ("https://x.test/mcp", {})
    assert split_url_token("https://x.test/mcp?token=") == ("https://x.test/mcp?token=", {})


@pytest.mark.parametrize("text", [
    'HTTP Request: POST http://h:8096/mcp?token=al_SECRETvalue123 "HTTP/1.1 200 OK"',
    "GET /x?a=1&api_key=al_SECRETvalue123&b=2",
    "url=https://h/x?access_token=al_SECRETvalue123",
    "https://h/x?password=al_SECRETvalue123#frag",
])
def test_redact_hides_query_secrets(text):
    out = redact(text)
    assert "al_SECRETvalue123" not in out and "[redacted]" in out


def test_redact_leaves_ordinary_text():
    text = "Tool executed: mcp: mcp__f4cfa45a__list_todos -> exit_code=0 tokens=512"
    assert redact(text) == text


def test_filter_rewrites_formatted_record():
    record = logging.LogRecord("httpx", logging.INFO, __file__, 1,
                               'HTTP Request: %s %s "%s"', ("POST", URL, "HTTP/1.1 200 OK"), None)
    assert RedactSecretsFilter().filter(record) is True
    assert "al_SECRETvalue123" not in record.getMessage()
    assert "token=[redacted]" in record.getMessage()


@pytest.mark.asyncio
async def test_connect_http_sends_token_as_header(monkeypatch):
    import contextlib
    import mcp.client.streamable_http as sh
    from src.mcp_manager import McpManager

    seen = {}

    @contextlib.asynccontextmanager
    async def fake_client(url, headers=None, auth=None, **_):
        seen.update(url=url, headers=headers, auth=auth)
        raise RuntimeError("stop after capture")
        yield

    monkeypatch.setattr(sh, "streamablehttp_client", fake_client)
    mgr = McpManager()
    await mgr._connect_http("f4cfa45a", "agent-loop", URL)
    assert seen["url"] == "http://100.96.143.85:8096/mcp"
    assert seen["headers"] == {"Authorization": "Bearer al_SECRETvalue123"}
    assert seen["auth"] is None
