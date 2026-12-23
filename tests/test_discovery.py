import io
import json
import unittest
from contextlib import redirect_stdout
from email.message import Message
from unittest.mock import patch
from urllib.error import HTTPError

from clients import check_discovery as smoke


class Response(io.BytesIO):
    def __init__(self, value, mime="application/json", status=200):
        super().__init__(value if isinstance(value, bytes) else json.dumps(value).encode())
        self.headers = Message()
        self.headers["Content-Type"] = mime
        self.status = status


class DiscoveryTests(unittest.TestCase):
    def test_default_offline(self):
        with patch.object(smoke, "build_opener") as opener, redirect_stdout(io.StringIO()):
            self.assertEqual(smoke.main([]), 0)
            self.assertEqual(smoke.main(["--mcp"]), 0)
            opener.assert_not_called()

    def test_get_only_and_specific_400(self):
        def answer(req, timeout):
            if req.full_url.endswith(smoke.INFO):
                raise HTTPError(req.full_url, 400, "private response", {}, io.BytesIO())
            return Response(smoke.fixture(req.full_url[len(smoke.BASE):])[0])
        with patch.object(smoke, "build_opener") as build, redirect_stdout(io.StringIO()) as out:
            build.return_value.open.side_effect = answer
            self.assertEqual(smoke.main(["--live"]), 1)
            requests = [c.args[0] for c in build.return_value.open.call_args_list]
            self.assertEqual([r.full_url for r in requests], [smoke.BASE + p for p in smoke.PATHS])
            self.assertTrue(all(r.get_method() == "GET" for r in requests))
            self.assertIn("FAIL /api/v1/world-info HTTP 400", out.getvalue())
            self.assertNotIn("private response", out.getvalue())

    def test_mcp_exchange_with_sse(self):
        methods = []

        def answer(req, timeout):
            path = req.full_url[len(smoke.BASE):]
            if path != smoke.MCP:
                return Response(smoke.fixture(path)[0])
            self.assertEqual(req.get_method(), "POST")
            self.assertFalse(req.has_header("Authorization"))
            message = json.loads(req.data)
            methods.append(message["method"])
            reply, _ = smoke.fixture(path, message)
            if message["method"] == "initialize":
                reply["result"]["protocolVersion"] = "2025-06-18"
                res = Response(reply)
                res.headers["Mcp-Session-Id"] = "local-id"
                return res
            self.assertEqual(req.get_header("Mcp-session-id"), "local-id")
            self.assertEqual(req.get_header("Mcp-protocol-version"), "2025-06-18")
            if reply is None:
                self.assertNotIn("id", message)
                return Response(b"", status=202)
            return Response(b": ping\n\ndata: " + json.dumps(reply).encode() + b"\n\n",
                            "text/event-stream")

        with patch.object(smoke, "build_opener") as build, redirect_stdout(io.StringIO()):
            build.return_value.open.side_effect = answer
            self.assertEqual(smoke.main(["--live", "--mcp"]), 0)
            self.assertEqual(methods, ["initialize", "notifications/initialized", "tools/list"])

    def test_invalid_responses(self):
        with self.assertRaises(smoke.Failure):
            smoke.parse_response(Response(b"<html>", "text/html"), None)
        with self.assertRaises(smoke.Failure):
            smoke.rpc_result({"jsonrpc": "2.0", "id": 2, "result": {}}, 1)
        with self.assertRaises(smoke.Failure):
            smoke.live(smoke.MCP, {"method": "tools/call"})
        with self.assertRaises(smoke.Failure):
            smoke.check_document(lambda path: ({"events": []}, None), smoke.VISIT)
