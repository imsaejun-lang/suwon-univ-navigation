import json
import os
import uuid
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

from .agent import ask_agent
from .config import (
    AVAILABLE_MODELS,
    BASE_DIR,
    DEFAULT_MODEL,
    DEFAULT_THINKING_LEVEL,
    PROJECT_ID,
    STATIC_DIR,
    THINKING_LEVELS,
)
from .sessions import delete_session, list_sessions, load_session, save_session
from .tools import get_tree_list, safe_path

STATIC_MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
}


class IDEHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass  # 콘솔 로그 깔끔하게 유지

    def _send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_static(self, rel_path: str):
        safe_rel = rel_path.lstrip("/").replace("/", os.sep)
        target = os.path.abspath(os.path.join(STATIC_DIR, safe_rel))
        if os.path.commonpath([STATIC_DIR, target]) != STATIC_DIR or not os.path.isfile(target):
            self._send_json({"error": "Not found"}, 404)
            return

        _, ext = os.path.splitext(target)
        mime_type = STATIC_MIME_TYPES.get(ext, "application/octet-stream")
        with open(target, "rb") as f:
            content = f.read()

        self.send_response(200)
        self.send_header("Content-Type", mime_type)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)

        if parsed.path == "/":
            self._send_static("index.html")

        elif parsed.path.startswith("/static/"):
            self._send_static(parsed.path[len("/static/"):])

        elif parsed.path == "/api/info":
            self._send_json({
                "workspace": BASE_DIR,
                "project": PROJECT_ID,
                "models": AVAILABLE_MODELS,
                "default_model": DEFAULT_MODEL,
                "thinking_levels": THINKING_LEVELS,
                "default_thinking_level": DEFAULT_THINKING_LEVEL,
            })

        elif parsed.path == "/api/files":
            self._send_json({"files": get_tree_list()})

        elif parsed.path == "/api/file":
            rel = qs.get("path", [""])[0]
            try:
                target = safe_path(rel)
                with open(target, "r", encoding="utf-8", errors="replace") as f:
                    self._send_json({"content": f.read()})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)

        elif parsed.path == "/api/sessions":
            self._send_json({"sessions": list_sessions()})

        elif parsed.path == "/api/session":
            sid = qs.get("id", [""])[0]
            self._send_json(load_session(sid))

        else:
            self._send_json({"error": "Not found"}, 404)

    def do_POST(self):
        parsed = urlparse(self.path)
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length).decode("utf-8"))

        if parsed.path == "/api/file":
            try:
                target = safe_path(body["path"])
                with open(target, "w", encoding="utf-8") as f:
                    f.write(body["content"])
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"error": str(e)}, 400)

        elif parsed.path == "/api/chat":
            sid = body.get("session_id") or str(uuid.uuid4())
            history = body.get("messages", [])
            prompt = body.get("prompt", "")
            model_id = body.get("model", DEFAULT_MODEL)
            thinking_level = body.get("thinking_level", DEFAULT_THINKING_LEVEL)

            try:
                reply, actions = ask_agent(history, prompt, model_id, thinking_level)
                updated_messages = history + [
                    {"role": "user", "text": prompt},
                    {"role": "model", "text": reply, "actions": actions},
                ]
                save_session(sid, updated_messages)
                self._send_json({"reply": reply, "actions": actions})
            except Exception as e:
                self._send_json({"error": str(e)}, 500)

        else:
            self._send_json({"error": "Not found"}, 404)

    def do_DELETE(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        if parsed.path == "/api/session":
            sid = qs.get("id", [""])[0]
            delete_session(sid)
            self._send_json({"ok": True})
        else:
            self._send_json({"error": "Not found"}, 404)
