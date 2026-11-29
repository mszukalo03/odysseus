"""Fork: keep credentials that ride in URLs out of request lines and logs.

``split_url_token`` moves a ``?token=`` (or ``access_token`` / ``api_key``)
query credential of an HTTP MCP server URL into an ``Authorization: Bearer``
header, so the client never sends it in the request line that httpx logs.

``RedactSecretsFilter`` is a logging filter for the root handlers: any
``token=`` / ``key=`` / ``secret=`` / ``password=`` style query value in a log
message is replaced with ``[redacted]``, whatever logger produced it.
"""
from __future__ import annotations

import logging
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

URL_TOKEN_PARAMS = ("token", "access_token", "api_key", "apikey")

_SECRET_QUERY_RE = re.compile(
    r"(?i)([?&;](?:[\w.-]*_)?(?:token|key|apikey|secret|password|passwd|auth)=)[^&\s\"'<>#]+")


def split_url_token(url):
    """Return ``(url_without_token, headers)``; headers is ``{}`` when there is no token."""
    if not isinstance(url, str) or "?" not in url:
        return url, {}
    parts = urlsplit(url)
    pairs = parse_qsl(parts.query, keep_blank_values=True)
    token = next((v for k, v in pairs if k.lower() in URL_TOKEN_PARAMS and v), "")
    if not token:
        return url, {}
    rest = [(k, v) for k, v in pairs if k.lower() not in URL_TOKEN_PARAMS]
    clean = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(rest), parts.fragment))
    return clean, {"Authorization": f"Bearer {token}"}


def redact(text):
    return _SECRET_QUERY_RE.sub(r"\1[redacted]", text) if isinstance(text, str) else text


class RedactSecretsFilter(logging.Filter):
    def filter(self, record):
        try:
            message = record.getMessage()
        except Exception:
            return True
        cleaned = redact(message)
        if cleaned != message:
            record.msg, record.args = cleaned, ()
        return True
