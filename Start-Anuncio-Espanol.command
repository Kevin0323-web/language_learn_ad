#!/bin/bash
cd "$(dirname "$0")" || exit 1

PORT=8080
URL="http://localhost:${PORT}"

if lsof -iTCP:${PORT} -sTCP:LISTEN -t >/dev/null 2>&1; then
  echo "이미 ${URL} 에서 서버가 실행 중입니다. 브라우저를 엽니다..."
  open "${URL}"
  exit 0
fi

echo "🇪🇸 Anuncio Español 로컬 서버를 시작합니다: ${URL}"
echo "종료하려면 이 창에서 Ctrl+C 를 누르거나 창을 닫으세요."

(sleep 1 && open "${URL}") &
python3 -m http.server "${PORT}"
