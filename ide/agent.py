from google import genai
from google.genai import types
from .config import LOCATION, PROJECT_ID
from .tools import (
    delete_file,
    get_actions,
    list_files,
    read_file,
    reset_actions,
    write_file,
)

client = genai.Client(vertexai=True, project=PROJECT_ID, location=LOCATION)

SYSTEM_PROMPT = (
    "당신은 사용자의 로컬 작업 디렉토리를 직접 관리하는 코딩 에이전트 IDE입니다. "
    "파일을 생성하거나 수정할 때는 채팅창에 코드만 길게 출력하지 말고, 반드시 제공된 도구(list_files, read_file, write_file, delete_file)를 사용해 "
    "실제 디렉토리에 파일을 생성/수정하세요. 작업 전 필요하면 list_files나 read_file로 기존 구조를 먼저 확인하고, 작업 완료 후 변경 사항을 간결히 요약하세요."
)

SAFETY_SETTINGS = [
    types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold=types.HarmBlockThreshold.BLOCK_NONE),
    types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold=types.HarmBlockThreshold.BLOCK_NONE),
    types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HARASSMENT, threshold=types.HarmBlockThreshold.BLOCK_NONE),
    types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold=types.HarmBlockThreshold.BLOCK_NONE),
]


def ask_agent(
    messages: list,
    user_text: str,
    model_id: str,
    thinking_level: str = "AUTO",
) -> tuple[str, list]:
    reset_actions()

    contents = []
    for msg in messages:
        role = "user" if msg["role"] == "user" else "model"
        contents.append(types.Content(role=role, parts=[types.Part.from_text(text=msg["text"])]))
    contents.append(types.Content(role="user", parts=[types.Part.from_text(text=user_text)]))

    thinking_config = None
    if thinking_level and thinking_level.upper() not in ("AUTO", "THINKING_LEVEL_UNSPECIFIED"):
        try:
            level_enum = types.ThinkingLevel(thinking_level.upper())
            thinking_config = types.ThinkingConfig(thinking_level=level_enum)
        except ValueError:
            thinking_config = None

    response = client.models.generate_content(
        model=model_id,
        contents=contents,
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT,
            tools=[list_files, read_file, write_file, delete_file],
            safety_settings=SAFETY_SETTINGS,
            temperature=0.3,
            thinking_config=thinking_config,
        ),
    )
    reply_text = response.text or "(도구 작업을 완료했습니다.)"
    return reply_text, get_actions()
