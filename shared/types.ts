/**
 * 3인 공통 계약. 혼자 바꾸지 말 것.
 * 변경 시: 팀 공지 → 개발문서/03_데이터모델.md 수정 → 여기 수정 → 즉시 푸시
 */

// ── 열거형 ────────────────────────────────────

export type Tier = 'common' | 'rare' | 'epic' | 'unique' | 'legendary';

export type ItemKind = 'weapon' | 'armor' | 'material';

/** 사전 정의된 무기 카테고리 — AI는 이 목록 밖으로 나갈 수 없다 */
export type WeaponClass =
  | 'sword'
  | 'greatsword'
  | 'dagger'
  | 'spear'
  | 'axe'
  | 'bow'
  | 'gun'
  | 'staff';

export type ArmorSlot = 'helm' | 'chest' | 'legs';

export type AvatarSlot = 'hair' | 'top' | 'bottom' | 'back';

export type Difficulty = 'easy' | 'normal' | 'hard';

export type ScrollId = 'mutate1' | 'mutate2' | 'protect';

// ── 스탯 ──────────────────────────────────────

export interface Stats {
  /** 공격력 */
  atk: number;
  /** 최대 체력 */
  hp: number;
  /** 방어력 */
  def: number;
  /** 치명률 (%) */
  crit: number;
  /** 치명피해 (%) */
  critDmg: number;
  /** 공격속도 (%) */
  atkSpd: number;
  /** 이동속도 (%) */
  move: number;
}

export const STAT_KEYS = ['atk', 'hp', 'def', 'crit', 'critDmg', 'atkSpd', 'move'] as const;

export const ZERO_STATS: Stats = {
  atk: 0,
  hp: 0,
  def: 0,
  crit: 0,
  critDmg: 0,
  atkSpd: 0,
  move: 0,
};

// ── 옵션(어픽스) ───────────────────────────────
// 원소 속성·상성 개념은 없다. 기계적 효과만 다룬다.

export type Trigger = 'on_hit' | 'on_crit' | 'on_kill' | 'on_dodge' | 'on_damaged' | 'on_hp_below';

export type ConditionType = 'hp_ratio' | 'enemy_count' | 'combo_count';

export interface Condition {
  type: ConditionType;
  op: 'lt' | 'gt';
  value: number;
}

export type Effect =
  | 'damage'
  | 'aoe_burst'
  | 'heal'
  | 'shield'
  | 'buff_atk'
  | 'buff_speed'
  | 'slow'
  | 'dot'
  | 'chain'
  | 'lifesteal'
  | 'knockback';

export interface Option {
  trigger: Trigger;
  condition: Condition | null;
  effect: Effect;
  /** 효과 계수 — LLM 출력은 반드시 clampOption()을 통과시킬 것 */
  magnitude: number;
  /** 0 = 즉발 */
  durationMs: number;
  cooldownMs: number;
  flavorKo: string;
}

// ── 외형 (조립식 스프라이트) ────────────────────

export interface Visual {
  bladeId: number;
  hiltId: number;
  paletteId: number;
  motifId: number;
}

// ── 원형(Archetype) — 도감의 단위 ───────────────

export interface Archetype {
  id: string;
  /** UNIQUE. 제작자도 변경 불가 */
  name: string;
  kind: ItemKind;
  weaponClass?: WeaponClass;
  armorSlot?: ArmorSlot;
  baseTier: Tier;
  options: Option[];
  visual: Visual;
  flavorKo: string;
  /** null = 아직 아무도 발견하지 않음 */
  firstMaker: string | null;
  firstMadeAt: string | null;
  /** 조합 계보 지표 — 로열티 마일스톤 산정에 사용 */
  usedAsMaterialCount: number;
  source: 'seed' | 'prebake' | 'runtime';
}

// ── 인스턴스 — 실제 소유물 ──────────────────────

export interface ItemInstance {
  uid: string;
  archetypeId: string;
  tier: Tier;
  stats: Stats;
  rolledSeed: string;
}

/** 아바타는 성능이 없다 */
export interface AvatarItem {
  archetypeId: string;
  slot: AvatarSlot;
  visual: Visual;
  name: string;
}

// ── 런 상태 (클라이언트) ────────────────────────

export interface EquippedSlots {
  weapon: string | null;
  helm: string | null;
  chest: string | null;
  legs: string | null;
}

export interface RunState {
  episodeId: number;
  difficulty: Difficulty;
  startedAt: number;
  /** 보스 HP 스케일링 입력 */
  stageClearCount: number;
  /** 스테이지별 재입장 회차 */
  stageVisits: Record<number, number>;
  inventory: ItemInstance[];
  equipped: EquippedSlots;
  /** 온보딩 100% 보정 판정용 */
  forgeCount: number;
  energy: number;
}

export interface PlayerProfile {
  nick: string;
  milestonePoints: number;
  episodesCleared: number;
  bestClearMs: number | null;
  avatars: AvatarItem[];
  /** 발견한 archetypeId 목록 */
  codex: string[];
  /** 상점 재화 (260807) */
  gems: number;
  /** 보유 주문서 — 대장간에서 소모, 상점/드랍으로 얻는다 */
  scrolls: Record<'mutate1' | 'mutate2' | 'protect', number>;
}

// ── 대장간 요청/응답 (개발문서/04 API명세와 동일) ──

export interface ForgeSlotItem {
  uid: string;
  archetypeId: string;
}

export interface ForgeRequest {
  nick: string;
  /** 1..9개. 무기/방어구 1개 이상 필수 */
  slots: ForgeSlotItem[];
  /** 0..2개, 종류별 1개 */
  scrolls: ScrollId[];
  forgeCount: number;
}

/**
 * 벼리기 결과 (260805 결정 반영).
 * - success   벼려냄
 * - nonsense  조합이 성립하지 않음 (LLM 판정 또는 캐시)
 * - destroyed 파괴 — 베이스까지 잃음
 * - failed    ★ 확률 게이트 탈락. 조합의 성립 여부를 **드러내지 않는다** —
 *             물음표(미발견 조합)의 긴장은 실패가 정보를 흘리지 않아야 유지된다
 */
export type ForgeOutcome = 'success' | 'nonsense' | 'destroyed' | 'failed';

// ── 발견 상태 (260805 결정 1·7·8·9) ─────────────
// 발견은 유저별, 최초 발견은 전역. 같은 조합이라도 보는 사람에 따라 상태가 다르다.

/**
 * 이 조합에 대한 **나의** 발견 상태.
 * - rediscover     내가 이미 발견한 조합 — 재제작, 성공 확정
 * - discover       남이 최초 발견했고 나는 처음 — 결과·각인·확률이 보인다
 * - first          아무도 발견하지 못한 조합 — 물음표. 프리베이크되어 있어도
 *                  임자가 없으면 이 상태다 (미리 구웠다는 사실을 드러내지 않는다)
 * - nonsense_known 내가 이미 "성립하지 않음"을 확인한 조합
 */
export type ForgeDiscoveryState = 'rediscover' | 'discover' | 'first' | 'nonsense_known';

/** POST /api/forge/preview — 재료를 올려놓은 상태에서 결과를 미리 본다 (결정 8·9) */
export interface ForgePreviewResponse {
  state: ForgeDiscoveryState;
  /** 0..1 — 주문서·온보딩 보정이 반영된 성공 확률. **서버 계정 기준** */
  probability: number;
  /**
   * 온보딩 보정(첫 3회 확정)이 걸려 있는가 — 서버의 평생 forge_count 기준.
   * 클라이언트가 주문서 토글 시 확률을 로컬 재계산할 때 이 플래그를 쓴다.
   * 클라의 런 단위 카운터는 신뢰 대상이 아니다.
   */
  onboarding: boolean;
  /** rediscover·discover 일 때만. 벼렸을 때 나올 원형 */
  result?: Archetype;
  /** nonsense_known 일 때의 사유 */
  reasonKo?: string;
}

export interface SimReport {
  runs: number;
  avgTtkMs: number;
  /** 0..1 */
  clearRate: number;
  passed: boolean;
  /** 그래프 연출용 수렴 데이터 */
  curve: number[];
}

export interface ForgeResponse {
  outcome: ForgeOutcome;
  /**
   * 서버/LLM 장애로 판정 자체가 일어나지 않았다 — 클라이언트는 **아무것도 소모하지
   * 않는다.** 인프라 장애로 플레이어의 재료가 증발하면 안 된다.
   */
  transient?: boolean;
  /** 내가 최초 제작자가 되었는가 */
  isFirstDiscovery: boolean;
  /** 원형 자체가 새로 생겼는가 */
  isNewArchetype: boolean;
  cacheHit: boolean;
  archetype?: Archetype;
  instance?: ItemInstance;
  reasonKo?: string;
  destroyedUid?: string;
  simReport?: SimReport;
}

// ── 에피소드 종료 정산 ───────────────────────────
// 이게 없으면 클리어가 어디에도 기록되지 않아 난이도 해금이 영원히 잠긴다.

export interface RunCompleteRequest {
  /** 클리어한 에피소드. 클리어타임 랭킹을 난이도와 함께 분리한다. */
  episodeId: number;
  difficulty: Difficulty;
  /** 런 시작부터 클리어까지. 60분 세션 캡을 넘으면 서버가 거부한다 */
  elapsedMs: number;
}

export interface RunCompleteResponse {
  /** 갱신된 값 — 로비가 즉시 해금 상태를 다시 그릴 수 있게 돌려준다 */
  episodesCleared: number;
  bestClearMs: number | null;
}

// ── 랭킹 (260805 결정 2 — 최초 발견의 주 보상) ──

export interface RankingRow {
  nick: string;
  score: number;
}

export interface RankingResponse {
  kind: string;
  episodeId?: number;
  difficulty?: Difficulty;
  rows: RankingRow[];
}

// ── API 공통 ─────────────────────────────────

export interface ApiError {
  error: {
    code: string;
    /** 그대로 사용자에게 보여줘도 되는 문장 */
    messageKo: string;
  };
}

// ── 인증 ─────────────────────────────────────
// 비밀번호 없음. 닉네임 → 서버가 토큰 발급 → 클라가 localStorage 보관.
// 심사 요건("링크 클릭만으로 플레이")상 로그인 벽을 두지 않는다.

export const NICK_MIN = 1;
export const NICK_MAX = 12;

export interface AuthRequest {
  /** 태그 없는 순수 닉네임. 서버가 #0412 같은 4자리 태그를 붙인다 */
  nick: string;
}

export interface AuthResponse {
  /** "무성#0412" — 태그 포함 전체 식별자 */
  nick: string;
  /** Bearer 토큰. localStorage에 보관하고 이후 요청 헤더에 싣는다 */
  token: string;
  profile: PlayerProfile;
  /** 이번 요청으로 계정이 새로 만들어졌는가 */
  created: boolean;
}

export interface MeResponse {
  nick: string;
  profile: PlayerProfile;
}
