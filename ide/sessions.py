import json
import os
from datetime import datetime
from .config import CHAT_DIR


def session_path(sid: str) -> str:
    safe_id = "".join(c for c in sid if c.isalnum() or c in "-_")
    return os.path.join(CHAT_DIR, f"{safe_id}.json")


def list_sessions() -> list[dict]:
    sessions = []
    for fname in os.listdir(CHAT_DIR):
        if fname.endswith(".json"):
            fpath = os.path.join(CHAT_DIR, fname)
            try:
                with open(fpath, "r", encoding="utf-8") as f:
                    data = json.load(f)
                sessions.append({
                    "id": data["id"],
                    "title": data.get("title", "새 채팅"),
                    "updated_at": data.get("updated_at", ""),
                })
            except Exception:
                pass
    sessions.sort(key=lambda x: x["updated_at"], reverse=True)
    return sessions


def load_session(sid: str) -> dict:
    fpath = session_path(sid)
    if os.path.exists(fpath):
        with open(fpath, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"id": sid, "messages": []}


def save_session(sid: str, messages: list[dict]) -> dict:
    title = messages[0]["text"][:28] if messages else "새 채팅"
    session_data = {
        "id": sid,
        "title": title,
        "updated_at": datetime.now().isoformat(),
        "messages": messages,
    }
    with open(session_path(sid), "w", encoding="utf-8") as f:
        json.dump(session_data, f, ensure_ascii=False, indent=2)
    return session_data


def delete_session(sid: str) -> None:
    fpath = session_path(sid)
    if os.path.exists(fpath):
        os.remove(fpath)
