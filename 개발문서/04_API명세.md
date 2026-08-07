# 04. API 명세

> ⚠️ **트랙 간 계약이다.** P2가 제공하고 P1·P3가 소비한다. 혼자 바꾸지 말 것.
> 타입 정의는 [`03_데이터모델.md`](./03_데이터모델.md) `shared/types.ts` 참조.

- Base URL: `http://localhost:3000` (개발) / `https://<도메인>` (운영)
- 모든 요청·응답: `application/json; charset=utf-8`
- 인증 없음. 닉네임 문자열로 식별한다 (해커톤 범위 — §7 보안 메모 참조)

---

## 0. 엔드포인트 목록

| Method | Path | 용도 | 소비자 |
|---|---|---|---|
| `POST` | `/api/player` | 닉네임 등록·조회 | P3 |
| `POST` | **`/api/forge`** | ★ 조합 (260805: 성공 게이트 — outcome `failed` 추가) | P3(UI) / P2(구현) |
| `POST` | **`/api/forge/preview`** 🔶 | 결과 미리보기 — 발견 상태·확률·(발견된 조합이면) 결과 원형. **멱등·부작용 없음** | P2 ✅ 구현됨 |
| `GET`  | `/api/ranking/:kind` | 랭킹 — `first_discovery` 만 유효. `{kind, rows:[{nick,score}]}` | P2 ✅ 구현됨 (UI 는 P3) |
| `GET`  | `/api/sprite/:id` | AI 생성 스프라이트 PNG. 없으면 404 → 클라가 코드 그림 폴백 | P2 ✅ 구현됨 |
| `GET`  | `/api/forge/usage` | LLM 토큰 사용량·캐시 적중률 (제출 문서 재료) | P2 ✅ 구현됨 |
| `GET`  | `/api/droppool` | 글로벌 드랍 풀 샘플링 | P1 |
| `GET`  | `/api/archetype/:id` | 원형 상세 (툴팁·도감) | P3 |
| `POST` | `/api/run/complete` | 에피소드 종료 정산 (+ 클리어 보석 지급) | P3 ✅ 구현됨 |
| `GET`  | **`/api/shop`** 🆕 | 상품표 — 값은 서버가 정한다 | P3 ✅ 구현됨 |
| `POST` | **`/api/shop/buy`** 🆕 | 구매. `{item, count}` → 잔액 차감 + 갱신된 프로필. **잔액 확인과 차감을 한 UPDATE 로** 묶어 동시 요청에도 음수가 안 난다 | P3 ✅ 구현됨 |
| `GET`  | **`/api/party/stream`** 🆕 | 협동 SSE. `?token=` (EventSource 는 헤더를 못 붙인다). `X-Accel-Buffering: no` · 25초 ping | P3 ✅ 구현됨 |
| `POST` | **`/api/party/queue`** 🆕 | 매칭 큐. `{role: hero\|smith, episodeId, difficulty}` → `queued` 또는 즉시 `matched` | P3 ✅ 구현됨 |
| `DELETE` | **`/api/party/queue`** 🆕 | 큐 취소 | P3 ✅ 구현됨 |
| `POST` | **`/api/party/event`** 🆕 | 파티 이벤트 중계 — `chat`·`drop`·`equip`·`signal`(WebRTC)·`smith-view`·`leave`. 서버는 **우체부**다(판정하지 않는다) | P3 ✅ 구현됨 |
| `GET`  | `/health` | 헬스체크 (⚠ nginx 는 `/api/` 만 프록시 — 외부에선 SPA 가 나온다) | 운영 |

> 🔶 **preview 요청/응답** — 요청 본문은 `ForgeRequest` 와 동일(슬롯·주문서·forgeCount).
> 응답 `ForgePreviewResponse { state, probability, result?, reasonKo? }`.
> `state`: `rediscover`(내가 발견, 100%) · `discover`(남이 발견, 결과 공개) ·
> `first`(미발견 — **결과 은닉**, 물음표) · `nonsense_known`(내가 확인한 불성립).
> 프리베이크 캐시가 있어도 임자가 없으면 `first` 다.

---

## 1. `POST /api/player`

닉네임을 등록하거나 기존 프로필을 반환한다. 타이틀 화면에서 1회 호출.

**Request**
```jsonc
{ "nick": "무성" }        // 서버가 #0412 같은 4자리 태그를 붙인다
```

**Response 200**
```jsonc
{
  "nick": "무성#0412",
  "milestonePoints": 12,
  "milestoneBonus": 0.036,      // milestonePoints × 0.003 (상한 0.15)
  "episodesCleared": 3,
  "bestClearMs": 947000,
  "forgeCount": 27,             // ★ 온보딩 100% 보정 판정에 사용
  "codex": ["arc_a1b2c3", "arc_d4e5f6"]
}
```

**Errors**
| 코드 | 조건 |
|---|---|
| `400 INVALID_NICK` | 빈 문자열, 17자 초과, 금칙어 |

---

## 2. ★ `POST /api/forge` — 조합

이 프로젝트에서 유일하게 복잡한 엔드포인트다. 내부 흐름은 [`05_AI연동.md`](./05_AI연동.md) §3.

**Request**
```jsonc
{
  "nick": "무성#0412",
  "slots": [                              // 1..9개. 무기/방어구 1개 이상 필수
    { "uid": "itm_x1", "archetypeId": "arc_base_sword" },
    { "uid": "itm_x2", "archetypeId": "arc_frost_scrap" },
    { "uid": "itm_x3", "archetypeId": "arc_broken_cog" }
  ],
  "scrolls": ["mutate2", "protect"],      // 0..2개, 종류별 1개
  "forgeCount": 27
}
```

### Response — 3가지 결과

#### ① 성공 (`outcome: "success"`)

```jsonc
{
  "outcome": "success",
  "isFirstDiscovery": true,      // ★ 내가 최초 제작자가 되었다
  "isNewArchetype": true,        // 원형 자체가 방금 생겼다 (캐시에도 없던 조합)
  "cacheHit": false,
  "archetype": {
    "id": "arc_7k2x9",
    "name": "톱니 서린 강철검",
    "kind": "weapon",
    "weaponClass": "sword",
    "baseTier": "epic",
    "options": [{
      "trigger": "on_crit", "condition": null, "effect": "slow",
      "magnitude": 0.4, "durationMs": 3000, "cooldownMs": 0,
      "flavorKo": "베어낸 자리가 3초간 굳는다"
    }],
    "visual": { "bladeId": 7, "hiltId": 2, "paletteId": 11, "motifId": 4 },
    "flavorKo": "부러진 톱니를 녹여 날에 새겼다.",
    "firstMaker": "무성#0412",
    "firstMadeAt": "2026-08-03T14:22:11Z",
    "usedAsMaterialCount": 0,
    "source": "runtime"
  },
  "instance": {
    "uid": "itm_9f3a2",
    "archetypeId": "arc_7k2x9",
    "tier": "epic",
    "stats": { "atk": 47, "hp": 0, "def": 0, "crit": 8.2, "critDmg": 0, "atkSpd": 6, "move": 0 },
    "rolledSeed": "7K2X9"
  },
  "simReport": {
    "runs": 200, "avgTtkMs": 1180, "clearRate": 0.78, "passed": true,
    "curve": [0.55, 0.71, 0.74, 0.77, 0.78, 0.78]   // 그래프 연출용
  }
}
```

> `isFirstDiscovery`가 `true`면 **대형 연출 + 각인 UI**. `cacheHit: true`여도 `isFirstDiscovery`는 `true`일 수 있다 — 캐시에 있어도 아무도 안 뽑았으면 뽑은 사람이 최초 제작자다 (GDD §9.2).

#### ② 조합 불성립 (`outcome: "nonsense"`)

```jsonc
{
  "outcome": "nonsense",
  "isFirstDiscovery": false,
  "isNewArchetype": false,
  "cacheHit": true,
  "reasonKo": "바위는 단검을 벼릴 재료가 아니다."
}
```
**손실**: 재료·주문서 소실. **베이스 장비는 보존** (GDD §8.3)

#### ③ 파괴 (`outcome: "destroyed"`)

```jsonc
{
  "outcome": "destroyed",
  "isFirstDiscovery": false,
  "isNewArchetype": false,
  "cacheHit": false,
  "destroyedUid": "itm_x1"        // 파괴된 베이스 장비
}
```
**손실**: 베이스 장비 + 재료 + 주문서 전부. 무기였다면 맨손이 된다.

### 클라이언트가 처리할 것

```ts
// 요청 성공 여부와 무관하게, slots·scrolls의 아이템은 인벤에서 제거한다.
// 단 outcome === 'nonsense' 이면 베이스 장비는 되돌린다.
```

**Errors**
| 코드 | 조건 |
|---|---|
| `400 NO_BASE_ITEM` | 무기/방어구가 슬롯에 없음 |
| `400 TOO_MANY_SLOTS` | 슬롯 9개 초과 또는 주문서 2개 초과 |
| `400 DUPLICATE_SCROLL` | 같은 종류 주문서 2개 |
| `404 UNKNOWN_ARCHETYPE` | 존재하지 않는 원형 ID |
| `503 LLM_UNAVAILABLE` | LLM 장애 — 클라는 폴백 경로로 (§05 §6) |

---

## 3. `GET /api/droppool`

던전 드랍 시 **35%는 다른 플레이어가 각인한 아이템**에서 뽑는다 (GDD §7.3). 스테이지 진입 시 1회 호출해 캐싱한다.

**Query**
```
?tier=epic&kind=weapon&limit=20&exclude=무성%230412
```
| 파라미터 | 필수 | 설명 |
|---|---|---|
| `tier` | ✅ | 뽑을 등급 |
| `kind` | — | `weapon`\|`armor`. 생략 시 전체 |
| `limit` | — | 기본 20, 최대 50 |
| `exclude` | — | 자기 닉 (자기 아이템이 자기한테 나오면 김샌다) |

**Response 200**
```jsonc
{
  "items": [
    {
      "id": "arc_7k2x9",
      "name": "톱니 서린 강철검",
      "kind": "weapon", "weaponClass": "sword", "baseTier": "epic",
      "options": [ /* ... */ ],
      "visual": { "bladeId": 7, "hiltId": 2, "paletteId": 11, "motifId": 4 },
      "flavorKo": "부러진 톱니를 녹여 날에 새겼다.",
      "firstMaker": "무성#0412",
      "firstMadeAt": "2026-08-03T14:22:11Z",
      "usedAsMaterialCount": 12
    }
  ]
}
```

> 서버가 비었거나 장애면 빈 배열을 반환한다. 클라는 로컬 `prebake.json`으로 폴백한다.

---

## 4. `GET /api/archetype/:id`

툴팁·도감에서 원형 상세를 조회. **응답은 5분 캐시** (변하는 값은 `usedAsMaterialCount` 뿐).

**Response 200** — `Archetype` 그대로 + 계보 정보

```jsonc
{
  "id": "arc_7k2x9",
  "name": "톱니 서린 강철검",
  /* ...Archetype 전 필드... */
  "lineage": {
    "usedAsMaterialCount": 12,        // 이 장비를 재료로 만들어진 원형 수
    "descendants": ["arc_aa11", "arc_bb22"]   // 최대 10개
  }
}
```

**Errors** — `404 NOT_FOUND`

---

## 5. `POST /api/run/complete`

에피소드 종료 시 정산. **스탯 장비는 전부 회수되고 도감·업적으로만 남는다** (GDD §3.1).

**Request**
```jsonc
{
  "nick": "무성#0412",
  "episodeId": 1,
  "difficulty": "normal",
  "cleared": true,                  // false = 60분 캡 만료 또는 사망
  "elapsedMs": 1_842_000,
  "stageClearCount": 6,
  "discoveredArchetypes": ["arc_7k2x9", "arc_aa11"],   // 이번 런에서 처음 본 것
  "avatarsObtained": ["arc_boss1_helm"]
}
```

**Response 200**
```jsonc
{
  "milestoneGained": 2,
  "milestonePoints": 14,
  "milestoneBonus": 0.042,
  "milestoneBreakdown": {
    "episodeClear": 1,
    "codexGrowth": 1,
    "royalty": 0                   // 내 원형이 남에게 쓰인 분 (비동기 누적)
  },
  "newBestClearMs": 1842000,       // 갱신됐으면 값, 아니면 null
  "codexTotal": 47,
  "rankings": { "smith": 12, "cleartime": 38 }   // 갱신된 내 순위
}
```

> **로열티는 여기서 계산하지 않는다.** 다른 플레이어가 내 원형을 쓸 때 비동기로 누적되고, 이 응답에는 "지금까지 쌓인 분"이 반영된다.

**Errors** — `400 INVALID_RUN` (elapsedMs가 60분 초과 등 명백한 조작)

---

## 6. `GET /api/ranking/:kind`

| `kind` | 정렬 | 의미 |
|---|---|---|
| `smith` | score **내림차순** | 내가 만든 원형이 장착된 총 횟수 |
| `cleartime` | score **오름차순** | 최단 클리어 (ms) |

**Query**: `?limit=50&around=무성%230412`
`around`를 주면 해당 플레이어 전후 ±5위를 함께 반환한다.

**Response 200**
```jsonc
{
  "kind": "smith",
  "top": [
    { "rank": 1, "nick": "삭#0917", "score": 412 },
    { "rank": 2, "nick": "교#2201", "score": 388 }
  ],
  "me": { "rank": 12, "nick": "무성#0412", "score": 97 },
  "around": [ { "rank": 10, "nick": "...", "score": 104 } ]
}
```

---

## 7. 공통 규약

### 에러 응답 형식

```jsonc
{
  "error": {
    "code": "NO_BASE_ITEM",
    "messageKo": "무기나 방어구를 하나 이상 넣어야 합니다."
  }
}
```

`messageKo`는 **그대로 사용자에게 보여줘도 되는 문장**으로 쓴다. 클라가 코드별 문구를 다시 만들지 않게.

### 타임아웃 & 재시도

| 엔드포인트 | 클라 타임아웃 | 재시도 |
|---|---|---|
| `/api/forge` | **8초** | ❌ (재시도하면 재료가 두 번 소모될 수 있음) |
| 그 외 | 3초 | 1회 |

> `/api/forge`는 **멱등하지 않다.** 절대 자동 재시도하지 않는다. 타임아웃 시 폴백 경로로 간다.

### 서버 장애 시 클라이언트 동작

```
/api/forge 실패      → 로컬 prebake.json에서 근사 결과. 각인은 "무명(無名)"
/api/droppool 실패   → 로컬 prebake.json에서 드랍
/api/ranking 실패    → 랭킹 UI 숨김
/api/run/complete 실패 → localStorage에 큐잉 후 다음 접속 시 재전송
```

**어떤 경우에도 게임은 계속 돌아가야 한다.**

### 🔒 보안 메모 (해커톤 범위)

인증이 없으므로 클라이언트가 보내는 값(`stats`, `elapsedMs`, `discoveredArchetypes`)을 **신뢰할 수 없다.** 해커톤에서는 이를 감수하되, 최소한:

- `/api/forge`: 슬롯의 `archetypeId`가 실제 존재하는지 서버가 확인한다
- `/api/run/complete`: `elapsedMs > 60분`이면 거부
- 랭킹 점수는 서버가 계산한다 (클라가 보낸 점수를 그대로 쓰지 않는다)

> 사업화 문서에는 "실서비스 시 세션 토큰 + 서버 권위 판정으로 전환"이라고 명시한다.

---

## 8. 변경 이력

| 날짜 | 변경 | 사유 |
|---|---|---|
| 07-31 | 최초 작성 | GDD v0.2 기준 |


---

## 12. 협동 모드 (260806~07) 🆕

**서버는 심판이 아니라 우체부다.** 전투·인벤·조합 판정은 전부 클라이언트에 남는다
(개발문서/01 §원칙 2). 서버가 하는 일은 셋뿐이다.

1. 반대 역할끼리 짝짓기 (`/api/party/queue`)
2. 상대 이벤트 전달 (`/api/party/stream` SSE + `/api/party/event`)
3. 연결이 끊기면 상대에게 알리기 (`partner-left`)

파티 상태는 **전부 메모리**다. 서버를 재시작하면 파티가 사라지지만 게임 진행은
클라이언트 권위라 계속되고, 클라는 `partner-left` 를 받아 1인 모드로 전환한다.

### 서버를 거치지 않는 것

| | 경로 |
|---|---|
| 용사의 게임 화면 (대장장이 관전) | **WebRTC P2P** — 캔버스 `captureStream(15fps)` |
| 보이스 | **WebRTC P2P** (기본 꺼짐) |
| 시그널링(SDP·ICE) | 위 SSE 릴레이 (`type: signal`) |

관전이 붙어도 서버 CPU·대역폭이 늘지 않는 이유다. NAT 로 P2P 가 막히면
화면 공유만 실패하고 채팅·아이템 전달은 계속된다.

### 역할 권한

| | 용사 | 대장장이 |
|---|---|---|
| 인게임 조작 | ✅ | ❌ (관전) |
| 대장간·인벤 | ❌ (미러만 — 상대가 뭘 벼리는지 실시간 표시) | ✅ |
| 아이템 흐름 | 주우면 자동 전송 (`drop`) | 벼려서 원격 장착 (`equip`) |

한쪽이 나가면 남은 쪽은 **1인 모드로 자동 전환**된다 — 용사는 F 가 풀려 직접 벼릴 수 있다.
