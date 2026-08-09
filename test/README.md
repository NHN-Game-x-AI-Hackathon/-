# 대장간(Forge) 자동 테스트 기획서

> 작성: 2026-08-08 · 마감 8/10 23:59 (D-2)
> 이 문서는 **코드가 아니라 설계**다. `test/`에 무엇을, 왜, 어떤 순서로 넣을지 정한다.
> 실제 테스트 코드는 이 문서를 승인받은 뒤 별도 작업으로 작성한다.

---

## 0. 결론부터

- 지금 대장간 관련 테스트는 두 층만 있다 — **①순수 로직 유닛**(`tests/unit/forge.test.ts`, 362줄, 이미 탄탄함)과 **②브라우저 E2E**(`tests/e2e/anvil.spec.ts`, 화면 연출 확인용). 그 사이, **"HTTP 요청 하나가 실제로 무엇을 돌려주는가"를 검증하는 통합 계층이 비어 있다.** `/api/forge`가 401/400/503을 제대로 내는지, 재료가 정말 소모/보존되는지, 최초 제작자 각인이 동시 요청 경합에서 한 명에게만 가는지 — 이런 건 지금 아무도 코드로 확인하지 않는다.
- D-2 시점이므로 **전량을 다 만들지 말고 "새는 곳" 몇 개만 신규 레이어로 메우는 것**을 권한다. 우선순위는 §9.
- **네이밍 제안**: 요청하신 `test/`는 이 기획서(및 향후 실행 스크립트)의 자리로 쓰고, 실제 테스트 코드 파일은 기존 관례를 따라 `tests/integration/forge.api.test.ts`에 두는 걸 권한다. 이유는 §3. 원하시면 `test/`에 그대로 넣는 방식으로 바꿔도 되고, 어느 쪽이든 이 문서의 나머지 내용은 그대로 적용된다.

---

## 1. 왜 필요한가 — 지금 비어 있는 것

`server/src/ai/forgeService.ts`의 `forge()` 한 함수 안에 분기가 이렇게 많다:

| 분기 | 위치 | 지금 테스트 유무 |
|---|---|---|
| 사전 필터(슬롯 수·중복·주문서 수) | `validate()` `checkSlotCounts()` | ✅ 유닛(순수 함수 직접 호출) |
| 발견 상태 4종(first/discover/rediscover/nonsense_known) | `resolveState()` | ✅ 유닛 |
| 성공 게이트 확률 | `gateProbability()` | ✅ 유닛 |
| LLM 출력 검증(적대적 입력) | `verify()` | ✅ 유닛 |
| **HTTP 401 — 토큰 없음/무효** | `forge.ts` `resolvePlayer()` | ❌ 없음 |
| **HTTP 400 — 존재하지 않는 archetypeId, 슬롯 초과 등** | `forge.ts` catch(`ForgeBadRequest`) | ❌ 없음 (바로 이번 세션에 실제로 터진 버그가 이 경로!) |
| **HTTP 503 — LLM 장애 시 재료 미소모(`transient`)** | `forge()` catch 블록들 | ❌ 없음 |
| **캐시 히트 vs 미스 — 실제 DB 왕복** | `findRecipe` → `insertRecipe` | ❌ 없음 (유닛은 DB를 안 씀) |
| **최초 제작자 각인 경합** — 동시에 둘이 같은 조합을 처음 만들면 한 명만 각인 | `claimFirstMaker()` `WHERE first_maker IS NULL` | ❌ 없음 — 이게 GDD 10장의 핵심 기믹인데 무방비 |
| **파괴(destroyed) 확률 + 보호 주문서** | `withDestroy()` | ❌ 없음 |
| **재료 소모 규칙**(success/destroyed=전량, nonsense/failed=베이스 보존) | 클라 `Forge.ts`의 `consume()` | ❌ 없음 (클라 로직이라 유닛 대상이 아니었음) |
| **자기 자신이 결과로 나오는 경우 거부** | `forge()` 544줄 부근 | ❌ 없음 |
| **이름 충돌로 등급 하한/형태 규칙 우회** | `forge()` 514·519줄 부근 | ❌ 없음 |

즉 "판정 로직이 옳은가"는 잘 덮여 있지만, **"그 판정이 실제 요청-응답-DB 상태 변화로 이어지는가"는 전혀 안 덮여 있다.** 이번 세션에 실제로 겪으신 "존재하지 않는 재료" 버그(로컬 DB 시드 누락)도 이 계층이 있었으면 `npm run test` 한 번으로 바로 잡혔을 문제였다.

---

## 2. 이 문서가 다루는 범위

- **다룬다**: `/api/forge`, `/api/forge/preview`, `/api/ranking/:kind` 세 엔드포인트의 계약(요청→응답→DB 부작용).
- **다루지 않는다**: 화면 연출(망치 애니메이션 등, `anvil.spec.ts`가 이미 함), LLM이 실제로 좋은 이름을 짓는지(정성 평가는 `tools/llmCheck.ts` 영역), 클라이언트 상태 관리(`Forge.ts`의 `consume()` 등 — 이건 별도로 vitest+jsdom 없이는 힘들고 ROI가 낮아 이번 기획서에서 제외).

---

## 3. 폴더 구조 — `test/` vs `tests/`

현재 설정:
```
vitest.config.ts → test.include: ['tests/unit/**/*.test.ts']
playwright.config.ts → testDir: './tests/e2e'
```

`test/`(단수)를 새로 만들면 이 두 설정 어디에도 안 걸린다. 즉 **그냥 만들기만 하면 아무 러너도 그 안의 파일을 실행하지 않는다.**

두 가지 길이 있다:

| 안 | 장점 | 단점 |
|---|---|---|
| **A. `tests/integration/`에 넣는다 (권장)** | 기존 `npm run test`(vitest) 한 줄만 include 패턴 확장하면 바로 돈다. 팀원이 `tests/`를 이미 아는 곳으로 찾아온다 | 요청하신 폴더명과 다름 |
| B. `test/`를 정말 새 러너로 쓴다 | 요청 그대로 | vitest.config 별도 프로젝트 추가, package.json 스크립트 추가, 팀 공지 필요 — D-2에 설정 작업이 늘어남 |

**권장: A.** `vitest.config.ts`의 include를 아래처럼 한 줄만 넓힌다:
```ts
include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
```
`test/`(이 폴더)는 이 기획서와, 나중에 "테스트 어떻게 돌리는지" 안내만 담는 자리로 남긴다.

> 이 선택을 뒤집고 싶으시면 말씀해 주세요 — §5.2 이후 내용은 파일 위치만 바뀔 뿐 그대로 적용됩니다.

---

## 4. 시나리오 카탈로그 — "대장간에서 일어날 수 있는 일들"

`forgeService.ts`·`forge.ts`·`shared/formula.ts`를 근거로 뽑은 전체 목록. 실제 테스트 케이스는 이 표의 행 단위로 만든다.

### 4.1 입력 거부 (HTTP 400 / 401)

| # | 상황 | 기대 응답 | 근거 |
|---|---|---|---|
| 1 | 인증 헤더 없음 | 401 `UNAUTHORIZED` | `forge.ts` `resolvePlayer()` |
| 2 | 잘못된/만료된 토큰 | 401 | 동일 |
| 3 | 슬롯 0개 | 400 `INVALID_COMBINATION` "넣은 것이 없다" | `checkSlotCounts` |
| 4 | 슬롯 10개(9칸 초과) | 400 | `FORGE_SLOTS = 9` |
| 5 | 같은 원형 6개(5개 초과) | 400 | `FORGE_PER_ITEM_CAP = 5` |
| 6 | 주문서 3장(2장 초과) | 400 | `FORGE_SCROLL_SLOTS = 2` |
| 7 | 같은 주문서 두 장(`['protect','protect']`) | 400 | `validate()` Set 크기 비교 |
| 8 | DB에 없는 archetypeId 섞임 | 400 "존재하지 않는 재료가 섞여 있다" | **이번 세션 실제 재현 버그** — 회귀 방지용으로 반드시 포함 |
| 9 | 무기/방어구 베이스 없이 재료만 | 400 "무기나 방어구를 하나는 넣어야" | `validate()` bases.length===0 |

### 4.2 발견 상태 × 게이트 (성공/실패 경계)

| # | 상황 | 기대 | 근거 |
|---|---|---|---|
| 10 | 온보딩 중(`forgeCount < 3`) | 상태 무관 확정 성공 | `gateProbability` |
| 11 | 온보딩 이후, 시드 낮은 굴림 | `outcome:'failed'`, `transient` 아님, 재료 그대로(§4.4) | `roll >= p` |
| 12 | `rediscover`(내가 이미 만든 조합) | 게이트 확정 통과, `cacheHit:true` | `gateProbability` state==='rediscover' |
| 13 | `discover`(남이 먼저 발견, 나는 처음) | 확률 = `FORGE_SUCCESS.discover.base`, 성공 시 발견 보상만(각인 아님) | `giveDiscoveryRewards` |
| 14 | `first`(프리베이크 O, 임자 없음) | 성공 시 `isFirstDiscovery:true`, 초판 보정(`×1.15`) 적용 | `claimFirstMaker` + `FIRST_DISCOVERY_STAT_BONUS` |
| 15 | `nonsense_known`(내가 이미 불성립 확인함) | 게이트 없이 즉시 `outcome:'nonsense'` | `resolveState` |
| 16 | 변이 주문서 mutate1 vs mutate2 | mutate2가 더 높은 확률 | `FORGE_SUCCESS.*.mutate2 > mutate1` |
| 17 | mutate1+mutate2 동시 투입(둘 다 허용되는 입력) | 상위(mutate2)만 적용되는지 | `gateProbability` if-순서 |

### 4.3 LLM 경로 (캐시 미스일 때만)

| # | 상황 | 기대 | 근거 |
|---|---|---|---|
| 18 | LLM 키 없음 + 캐시 미스 | `transient:true`, "대장간의 불이 꺼져 있다" | `llmEnabled()` false |
| 19 | LLM `ForgeRefusal` | `transient:true`, 재료 미소모 | catch 블록 |
| 20 | LLM `ForgeUnavailable('timeout')` | `transient:true`, 타임아웃 전용 메시지 | 동일 |
| 21 | LLM 응답이 `verify()`에서 밸런스 탈락(transient 사유) | 캐시에 **굳히지 않음** — 재시도하면 다시 LLM 호출돼야 함 | `result.transient` 분기 |
| 22 | LLM 응답이 의미상 불성립(`verdict:'nonsense'`) | 캐시에 굳힘, 다음부터 `nonsense_known` | `insertRecipe verdict:'nonsense'` |
| 23 | LLM이 지어낸 이름이 기존 원형과 이름 충돌 + 등급이 베이스보다 낮음 | 등급 하한 우회 차단 → `transient` | 514줄 부근 |
| 24 | LLM이 지어낸 이름이 기존 원형과 이름 충돌 + 종류/무기클래스 불일치 | 형태 규칙 우회 차단 → `transient` | 519줄 부근 |
| 25 | LLM 결과가 넣은 재료 중 하나와 동일 archetype | "넣은 것과 다른 무엇도 되지 못했다" nonsense | 544줄 부근 |
| 26 | 신규 원형 생성 성공 | `isNewArchetype:true`, DB에 새 row, `firstMaker` 즉시 세팅 | `insertArchetype` |

### 4.4 손실 규칙 (파괴/보존)

| # | 상황 | 기대 | 근거 |
|---|---|---|---|
| 27 | success, 보호 주문서 없음 | `destroyChance` 확률로 `outcome:'destroyed'`로 뒤집힐 수 있음 | `withDestroy` |
| 28 | success + `protect` 주문서 | 파괴 확률 0 — 절대 `destroyed` 안 나옴 | `destroyChance(...,true) → 0` |
| 29 | 슬롯 개수가 많을수록(3개↑) 파괴 확률 상승 | `DESTROY_PER_EXTRA_ITEM`만큼 증가 | `destroyChance` |
| 30 | `nonsense`/`failed` 결과 | 베이스는 보존, 재료(material)만 소모 — 클라 `consume()` 로직이지만 **서버 응답의 `outcome` 값이 이 분기의 신호원**이므로 응답 계약은 여기서 검증 | `ForgeResponse.outcome` |
| 31 | `failed` + `protect` 주문서 | 아무것도 잃지 않아야 함(클라 규칙, 서버는 재료 목록 자체를 모름 — 계약상 서버가 "무엇을 잃었는지" 판단할 정보를 다 주는지만 확인) | `Forge.ts consume()` 주석 |

### 4.5 동시성 · 경합 (가장 놓치기 쉬움)

| # | 상황 | 기대 | 근거 |
|---|---|---|---|
| 32 | 같은 신규 조합을 두 유저가 **동시에** 처음 시도 | `insertRecipe` 하나만 승리(`won`), 진 쪽은 `giveDiscoveryRewards`로 강등되어 처리(각인 아님) | 557~578줄 "경합" 주석 |
| 33 | 같은 프리베이크 조합을 두 유저가 동시에 처음 벼림 | `claimFirstMaker`가 `WHERE first_maker IS NULL`이라 한 명만 `isFirstDiscovery:true` | `claimFirstMaker` 주석 |

### 4.6 미리보기(`/api/forge/preview`) — 부작용 없음 확인

| # | 상황 | 기대 |
|---|---|---|
| 34 | 미발견 조합을 5번 연속 미리보기 | 매번 `state:'first'`, 물음표 — DB 상태 변화 없음(`recipe_discoveries` row 안 늘어남) |
| 35 | 발견된 조합 미리보기 | 결과 원형 노출, 확률 노출 |
| 36 | 미리보기 요청도 `validate()`를 그대로 타는지(400 규칙 공유) | `checkSlotCounts` 등 |

### 4.7 랭킹(`/api/ranking/:kind`)

| # | 상황 | 기대 |
|---|---|---|
| 37 | `kind='first_discovery'` | 200, 최대 10행 |
| 38 | 존재하지 않는 kind | 404 `UNKNOWN_RANKING` |

**합계 38개 시나리오.** §9에서 이 중 우선순위를 나눈다.

---

## 5. 레이어 설계

### 5.1 L1 — 순수 로직 (기존, 확장만)

`tests/unit/forge.test.ts`는 그대로 두고, §4.2·4.3의 "함수 단위로 뗄 수 있는 것"만 여기 추가한다. 예: `destroyChance` 단독 테스트(§4.4 27~29)는 DB가 필요 없으므로 굳이 L2로 안 보내고 여기 추가.

### 5.2 L2 — 서버 통합 (신규, 이 기획의 핵심)

**방식**: Fastify의 `app.inject()`로 실제 포트를 열지 않고 HTTP 요청/응답을 그대로 왕복시킨다. 브라우저도, `npm run dev`도 필요 없다 — `npm run test`(vitest) 한 번으로 끝난다.

**전제 조건 1 — `buildApp()` 분리 필요**

지금 `server/src/index.ts`는 `Fastify()` 생성과 `.listen()`이 한 파일에 붙어 있어서 테스트가 앱 인스턴스만 따로 가져올 방법이 없다. 아주 작은 리팩터가 먼저 필요하다:

```ts
// server/src/app.ts (신규, 수 줄)
export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: false });
  app.register(forgeRoutes);
  // ...기존 index.ts 의 register 들을 그대로 옮긴다
  return app;
}
```
```ts
// server/src/index.ts (기존 내용 축소)
import { buildApp } from './app';
const app = buildApp();
app.listen({ port, host: '0.0.0.0' });
```
이건 동작 변경이 없는 순수 구조 분리라 위험이 거의 없다. (허락 없이 하지 않음 — 이 문서 승인 시 별도 작업으로 진행)

**전제 조건 2 — DB 격리**

`server/src/db/index.ts`의 `getDb()`는 `process.env.DB_PATH ?? './data/game.db'`를 읽는 **지연 초기화 싱글턴**이다. `node:sqlite`는 `':memory:'`를 그대로 지원하므로, 테스트 파일 맨 위에서 첫 import 전에:

```ts
process.env.DB_PATH = ':memory:';
```
로 잡아주면 매 테스트 프로세스가 **디스크의 실제 `data/game.db`를 절대 건드리지 않는다.** (오늘 겪으신 "로컬 DB가 시드 안 됨" 사고가 테스트 때문에 또 나는 일도 원천 차단된다.)

시드는 `tools/seedDb.ts`가 이미 `MOCK_ARCHETYPES`를 넣는 로직을 갖고 있으니, 그 삽입 부분만 재사용 가능한 함수로 뽑아 `beforeAll`에서 부르면 된다(또는 지금처럼 스크립트를 import해서 부수효과로 실행 — 택일).

**전제 조건 3 — LLM 모킹**

`server/src/ai/forgeService.ts`는 `callForge`를 `./client`에서 직접 import한다. Vitest의 `vi.mock('../../server/src/ai/client')`로 모듈째 교체하면 실제 OpenAI 호출 없이 시나리오별 응답을 강제할 수 있다:

```ts
vi.mock('../../../server/src/ai/client', () => ({
  llmEnabled: () => true,
  callForge: vi.fn(), // 테스트마다 mockResolvedValueOnce / mockRejectedValueOnce
  ForgeRefusal: class ForgeRefusal extends Error {},
  ForgeUnavailable: class ForgeUnavailable extends Error {
    constructor(readonly why: string) { super(why); }
  },
}));
```
이러면 §4.3의 18~26번 전부를 실제 API 키 없이, 결정적으로 돌릴 수 있다. (`llm:check`용 `tools/llmCheck.ts`는 반대로 "진짜 LLM이 그럴듯한 이름을 짓는가"를 보는 별도 도구이므로 이 레이어와 역할이 겹치지 않는다.)

**전제 조건 4 — 동시성 테스트(§4.5)**

`Promise.all([app.inject(reqA), app.inject(reqB)])`로 두 요청을 동시에 던지고, 응답 중 정확히 하나만 `isFirstDiscovery:true`인지 확인한다. `node:sqlite`가 동기 API라 실제 인터리빙이 Node 이벤트 루프 상에서만 일어나는데, `insertRecipe`/`claimFirstMaker`가 `INSERT OR IGNORE` + `WHERE ... IS NULL` 조건으로 방어하고 있으므로 이 테스트는 "그 방어 코드가 실제로 있는가"를 지키는 회귀 테스트 성격이 강하다(진짜 레이스를 100% 재현하진 못해도, 로직이 멱등하게 짜여 있는지는 확인 가능).

### 5.3 L3 — E2E (기존, 확장 지점만)

`anvil.spec.ts`는 "화면이 살아있는가"를 본다. 여기 추가할 건 딱 하나 정도로 제한: **실패/파괴 결과 카드가 실제로 다른 문구·색으로 뜨는가**(성공만 캡처하고 있음). 나머지 로직 분기는 L2가 훨씬 빠르고 결정적이므로 E2E로 중복시키지 않는다.

---

## 6. 파일 스켈레톤 (의사 코드 — 그대로 실행되는 코드 아님)

```ts
// tests/integration/forge.api.test.ts
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.DB_PATH = ':memory:';               // 반드시 최상단, 다른 import 보다 먼저

vi.mock('../../server/src/ai/client', () => ({ /* §5.2 참고 */ }));

import { buildApp } from '../../server/src/app';
import { seedTestArchetypes, seedTestPlayer } from './fixtures'; // 신규 헬퍼

describe('POST /api/forge', () => {
  let app: ReturnType<typeof buildApp>;
  let token: string;

  beforeAll(() => {
    app = buildApp();
    seedTestArchetypes();               // MOCK_ARCHETYPES 서브셋
  });

  beforeEach(() => {
    token = seedTestPlayer('테스터', { forgeCount: 3 }); // 온보딩 이후로 고정해 게이트 확률 흔들리지 않게
  });

  it('[#8] 존재하지 않는 archetypeId → 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/forge',
      headers: { authorization: `Bearer ${token}` },
      payload: { slots: [{ uid: 'u1', archetypeId: 'no_such_id' }], scrolls: [] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('INVALID_COMBINATION');
  });

  it('[#1] 토큰 없음 → 401', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/forge', payload: { slots: [] } });
    expect(res.statusCode).toBe(401);
  });

  // ... §4 표의 행 하나당 it() 하나가 원칙. 표 번호를 테스트 이름에 남겨서
  //     "이 표의 몇 번을 지키는 테스트인지" 역추적 가능하게 한다.
});
```

핵심 규칙: **표(§4)의 각 행 = 테스트 하나.** 나중에 표가 늘면 테스트도 그만큼 늘리면 되고, 리뷰할 때 "이 시나리오는 커버됐나?"를 표만 보고 확인할 수 있다.

---

## 7. 실행 스크립트 제안

`package.json`:
```diff
- "test": "vitest run",
+ "test": "vitest run",
+ "test:unit": "vitest run tests/unit",
+ "test:integration": "vitest run tests/integration",
```
`vitest.config.ts`:
```diff
- include: ['tests/unit/**/*.test.ts'],
+ include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
```
`npm run test`는 그대로 전체를 돌리고, 급할 때만 `test:integration`으로 좁혀 돌린다.

---

## 8. 우선순위 (D-2 감안 — 전부 다 만들지 말 것)

CLAUDE.md 원칙("요청받지 않은 리팩터링·추상화를 추가하지 않는다")과 남은 시간을 감안해 단계를 나눈다.

| 단계 | 포함 | 예상 소요 | 언제 |
|---|---|---|---|
| **P0 (필수)** | `buildApp()` 분리, DB `:memory:` 격리, §4.1 전체(9개, 400/401) — **이번 세션 실제 버그 재발 방지가 목적** | ~1시간 | 지금 여유 있으면 오늘 |
| **P1 (강력 권장)** | §4.2 게이트/발견 상태(10~17), §4.4 손실 규칙(27~29) | ~1시간 | 8/9 |
| **P2 (여유 되면)** | §4.3 LLM 모킹 경로 전체(18~26) — 모킹 설정이 처음 한 번은 손이 감 | ~1.5시간 | 8/9 |
| **P3 (제출 전 안 하면 그만)** | §4.5 동시성(32~33), §4.6·4.7 | ~1시간 | 8/10 오전, 시간 남으면만 |

P0만 해도 "존재하지 않는 재료" 같은 사고를 다음에 즉시 잡아낸다는 원래 동기는 충족된다. P2·P3는 시간이 빠듯하면 과감히 버려도 되는 항목으로 이 문서에 표시해 뒀다(00_INDEX 원칙 2번 — 문서·계획은 하루 지나면 버려도 됨).

---

## 9. 다음 액션

이 기획서에 동의하시면:
1. `server/src/app.ts` 분리 (P0, 위험 낮음)
2. `tests/integration/` 폴더 + `fixtures.ts`(시드 헬퍼) + `forge.api.test.ts` 생성, §4.1 케이스부터 채움
3. `vitest.config.ts`/`package.json` 갱신

라고 말씀해 주시면 그 순서로 실제 코드를 작성하겠습니다. `test/`(단수) 그대로 쓰고 싶으시면 그것도 말씀해 주세요 — 2번 경로만 바뀝니다.
