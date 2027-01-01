#!/bin/bash
cd "$(dirname "$0")" || exit 1

PORT=8080

if ! lsof -iTCP:${PORT} -sTCP:LISTEN -t >/dev/null 2>&1; then
  echo "🇪🇸 로컬 웹 서버(포트 ${PORT})를 시작합니다..."
  python3 -m http.server "${PORT}" >/tmp/anuncio_http.log 2>&1 &
  HTTP_PID=$!
  trap "kill ${HTTP_PID} 2>/dev/null || true" EXIT
  sleep 1
fi

echo "📱 가입 없이 휴대폰에서 접속할 수 있는 공개 HTTPS 링크를 생성합니다..."
echo "아래에 표시되는 https://... 주소를 휴대폰 브라우저에 입력하세요."
echo "종료하려면 Ctrl+C 를 누르거나 창을 닫으세요."
echo ""

ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=30 -R 80:localhost:${PORT} nokey@localhost.run
