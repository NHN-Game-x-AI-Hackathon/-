# CLAUDE.md

> Claude Code 세션마다 자동 로드되는 프로젝트 컨텍스트.
> 길어지면 매 세션 비용이 되므로 **포인터 위주로 유지한다.** 상세는 각 문서로.

---

## 이 프로젝트

**NAN 2026 (NHN Game × AI Hackathon) 사전과제.**
2D 횡스크롤 액션 RPG × 로그라이트 × **AI 조합(대장간)**. 웹 브라우저에서 링크 클릭 즉시 플레이.

핵심 차별점 — 플레이어가 3×3 대장간에 아이템을 넣으면 **AI가 그 이름들을 읽고** 새 장비를 만든다.
결정적 엔진이 200판 셀프플레이로 검증하고 통과한 것만 내보낸다.
아무도 만든 적 없는 조합을 **처음 찾은 사람이 최초 제작자로 각인**된다.

| 항목 | 값 |
|---|---|
| 제출 마감 | **2026-08-10 23:59** (단일 마감 · 접수 후 수정 불가) |
| 자체 MVP LOCK | **2026-08-05** |
| 팀 | 3인 |
| 배포 | 자체 서버 RAM 4GB / CPU 1Core |

---

## 문서 지도

| 문서 | 내용 | 상태 |
|---|---|---|
| `기획/GDD_v0.2.md` | **게임 기획 전문. 모든 게임 규칙의 출처** | ✅ |
| `개발문서/00_INDEX.md` | 개발 문서 목차 | ✅ |
| `개발문서/01_기술스택.md` | 스택 선정 근거, 환경변수, 설치 | ✅ |
| `개발문서/02_프로젝트구조.md` | 디렉터리 트리, **파일 소유권** | ✅ |
| `개발문서/03_데이터모델.md` | 타입 + SQL + 상수. **3인 공통 계약** | ✅ |
| `개발문서/04_API명세.md` | 엔드포인트. **트랙 간 계약** | ✅ |
| `개발문서/05_AI연동.md` | 모델·프롬프트·스키마·캐싱·폴백·비용 | ✅ |
| `개발문서/06_배포운영.md` | 4GB/1Core 서버 세팅 | ✅ |
| `개발문서/07_개발컨벤션.md` | 커밋·브랜치·코딩 규칙 | ✅ |
| `회의록/` | 회의 원문 | ✅ |

**게임 규칙에 관한 질문은 GDD가 정답이다.** 코드와 GDD가 다르면 GDD를 먼저 고치고 코드를 고친다.

---

## 스택

```
클라이언트  Phaser 3 + TypeScript + Vite     (UI는 Phaser가 아니라 HTML 오버레이)
서버        Node.js + Fastify 5 + TypeScript
DB          SQLite (node:sqlite 내장, WAL) — 네이티브 빌드 없음
LLM         @anthropic-ai/sdk · claude-sonnet-5
공유        shared/ (타입·상수·시뮬레이터)
도구        Biome (lint+format) · Vitest (시뮬만) · tsx
```

버전은 고정하지 않는다. 설치 시점 최신 안정판 + **`package-lock.json` 커밋 필수**.

---

## 디렉터리 요약

```
client/src/   scenes entities combat  ← 전투
              ui render state net     ← 메타·UI
server/src/   routes db ai lib
shared/       types.ts constants.ts formula.ts sim/
tools/        prebake.ts verifySprites.ts seedDb.ts
```

전체 트리와 파일 소유권은 `개발문서/02_프로젝트구조.md`.

---

## ⚠️ 절대 어기면 안 되는 것 8가지

1. **API 키는 서버에서만.** `ANTHROPIC_API_KEY`에 `VITE_` 접두어를 붙이면 클라이언트 번들에 박혀 즉시 유출된다. LLM 호출은 서버 라우트에서만.
2. **전투 판정·드랍·인벤 계산은 클라이언트에서.** 서버로 옮기면 1Core가 잡아먹혀 API가 멈춘다.
3. **셀프플레이 200판 시뮬은 Web Worker에서.** 서버 CPU 소비 0을 유지한다.
4. **`shared/` 수정 시 팀에 즉시 공지하고 바로 푸시.** 3명이 동시에 물리면 전원 충돌.
5. **`.env`와 `data/*.db`는 커밋 금지.** 초기 데이터는 `tools/seedDb.ts`(코드)로 재현.
6. **무기 스프라이트는 96×96 + grip 마커 규격.** `npm run verify:sprites`가 막는다. 규격 변경은 전 무기 재작업이므로 절대 금지.
7. **JSON Schema는 `minimum`/`maximum`을 지원하지 않는다.** 파워 예산·수치 범위는 반드시 검증기 코드에서 클램프한다. 스키마만 믿으면 밸런스가 뚫린다.
8. **시스템 프롬프트에 동적 값(시각·랜덤 ID) 금지.** 프롬프트 캐시는 프리픽스 완전 일치라 1바이트만 달라도 전부 무효화된다.

---

## LLM 연동 요점

```ts
model: "claude-sonnet-5"
output_config: { effort: "low", format: { type: "json_schema", schema: FORGE_SCHEMA } }
system: [{ type: "text", text: FORGE_PROMPT, cache_control: { type: "ephemeral" } }]
```

- **호출 순서**: 캐시 조회 → 미스면 확률 판정 → LLM → 결정적 검증 → 캐시 등재
- **판당 LLM 호출 0회.** 조합할 때만 호출하고, 그마저 캐시 히트면 0회.
- `stop_reason === "refusal"`을 `content` 읽기 **전에** 체크한다.
- 프롬프트 파일은 버전 관리한다 (`server/src/ai/prompt.ts` 변경 이력 = 제출 문서 재료).

---

## Claude Code 팀 설정 (`.claude/`)

| 항목 | 동작 |
|---|---|
| 훅 — `.env` 보호 | `.env` / `.env.local` 쓰기를 **차단**. `.env.example`만 편집 가능 |
| 훅 — `shared/` 경고 | `shared/` 수정 시 팀 공지 알림 (차단은 안 함) |
| 스킬 — `/commit` | 팀 커밋 규칙대로 커밋 (브랜치 확인·시크릿 검사·논리 단위 분할) |
| 스킬 — `/daily` | 저녁 통합 점검 (남은 일수·오늘 커밋·빌드·실행 확인) |

`settings.json`과 `skills/`는 팀 공용이라 커밋한다. 개인 설정은 `settings.local.json`(gitignore됨)에.

---

## 개발 명령

```bash
npm ci                    # 설치 (lock 그대로)
npm run dev               # 클라 + 서버 동시
npm run check             # tsc --noEmit && biome check
npm run fix               # 자동 수정
npm run test              # 시뮬레이터 테스트
npm run verify:sprites    # 스프라이트 규격 검사
npm run db:init           # DB 시드
npm run prebake           # 프리베이크 배치
```

---

## 코드 스타일

- **포맷은 Biome이 결정한다.** 스타일 논쟁 금지, `npm run fix`로 끝낸다.
- 주석은 **왜(why)만.** 무엇을 하는지는 코드가 말한다.
- 타입은 `shared/types.ts`에서 가져온다. 같은 개념을 두 번 정의하지 않는다.
- 함수는 짧게. 한 파일이 300줄을 넘으면 쪼갤 때다.
- 새 파일을 만들 때는 주변 파일의 구조·네이밍을 먼저 본다.

---

## 작업할 때

- **기존 파일 수정 > 새 파일 생성.** 파일이 늘수록 3인 충돌이 는다.
- 요청받지 않은 리팩터링·추상화·에러 핸들링을 추가하지 않는다. 남은 일수가 10일이다.
- 문서는 요청받았을 때만 만든다.
- 작업 전 `개발문서/02_프로젝트구조.md` §3에서 **그 파일의 소유 트랙**을 확인한다.
