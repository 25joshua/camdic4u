# AGENTS.md — camdic4u-site

## Project Context & Operations

- **Business goal:** Camdic4U 모바일 앱(카메라 OCR 단어 사전 + SRS 단어장)의 공식 웹사이트. 랜딩 페이지, 개인정보처리방침, 서비스 약관, 앱 원격 설정을 호스팅한다.
- **Tech stack:** 순수 정적 HTML + 인라인 CSS. 프레임워크, 빌드 도구, 패키지 매니저, JS 번들 없음.
- **Hosting:** GitHub Pages — `https://25joshua.github.io/camdic4u/` (README 참조). push 시 자동 배포되는 것으로 보임.

**Files:**

- `index.html` — 랜딩 페이지. 기능 소개, YouTube 사용법 영상 임베드, 정책 링크.
- `privacy.html` — 개인정보처리방침 (한/영 병기, 제3자 SDK/서비스 표 포함).
- `terms.html` — 서비스 약관.
- `model_fallbacks.json` — 앱이 런타임에 fetch하는 원격 모델 폴백 목록. 프로바이더별 모델명 배열 (`gemini`, `groq`).
- `share.html` + `share-app.js` — 사용자 공유 단어장 허브. Firebase(Auth+Firestore+Storage) 사용, CDN 모듈 로드, 빌드 없음.
- `firebase-config.js` — Firebase 웹 앱 config. `appId`는 웹 앱 전용 값 필요 (콘솔에서 웹 앱 등록 후 채움).
- `firebase/firestore.rules` — 보안 규칙 원본. Firebase 콘솔에 붙여넣어 적용. (Storage 미사용 — Spark 무료 플랜)
- `icon.png` — 앱 아이콘 (랜딩 페이지에서 참조).

**Operational Commands:**

- Local preview: `index.html`을 브라우저로 직접 열거나, `python -m http.server 8000` / `npx serve`로 정적 서빙.
- Deploy: `git push origin main` (GitHub Pages 자동 배포).
- Test: 자동화된 테스트 없음. 변경 후 브라우저에서 각 페이지 렌더링과 링크 동작을 수동 확인.

## Golden Rules

**Immutable:**

- `privacy.html`과 `terms.html`에는 앱이 실제 사용하는 제3자 서비스/SDK만 명시한다. 앱 측 개인정보 처리 변경 시 두 문서를 동기화한다. (OpenRouter 제거 커밋 이력 참조)
- `model_fallbacks.json`의 JSON 스키마(`{"<provider>": ["<model>", ...]}`)는 앱이 파싱하는 계약이다. 구조 변경 시 앱 호환성을 먼저 확인한다.
- Google Search Console verification meta 태그(`index.html` head)를 제거하지 않는다.
- YouTube 임베드는 `youtube-nocookie.com` 도메인을 유지한다.
- 공유 허브는 Firebase 프로젝트 `gen-lang-client-0102925085`(앱과 동일 프로젝트)를 사용한다. 앱의 Crashlytics에는 영향 없음. 새 서비스를 끄거나 규칙을 전면 개방하지 않는다.
- 업로드는 로그인 필수, 다운로드/열람은 공개. `decks`/`deckFiles` 컬렉션 문서는 `status == 'published'`만 공개 읽기. JSON 원문은 `deckFiles/{deckId}.content`에 저장 (Firestore 1MiB 문서 제한 때문에 업로드 상한 800KB).

**Do's:**

- 모든 페이지는 한/영 병기 문구를 유지한다 (한국어 + English).
- 스타일은 인라인 `<style>` 블록 + `:root` CSS 변수(`--primary`, `--bg` 등)를 사용한다. 외부 CSS/JS 파일을 추가하지 않는다.
- 커밋 메시지는 기존처럼 짧은 영문 서술형을 사용한다 (예: `Add terms of service page`, `Remove OpenRouter from privacy policy`).

**Don'ts:**

- 외부 프레임워크, 빌드 도구, 패키지 매니저를 도입하지 않는다. 정적 파일 구조를 유지한다.
- API 키, 토큰 등 시크릿을 커밋하지 않는다.
- 법적 문서의 업데이트 날짜/버전 표기를 임의로 변경하지 않는다.

## Standards & References

- **코딩 컨벤션:** HTML5 시맨틱 태그, 반응형 `viewport` 메타, `max-width` 컨테이너 중앙 정렬 패턴. 폰트는 시스템 폰트 스택 (`-apple-system`, `"Malgun Gothic"` 등).
- **Git 전략:** `main` 브랜치 직접 커밋, 짧은 영문 커밋 메시지.
- **Maintenance Policy:** 앱의 데이터 수집 방식, SDK, AI 프로바이더가 변경되면 `privacy.html`/`terms.html`과의 괴리를 점검하고 업데이트를 제안한다. `model_fallbacks.json` 수정 시 앱 쪽 fetch/파싱 로직과의 호환성을 확인한다.

## Context Map

- **[랜딩 페이지 수정](./index.html)** — 기능 소개, 임베드 영상, SEO 메타, 스토어 링크 추가/수정 시.
- **[개인정보처리방침 수정](./privacy.html)** — 원본 소스는 `../ndhope/PRIVACY_POLICY.md` (앱 repo, 읽기 전용 — 절대 수정 금지). 본문은 이 파일과 동일하게 유지. 앱의 데이터 수집/SDK/AI 프로바이더 변경 시 양쪽 동기화 필요.
- **[서비스 약관 수정](./terms.html)** — 사이트 전용 원본 (ndhope에 대응 파일 없음). 서비스 정책, 결제, 책임 조항 변경 시.
- **[앱 원격 모델 설정](./model_fallbacks.json)** — 앱의 LLM 폴백 모델 목록 갱신 시. 스키마 변경은 앱 코드 확인 후 진행.
