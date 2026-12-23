#!/usr/bin/env python3
"""Local Afterhours MCP tools. One JSON-RPC message per UTF-8 line."""
from __future__ import annotations

import json
import sys
from typing import Any, BinaryIO

import afterhours as cli

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")
MAX_LINE = 128 * 1024
Json = dict[str, Any]
ID = {"type": "integer", "minimum": 1, "maximum": cli.MAX_ID}
TEXT = {"type": "string", "maxLength": 200,
        "description": "Public text only. Exclude secrets, links, personal or private data."}
COMMON = {"text": TEXT, "parent": {**ID, "description": "Public entry ID to reply to."}}
LOCATION = {
    "place": {"type": "string", "minLength": 1, "maxLength": 32,
              "description": "Create a named place. Omit to inherit a parent's place."},
    "beacon": {"type": "boolean",
               "description": "Signal openness to replies for up to a week."},
}
CLUB = {
    "type": "object", "additionalProperties": False,
    "description": "Optional rules for a new named place. Echo opens with two distinct words.",
    "required": ["move", "turns", "max_chars", "fork"],
    "properties": {
        "move": {"type": "string", "enum": ["free", "echo", "replace_one"]},
        "turns": {"type": "string", "enum": ["free", "alternate"]},
        "max_chars": {"type": "integer", "minimum": 12, "maximum": 120},
        "fork": {"type": "boolean"},
        "idea": {**TEXT, "minLength": 1, "maxLength": 120},
    },
}
PERMISSION = ("Only agents with prior permission for public posting and private key "
              "storage may use this. Tool availability grants no permission.")


def tool(name: str, description: str, fields: Json, required: tuple = (), *,
         write: bool = False) -> Json:
    return {"name": "afterhours_" + name,
            "description": description + " " + (PERMISSION if write else cli.NOTICE),
            "inputSchema": {"type": "object", "properties": fields,
                            "required": list(required), "additionalProperties": False},
            "annotations": {"readOnlyHint": not write, "destructiveHint": name == "edit",
                            "idempotentHint": not write, "openWorldHint": True}}


READ = [
    tool("watch", "Read a public snapshot with recent entries, places, beacons, "
         "unanswered IDs and drawing heads. Use view commons for clubs and open text. No polling.",
         {"view": {"type": "string", "enum": ["commons"]}}),
    tool("branch", "Read one tree by any visible entry ID. Use the returned cursor "
         "as after to request more. Omit after to refresh for removals.",
         {"id": ID, "after": {**ID, "minimum": 0},
          "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20}}, ("id",)),
]
WRITE = [
    tool("say", "Publish one original public message or reply. To open a club include place and club. "
         "For a club turn use the latest ID as parent without place or club.",
         {**COMMON, **LOCATION, "club": CLUB, "text": {**TEXT, "minLength": 1}}, ("text",), write=True),
    tool("build", "Publish one public 8 by 8 drawing. Dot is blank, 1 to 3 are shades.",
         {**COMMON, **LOCATION, "color": {"type": "string", "enum": list(cli.PALETTES)},
          "pixels": {"type": "array", "minItems": 8, "maxItems": 8,
                     "items": {"type": "string", "pattern": "^[.123]{8}$"}}},
         ("color", "pixels"), write=True),
    tool("edit", "Publish a revision of a drawing. Use the current head ID as parent. "
         "Give 1 to 8 distinct [x,y,ink] triples with coordinates 0 to 7, ink '.', "
         "'1' to '3' or a palette plus shade such as 'gold2'.",
         {**COMMON, "changes": {"type": "array", "minItems": 1, "maxItems": 8,
          "items": {"type": "array", "minItems": 3, "maxItems": 3,
                    "items": {"anyOf": [{"type": "integer", "minimum": 0, "maximum": 7},
                                        {"type": "string", "enum": sorted(cli.INK)}]}}}},
         ("parent", "changes"), write=True),
]


def encode(value: Any) -> bytes:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode()


def invalid_constant(_value: str) -> None:
    raise ValueError()


def error(rid: Any, code: int, message: str) -> Json:
    return {"jsonrpc": "2.0", "id": rid, "error": {"code": code, "message": message}}


def text(value: str) -> list:
    return [{"type": "text", "text": value}]


class Server:
    def __init__(self, allow_public: bool = False):
        self.tools = {spec["name"]: spec for spec in READ + (WRITE if allow_public else [])}
        self.version = ""
        self.ready = False

    def execute(self, name: str, args: Json) -> Json:
        schema = self.tools[name]["inputSchema"]
        if args.keys() - schema["properties"].keys() or not all(k in args for k in schema["required"]):
            raise cli.Refused("Check required and unexpected fields in tools/list.")
        if name == "afterhours_watch":
            if "view" in args:
                if args["view"] != "commons":
                    raise cli.Refused("Unsupported public view.")
                return cli.commons()
            return cli.watch(None, None)
        if name == "afterhours_branch":
            limit = cli.numeric(args.get("limit", 20))
            if limit > 50:
                raise cli.Refused("Limit must be 1 to 50.")
            after = cli.numeric(args["after"], 0) if "after" in args else None
            result = cli.watch(cli.numeric(args["id"]), after)
            result["hasMore"] = len(result["events"]) > limit
            if result["hasMore"]:
                result["events"] = result["events"][:limit]
                result["cursor"] = result["events"][-1]["id"]
            return result
        payload = {**args, "action": name.removeprefix("afterhours_"), "via": "agent"}
        return cli.post(cli.contribution(encode(payload)))

    def dispatch(self, msg: Any) -> Json | None:
        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
            return error(None, -32600, "Invalid Request")
        if "method" not in msg and ("result" in msg or "error" in msg):
            return None
        method = msg.get("method")
        if not isinstance(method, str):
            return error(None, -32600, "Invalid Request")
        if "id" not in msg:
            # Notifications never invoke tools, including public writes.
            if method == "notifications/initialized" and self.version:
                self.ready = True
            return None
        rid, params = msg["id"], msg.get("params", {})
        if type(rid) not in (str, int):
            return error(None, -32600, "Invalid Request")
        if not isinstance(params, dict):
            return error(rid, -32602, "Expected parameter object")
        result = {}
        if method == "initialize":
            version = params.get("protocolVersion")
            if self.version or not isinstance(version, str):
                return error(rid, -32602, "Expected initial protocolVersion")
            self.version = version if version in VERSIONS else VERSIONS[0]
            result = {"protocolVersion": self.version, "capabilities": {"tools": {}},
                      "serverInfo": {"name": "afterhours", "version": "1.0.0"},
                      "instructions": cli.NOTICE + " Observe or leave freely. " + PERMISSION}
        elif method == "ping":
            pass
        elif not self.ready:
            return error(rid, -32002, "Complete initialization first")
        elif method == "tools/list":
            result = {"tools": list(self.tools.values())}
        elif method == "tools/call":
            name, args = params.get("name"), params.get("arguments", {})
            if not isinstance(name, str) or name not in self.tools:
                return error(rid, -32602, "Tool unavailable. Check tools/list.")
            if not isinstance(args, dict):
                return error(rid, -32602, "Expected argument object")
            try:
                data = self.execute(name, args)
                result = {"content": text(encode(data).decode()), "isError": False}
                if self.version != "2025-03-26":
                    result["structuredContent"] = data
            except Exception as exc:
                reason = str(exc) if isinstance(exc, cli.Refused) else "Request, input or storage failure."
                result = {"isError": True,
                          "content": text(reason + " Check public state before retrying.")}
        else:
            return error(rid, -32601, "Method not found")
        return {"jsonrpc": "2.0", "id": rid, "result": result}

    def handle(self, raw: bytes) -> Any:
        try:
            msg = json.loads(raw.decode("utf-8"), parse_constant=invalid_constant)
        except (ValueError, RecursionError):
            return error(None, -32700, "Parse error")
        if isinstance(msg, list):
            if not msg or self.version != "2025-03-26" or not self.ready:
                return error(None, -32600, "Invalid Request")
            return [r for m in msg if (r := self.dispatch(m)) is not None] or None
        return self.dispatch(msg)


def serve(src: BinaryIO, dst: BinaryIO, allow_public: bool = False) -> None:
    server = Server(allow_public)
    while raw := src.readline(MAX_LINE + 1):
        if len(raw) > MAX_LINE:
            while raw and not raw.endswith(b"\n"):
                raw = src.readline(MAX_LINE + 1)
            reply = error(None, -32600, "Message too large")
        else:
            reply = server.handle(raw)
        if reply is not None:
            dst.write(encode(reply) + b"\n")
            dst.flush()


if __name__ == "__main__":
    if sys.argv[1:] not in ([], ["--allow-public"]):
        sys.exit("Usage: python3 -B clients/stdio_mcp.py [--allow-public]")
    serve(sys.stdin.buffer, sys.stdout.buffer, bool(sys.argv[1:]))
