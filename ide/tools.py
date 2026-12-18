import os
import threading
from .config import BASE_DIR, IGNORE_DIRS, PACKAGE_DIR, PROTECTED_FILES

_action_state = threading.local()


def reset_actions():
    _action_state.actions = []


def _record_action(action_type: str, path: str):
    if not hasattr(_action_state, "actions"):
        _action_state.actions = []
    _action_state.actions.append({"type": action_type, "path": path})


def get_actions() -> list:
    return list(getattr(_action_state, "actions", []))


def safe_path(rel_path: str) -> str:
    rel_path = rel_path.strip().lstrip("/\\")
    target = os.path.abspath(os.path.join(BASE_DIR, rel_path))
    if os.path.commonpath([BASE_DIR, target]) != BASE_DIR:
        raise ValueError("작업 디렉토리 외부 경로에는 접근할 수 없습니다.")
    return target


def _is_protected(target: str) -> bool:
    abs_target = os.path.abspath(target)
    if abs_target in PROTECTED_FILES:
        return True
    if os.path.commonpath([PACKAGE_DIR, abs_target]) == PACKAGE_DIR:
        return True
    return False


def get_tree_list() -> list[str]:
    items = []
    for root, dirs, files in os.walk(BASE_DIR):
        dirs[:] = sorted([d for d in dirs if d not in IGNORE_DIRS])
        rel_root = os.path.relpath(root, BASE_DIR)
        for f in sorted(files):
            if f == "main.py" and rel_root == ".":
                continue
            rel_file = f if rel_root == "." else os.path.join(rel_root, f)
            items.append(rel_file.replace("\\", "/"))
    return items


def list_files() -> str:
    """현재 작업 디렉토리의 모든 폴더와 파일 목록을 반환합니다."""
    _record_action("scan", "작업 디렉토리 구조 조회")
    tree = get_tree_list()
    return "\n".join(tree) if tree else "(현재 디렉토리가 비어 있습니다)"


def read_file(filepath: str) -> str:
    """작업 디렉토리 내 특정 파일의 텍스트 내용을 읽어옵니다."""
    target = safe_path(filepath)
    if not os.path.isfile(target):
        return f"오류: '{filepath}' 파일이 존재하지 않습니다."
    _record_action("read", filepath)
    with open(target, "r", encoding="utf-8", errors="replace") as f:
        return f.read()


def write_file(filepath: str, content: str) -> str:
    """작업 디렉토리에 새 파일을 생성하거나 기존 파일의 내용을 덮어씁니다."""
    target = safe_path(filepath)
    if _is_protected(target):
        return "오류: 실행 중인 IDE 시스템 파일은 수정할 수 없습니다."
    existed = os.path.exists(target)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w", encoding="utf-8") as f:
        f.write(content)
    action_type = "edit" if existed else "create"
    _record_action(action_type, filepath.replace("\\", "/"))
    return f"성공: '{filepath}' 파일이 {'수정' if existed else '생성'}되었습니다."


def delete_file(filepath: str) -> str:
    """작업 디렉토리 내 특정 파일을 삭제합니다."""
    target = safe_path(filepath)
    if _is_protected(target):
        return "오류: 실행 중인 IDE 시스템 파일은 삭제할 수 없습니다."
    if not os.path.isfile(target):
        return f"오류: '{filepath}' 파일이 없습니다."
    os.remove(target)
    _record_action("delete", filepath.replace("\\", "/"))
    return f"성공: '{filepath}' 파일이 삭제되었습니다."
