import os

# ==========================================
# Vertex AI 및 애플리케이션 환경 설정
# ==========================================
DEFAULT_KEY_PATH = r"C:\Users\dlatowns\Desktop\apikey\imsaejun-2fa5935ba124.json"
if not os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") and os.path.exists(DEFAULT_KEY_PATH):
    os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = DEFAULT_KEY_PATH

PROJECT_ID = os.environ.get("GOOGLE_CLOUD_PROJECT", "imsaejun")
LOCATION = os.environ.get("GOOGLE_CLOUD_LOCATION", "us-central1")
PORT = 8501

BASE_DIR = os.getcwd()
CHAT_DIR = os.path.join(BASE_DIR, ".ide_chats")
os.makedirs(CHAT_DIR, exist_ok=True)

PACKAGE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(PACKAGE_DIR, "static")

IGNORE_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".ide_chats",
    ".venv",
    "venv",
    ".next",
    "dist",
    "build",
    "ide",
}

PROTECTED_FILES = {
    os.path.abspath(os.path.join(BASE_DIR, "main.py")),
}

AVAILABLE_MODELS = [
    {"id": "gemini-4-carbon", "label": "Gemini 4 Carbon (gemini-4-carbon)"},
    {"id": "gemini-4-argon", "label": "Gemini 4 Argon (gemini-4-argon)"},
    {"id": "gemini-4-hydrogen", "label": "Gemini 4 Hydrogen (gemini-4-hydrogen)"},
    {"id": "gemini-3.8-flash", "label": "Gemini 3.8 Flash (gemini-3.8-flash)"},
    {"id": "gemini-2.5-pro", "label": "Gemini 2.5 Pro (gemini-2.5-pro)"},
    {"id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash (gemini-2.5-flash)"},
]

DEFAULT_MODEL = "gemini-4-argon"

THINKING_LEVELS = [
    {"id": "AUTO", "label": "추론: 자동(기본)"},
    {"id": "MINIMAL", "label": "추론: 최소 (Minimal)"},
    {"id": "LOW", "label": "추론: 낮음 (Low)"},
    {"id": "MEDIUM", "label": "추론: 보통 (Medium)"},
    {"id": "HIGH", "label": "추론: 높음 (High)"},
    {"id": "XHIGH", "label": "추론: 최고 (XHigh)"},
]

DEFAULT_THINKING_LEVEL = "AUTO"

