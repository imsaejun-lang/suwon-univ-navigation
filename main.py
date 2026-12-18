import webbrowser
from http.server import ThreadingHTTPServer

from ide.config import BASE_DIR, PORT
from ide.server import IDEHandler


def main():
    url = f"http://localhost:{PORT}"
    print("==========================================")
    print(" Vertex Coding Sub-IDE 실행 중")
    print(f" 작업 디렉토리: {BASE_DIR}")
    print(f" 접속 주소: {url}")
    print(" 종료하려면 터미널에서 Ctrl+C 를 누르세요.")
    print("==========================================")
    webbrowser.open(url)
    ThreadingHTTPServer(("127.0.0.1", PORT), IDEHandler).serve_forever()


if __name__ == "__main__":
    main()
