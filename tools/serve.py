# 프로토타입 폴더를 캐시 없이 내보내는 확인용 정적 서버다. Live Server와 같은 http:// 실행 경로를 확인할 때 쓴다.
# 사용: python tools/serve.py [포트]   (기본 포트 8123)
# 고친 파일이 브라우저 캐시 때문에 반영되지 않는 일을 막으려고 모든 응답에 Cache-Control: no-store를 붙인다.

import functools
import http.server
import os
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'secret-tidy-prototype'))


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    # 윈도 레지스트리 설정에 따라 .js가 text/plain으로 나가는 일을 막는다.
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8123
    handler = functools.partial(NoCacheHandler, directory=ROOT)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', port), handler)
    print('serving', ROOT, 'at http://127.0.0.1:%d/' % port, flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
