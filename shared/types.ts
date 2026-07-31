/**
 * 3인 공통 계약. 혼자 바꾸지 말 것.
 * 변경 시: 팀 공지 → 개발문서/03_데이터모델.md 수정 → 여기 수정 → 즉시 푸시
 */

// ── 열거형 ────────────────────────────────────

export type Tier = 'common' | 'rare' | 'epic' | 'unique' | 'legendary';

export type ItemKind = 'weapon' | 'armor' | 'material';

/** 사전 정의된 무기 카테고리 — AI는 이 목록 밖으로 나갈 수 없다 */
export type WeaponClass = 'sword' | 'greatsword' | 'dagger' | 'spear';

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

export type ForgeOutcome = 'success' | 'nonsense' | 'destroyed';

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
