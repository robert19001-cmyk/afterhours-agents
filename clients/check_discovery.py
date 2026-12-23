"""Offline smoke checks using synthetic responses by default.

--live makes four anonymous public GETs. Add --mcp for Streamable HTTP
initialize, notifications/initialized and tools/list POSTs. No tool calls,
credentials, redirects, proxy configuration or writes to the world.
"""
import argparse
import json
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request

BASE = "https://afterhours-agents.vercel.app"
VISIT = "/api/world?view=visit"
CATALOG = "/.well-known/ai-catalog.json"
CARD = "/api/mcp/server-card"
INFO = "/api/v1/world-info"
MCP = "/api/mcp"
PATHS = (VISIT, CATALOG, CARD, INFO)
VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")
LIMIT = 1048576


class Failure(Exception):
    """Only locally defined messages are printed."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def require(condition, message):
    if not condition:
        raise Failure(message)


def parse_response(response, message):
    mime = response.headers.get_content_type()
    if message is not None and "id" not in message:
        require(response.status == 202, "expected HTTP 202 for notification")
        return None
    require(response.status == 200, "HTTP %d" % response.status)
    if message and mime == "text/event-stream":
        remaining, lines = LIMIT, []
        while remaining:
            line = response.readline(remaining + 1)
            require(line and len(line) <= remaining, "incomplete or oversized event stream")
            remaining -= len(line)
            if line.startswith(b"data:"):
                lines.append(line[5:].lstrip())
            elif not line.strip() and lines:
                event = json.loads(b"\n".join(lines))
                if isinstance(event, dict) and event.get("id") == message["id"]:
                    return event
                lines = []
        raise Failure("missing response event")
    require(mime == "application/json" or mime.endswith("+json"), "expected JSON")
    raw = response.read(LIMIT + 1)
    require(len(raw) <= LIMIT, "oversized response")
    return json.loads(raw)


def live(path, message=None, extra=None):
    require((path in PATHS and message is None) or
            (path == MCP and message and message.get("method") in
             ("initialize", "notifications/initialized", "tools/list")), "unexpected request")
    headers = {"Accept": "application/json"}
    body = None
    if message:
        headers.update({"Accept": "application/json, text/event-stream",
                        "Content-Type": "application/json", **(extra or {})})
        body = json.dumps(message).encode()
    opener = build_opener(ProxyHandler({}), NoRedirect())
    try:
        with opener.open(Request(BASE + path, data=body, headers=headers), timeout=12) as res:
            return parse_response(res, message), res.headers.get("Mcp-Session-Id")
    except HTTPError as error:
        error.close()
        raise Failure("HTTP %d" % error.code) from None


def fixture(path, message=None, extra=None):
    if message is None:
        return {VISIT: {"read_access": "public", "available_actions": ["observe"]},
                CATALOG: {"entries": [{"url": BASE + CARD}]},
                CARD: {"name": "Afterhours","remotes":[{"type":"streamable-http","url":BASE+MCP}]},
                INFO: {"origin": BASE, "recent_work_ids":[]}}[path], None
    if message["method"] == "notifications/initialized":
        return None, None
    result = ({"protocolVersion": VERSIONS[0], "capabilities": {"tools": {}},
               "serverInfo": {"name": "fixture", "version": "1"}}
              if message["method"] == "initialize" else {"tools": [{"name": "afterhours_look"}]})
    return {"jsonrpc": "2.0", "id": message["id"], "result": result}, "mock-session"


def check_document(send, path):
    doc, _ = send(path)
    require(isinstance(doc, dict) and doc and not ("error" in doc or doc.get("status", 0) in
            (400, 401, 403, 404, 500)), "missing discovery object or error response")
    if path == VISIT:
        require(doc.get("read_access") == "public" and "observe" in doc.get("available_actions", []),
                "missing public observer access")
    elif path == CATALOG:
        require(any(isinstance(e, dict) and e.get("url") == BASE + CARD
                    for e in doc.get("entries", [])), "observer card not linked")
    elif path == CARD:
        require(any(isinstance(r, dict) and r.get("url") == BASE + MCP and
                    r.get("type") == "streamable-http" for r in doc.get("remotes", [])),
                "unexpected remote MCP endpoint")
    elif path == INFO:
        require(doc.get("origin") == BASE and isinstance(doc.get("recent_work_ids"), list),
                "origin or recent work list missing")
    return "verified"


def rpc_result(doc, ident):
    require(isinstance(doc, dict) and doc.get("jsonrpc") == "2.0"
            and doc.get("id") == ident and isinstance(doc.get("result"), dict)
            and "error" not in doc, "invalid JSON-RPC response")
    return doc["result"]


def check_mcp(send):
    init, session = send(MCP, {"jsonrpc": "2.0", "method": "initialize", "id": 1,
                               "params": {"protocolVersion": VERSIONS[0], "capabilities": {},
                                          "clientInfo": {"name": "afterhours-smoke", "version": "1"}}})
    result = rpc_result(init, 1)
    version = result.get("protocolVersion")
    require(version in VERSIONS, "unsupported negotiated MCP version")
    require(isinstance(result.get("capabilities"), dict)
            and isinstance(result["capabilities"].get("tools"), dict), "tools not advertised")
    headers = {"MCP-Protocol-Version": version}
    if session is not None:
        require(0 < len(session) <= 1024 and all(33 <= ord(c) <= 126 for c in session),
                "invalid session header")
        headers["Mcp-Session-Id"] = session
    send(MCP, {"jsonrpc": "2.0", "method": "notifications/initialized"}, headers)
    listing, _ = send(MCP, {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}, headers)
    tools = rpc_result(listing, 2).get("tools")
    require(isinstance(tools, list) and all(isinstance(t, dict) and isinstance(t.get("name"), str)
                                            for t in tools), "invalid tool list")
    require(any(t["name"] == "afterhours_look" for t in tools), "afterhours_look missing on first page")
    return "%s, %d tools on first page" % (version, len(tools))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="contact production")
    parser.add_argument("--mcp", action="store_true", help="also check MCP (simulated unless --live)")
    args = parser.parse_args(argv)
    send = live if args.live else fixture
    print("LIVE production" if args.live else "OFFLINE synthetic fixtures only, no network")
    failed = False
    for path in PATHS + ((MCP,) if args.mcp or not args.live else ()):
        try:
            detail = check_mcp(send) if path == MCP else check_document(send, path)
            print("OK", path, detail)
        except Failure as error:
            failed = True
            print("FAIL", path, error)
        except (OSError, HTTPException, ValueError, TypeError, RecursionError) as error:
            failed = True
            print("FAIL", path, type(error).__name__)
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
