# Anuncio Español (v3)

스페인 현지 광고로 배우는 왕초보 스페인어 웹앱입니다.

## 프로젝트 구조

```text
anuncio-espanol/
├── index.html          # 메인 HTML 구조 (플레이어, 자막 바, 해설, 단어장 드로어, 광고 등록/수정 모달)
├── styles.css          # 스타일시트
├── app.js              # 애플리케이션 로직 (YouTube IFrame API, 싱크 오프셋, 북마크, CRUD)
├── data/
│   └── lessons.json    # 날짜별 광고 학습 데이터 및 추가 팩
├── vercel.json         # Vercel 정적 배포 설정
└── README.md
```

## 로컬 실행 방법 (YouTube 오류 153 방지)

`file://` 경로로 직접 열면 YouTube 임베드 정책(`Referer` 누락)으로 재생이 제한될 수 있습니다. 반드시 로컬 웹 서버로 실행하세요.

```bash
cd /Users/kevin_kang/orca/projects/Home/anuncio-espanol
python3 -m http.server 8080
```

브라우저에서 `http://localhost:8080` 으로 접속하면 정상 동작합니다.

## 정식 웹 호스팅 (`https://`) 배포

별도 빌드 과정이 없는 순수 정적 웹앱(HTML/CSS/JS/JSON)이므로 아래 플랫폼에 그대로 배포할 수 있습니다.

- **Vercel:** `npx vercel` 또는 GitHub 저장소 연결 후 Root Directory를 `anuncio-espanol`로 지정 (`vercel.json` 포함됨)
- **Netlify:** 폴더 업로드 또는 GitHub 연동 (Publish directory: `.`)
- **GitHub Pages:** 저장소 Settings → Pages에서 브랜치/폴더 지정

정식 `https://` 도메인에서 실행되면 `window.location.origin`이 YouTube IFrame API의 `origin` 파라미터로 자동 전달되어 오류 153 없이 안정적으로 재생됩니다.
