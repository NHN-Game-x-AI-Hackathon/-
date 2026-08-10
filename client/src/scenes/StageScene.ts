/**
 * 전투 본체. 소유: P1 (개발문서/02 §3)
 *
 * ── 이 씬이 책임지는 것 ────────────────────────────────────────────────
 * 조립이다. 몹(MobSpawner)·판정(WeaponAttack)·연출(Effects)·HUD 는 각각
 * 다른 파일이 이미 만들었고, 여기서는 그것들을 하나의 "플레이"로 묶는다.
 *
 *   입력 → WeaponAttack.tryAttack → 'hit' → Effects
 *   MobSpawner → 'mob-damage' / 'mob-death' / 'stage-cleared' → 이 씬
 *
 * ── 첫 30초 계약 (GDD §4.3 온보딩 압축 구간) ────────────────────────────
 * 스폰 시작점을 플레이어 바로 앞(320px)에 두고 MobSpawner 의 선행 활성
 * 거리(760px)를 그대로 쓴다. 그래서 씬이 열리자마자 몹이 보이고,
 * 한 번 때리면 숫자·스파크·정지가 같이 터지고, 죽으면 재료가 떨어진다.
 *
 * ── 화면을 복잡하게 만들지 않는다 ───────────────────────────────────────
 * 상시 표시는 HUD 4개(체력·잔여·진행도·드랍)뿐이다. 조작 안내는 6초 뒤
 * 사라지고, 결과 카드는 클리어/사망 순간에만 뜬다.
 */

import {
  BOSS_DROP_COUNT,
  DASH_COOLDOWN_MS,
  DASH_DISTANCE_PX,
  DASH_IFRAMES,
  DROP_RATE,
  DROP_TIER_TABLE,
  HIT_IFRAME_MS,
  MOVE_SPEED_PX,
  PLAYER_BASE,
  SCROLL_DROP_RATE,
  SESSION_CAP_MS,
  STARTER_WEAPON_ATK,
  STARTER_WEAPON_ID,
  TIERS,
  TIER_COLOR,
  stageScale,
} from '@shared/constants';
import { addStats } from '@shared/formula';
import {
  type ArmorSlot,
  type Difficulty,
  type EquippedSlots,
  type ForgeResponse,
  type Stats,
  type Tier,
  type WeaponClass,
  ZERO_STATS,
} from '@shared/types';
import Phaser from 'phaser';
import { audio } from '../audio/engine';
import { type HitInfo, type SwingInfo, WeaponAttack } from '../combat/Attack';
import {
  OptionRuntime,
  type OptionTrigger,
  type TriggerContext,
  collectOptions,
} from '../combat/Options';
import { combatNow, freezeCombatClock, unfreezeCombatClock } from '../combat/clock';
import type { Mob, MobKind } from '../entities/Mob';
import {
  BOSS_STAGE_NO,
  MobSpawner,
  bossMultipliers,
  stageMultipliers,
} from '../entities/MobSpawner';
import { reportRunComplete } from '../net/api';
import { type PartyEvent, partyClient } from '../net/party';
import { Effects } from '../render/Effects';
import { type PlayerLook, bakePlayerLook } from '../render/MobComposer';
import { getAvatar, onEquipmentChange, setGear } from '../state/equipment';
import { hud } from '../ui/Hud';
import { escapeHtml, overlay } from '../ui/Overlay';
import { mountChat, unmountChat } from '../ui/chat';
import type { ItemView } from '../ui/components';
import { MOCK_ARCHETYPES, MOCK_ITEMS } from '../ui/mockData';
import { closeForge, forgeInventory, isForgeOpen, openForge } from '../ui/screens/Forge';
import { closeInventory, openInventory } from '../ui/screens/Inventory';
import { handleSoundSettingEvent, refreshSoundSettings, soundSettingsHtml } from '../ui/settings';

// ── 스테이지 정의 (GDD §5.4) ──────────────────────
// width 는 "몹 사이 간격 100~130px" 이 되도록 몹 수에서 역산한 값이다.
// 넓히면 걷기만 하는 구간이 생기고, 좁히면 난전이 되어 몹이 안 보인다.

interface StageDef {
  no: number;
  name: string;
  width: number;
}

const STAGES: readonly StageDef[] = [
  { no: 1, name: '1-1 무너진 작업장', width: 3200 },
  { no: 2, name: '1-2 녹슨 회랑', width: 4200 },
  { no: 3, name: '1-3 붕괴한 용광로', width: 4800 },
  { no: BOSS_STAGE_NO, name: '보스방 · 녹슨 망치 골렘', width: 1900 },
];

const ARMOR_SLOTS: readonly ArmorSlot[] = ['helm', 'chest', 'legs'];
/** 저장소(uid)와 씬(ItemView)이 같은 슬롯을 가리키므로 키를 공유한다 */
const GEAR_KEYS: readonly (keyof EquippedSlots)[] = ['weapon', 'helm', 'chest', 'legs'];

// ── 플레이어 튜닝 (GDD §5.1-5.2) ──────────────────

const JUMP_VELOCITY = 640;
const DASH_MS = 160;
const DASH_SPEED = (DASH_DISTANCE_PX / DASH_MS) * 1000;
const ATTACK_MOVE_SCALE = 0.35;
/** 지면 타일 높이. TileSprite 로 깔므로 2의 거듭제곱이어야 한다 */
const GROUND_BAND = 128;
/** 시차 배경 타일 한 변 */
const PARALLAX_TILE = 256;
const PLAYER_START_X = 140;

/**
 * ★ 카메라 배율.
 *
 * 1.0 에서는 1280×720 안에 지면이 y=592 에 있어 **화면 위 60% 가 빈 검은색**이었고,
 * 플레이어는 20px 짜리 점, 몹은 알아볼 수 없는 덩어리였다. 실제로 그렇게 보였다.
 *
 * ⚠ 줌을 걸면 setScrollFactor(0) 로 화면에 고정한 것들이 전부 어긋난다.
 *   그래서 이 씬에는 화면 고정 UI 를 두지 않는다 — 카드·힌트는 카메라의
 *   worldView 를 기준으로 월드 좌표에 놓는다(placeAtView 참고).
 *   HUD 는 원래 HTML 오버레이라 줌의 영향을 받지 않는다.
 */
const CAM_ZOOM = 1.5;

/** 재료는 장비보다 훨씬 자주 떨어진다 — GDD §4.3 "1-1 클리어 시 재료 5~7개" */
const MATERIAL_RATE = 0.35;
const PICKUP_RADIUS = 34;
const MAGNET_RADIUS = 96;

const GATE_W = 84;
const GATE_H = 132;

// ── 씬 사이로 실려다니는 런 상태 ──────────────────

interface Gear {
  weapon: ItemView | null;
  helm: ItemView | null;
  chest: ItemView | null;
  legs: ItemView | null;
}

export interface StageEnter {
  nick?: string;
  episodeId?: number;
  difficulty?: Difficulty;
  stageIndex?: number;
  stageClearCount?: number;
  runStartedAt?: number;
  materials?: number;
  hp?: number;
  gear?: Gear;
  collected?: ItemView[];
  visits?: Record<number, number>;
  weaponClass?: WeaponClass;
  /** 이 런에서 벼린 횟수. §9.4 온보딩 보정(첫 3회 발견 확정) 판정에 쓴다 */
  forgeCount?: number;
  /** 협동 — 매칭된 대장장이 닉. 있으면 용사 역할로 돈다 (기획 §7) */
  coopPartner?: string;
}

interface MobDeathEvent {
  kind: MobKind;
  label: string;
  tier: 'normal' | 'sub' | 'elite' | 'boss';
  dropTier: Tier | null;
  x: number;
  y: number;
}

interface MobDamageEvent {
  amount: number;
  sourceX: number;
  kind: MobKind;
}

interface BurstEvent {
  x: number;
  y: number;
  radius: number;
  kind: string;
}

interface Keys {
  A: Phaser.Input.Keyboard.Key;
  D: Phaser.Input.Keyboard.Key;
  W: Phaser.Input.Keyboard.Key;
  J: Phaser.Input.Keyboard.Key;
  K: Phaser.Input.Keyboard.Key;
  R: Phaser.Input.Keyboard.Key;
  SPACE: Phaser.Input.Keyboard.Key;
  SHIFT: Phaser.Input.Keyboard.Key;
  ENTER: Phaser.Input.Keyboard.Key;
}

type Mode = 'play' | 'dead' | 'complete';

// ── 배경 텍스처 (코드로 그린다. 외부 이미지 금지) ──

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bake(
  scene: Phaser.Scene,
  key: string,
  w: number,
  h: number,
  draw: (g: Phaser.GameObjects.Graphics) => void,
): void {
  if (scene.textures.exists(key)) return;
  const g = scene.add.graphics();
  draw(g);
  g.generateTexture(key, w, h);
  g.destroy();
}

/**
 * 배경 3층 + 지면.
 * 단색 배경은 "화면이 정지해 있다"는 인상을 준다. 시차 두 겹만 있어도
 * 같은 이동속도가 훨씬 빠르게 느껴진다 — 인게임 체감의 절반은 여기서 나온다.
 */
function bakeBackdrop(scene: Phaser.Scene): void {
  // 하늘 — 위는 그을음, 아래는 용광로 잔열
  bake(scene, 'bg-sky', 8, 256, (g) => {
    const top = Phaser.Display.Color.HexStringToColor('#0d0b09');
    const bottom = Phaser.Display.Color.HexStringToColor('#2a1a12');
    for (let i = 0; i < 64; i++) {
      const t = i / 63;
      const c = Phaser.Display.Color.Interpolate.ColorWithColor(top, bottom, 1, t);
      g.fillStyle(Phaser.Display.Color.GetColor(c.r, c.g, c.b), 1);
      g.fillRect(0, i * 4, 8, 5);
    }
    // 지평선 잔열 — 여기 한 줄이 "지하 대장간"이라는 장소감을 만든다
    g.fillStyle(0xb33a08, 0.22);
    g.fillRect(0, 214, 8, 42);
  });

  // ⚠ 아래 셋은 TileSprite 로 쓴다. Phaser 는 비-2의거듭제곱 텍스처를 POT 캔버스로
  //   늘려 복사하므로, 크기를 2의 거듭제곱으로 맞추지 않으면 그림이 찌그러진다.

  // 원경 — 굴뚝과 무너진 지붕. 거의 실루엣만
  bake(scene, 'bg-far', PARALLAX_TILE, PARALLAX_TILE, (g) => {
    const rnd = seeded(20260731);
    const base = PARALLAX_TILE;
    g.fillStyle(0x191512, 1);
    for (let x = 4; x < base - 20; x += 17 + Math.floor(rnd() * 15)) {
      const hh = 46 + rnd() * 104;
      const ww = 12 + rnd() * 17;
      g.fillRect(x, base - hh, ww, hh);
      if (rnd() > 0.55) g.fillRect(x + ww * 0.25, base - hh - 16, ww * 0.5, 16);
    }
    g.fillStyle(0x120f0d, 1);
    g.fillRect(0, base - 26, base, 26);
  });

  // 중경 — 아치와 기둥. 창문 몇 개만 달군 쇠 색으로 남긴다
  bake(scene, 'bg-mid', PARALLAX_TILE, PARALLAX_TILE, (g) => {
    const rnd = seeded(77712);
    const base = PARALLAX_TILE;
    for (let x = 0; x < base; x += 64) {
      const hh = 120 + rnd() * 74;
      g.fillStyle(0x241d17, 1);
      g.fillRect(x + 8, base - hh, 34, hh);
      g.fillStyle(0x1b1512, 1);
      g.fillRect(x + 8, base - hh, 34, 10);
      g.fillStyle(0x241d17, 1);
      g.fillRect(x + 42, base - hh + 6, 18, 12);
      if (rnd() > 0.45) {
        // 살아 있는 창문 — 이 몇 점이 배경을 "폐허"가 아니라 "가동 중인 폐허"로 만든다.
        // ⚠ 채도를 올리면 전경 몹·이펙트와 경쟁한다. 어둡게, 창틀로 벽에 붙여서.
        g.fillStyle(0x120e0b, 1);
        g.fillRect(x + 16, base - hh + 32, 18, 24); // 창틀 — 사각형이 "공중 부양"으로 안 읽히게
        g.fillStyle(0x8a2c08, 0.42);
        g.fillRect(x + 18, base - hh + 34, 14, 20);
      }
    }
    g.fillStyle(0x1a1512, 1);
    g.fillRect(0, base - 16, base, 16);
  });

  // 천장 — 무너진 대들보와 종유석. 위에서 눌러 주는 무게가 있어야 "지하"로 읽힌다
  bake(scene, 'bg-roof', PARALLAX_TILE, PARALLAX_TILE, (g) => {
    const rnd = seeded(4242);
    const base = PARALLAX_TILE;

    // ⚠ 1차 시도에서 천장을 배경(#0d0b09)과 거의 같은 #110e0c 로 칠했더니
    //   화면에 아무것도 안 나타났다. 어두운 배경 위의 어두운 물체는 없는 것과 같다.
    //   실루엣은 **배경보다 밝게** 잡고, 아래 모서리에 밝은 선을 한 줄 넣어 형태를 낸다.
    g.fillStyle(0x241d17, 1);
    g.fillRect(0, 0, base, 74);

    // 대들보 — 가로로 지나가는 구조물. 아래 모서리만 밝다(빛은 아래 화로에서 온다)
    g.fillStyle(0x2e2822, 1);
    g.fillRect(0, 62, base, 14);
    g.fillStyle(0x5a4e3d, 1);
    g.fillRect(0, 74, base, 2);

    // 늘어진 잔해. 길이를 크게 흔들어야 반복 이음매가 안 보인다
    for (let x = 0; x < base; x += 11 + Math.floor(rnd() * 12)) {
      const h = 10 + rnd() * 52;
      const w = 7 + rnd() * 13;
      g.fillStyle(rnd() > 0.5 ? 0x241d17 : 0x1b1512, 1);
      g.fillRect(x, 76, w, h);
      // 끝단 하이라이트 — 이 1px 이 없으면 그냥 검은 덩어리가 된다
      g.fillStyle(0x3a322a, 1);
      g.fillRect(x, 76 + h - 1, w, 1);
    }

    // 매달린 지지대
    for (let x = 14; x < base; x += 62) {
      g.fillStyle(0x2e2822, 1);
      g.fillRect(x, 62, 9, 34);
      g.fillStyle(0x120f0d, 1);
      g.fillRect(x + 7, 62, 2, 34);
    }
  });

  // 사슬과 매달린 등 — 세로 리듬을 만든다. 등에만 불을 남긴다
  bake(scene, 'bg-chain', PARALLAX_TILE, PARALLAX_TILE, (g) => {
    const rnd = seeded(90210);
    for (let i = 0; i < 3; i++) {
      const x = 24 + i * 84 + rnd() * 20;
      const len = 58 + rnd() * 86;
      // 사슬은 배경보다 밝아야 한다. 세로 리듬을 만드는 것이 목적이라 안 보이면 의미가 없다
      g.fillStyle(0x3a322a, 1);
      for (let y = 0; y < len; y += 8) g.fillRect(x, y, 3, 5);

      // 매달린 화로 — 어두운 상단에서 유일한 광원. 시선이 머물 곳을 하나 만든다
      g.fillStyle(0x2e2822, 1);
      g.fillRect(x - 9, len, 21, 13);
      g.fillStyle(0x5a4e3d, 1);
      g.fillRect(x - 9, len, 21, 2);
      g.fillStyle(0xff6a21, 0.9);
      g.fillRect(x - 6, len + 3, 15, 7);
      g.fillStyle(0xffa24b, 0.55);
      g.fillRect(x - 4, len + 4, 11, 4);
      // 아래로 번지는 빛
      g.fillStyle(0xff6a21, 0.22);
      g.fillRect(x - 11, len + 13, 25, 7);
      g.fillStyle(0xff6a21, 0.1);
      g.fillRect(x - 14, len + 20, 31, 9);
    }
  });

  // 지면 — 위 2px 만 밝다. 그 띠 한 줄이 착지 지점을 읽게 해준다
  bake(scene, 'stage-ground', 64, GROUND_BAND, (g) => {
    const rnd = seeded(31337);
    g.fillStyle(0x1d1815, 1);
    g.fillRect(0, 0, 64, GROUND_BAND);
    g.fillStyle(0x3a322a, 1);
    g.fillRect(0, 0, 64, 6);
    g.fillStyle(0x5a4e3d, 1);
    g.fillRect(0, 0, 64, 2);
    for (let i = 0; i < 34; i++) {
      const x = rnd() * 64;
      const y = 8 + rnd() * (GROUND_BAND - 12);
      g.fillStyle(rnd() > 0.5 ? 0x272019 : 0x151110, 1);
      g.fillRect(x, y, 2 + rnd() * 5, 2);
    }
    g.lineStyle(1, 0x120f0d, 1);
    g.lineBetween(0, 0, 0, GROUND_BAND);
  });

  // 드랍 구슬 — 등급색으로 틴트해서 쓴다
  bake(scene, 'drop-orb', 16, 16, (g) => {
    g.fillStyle(0x000000, 0.55);
    g.fillCircle(8, 8, 7);
    g.fillStyle(0xffffff, 1);
    g.fillPoints(
      [
        new Phaser.Geom.Point(8, 1),
        new Phaser.Geom.Point(14, 8),
        new Phaser.Geom.Point(8, 15),
        new Phaser.Geom.Point(2, 8),
      ],
      true,
      true,
    );
    g.fillStyle(0xfff3dc, 1);
    g.fillRect(7, 5, 2, 4);
  });
}

// ── 씬 ────────────────────────────────────────

export class StageScene extends Phaser.Scene {
  // 런 상태 (스테이지 사이로 실려다닌다)
  private nick = '';
  private episodeId = 1;
  private difficulty: Difficulty = 'normal';
  private stageIndex = 0;
  private stageClearCount = 0;
  private runStartedAt = 0;
  private materials = 0;
  private visits: Record<number, number> = {};
  private gear: Gear = { weapon: null, helm: null, chest: null, legs: null };
  private collected: ItemView[] = [];
  private weaponClass: WeaponClass = 'sword';
  private carriedHp: number | null = null;
  private forgeCount = 0;
  /** 협동 — 매칭된 대장장이 닉. null 이면 1인 모드 */
  private coopPartner: string | null = null;
  /** 우측 도크가 지금 보여주는 화면 */
  private dock: 'inv' | 'forge' = 'inv';
  /** 도크 표시 여부 — 1인 모드는 토글(260806), 협동은 상시(같은 화면 규칙) */
  private dockOpen = false;
  /** ESC 설정 메뉴 */
  private menuOpen = false;
  /** ESC 메뉴 또는 구역 정리로 런 제한 시간이 멈추기 시작한 실제 시각 */
  private runTimerPausedAt = 0;
  private menuObjects: Phaser.GameObjects.GameObject[] = [];
  private offPartyStage: (() => void) | null = null;
  private dockBlur: ((e: Event) => void) | null = null;

  // 전투 상태
  private stats: Stats = { ...PLAYER_BASE };
  private hp = PLAYER_BASE.hp;
  private hpMax = PLAYER_BASE.hp;
  private facing: 1 | -1 = 1;
  private invulnUntil = 0;
  private dashUntil = 0;
  private dashReadyAt = 0;
  private dashing = false;
  private ghostAt = 0;
  private stepAt = 0;
  private stepFrame = 0;
  private mode: Mode = 'play';

  // 월드
  private worldW = 3200;
  private worldH = 720;
  private groundTop = 0;
  private gateX = 0;
  private gateOpen = false;
  private gateUsed = false;

  private player!: Phaser.Types.Physics.Arcade.SpriteWithDynamicBody;
  private spawner!: MobSpawner;
  private attack!: WeaponAttack;
  private fx!: Effects;
  private keys!: Keys;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private mobileLeft = false;
  private mobileRight = false;
  private mobileAttack = false;
  private mobileJumpQueued = false;
  private mobileDashQueued = false;
  private mobileControlCleanup: (() => void) | null = null;
  private gateG!: Phaser.GameObjects.Graphics;
  private gateLabel!: Phaser.GameObjects.Text;
  private drops!: Phaser.Physics.Arcade.Group;
  /** 클리어·완료 순간에만 뜨는 [대장간] 유도 버튼 (체크리스트 D5) */
  private forgePrompt: Phaser.GameObjects.Text | null = null;
  /** 화면 구석에 상시로 붙는 조작 힌트. 카메라가 움직이므로 매 프레임 다시 놓는다 */
  private cornerHint: Phaser.GameObjects.Text | null = null;

  /** 히트박스 보정을 이미 끝낸 몹 (Mob.ts 는 내 담당이 아니라 여기서 앉힌다) */
  private fitted = new WeakSet<Mob>();

  /** 착용 변경 리스너 해제 함수. restart 로 씬이 다시 서므로 안 떼면 2배씩 쌓인다 */
  private offEquipment: (() => void) | null = null;
  /** 씬이 저장소를 쓰는 중 — 그 커밋이 되돌아와 스탯을 헛계산하는 것을 막는다 */
  private applyingGear = false;

  constructor() {
    super('Stage');
  }

  init(data: StageEnter): void {
    this.nick = data?.nick ?? this.nick ?? '이름 없음';
    this.episodeId = data?.episodeId ?? this.episodeId ?? 1;
    // 협동 — 파트너 닉이 오면 이 판은 용사 역할이다. 스테이지 넘김(restart)에도 유지된다
    this.coopPartner = data?.coopPartner ?? this.coopPartner ?? null;
    this.difficulty = data?.difficulty ?? 'normal';
    this.stageIndex = Phaser.Math.Clamp(data?.stageIndex ?? 0, 0, STAGES.length - 1);
    this.stageClearCount = data?.stageClearCount ?? 0;
    this.runStartedAt = data?.runStartedAt ?? Date.now();
    this.materials = data?.materials ?? 0;
    this.visits = data?.visits ?? {};
    this.gear = data?.gear ?? { weapon: null, helm: null, chest: null, legs: null };
    this.collected = data?.collected ?? [];
    this.weaponClass = data?.weaponClass ?? this.gear.weapon?.archetype.weaponClass ?? 'sword';
    this.carriedHp = data?.hp ?? null;
    this.forgeCount = data?.forgeCount ?? 0;

    this.forgePrompt = null;
    this.mode = 'play';
    this.runTimerPausedAt = 0;
    this.gateOpen = false;
    this.gateUsed = false;
    this.dashing = false;
    this.invulnUntil = 0;
    this.dashUntil = 0;
    this.dashReadyAt = 0;
    this.fitted = new WeakSet<Mob>();
  }

  private get stage(): StageDef {
    return STAGES[this.stageIndex] as StageDef;
  }

  private get isBossStage(): boolean {
    return this.stage.no === BOSS_STAGE_NO;
  }

  // ── 생성 ────────────────────────────────────

  create(): void {
    bakeBackdrop(this);

    // ⚠ World.shutdown() 은 isPaused 를 되돌리지 않는다. 사망 화면에서 physics.pause()
    //   한 채로 restart 하면 다음 판이 통째로 멈춘 상태로 시작한다.
    this.physics.resume();

    this.worldW = this.stage.width;
    this.worldH = Math.max(this.scale.height, 560);
    this.groundTop = this.worldH - GROUND_BAND;
    this.gateX = this.worldW - 110;

    this.physics.world.setBounds(0, 0, this.worldW, this.worldH);
    // 카메라 바닥을 지면 조금 아래에서 자른다 — worldH 까지 내리면 화면 아래 1/4이
    // 정보 없는 흙바닥으로 죽고, 그만큼 하늘·천장(장소감)이 잘려 나간다
    this.cameras.main.setBounds(0, 0, this.worldW, this.groundTop + 64);
    this.cameras.main.setBackgroundColor('#0d0b09');
    // 화면을 가까이 당긴다. 이게 없으면 지면이 화면 아래 18% 에 깔리고 나머지는 공백이다
    this.cameras.main.setZoom(CAM_ZOOM);

    this.buildBackdrop();
    const ground = this.buildGround();
    this.buildGate();
    this.buildPlayer(ground);

    this.fx = new Effects(this);
    this.attack = new WeaponAttack(this, this.weaponClass);
    this.attack.onTrail = (x, y, c) => this.fx.trailDot(x, y, c);
    this.buildVignette();
    this.spawner = new MobSpawner(this, ground);
    this.drops = this.physics.add.group({ bounceY: 0.35, dragX: 260 });
    this.physics.add.collider(this.drops, ground);

    // 빈손으로 시작하면 인벤도 대장간도 할 게 없다 (GDD 시작 상태)
    this.grantStarterGear();
    // 지난 판의 uid 가 저장소에 남아 있을 수 있다. 스테이지에 들어설 때는 씬이 정답이다
    this.storeGear();

    this.mountHud();
    this.recomputeStats();
    this.hp = this.carriedHp ?? this.hpMax;
    hud.setHp(this.hp, this.hpMax);

    const mul = this.isBossStage
      ? bossMultipliers(this.stageClearCount, this.difficulty)
      : stageMultipliers(this.visit, this.difficulty);
    this.spawner.spawnStage(this.stage.no, this.visit, mul.hpMul, mul.atkMul);
    hud.setProgress(0, Math.max(1, this.spawner.total));

    this.bindEvents();
    this.showControlHint();
  }

  private get visit(): number {
    return Math.max(1, this.visits[this.stage.no] ?? 1);
  }

  private buildBackdrop(): void {
    // 월드 전체를 덮는다. scrollFactor(0) 로 화면에 붙여 두면 줌 배율만큼 어긋나
    // 가장자리에 배경이 비는 자리가 생긴다. 그라디언트라 시차가 없어도 티가 안 난다.
    this.add
      .image(0, 0, 'bg-sky')
      .setOrigin(0, 0)
      .setDisplaySize(this.worldW, this.worldH)
      .setDepth(-100);

    // ★ 천장. 여기가 비어 있어서 화면 위쪽 절반이 통째로 검은 공백이었다.
    //
    // ⚠ 월드 y=0 에 놓으면 안 된다. 카메라는 월드의 **아래쪽**(지면 근처)을 보고 있어서
    //   화면 밖으로 밀려난다. 실제로 그렇게 만들었다가 천장이 안 보였다.
    //   다른 배경층(bg-far/bg-mid)이 그렇듯 지면을 기준으로 앉힌다.
    this.add
      .tileSprite(0, this.groundTop - 210, this.worldW, PARALLAX_TILE, 'bg-roof')
      .setOrigin(0, 1)
      .setScrollFactor(0.28)
      .setDepth(-95);

    // 늘어진 사슬과 매달린 화로 — 세로 요소가 없으면 화면이 가로줄만 남아 납작해진다.
    // 어두운 상단의 유일한 광원이기도 하다.
    this.add
      .tileSprite(0, this.groundTop - 120, this.worldW, PARALLAX_TILE, 'bg-chain')
      .setOrigin(0, 1)
      .setScrollFactor(0.62)
      .setDepth(-40);

    this.add
      .tileSprite(0, this.groundTop + 18, this.worldW, PARALLAX_TILE, 'bg-far')
      .setOrigin(0, 1)
      .setScrollFactor(0.16)
      .setDepth(-90)
      .setTint(0x7a6656); // 멀수록 어둡다 — 명도차가 곧 공간감이다

    // 원경과 중경 사이의 깊이 안개 — 두 층이 한 장의 벽지로 붙는 것을 막는다
    this.add
      .rectangle(this.worldW / 2, this.worldH / 2, this.worldW, this.worldH, 0x140c08)
      .setAlpha(0.3)
      .setScrollFactor(0.28)
      .setDepth(-80);

    this.add
      .tileSprite(0, this.groundTop + 10, this.worldW, PARALLAX_TILE, 'bg-mid')
      .setOrigin(0, 1)
      .setScrollFactor(0.42)
      .setDepth(-70);
  }

  private buildGround(): Phaser.Physics.Arcade.StaticGroup {
    // 보이는 것은 타일 한 장, 물리는 몸통 하나. 60개 바디를 만들 이유가 없다
    this.add
      .tileSprite(0, this.groundTop, this.worldW, this.worldH - this.groundTop, 'stage-ground')
      .setOrigin(0, 0)
      .setDepth(0);

    const ground = this.physics.add.staticGroup();
    const bar = ground.create(0, this.groundTop, 'stage-ground') as Phaser.Physics.Arcade.Sprite;
    bar.setOrigin(0, 0).setVisible(false);
    bar.setDisplaySize(this.worldW, this.worldH - this.groundTop);
    bar.refreshBody();
    return ground;
  }

  private buildGate(): void {
    this.gateG = this.add.graphics().setDepth(3);
    this.gateLabel = this.add
      .text(this.gateX, this.groundTop - GATE_H - 22, this.isBossStage ? '' : '다음 구역', {
        fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
        fontSize: '15px',
        color: '#9a8e79',
      })
      .setOrigin(0.5, 1)
      .setDepth(3);
  }

  private buildPlayer(ground: Phaser.Physics.Arcade.StaticGroup): void {
    this.player = this.physics.add.sprite(PLAYER_START_X, this.groundTop - 80, 'player-idle');
    this.player.setDepth(8);
    this.player.setCollideWorldBounds(true);
    this.player.body.setSize(20, 40).setOffset(5, 6);
    this.physics.add.collider(this.player, ground);

    const cam = this.cameras.main;
    cam.startFollow(this.player, true, 0.14, 0.16);
    cam.setDeadzone(160, 140);
  }

  private mountHud(): void {
    hud.mount({
      hpMax: this.hpMax,
      hp: this.hp,
      stageName: this.stage.name,
      killed: 0,
      mobTotal: 1,
      viewerNick: this.nick,
      sessionMs: SESSION_CAP_MS,
      elapsedMs: Date.now() - this.runStartedAt,
    });
  }

  /**
   * 카메라가 지금 보고 있는 영역 기준 위치를 월드 좌표로 준다.
   *
   * 줌을 건 뒤로 setScrollFactor(0) + 화면 좌표 조합은 쓸 수 없다 —
   * 배율만큼 커지고 위치도 어긋난다. 대신 "보이는 영역의 몇 %" 로 잡는다.
   * @param fx 0=왼쪽 1=오른쪽 · @param fy 0=위 1=아래
   */
  private viewPoint(fx: number, fy: number): { x: number; y: number } {
    const v = this.cameras.main.worldView;
    return { x: v.x + v.width * fx, y: v.y + v.height * fy };
  }

  /**
   * 비네트 — 가장자리를 살짝 어둡게 눌러 화면에 "액자"를 만든다.
   * 이거 하나로 같은 장면이 한 급 위로 보인다. 카메라를 따라다닌다.
   */
  private vignette: Phaser.GameObjects.Image | null = null;

  private buildVignette(): void {
    const key = 'fx-vignette';
    if (!this.textures.exists(key)) {
      const w = 320;
      const h = 180;
      const cnv = this.textures.createCanvas(key, w, h);
      if (cnv) {
        const ctx = cnv.context;
        const g = ctx.createRadialGradient(w / 2, h / 2, h * 0.42, w / 2, h / 2, h * 0.95);
        g.addColorStop(0, 'rgba(8,6,5,0)');
        g.addColorStop(0.75, 'rgba(8,6,5,0.18)');
        g.addColorStop(1, 'rgba(8,6,5,0.52)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        cnv.refresh();
      }
    }
    this.vignette = this.add.image(0, 0, key).setDepth(240).setAlpha(0.9);
  }

  private pinVignette(): void {
    if (!this.vignette) return;
    const v = this.cameras.main.worldView;
    this.vignette.setPosition(v.centerX, v.centerY).setDisplaySize(v.width + 4, v.height + 4);
  }

  /** 카메라를 따라 구석 힌트를 다시 붙인다. 안 하면 걸어갈 때 뒤로 밀려난다 */
  private pinCornerHint(): void {
    if (!this.cornerHint) return;
    const p = this.viewPoint(0.985, 0.985);
    this.cornerHint.setPosition(p.x, p.y);
  }

  private showControlHint(): void {
    const p = this.viewPoint(0.5, 0.94);
    const t = this.add
      .text(p.x, p.y, '← → 이동   Space 점프   J 공격   K 대시   I 인벤   F 대장간', {
        fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
        fontSize: '13px',
        color: '#c2b7a3',
        backgroundColor: 'rgba(13,11,9,0.72)', // 전투가 시작돼도 글자가 배경에 안 먹히게
        padding: { x: 10, y: 5 },
      })
      .setOrigin(0.5, 1)
      .setDepth(260);
    this.tweens.add({
      targets: t,
      alpha: 0,
      delay: 5200,
      duration: 900,
      onComplete: () => t.destroy(),
    });

    // 위 줄은 6초 뒤 사라진다. 대장간은 로비에만 있는 줄 알면 코어 루프가 끊기므로
    // 이 두 글자만 구석에 상시로 남긴다.
    // 카메라가 따라다니므로 매 프레임 위치를 다시 잡는다(update 의 pinCornerHint).
    const c = this.viewPoint(0.985, 0.985);
    this.cornerHint = this.add
      .text(c.x, c.y, 'I 인벤 · F 대장간', {
        fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
        fontSize: '12px',
        color: '#b3a896',
        backgroundColor: 'rgba(13,11,9,0.62)',
        padding: { x: 8, y: 4 },
      })
      .setOrigin(1, 1)
      .setDepth(255)
      .setAlpha(0.85);
  }

  // ── 이벤트 배선 ──────────────────────────────

  private readonly onHit = (info: HitInfo): void => {
    this.fx.hitSpark(info.x, info.y, this.facing);
    this.fx.damageNumber(info.x, info.y - 20, info.damage, info.isCrit);
    audio.sfx(info.killed ? 'kill' : info.isCrit ? 'crit' : 'hit');
    if (info.killed) this.fx.hitStop(70);
    else if (info.isCrit) this.fx.hitStop(50);

    // ★ 장비 옵션 발동 — 이 세 줄이 "AI가 붙인 효과"를 실재하게 만든다
    const at = { x: info.x, y: info.y };
    const now = combatNow(this);
    this.applyOutcome(this.opts.fire(now, this.triggerCtx('on_hit', info.damage, info.isCrit)), at);
    if (info.isCrit) {
      this.applyOutcome(this.opts.fire(now, this.triggerCtx('on_crit', info.damage, true)), at);
    }
    if (info.killed) {
      this.applyOutcome(
        this.opts.fire(now, this.triggerCtx('on_kill', info.damage, info.isCrit)),
        at,
      );
    }
  };

  private readonly onSwing = (s: SwingInfo): void => {
    this.fx.swingArc(this.player.x + s.facing * 6, this.player.y - 2, s.facing, s.reach, s.arc);
  };

  private readonly onMobDamage = (e: MobDamageEvent): void => {
    this.hurtPlayer(e.amount, e.sourceX);
  };

  private readonly onMobDeath = (e: MobDeathEvent): void => {
    this.fx.deathBurst(e.x, e.y, e.kind);
    if (e.tier === 'boss') this.fx.screenShake(16, 420);
    else if (e.tier === 'elite') this.fx.screenShake(9, 280);
    hud.setProgress(this.spawner.placedKillCount, Math.max(1, this.spawner.total));
    this.rollDrops(e);
  };

  private readonly onMobBurst = (e: BurstEvent): void => {
    this.fx.deathBurst(e.x, e.y, e.kind);
    if (e.radius >= 60) this.fx.screenShake(Math.min(13, e.radius / 8), 220);
  };

  private readonly onMobSummoned = (e: { x: number; y: number }): void => {
    this.fx.dropPop(e.x, e.y, TIER_COLOR.epic);
  };

  private readonly onCleared = (): void => {
    if (this.mode !== 'play') return;
    this.stageClearCount++;

    if (this.isBossStage) {
      this.finish('complete');
      return;
    }
    this.pauseRunTimer();
    // 구역을 정리하면 체력을 조금 돌려준다 — 다음 구역으로 가는 판단이 쉬워야 한다
    this.hp = Math.min(this.hpMax, this.hp + Math.round(this.hpMax * 0.25));
    hud.setHp(this.hp);
    this.gateOpen = true;
    this.gateLabel.setText('다음 구역 →').setColor('#ffa24b');
    hud.notify('구역 정리 완료 — F 로 대장간, 오른쪽 끝 문으로 다음 구역 (Enter)');
    this.banner('구역 정리 완료');
    // GDD §3: 클리어 다음 칸은 다음 스테이지가 아니라 대장간이다
    this.showForgePrompt(this.viewPoint(0.5, 0.44).y);
  };

  private bindEvents(): void {
    this.attack.on('hit', this.onHit);
    this.attack.on('swing', this.onSwing);

    this.events.on('mob-damage', this.onMobDamage);
    this.events.on('mob-death', this.onMobDeath);
    this.events.on('mob-burst', this.onMobBurst);
    this.events.on('mob-summoned', this.onMobSummoned);
    this.events.on('stage-cleared', this.onCleared);

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys('A,D,W,J,K,R,SPACE,SHIFT,ENTER') as Keys;

    const kb = this.input.keyboard;
    // I/F/ESC 는 addKeys() 로 등록하지 않아 Phaser 의 key.isDown 반복 억제가 안 걸린다.
    // 키를 살짝 오래 누르면 OS 오토리핏이 같은 keydown 을 여러 번 보내고, 그때마다
    // showDock/toggleMenu 가 다시 불려 열자마자 닫혔다 열리기를 반복한다 — "가끔"
    // 화면은 뜨는데 클릭이 안 먹히는 것처럼 보이는 원인. event.repeat 로 직접 거른다.
    // I/F 는 우측 도크 **전환**이다 — 게임은 멈추지 않는다 (260806 개편)
    kb?.on('keydown-I', (ev: KeyboardEvent) => {
      if (!ev.repeat) this.showDock('inv');
    });
    kb?.on('keydown-F', (ev: KeyboardEvent) => {
      if (!ev.repeat) this.showDock('forge');
    });
    // ESC 는 바로 나가지 않는다 — 설정 메뉴(이어하기/설정/끝내기)
    kb?.on('keydown-ESC', (ev: KeyboardEvent) => {
      if (!ev.repeat) this.toggleMenu();
    });
    this.bindMobileControls();

    // 보스방은 곡의 성격이 다르다 — 저음이 더 내려가고 망치가 두 배로 친다
    audio.playBgm(this.isBossStage ? 'boss' : 'stage');

    // 도크 (4:2). 1인 모드는 닫힌 채 시작(예전처럼) — I/F 로 열고 닫는다.
    // 협동 용사는 상시 — 대장장이와 같은 화면 구성을 유지해야 한다.
    this.dockOpen = false;
    document.body.classList.remove('stage-dock');
    document.body.classList.toggle('stage-coop', this.coopPartner !== null);
    if (this.coopPartner !== null) this.showDock('inv');

    // 도크의 버튼·칸을 누른 뒤 포커스가 남으면 스페이스(점프)가 그 버튼을 또 누른다 —
    // 클릭이 끝나는 즉시 포커스를 게임으로 돌려준다. 입력·선택창은 예외다.
    // select를 blur하면 네이티브 선택 목록이 열린 직후 바로 닫힌다.
    const ov = document.getElementById('ui-overlay');
    this.dockBlur = (e: Event) => {
      const t =
        e.target instanceof Element ? e.target.closest('button, [role="button"], .cell') : null;
      if (t instanceof HTMLElement) setTimeout(() => t.blur(), 0);
    };
    ov?.addEventListener('click', this.dockBlur);

    // 협동 — 용사 역할. 대장장이의 장비가 SSE 로 흘러들어오고,
    // 내 게임 화면은 P2P 로 대장장이에게 흘러나간다 (같은 화면을 본다)
    if (this.coopPartner !== null) {
      partyClient.connect();
      this.offPartyStage = partyClient.on(this.onPartyStage);
      if (!document.getElementById('coop-chat')) {
        mountChat(this.coopPartner, { polite: false, streamGame: true });
        // 매칭 전에 주운 것(시작 장비 포함)도 대장장이의 화로에 있어야 한다
        partyClient.sendDropBatch(this.collected);
      }
      hud.notify(`협동 시작 — 대장간은 ${this.coopPartner} 이(가) 맡는다`);
    }

    // 인벤에서 착용을 바꾸면 그 즉시 전투 수치가 갈린다 (E9).
    // 아바타는 수치가 아니라 겉모습이 갈린다 — 페이퍼돌 재베이크.
    this.offEquipment = onEquipmentChange((c) => {
      if (c.kind === 'gear') this.applyGear(c.gear);
      else this.rebakeLook();
    });

    // 시작 장비(무기·이어받은 착장)를 입은 모습으로 첫 화면부터 선다
    this.rebakeLook();

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      // ⚠ Phaser 는 씬 shutdown 에서 scene.events 리스너를 지우지 않는다.
      //   restart 로 스테이지를 넘기므로 여기서 직접 떼지 않으면 2배로 쌓인다.
      this.events.off('mob-damage', this.onMobDamage);
      this.events.off('mob-death', this.onMobDeath);
      this.events.off('mob-burst', this.onMobBurst);
      this.events.off('mob-summoned', this.onMobSummoned);
      this.events.off('stage-cleared', this.onCleared);
      // 전투 시계는 모듈 전역이다 — 메뉴가 열린 채 씬이 내려가면 영영 멈춘 채로 남는다
      unfreezeCombatClock(this);
      kb?.off('keydown-I');
      kb?.off('keydown-F');
      kb?.off('keydown-ESC');
      this.mobileControlCleanup?.();
      this.mobileControlCleanup = null;
      document.body.classList.remove('stage-play');
      document.body.classList.remove('stage-menu');
      document.body.classList.remove('stage-coop');
      this.offEquipment?.();
      this.offEquipment = null;
      // ⚠ 스테이지 넘김(restart)도 SHUTDOWN 을 지난다 — 파티 연결은 끊지 않는다.
      //   채팅 위젯도 그대로 둔다. 진짜 퇴장은 quitToLobby() 가 정리한다.
      this.offPartyStage?.();
      this.offPartyStage = null;
      // ⚠ closeMenu() 를 부르면 안 된다 — 셧다운 중 physics.resume 이 던지면
      //   이 핸들러의 나머지(도크 해제·오버레이 닫기)가 통째로 증발한다.
      //   메뉴 오브젝트는 씬이 알아서 파괴한다. 플래그만 되돌린다.
      this.menuObjects = [];
      this.menuOpen = false;
      this.closeSoundPanel();
      const ovEl = document.getElementById('ui-overlay');
      if (this.dockBlur) ovEl?.removeEventListener('click', this.dockBlur);
      this.dockBlur = null;
      document.body.classList.remove('stage-dock');
      closeInventory();
      if (isForgeOpen()) closeForge();
      overlay.close();
      hud.unmount();
    });
  }

  private bindMobileControls(): void {
    this.mobileControlCleanup?.();
    document.body.classList.add('stage-play');
    const root = document.getElementById('mobile-controls');
    if (!root) return;

    const cleanups: Array<() => void> = [];
    const resetHeld = (): void => {
      this.mobileLeft = false;
      this.mobileRight = false;
      this.mobileAttack = false;
      for (const el of root.querySelectorAll('.is-pressed')) el.classList.remove('is-pressed');
    };

    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-mobile]')) {
      const action = button.dataset.mobile;
      const down = (ev: PointerEvent): void => {
        ev.preventDefault();
        ev.stopPropagation();
        button.classList.add('is-pressed');
        button.setPointerCapture(ev.pointerId);
        if (action === 'left') this.mobileLeft = true;
        else if (action === 'right') this.mobileRight = true;
        else if (action === 'attack') this.mobileAttack = true;
        else if (action === 'jump') this.mobileJumpQueued = true;
        else if (action === 'dash') this.mobileDashQueued = true;
        else if (action === 'pause') {
          resetHeld();
          this.toggleMenu();
        } else if (action === 'inventory') {
          resetHeld();
          this.showDock('inv');
        } else if (action === 'forge') {
          resetHeld();
          this.showDock('forge');
        }
      };
      const up = (ev: PointerEvent): void => {
        ev.preventDefault();
        ev.stopPropagation();
        button.classList.remove('is-pressed');
        if (action === 'left') this.mobileLeft = false;
        else if (action === 'right') this.mobileRight = false;
        else if (action === 'attack') this.mobileAttack = false;
      };
      button.addEventListener('pointerdown', down);
      button.addEventListener('pointerup', up);
      button.addEventListener('pointercancel', up);
      cleanups.push(() => {
        button.removeEventListener('pointerdown', down);
        button.removeEventListener('pointerup', up);
        button.removeEventListener('pointercancel', up);
      });
    }

    this.mobileControlCleanup = () => {
      resetHeld();
      this.mobileJumpQueued = false;
      this.mobileDashQueued = false;
      for (const cleanup of cleanups) cleanup();
    };
  }

  /** 협동 이벤트 — 장비 수신·상대 이탈 */
  private readonly onPartyStage = (ev: PartyEvent): void => {
    if (ev.type === 'equip') {
      const item = (ev.payload as { item?: ItemView })?.item;
      if (!item) return;
      if (!this.collected.some((v) => v.instance.uid === item.instance.uid)) {
        this.collected.push(item);
      }
      // 대장장이의 장착은 강제다 — "장착까지"가 그의 역할이다 (기획 §7)
      if (this.forceEquip(item)) {
        hud.notify(`대장장이가 「${item.archetype.name}」 을 벼려 입혔다`);
      } else {
        hud.notify(`대장장이가 「${item.archetype.name}」 을 보냈다`);
      }
      this.refreshDock();
    } else if (ev.type === 'smith-view') {
      // 대장장이의 화면·데이터 미러 — F 도크에 실시간으로 비친다
      this.smithView = ev.payload as Record<string, unknown>;
      if (this.dockOpen && this.dock === 'forge' && this.coopPartner !== null) {
        this.renderSmithMirror();
      }
    } else if (ev.type === 'partner-left') {
      // 협동 중 상대가 나가면 1인 모드로 전환된다 (기획 §7)
      this.coopPartner = null;
      document.body.classList.remove('stage-coop');
      this.smithView = null;
      unmountChat();
      partyClient.disconnect();
      hud.notify('대장장이가 떠났다 — 1인 모드로 전환. F 로 직접 벼릴 수 있다');
      if (this.dockOpen && this.dock === 'forge') this.hideDock();
    }
  };

  /**
   * ★ 우측 상시 도크 (260806 개편) — 인게임 4 : 인벤·대장간 2.
   *
   * 예전에는 I/F 가 씬을 **멈추고** 전체 모달을 띄웠다. 이제 도크는 항상 떠 있고
   * I/F 는 내용을 갈아끼울 뿐이다 — 게임은 절대 멈추지 않는다. 열어둔 채 맞을 수
   * 있으므로, 벼리는 타이밍 자체가 실력이 된다.
   */
  /** 1인 모드 전용 — 도크를 접고 게임을 전체 폭으로 되돌린다 */
  private hideDock(): void {
    if (this.coopPartner !== null) return; // 협동은 상시 — 같은 화면 규칙
    document.body.classList.remove('stage-dock');
    this.dockOpen = false;
    // DOM만 비우면 각 화면의 이벤트 리스너 상태가 남아 다음에 연 새 DOM이 먹통이 된다.
    if (this.dock === 'forge' && isForgeOpen()) closeForge();
    else if (this.dock === 'inv') closeInventory();
    overlay.close();
  }

  private showDock(kind: 'inv' | 'forge'): void {
    if (this.mode === 'dead') return;
    // 협동 — F 는 대장장이 화면의 **미러**다. 데이터가 실시간으로 비치고 조작은 못 한다
    if (kind === 'forge' && this.coopPartner !== null) {
      document.body.classList.add('stage-dock');
      this.dockOpen = true;
      this.dock = 'forge';
      closeInventory();
      this.renderSmithMirror();
      return;
    }
    // 같은 키를 다시 누르면 접는다 (1인 모드) — 예전의 열고 닫는 감각
    if (this.dockOpen && this.dock === kind && this.coopPartner === null) {
      this.hideDock();
      return;
    }

    // 열린 화면과 다른 도크로 전환할 때도 이전 화면의 리스너를 먼저 정리한다.
    if (this.dockOpen && this.dock !== kind && this.coopPartner === null) this.hideDock();

    document.body.classList.add('stage-dock');
    this.dockOpen = true;
    this.dock = kind;
    if (kind === 'inv') {
      openInventory({
        viewerNick: this.nick,
        items: this.lootedItems(),
        equipped: this.gearUids(),
        // 닫기: 1인 = 도크 접기 / 협동 = 인벤 유지(빈 도크 금지)
        onClose: () => (this.coopPartner === null ? this.hideDock() : this.showDock('inv')),
      });
      return;
    }

    // undefined 면 Forge 가 목데이터로 떨어진다. 실제로 주운 게 있으면 그것만 보여야
    // "이번 판에서 주운 것으로 만든다"는 규칙이 화면에서 읽힌다(체크리스트 D4).
    const looted = this.lootedItems();

    // collected 는 같은 uid 를 여러 번 담아 개수를 표현한다. 대장간에는 접힌 목록과
    // 개수 표를 따로 준다 — 같은 재료 5개를 실제로 5개 넣을 수 있어야 한다 (결정 6)
    const counts: Record<string, number> = {};
    for (const v of this.collected) {
      counts[v.instance.uid] = (counts[v.instance.uid] ?? 0) + 1;
    }

    openForge({
      nick: this.nick,
      inventory: looted,
      stackCount: counts,
      forgeCount: this.forgeCount,
      onForged: this.onForged,
      onClose: () => {
        // 녹여 없앤 재료·새로 나온 장비를 런 인벤토리에 그대로 반영한다.
        if (looted) this.collected = forgeInventory();
        if (this.coopPartner === null) this.hideDock();
        else this.showDock('inv');
      },
    });
  }

  /** 대장장이 화면 미러 — 같은 데이터를 보고 있다는 감각이 협동의 반이다 */
  private smithView: Record<string, unknown> | null = null;

  private renderSmithMirror(): void {
    const v = this.smithView;
    const phaseKo: Record<string, string> = {
      materials: '재료를 고르는 중',
      confirm: '벼릴지 가늠하는 중',
      forging: '벼리는 중 — 화로가 이름을 읽고 있다',
      result: '결과를 확인하는 중',
    };
    const slots = Array.isArray(v?.slots) ? (v?.slots as string[]) : [];
    const onInv = v?.screen === 'inv';
    const body = `
      <div class="u-col" style="gap:var(--s-4)">
        <p class="u-fs-3 u-ink-2" style="margin:0;line-height:1.7">
          ${
            v === null
              ? '대장장이의 화면을 기다리는 중…'
              : onInv
                ? '대장장이가 인벤토리를 살펴보고 있다.'
                : `대장장이가 <b>${phaseKo[String(v?.phase)] ?? '화로 앞에 서'}</b> 있다.`
          }
        </p>
        ${
          slots.length > 0
            ? `<div><div class="section__label">화로 위</div>
               <div class="u-row u-wrap">${slots
                 .map((n) => `<span class="chip">${escapeHtml(n)}</span>`)
                 .join('')}</div></div>`
            : ''
        }
        ${
          typeof v?.resultName === 'string' && v.resultName
            ? `<div><div class="section__label">방금 벼려낸 것</div>
               <div class="u-fs-5" style="font-weight:700">${escapeHtml(String(v.resultName))}</div></div>`
            : ''
        }
        <p class="u-fs-2 u-ink-3" style="margin:0">
          조작은 대장장이의 몫이다 — 완성되면 자동으로 장착된다. (I — 내 인벤토리)
        </p>
      </div>`;
    overlay.open(
      `<section class="panel"><div class="panel__head">
        <h2 class="panel__title">대장간</h2>
        <span class="panel__sub">${this.coopPartner ?? ''} 이(가) 다루는 중</span>
      </div><div class="panel__body">${body}</div></section>`,
    );
  }

  /** 픽업·원격 장착으로 인벤이 변했을 때 도크를 최신으로. 벼리는 중에는 건드리지 않는다 */
  private refreshDock(): void {
    if (this.dockOpen && this.dock === 'inv' && this.mode === 'play' && !this.menuOpen) {
      // 토글 로직을 타지 않고 강제로 다시 그린다
      this.dockOpen = false;
      this.showDock('inv');
    }
  }

  // ── ESC 설정 메뉴 — 이어하기 / 설정 / 끝내기 ──

  private toggleMenu(): void {
    if (this.menuOpen) {
      this.closeMenu();
      return;
    }
    // 사망·클리어 카드 위에서는 기존처럼 곧장 로비로
    if (this.mode !== 'play') {
      this.quitToLobby();
      return;
    }
    this.menuOpen = true;
    document.body.classList.add('stage-menu');
    this.physics.pause();
    this.time.paused = true; // delayedCall 등 타이머 이벤트만 멈춘다
    freezeCombatClock(this); // 절대 시각(stateUntil·쿨다운)을 실제로 멈추는 건 이쪽
    this.pauseRunTimer();
    this.drawMenu('main');
  }

  private closeMenu(): void {
    this.closeSoundPanel();
    for (const o of this.menuObjects) o.destroy();
    this.menuObjects = [];
    if (this.menuOpen && this.mode === 'play') {
      this.physics.resume();
      this.time.paused = false;
      unfreezeCombatClock(this);
      // 구역 정리 후에는 ESC 메뉴만 닫아도 시간이 재개되면 안 된다.
      if (!this.gateOpen) this.resumeRunTimer();
    }
    this.menuOpen = false;
    document.body.classList.remove('stage-menu');
  }

  private pauseRunTimer(): void {
    if (this.runTimerPausedAt === 0) this.runTimerPausedAt = Date.now();
    hud.stopSession();
  }

  private resumeRunTimer(): void {
    if (this.runTimerPausedAt === 0) return;
    this.runStartedAt += Math.max(0, Date.now() - this.runTimerPausedAt);
    this.runTimerPausedAt = 0;
    hud.startSession(SESSION_CAP_MS, Date.now() - this.runStartedAt);
  }

  private quitToLobby(): void {
    // 메뉴를 먼저 정리하고 나간다 — 셧다운 도중의 physics.resume 호출을 피한다
    this.closeMenu();
    if (this.coopPartner !== null) {
      partyClient.leave();
      unmountChat();
      partyClient.disconnect();
    }
    this.scene.start('Lobby', { nick: this.nick });
  }

  /** ESC → 설정의 사운드 패널. 캔버스 위에 뜨는 유일한 HTML 조각이다 */
  private soundPanel: HTMLDivElement | null = null;

  private openSoundPanel(): void {
    this.closeSoundPanel();
    const el = document.createElement('div');
    el.id = 'stage-sound';
    el.innerHTML = `<div class="stage-sound__box">
      <div class="stage-sound__title">사운드</div>
      ${soundSettingsHtml()}
      <p class="stage-sound__note">조작 — ←→ 이동 · Space 점프 · J 공격 · K 대시<br/>
        보이스 — 협동 채팅의 🎙 버튼 (기본 꺼짐)</p>
    </div>`;
    const on = (ev: Event): void => {
      const t = ev.target;
      if (!(t instanceof HTMLElement)) return;
      if (handleSoundSettingEvent(t) !== null) refreshSoundSettings(el);
    };
    el.addEventListener('click', on);
    el.addEventListener('input', on);
    // 설정 패널 위에서 누른 키가 게임으로 새면 안 된다
    el.addEventListener('keydown', (ev) => ev.stopPropagation());
    document.body.appendChild(el);
    this.soundPanel = el;
  }

  private closeSoundPanel(): void {
    this.soundPanel?.remove();
    this.soundPanel = null;
  }

  private drawMenu(page: 'main' | 'settings'): void {
    for (const o of this.menuObjects) o.destroy();
    this.menuObjects = [];

    const v = this.cameras.main.worldView;
    const cx = v.centerX;
    const cy = v.centerY;

    const scrim = this.add
      .rectangle(v.centerX, v.centerY, v.width + 4, v.height + 4, 0x0b0a08)
      .setAlpha(0.6)
      .setDepth(400);
    const g = this.add.graphics().setDepth(401);
    g.fillStyle(0x0b0a08, 0.96);
    g.fillRoundedRect(cx - 190, cy - 130, 380, 260, 12);
    g.lineStyle(2, 0x5a4e3d, 1);
    g.strokeRoundedRect(cx - 190, cy - 130, 380, 260, 12);
    this.menuObjects.push(scrim, g);

    const title = this.add
      .text(cx, cy - 96, page === 'main' ? '일시 정지' : '설정', {
        fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
        fontSize: '22px',
        color: '#f0c86a',
      })
      .setOrigin(0.5)
      .setDepth(402);
    this.menuObjects.push(title);

    const item = (y: number, label: string, onUp: () => void): void => {
      const t = this.add
        .text(cx, y, label, {
          fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
          fontSize: '17px',
          color: '#e8e3da',
          backgroundColor: '#1b1512',
          padding: { x: 26, y: 9 },
        })
        .setOrigin(0.5)
        .setDepth(402)
        .setInteractive({ useHandCursor: true });
      t.on('pointerover', () => t.setColor('#ffd9a0'));
      t.on('pointerout', () => t.setColor('#e8e3da'));
      t.on('pointerup', onUp);
      this.menuObjects.push(t);
    };

    if (page === 'main') {
      item(cy - 40, '이어하기  (ESC)', () => this.closeMenu());
      item(cy + 12, '설    정', () => this.drawMenu('settings'));
      item(
        cy + 64,
        this.coopPartner !== null ? '끝내기 — 협동 종료 후 로비로' : '끝내기 — 로비로',
        () => this.quitToLobby(),
      );
    } else {
      // 사운드는 슬라이더·스위치라 Phaser 텍스트로는 못 만든다 — HTML 조각을 띄운다.
      // 로비 설정과 **같은 마크업**(ui/settings.ts)이라 두 화면이 어긋나지 않는다.
      this.openSoundPanel();
      item(cy + 118, '← 뒤로', () => {
        this.closeSoundPanel();
        this.drawMenu('main');
      });
    }

    this.fadeInGroup(
      this.menuObjects as unknown as Array<{ alpha: number; setAlpha(a: number): unknown }>,
    );
  }

  /** 벼려낸 물건은 그 자리에서 쓸 수 있어야 한다. 로비까지 들고 가면 루프가 또 끊긴다 */
  private readonly onForged = (res: ForgeResponse): void => {
    this.forgeCount += 1;
    if (res.outcome !== 'success' || !res.archetype || !res.instance) return;

    const made: ItemView = { instance: res.instance, archetype: res.archetype };
    if (!this.collected.some((v) => v.instance.uid === made.instance.uid)) {
      this.collected.push(made);
    }
    if (this.tryEquip(made)) {
      hud.notify(`${res.archetype.name} 장착 — ATK ${Math.round(this.stats.atk)}`);
    } else {
      hud.notify(`${res.archetype.name} 획득`);
    }
  };

  /** 클리어 순간에만 뜨는 대장간 유도 버튼. 상시로 두면 화면이 또 복잡해진다 */
  private showForgePrompt(y: number): void {
    this.forgePrompt?.destroy();
    const t = this.add
      .text(this.viewPoint(0.5, 0).x, y, '⚒  대장간에서 벼린다  (F)', {
        fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
        fontSize: '17px',
        color: '#f0c86a',
        backgroundColor: '#1b1512',
        padding: { x: 18, y: 10 },
      })
      .setOrigin(0.5)
      .setDepth(302);

    t.setInteractive({ useHandCursor: true });
    t.on('pointerover', () => t.setColor('#ffd9a0'));
    t.on('pointerout', () => t.setColor('#f0c86a'));
    t.on('pointerup', () => this.showDock('forge'));
    this.forgePrompt = t;
  }

  /** 같은 uid 를 두 번 주우면 인벤 그리드가 같은 키를 두 칸에 그린다. 화면용으로만 접는다 */
  private lootedItems(): ItemView[] | undefined {
    if (this.collected.length === 0) return undefined;
    const seen = new Set<string>();
    return this.collected.filter((v) => {
      if (seen.has(v.instance.uid)) return false;
      seen.add(v.instance.uid);
      return true;
    });
  }

  // ── 스탯 / 장비 ──────────────────────────────

  private recomputeStats(): void {
    let s: Stats = { ...PLAYER_BASE };
    const w = this.gear.weapon;
    // 기본검이 실제 아이템이 된 뒤로 "맨손 보정"은 지웠다.
    // 보정을 남겨 두면 맨손과 기본검의 성능이 정확히 같아져서, 검을 벗어도
    // 아무 일이 없고 첫 무기를 주웠을 때의 감흥도 사라진다.
    // 맨몸이어도 기본 ATK 10 이라 GDD §8.3 "맨몸 생존 가능"은 그대로 성립한다.
    if (w) s = addStats(s, w.instance.stats);
    for (const slot of ARMOR_SLOTS) {
      const g = this.gear[slot];
      if (g) s = addStats(s, g.instance.stats);
    }

    const prevMax = this.hpMax;
    this.stats = s;
    this.hpMax = Math.max(1, Math.round(s.hp));
    if (this.hpMax > prevMax) this.hp += this.hpMax - prevMax;
    this.hp = Phaser.Math.Clamp(this.hp, 0, this.hpMax);
    hud.setHp(this.hp, this.hpMax);

    // 장비의 옵션이 곧 전투의 규칙이 된다 (Options.ts)
    const all = collectOptions(this.gear as unknown as Parameters<typeof collectOptions>[0]);
    this.opts.setOptions(all);

    // ── 부위 특성 (260807) — 옵션 목록이 조작 자체를 바꾼다 ──
    // 각반(신발): buff_speed 를 가지면 공중 점프, knockback 을 가지면 체공
    const legs = this.gear.legs?.archetype.options ?? [];
    this.airJumpsMax = legs.some((o) => o.effect === 'buff_speed') ? 1 : 0;
    this.hoverBoots = legs.some((o) => o.effect === 'knockback' || o.effect === 'shield');
    // 무기의 buff_speed = 대시가 순간이동이 된다 (거리 2배·잔상)
    this.teleportDash = (this.gear.weapon?.archetype.options ?? []).some(
      (o) => o.effect === 'buff_speed',
    );
    // 갑옷의 damage/aoe_burst = 맞으면 되받아친다 (반사)
    const chest = this.gear.chest?.archetype.options ?? [];
    const reflectOpt = chest.find((o) => o.effect === 'damage' || o.effect === 'aoe_burst');
    this.reflectPct = reflectOpt ? Math.min(60, reflectOpt.magnitude) / 100 : 0;
  }

  /** 각반 특성 */
  private hoverBoots = false;
  /** 무기 특성 — 대시가 순간이동 */
  private teleportDash = false;
  /** 갑옷 특성 — 받은 피해의 이 비율만큼 되받아친다 */
  private reflectPct = 0;

  // ── 장비 옵션 런타임 ───────────────────────────

  private readonly opts = new OptionRuntime();
  /** 곱연산 버프. 만료 시각과 함께 든다 */
  private atkMul = 1;
  private speedMul = 1;
  private buffUntil = 0;
  /** 피해 흡수막 — 남은 양 */
  private shieldHp = 0;
  /** 지속 피해 — 대상별로 남은 tick */
  private readonly dots: Array<{ mob: Mob; dps: number; until: number; nextAt: number }> = [];

  private triggerCtx(trigger: OptionTrigger, baseDamage: number, isCrit: boolean): TriggerContext {
    return {
      trigger,
      baseDamage,
      isCrit,
      hpRatio: this.hp / Math.max(1, this.hpMax),
      enemyCount: this.spawner.group.getChildren().length,
      comboCount: this.attack.comboIndex,
      maxHp: this.hpMax,
    };
  }

  /** 옵션이 요청한 일을 실제로 일으킨다. 여기가 "효과가 있다"의 정의다 */
  private applyOutcome(o: ReturnType<OptionRuntime['fire']>, at: { x: number; y: number }): void {
    const now = combatNow(this);

    if (o.bonusDamage >= 1) {
      const target = this.nearestMob(at.x, at.y, 70);
      if (target) target.takeDamage(Math.round(o.bonusDamage), 0);
      this.fx.hitSpark(at.x, at.y, this.facing);
    }

    if (o.splash) {
      const r = o.splash.radius;
      let hit = 0;
      for (const obj of this.spawner.group.getChildren()) {
        const m = obj as Mob;
        if (!m.active || m.hp <= 0) continue;
        if (Phaser.Math.Distance.Between(m.x, m.y, at.x, at.y) > r) continue;
        // 연쇄는 3마리까지 — 화면을 통째로 지우면 전투가 사라진다
        if (o.splash.chain && hit >= 3) break;
        m.takeDamage(Math.max(1, Math.round(o.splash.damage)), 0);
        hit++;
      }
      if (hit > 0) {
        this.fx.deathBurst(at.x, at.y, o.splash.chain ? 'summon' : 'bomber');
        this.fx.screenShake(4, 120);
      }
    }

    if (o.dot) {
      const target = this.nearestMob(at.x, at.y, 70);
      if (target) {
        this.dots.push({
          mob: target,
          dps: o.dot.dps,
          until: now + o.dot.durationMs,
          nextAt: now + 500,
        });
      }
    }

    if (o.heal > 0) {
      this.hp = Math.min(this.hpMax, this.hp + Math.round(o.heal));
      hud.setHp(this.hp, this.hpMax);
    }
    if (o.shield > 0) this.shieldHp = Math.max(this.shieldHp, Math.round(o.shield));

    if (o.atkMul !== 1 || o.speedMul !== 1) {
      this.atkMul = o.atkMul;
      this.speedMul = o.speedMul;
      this.buffUntil = now + o.buffMs;
    }

    if (o.slow > 0) {
      for (const obj of this.spawner.group.getChildren()) {
        const m = obj as Mob;
        if (!m.active) continue;
        if (Phaser.Math.Distance.Between(m.x, m.y, at.x, at.y) <= 90) m.applySlow(o.slow, o.slowMs);
      }
    }

    // 옵션이 일했다는 사실은 화면에 남아야 한다 — 안 그러면 있으나 없으나다
    for (const f of o.flavors.slice(0, 1)) hud.notify(`✦ ${f}`);
  }

  private nearestMob(x: number, y: number, maxDist: number): Mob | null {
    let best: Mob | null = null;
    let bestD = maxDist;
    for (const obj of this.spawner.group.getChildren()) {
      const m = obj as Mob;
      if (!m.active || m.hp <= 0) continue;
      const d = Phaser.Math.Distance.Between(m.x, m.y, x, y);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }

  /** 지속 피해·버프 만료. update 가 매 프레임 부른다 */
  private tickOptions(time: number): void {
    if (this.buffUntil > 0 && time >= this.buffUntil) {
      this.buffUntil = 0;
      this.atkMul = 1;
      this.speedMul = 1;
    }
    for (let i = this.dots.length - 1; i >= 0; i--) {
      const d = this.dots[i];
      if (!d) continue;
      if (time >= d.until || !d.mob.active || d.mob.hp <= 0) {
        this.dots.splice(i, 1);
        continue;
      }
      if (time >= d.nextAt) {
        d.nextAt = time + 500;
        d.mob.takeDamage(Math.max(1, Math.round(d.dps / 2)), 0);
        this.fx.hitSpark(d.mob.x, d.mob.y, 1);
      }
    }
  }

  /**
   * GDD 시작 상태 — "아바타, 기본검 착용".
   *
   * 지금까지 기본검은 STARTER_WEAPON_ATK 라는 **숫자로만** 존재했다. 그래서
   *   · 인벤을 열면 텅 비어 있어 이 화면이 뭘 하는 곳인지 안 읽히고
   *   · 대장간에 넣을 베이스가 없어 첫 조합을 시도조차 못 한다.
   * 실제 물건으로 쥐여 준다. 능력치는 그대로다(맨손 보정과 같은 값이라 밸런스 변화 없음).
   */
  private grantStarterGear(): void {
    if (this.gear.weapon !== null || this.collected.length > 0) return;
    const arc = MOCK_ARCHETYPES.find((a) => a.id === STARTER_WEAPON_ID);
    if (!arc) return;

    const item: ItemView = {
      archetype: arc,
      instance: {
        uid: 'starter-blade',
        archetypeId: arc.id,
        tier: arc.baseTier,
        stats: { ...ZERO_STATS, atk: STARTER_WEAPON_ATK },
        rolledSeed: 'starter',
      },
    };
    this.collected.push(item);
    this.gear.weapon = item;
    this.weaponClass = arc.weaponClass ?? 'sword';
  }

  // ── 착용 동기화 (체크리스트 E9) ────────────────
  // 저장소는 uid 만 들고, 씬은 ItemView 를 들고 있다. 그 사이를 여기서 잇는다.

  /** 씬의 착용 상태를 저장소가 쓰는 uid 맵으로 */
  private gearUids(): EquippedSlots {
    return {
      weapon: this.gear.weapon?.instance.uid ?? null,
      helm: this.gear.helm?.instance.uid ?? null,
      chest: this.gear.chest?.instance.uid ?? null,
      legs: this.gear.legs?.instance.uid ?? null,
    };
  }

  /** 자동 장착 결과를 저장소에 밀어넣는다. 안 하면 인벤이 "아무것도 안 낀 상태"로 보인다 */
  private storeGear(): void {
    this.applyingGear = true;
    setGear(this.gearUids());
    this.applyingGear = false;
  }

  /** uid 로 이번 판에 실제로 존재하는 물건을 찾는다 */
  private itemPool(): Map<string, ItemView> {
    const pool = new Map<string, ItemView>();
    for (const v of this.collected) pool.set(v.instance.uid, v);
    for (const s of GEAR_KEYS) {
      const g = this.gear[s];
      if (g) pool.set(g.instance.uid, g);
    }
    return pool;
  }

  /**
   * ★ 인벤토리에서 바꾼 착용을 전투에 반영한다.
   *
   * 이게 없으면 인벤에서 무기를 갈아껴도 ATK·리치·콤보가 그대로다. 화면에는 "착용됨"이
   * 뜨는데 실제로는 아무 일도 일어나지 않아, 플레이어가 가장 먼저 배신감을 느끼는 지점이다.
   *
   * 슬롯에 맞지 않는 uid(투구 칸에 무기 등)와 이번 판에 없는 uid 는 조용히 버린다.
   * 저장소는 지난 판의 값을 들고 있을 수 있고, 그걸 믿고 스탯을 더하면 밸런스가 뚫린다.
   */
  private applyGear(uids: EquippedSlots): void {
    if (this.applyingGear) return;

    const pool = this.itemPool();
    const next: Gear = { weapon: null, helm: null, chest: null, legs: null };
    for (const slot of GEAR_KEYS) {
      const uid = uids[slot];
      if (uid === null) continue;
      const item = pool.get(uid);
      if (!item) continue;
      const fits =
        slot === 'weapon'
          ? item.archetype.kind === 'weapon'
          : item.archetype.kind === 'armor' && item.archetype.armorSlot === slot;
      if (fits) next[slot] = item;
    }

    if (GEAR_KEYS.every((s) => next[s]?.instance.uid === this.gear[s]?.instance.uid)) return;

    this.gear = next;
    const wc = next.weapon?.archetype.weaponClass ?? 'sword';
    if (wc !== this.weaponClass) {
      this.weaponClass = wc;
      this.attack.setWeapon(wc);
    }
    this.recomputeStats();
    this.rebakeLook();

    // 바뀐 게 숫자로 보여야 착용이 실제로 먹혔다는 걸 안다
    const name = next.weapon ? next.weapon.archetype.name : '맨손';
    hud.notify(`${name} — ATK ${Math.round(this.stats.atk)} · DEF ${Math.round(this.stats.def)}`);
  }

  // ── 페이퍼돌 (착장 시각화) ─────────────────────

  /** E2E 가 재베이크 발생을 검증하는 카운터 */
  lookBakes = 0;

  private currentLook(): PlayerLook {
    const av = getAvatar();
    const w = this.gear.weapon;
    return {
      weapon: w ? (w.archetype.weaponClass ?? 'sword') : null,
      helm: this.gear.helm?.instance.tier ?? null,
      chest: this.gear.chest?.instance.tier ?? null,
      legs: this.gear.legs?.instance.tier ?? null,
      avatar: { hair: av.hair, top: av.top, bottom: av.bottom, back: av.back },
      // 아이템의 Visual 이 무기 생김새를 만든다 — 같은 검도 아이템마다 다르다
      weaponVisual: w
        ? {
            bladeId: w.archetype.visual.bladeId,
            hiltId: w.archetype.visual.hiltId,
            paletteId: w.archetype.visual.paletteId,
          }
        : null,
    };
  }

  /** 입은 것이 곧 보이는 것 — 착장이 바뀔 때마다 플레이어 텍스처를 다시 굽는다 */
  private rebakeLook(): void {
    bakePlayerLook(this, this.currentLook());
    this.lookBakes += 1;
    // 같은 키의 텍스처가 교체됐다 — 스프라이트가 새 그림을 집도록 프레임을 갱신한다
    if (this.player) {
      const key = this.player.texture.key;
      this.player.setTexture('px-player');
      this.player.setTexture(key);
    }
  }

  /**
   * 자동 장착은 **그 칸이 비어 있을 때만** (260806 결정).
   * 차 있으면 줍기만 한다 — 내가 고른 장비가 주웠다고 바뀌면 배신감이 든다.
   * 바꿔 끼우기는 인벤토리(I)에서 명시적으로 한다.
   */
  private tryEquip(item: ItemView): boolean {
    const kind = item.archetype.kind;

    if (kind === 'weapon') {
      if (this.gear.weapon) return false;
      return this.forceEquip(item);
    }
    if (kind === 'armor') {
      const slot = item.archetype.armorSlot;
      if (!slot || this.gear[slot]) return false;
      return this.forceEquip(item);
    }
    return false;
  }

  /** 슬롯 상태와 무관하게 끼운다 — 협동의 대장장이 원격 장착("장착까지"가 그의 역할) 전용 */
  private forceEquip(item: ItemView): boolean {
    const kind = item.archetype.kind;
    if (kind === 'weapon') {
      this.gear.weapon = item;
      this.weaponClass = item.archetype.weaponClass ?? 'sword';
      this.attack.setWeapon(this.weaponClass);
    } else if (kind === 'armor') {
      const slot = item.archetype.armorSlot;
      if (!slot) return false;
      this.gear[slot] = item;
    } else {
      return false;
    }
    this.recomputeStats();
    this.storeGear();
    this.rebakeLook();
    return true;
  }

  // ── 드랍 ────────────────────────────────────

  private pickTier(weights: readonly number[]): Tier {
    const roll = Math.random();
    let acc = 0;
    for (let i = 0; i < TIERS.length; i++) {
      acc += weights[i] ?? 0;
      if (roll <= acc) return TIERS[i] as Tier;
    }
    return 'common';
  }

  private pickItem(tier: Tier, materialOnly: boolean): ItemView | null {
    const pool = MOCK_ITEMS.filter(
      (v) =>
        v.instance.tier === tier &&
        (materialOnly
          ? v.archetype.kind === 'material'
          : v.archetype.kind === 'weapon' || v.archetype.kind === 'armor'),
    );
    if (pool.length === 0) return null;
    return pool[Math.floor(Math.random() * pool.length)] ?? null;
  }

  private rollDrops(e: MobDeathEvent): void {
    const scale = stageScale(this.visit);
    const table = e.tier === 'boss' ? 'boss' : e.tier === 'elite' ? 'elite' : 'normalMob';

    // 재료 — 대장간으로 가는 연료. 자주 떨어져야 §4.3 의 2:00 진입이 성립한다
    if (Math.random() < MATERIAL_RATE * scale.matDrop || e.tier !== 'normal') {
      const mat = this.pickItem(Math.random() < 0.22 ? 'rare' : 'common', true);
      if (mat) this.spawnDrop(e.x, e.y, mat);
    }

    // 주문서 — 극악 확률 (260807). 보스는 확정에 가깝게 준다
    const scrollChance = e.tier === 'boss' ? 0.5 : e.tier === 'elite' ? 0.02 : SCROLL_DROP_RATE;
    if (Math.random() < scrollChance) this.dropScroll(e.x, e.y);

    const count = table === 'boss' ? BOSS_DROP_COUNT : 1;
    for (let i = 0; i < count; i++) {
      if (Math.random() > DROP_RATE[table]) continue;
      let tier = this.pickTier(DROP_TIER_TABLE[table]);
      if (Math.random() < scale.tierUp) {
        const up = TIERS.indexOf(tier) + 1;
        tier = (TIERS[Math.min(up, TIERS.length - 1)] ?? tier) as Tier;
      }
      const gear = this.pickItem(tier, false);
      if (gear) this.spawnDrop(e.x + (i - 0.5) * 26, e.y, gear);
    }
  }

  /** 이번 판에서 주운 주문서 — 대장간이 그대로 쓴다 */
  private scrollsFound: Record<string, number> = { mutate1: 0, mutate2: 0, protect: 0 };

  private dropScroll(x: number, y: number): void {
    const roll = Math.random();
    const id = roll < 0.55 ? 'protect' : roll < 0.9 ? 'mutate1' : 'mutate2';
    const nameKo =
      id === 'protect' ? '보호 주문서' : id === 'mutate1' ? '변이 주문서 I' : '변이 주문서 II';
    this.scrollsFound[id] = (this.scrollsFound[id] ?? 0) + 1;
    // 눈에 띄어야 한다 — 이건 오늘의 사건이다
    this.fx.dropPop(x, y, '#e0c060');
    this.fx.screenShake(5, 200);
    hud.notify(`✦ ${nameKo} 를 주웠다!`);
  }

  private spawnDrop(x: number, y: number, item: ItemView): void {
    const orb = this.physics.add.image(x, y - 6, 'drop-orb').setDepth(4);
    this.drops.add(orb);
    orb.setTint(Phaser.Display.Color.HexStringToColor(TIER_COLOR[item.instance.tier]).color);
    orb.setData('item', item);
    const body = orb.body as Phaser.Physics.Arcade.Body;
    body.setVelocity((Math.random() - 0.5) * 120, -190);
    body.setBounce(0.32);
    this.fx.dropPop(x, y, TIER_COLOR[item.instance.tier]);
    audio.sfx('drop');
  }

  private updateDrops(): void {
    for (const child of this.drops.getChildren().slice()) {
      const orb = child as Phaser.Physics.Arcade.Image;
      if (!orb.active) continue;
      const d = Phaser.Math.Distance.Between(orb.x, orb.y, this.player.x, this.player.y);

      // 자석 — 흘린 드랍을 줍겠다고 되돌아가는 동작은 재미가 아니다
      if (d < MAGNET_RADIUS && d > PICKUP_RADIUS) {
        const body = orb.body as Phaser.Physics.Arcade.Body;
        const a = Math.atan2(this.player.y - orb.y, this.player.x - orb.x);
        body.setVelocity(Math.cos(a) * 320, Math.sin(a) * 320 - 40);
      }
      if (d <= PICKUP_RADIUS) {
        const item = orb.getData('item') as ItemView | undefined;
        orb.destroy();
        if (item) this.pickup(item);
      }
    }
  }

  private pickup(item: ItemView): void {
    this.collected.push(item);
    audio.sfx('pickup');
    // 협동 — 주운 것은 대장장이의 화로로도 흘러간다 (기획 §7)
    if (this.coopPartner !== null) partyClient.sendDrop(item);
    this.refreshDock();
    this.fx.dropPop(this.player.x, this.player.y - 18, TIER_COLOR[item.instance.tier]);

    if (item.archetype.kind === 'material') {
      this.materials++;
      hud.notifyDrop(item, { count: 1 });
      return;
    }

    const equipped = this.tryEquip(item);
    hud.notifyDrop(item);
    if (equipped) {
      hud.notify(`${item.archetype.name} 장착 — ATK ${Math.round(this.stats.atk)}`);
      this.fx.screenShake(5, 160);
    }
  }

  // ── 피격 ────────────────────────────────────

  private hurtPlayer(amount: number, sourceX: number): void {
    if (this.mode !== 'play') return;
    const time = combatNow(this);
    if (time < this.invulnUntil) return;

    let dmg = Math.max(1, Math.round(amount * (100 / (100 + this.stats.def))));

    // 흡수막이 먼저 깎인다 — shield 옵션이 실제로 한 대를 막아 준다
    if (this.shieldHp > 0) {
      const absorbed = Math.min(this.shieldHp, dmg);
      this.shieldHp -= absorbed;
      dmg -= absorbed;
      this.fx.hitSpark(this.player.x, this.player.y, this.facing);
      if (dmg <= 0) {
        this.invulnUntil = time + HIT_IFRAME_MS;
        hud.notify('✦ 막았다');
        return;
      }
    }

    this.hp = Math.max(0, this.hp - dmg);
    this.invulnUntil = time + HIT_IFRAME_MS;

    hud.hurt(this.hp);
    audio.sfx('hurt');
    this.fx.hitStop(45);
    this.fx.screenShake(7, 190);
    const away = sourceX <= this.player.x ? 1 : -1;
    this.player.body.setVelocity(away * 230, -210);

    // 갑옷 반사 — 때린 놈이 대가를 치른다
    if (this.reflectPct > 0) {
      const back = this.nearestMob(this.player.x, this.player.y, 120);
      if (back) {
        back.takeDamage(Math.max(1, Math.round(dmg * this.reflectPct)), 0);
        this.fx.hitSpark(back.x, back.y, this.facing);
        hud.notify('✦ 갑옷이 되받아쳤다');
      }
    }

    // 피격 트리거 — on_damaged / on_hp_below
    const at = { x: this.player.x, y: this.player.y };
    this.applyOutcome(this.opts.fire(time, this.triggerCtx('on_damaged', dmg, false)), at);
    this.applyOutcome(this.opts.fire(time, this.triggerCtx('on_hp_below', dmg, false)), at);

    if (this.hp <= 0) this.finish('dead');
  }

  // ── 결과 ────────────────────────────────────

  private finish(kind: 'dead' | 'complete'): void {
    if (this.mode !== 'play') return;
    this.mode = kind;
    this.player.setVelocity(0, 0);
    this.player.setTint(kind === 'dead' ? 0x6b6259 : 0xffd9a0);
    this.physics.pause();
    hud.stopSession();

    const secs = Math.round((Date.now() - this.runStartedAt) / 1000);
    const elapsed = `${Math.floor(secs / 60)}분 ${String(secs % 60).padStart(2, '0')}초`;

    if (kind === 'dead') {
      this.forgePrompt?.destroy();
      this.forgePrompt = null;
      audio.sfx('death');
      this.showCard('dead', '쓰러졌다', [
        `${this.stage.name} · 처치 ${this.spawner.killCount} · 재료 ${this.materials}`,
        `경과 ${elapsed}`,
        '',
        'R — 이 구역 다시     ESC — 로비로',
      ]);
    } else {
      // ★ 클리어를 서버에 기록한다 — 이게 없어서 "이지를 깼는데 노말이 안 열리는"
      //   버그가 있었다. episodes_cleared 가 0 에 머물러 해금 조건이 영원히 미달이었다.
      //   실패해도 큐에 남아 다음 로비 진입 때 재전송된다. 화면은 막지 않는다.
      reportRunComplete({
        episodeId: this.episodeId,
        difficulty: this.difficulty,
        elapsedMs: Date.now() - this.runStartedAt,
      });

      audio.sfx('clear');
      this.showCard('complete', '에피소드 클리어', [
        `구역 ${this.stageClearCount}개 정리 · 재료 ${this.materials}개 확보`,
        `경과 ${elapsed}`,
        this.difficulty === 'easy' ? '노말 난이도가 열렸습니다' : '',
        'ESC — 로비로',
      ]);
      this.showForgePrompt(this.viewPoint(0.5, 0.5).y + 78);
    }
  }

  /**
   * 결과 카드. Container 를 쓰지 않는다 — Container.setScrollFactor 는 자식에게
   * 전파되지 않아서(includeChildren 기본 false) 글자만 카메라를 따라 흐른다.
   * 요소마다 직접 scrollFactor 0 을 건다.
   */
  private showCard(kind: 'dead' | 'complete', title: string, lines: string[]): void {
    // 카메라가 보고 있는 영역의 한가운데. 화면 좌표 + scrollFactor(0) 을 쓰면
    // 줌 배율만큼 카드가 커지고 위치도 어긋난다.
    // 이 카드는 사망·클리어 순간에만 뜨고 그때 카메라는 멈춰 있으므로 월드 좌표로 충분하다.
    const c = this.viewPoint(0.5, 0.5);
    const cx = c.x;
    const cy = c.y;

    // 스크림 — 게임 화면을 가라앉혀야 카드가 "순간"으로 읽힌다. 사망은 더 깊게.
    const v = this.cameras.main.worldView;
    const scrim = this.add
      .rectangle(v.centerX, v.centerY, v.width + 4, v.height + 4, 0x0b0a08)
      .setAlpha(kind === 'dead' ? 0.62 : 0.38)
      .setDepth(299);

    const g = this.add.graphics().setDepth(300);
    g.fillStyle(0x0b0a08, 0.95);
    g.fillRoundedRect(cx - 250, cy - 110, 500, 220, 12);
    // 사망 카드에서 놋쇠 축하 톤을 뺀다 — 같은 형식이라도 온도는 달라야 한다
    g.lineStyle(2, kind === 'dead' ? 0x453c31 : 0x5a4e3d, 1);
    g.strokeRoundedRect(cx - 250, cy - 110, 500, 220, 12);

    const titleText = this.add
      .text(cx, cy - 62, title, {
        fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
        fontSize: '32px',
        color: kind === 'dead' ? '#b3a896' : '#f0c86a',
      })
      .setOrigin(0.5)
      .setDepth(301);

    const bodyText = this.add
      .text(cx, cy + 14, lines.join('\n'), {
        fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
        fontSize: '15px',
        color: '#b3a896',
        align: 'center',
        lineSpacing: 7,
      })
      .setOrigin(0.5)
      .setDepth(301);

    // 등장 페이드 — '탁' 나타나는 카드는 싸다. 각자의 목표 알파로 짧게 차오른다
    this.fadeInGroup([scrim, g, titleText, bodyText]);
  }

  /** 현재 알파를 목표로 삼아 0에서 짧게 차오르는 공통 등장 연출 */
  private fadeInGroup(objs: Array<{ alpha: number; setAlpha(a: number): unknown }>): void {
    const targets = objs.map((o) => ({ o, a: o.alpha }));
    for (const t of targets) t.o.setAlpha(0);
    this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 200,
      ease: 'Cubic.Out',
      onUpdate: (tw) => {
        const v = tw.getValue() ?? 1;
        for (const t of targets) t.o.setAlpha(t.a * v);
      },
    });
  }

  private banner(text: string): void {
    const t = this.add
      .text(this.viewPoint(0.5, 0.28).x, this.viewPoint(0.5, 0.28).y, text, {
        fontFamily: 'system-ui, "Malgun Gothic", sans-serif',
        fontSize: '30px',
        color: '#f0c86a',
      })
      .setOrigin(0.5)
      .setDepth(280)
      .setAlpha(0);
    this.tweens.add({
      targets: t,
      alpha: 1,
      duration: 240,
      hold: 1100,
      yoyo: true,
      onComplete: () => t.destroy(),
    });
  }

  private snapshot(): StageEnter {
    return {
      nick: this.nick,
      episodeId: this.episodeId,
      difficulty: this.difficulty,
      stageIndex: this.stageIndex,
      stageClearCount: this.stageClearCount,
      runStartedAt: this.runStartedAt,
      materials: this.materials,
      hp: this.hp,
      gear: this.gear,
      collected: this.collected,
      visits: this.visits,
      weaponClass: this.weaponClass,
      forgeCount: this.forgeCount,
    };
  }

  private goNext(): void {
    if (this.gateUsed) return;
    this.gateUsed = true;
    const next = this.stageIndex + 1;
    if (next >= STAGES.length) {
      this.finish('complete');
      return;
    }
    // 대장간을 둘러본 시간은 런 시간에서 빼고, 다음 구역부터 다시 흐르게 한다.
    this.resumeRunTimer();
    this.scene.restart({ ...this.snapshot(), stageIndex: next });
  }

  private retry(): void {
    this.scene.restart({ ...this.snapshot(), hp: undefined });
  }

  // ── 프레임 ───────────────────────────────────

  update(_time: number, delta: number): void {
    // ⚠ scene.time.now(= update 의 time 인자)는 ESC 메뉴 동안에도 계속 흐른다.
    // 멈춘 만큼을 빼 주는 combatNow 를 써야 재개 순간 예고·돌진·쿨다운이
    // 한꺼번에 만료되지 않는다. 전투의 모든 절대 시각이 이 시계 하나를 공유한다.
    const time = combatNow(this);
    if (this.menuOpen) return;

    this.fx.update(time, delta);
    this.pinCornerHint();
    this.pinVignette();
    // 지하 대장간의 공기 — 잔불이 늘 떠다닌다
    const vw = this.cameras.main.worldView;
    this.fx.ambientEmbers(vw.left, vw.right, this.groundTop);

    // 도크의 입력창(검색 등)에 타이핑 중이면 게임 키를 통째로 끈다 —
    // 안 그러면 검색어 'ash' 를 치는 동안 캐릭터가 A 로 걷고 스페이스로 뛴다
    const ae = document.activeElement;
    const typing =
      ae instanceof HTMLInputElement ||
      ae instanceof HTMLSelectElement ||
      ae instanceof HTMLTextAreaElement ||
      (ae instanceof HTMLElement && ae.isContentEditable);
    const kb = this.input.keyboard;
    if (kb && kb.enabled === typing) {
      kb.enabled = !typing;
      if (typing) kb.resetKeys(); // 눌린 채 얼어붙은 키가 남지 않게
    }

    if (this.mode !== 'play') {
      if (this.mode === 'dead' && Phaser.Input.Keyboard.JustDown(this.keys.R)) this.retry();
      return;
    }

    this.tickOptions(time);
    this.handleMove(time);
    this.handleCombat();

    this.attack.update(time);
    this.spawner.update(time, this.player);
    this.fitMobs();
    this.updateDrops();
    this.updateGate(time);
    this.paintPlayer(time);
  }

  private wasGrounded = true;
  /** 공격 포즈를 유지할 시각. handleCombat 이 세운다 */
  private swingUntil = 0;
  /** 이번 판에서 남은 공중 점프 — 신발 옵션(buff_speed 계열)이 늘린다 */
  private airJumps = 0;
  private airJumpsMax = 0;
  /** 부유(체공) 종료 시각 */
  private hoverUntil = 0;

  private handleMove(time: number): void {
    const body = this.player.body;
    const onGround = body.blocked.down || body.touching.down;

    // 착지 순간 — 발밑 먼지 한 줌. 전투 밖에서도 화면이 살아 있다
    if (onGround && !this.wasGrounded) {
      this.fx.landPuff(this.player.x, this.player.y + 20);
    }
    this.wasGrounded = onGround;

    // 대시 중에는 입력을 받지 않는다. 무적 8프레임의 대가로 궤도를 고정한다
    if (this.dashing) {
      if (time >= this.dashUntil) {
        this.dashing = false;
        body.setAllowGravity(true);
        body.setVelocityX(this.facing * MOVE_SPEED_PX * 0.4);
      } else {
        body.setVelocityX(this.facing * DASH_SPEED);
        body.setVelocityY(0);
        if (time >= this.ghostAt) {
          this.ghostAt = time + 45;
          this.ghost();
        }
        return;
      }
    }

    const left = this.cursors.left.isDown || this.keys.A.isDown || this.mobileLeft;
    const right = this.cursors.right.isDown || this.keys.D.isDown || this.mobileRight;
    const speed =
      MOVE_SPEED_PX *
      (1 + this.stats.move / 100) *
      this.speedMul * // buff_speed 옵션이 실제 발걸음에 곱해진다
      (this.attack.isAttacking ? ATTACK_MOVE_SCALE : 1);

    if (left && !right) {
      body.setVelocityX(-speed);
      this.facing = -1;
    } else if (right && !left) {
      body.setVelocityX(speed);
      this.facing = 1;
    } else {
      body.setVelocityX(body.velocity.x * 0.55);
    }
    this.player.setFlipX(this.facing < 0);

    const jump =
      Phaser.Input.Keyboard.JustDown(this.cursors.up) ||
      Phaser.Input.Keyboard.JustDown(this.keys.W) ||
      Phaser.Input.Keyboard.JustDown(this.keys.SPACE) ||
      this.mobileJumpQueued;
    this.mobileJumpQueued = false;

    if (onGround) this.airJumps = this.airJumpsMax;
    if (jump) {
      if (onGround) {
        body.setVelocityY(-JUMP_VELOCITY);
      } else if (this.airJumps > 0) {
        // 신발(각반) 효과 — 공중 점프. 두 번째 점프는 조금 약하되 확실히 뜬다
        this.airJumps -= 1;
        body.setVelocityY(-JUMP_VELOCITY * 0.86);
        this.fx.landPuff(this.player.x, this.player.y + 16);
        hud.notify('✦ 공중 도약');
      } else if (this.hoverBoots) {
        // 더 누를 점프가 없으면 잠깐 체공한다 — 화살 피하기의 새 답
        this.hoverUntil = time + 700;
      }
    }
    // 체공 중 — 중력을 거의 지운다
    if (this.hoverBoots && time < this.hoverUntil && !onGround && !this.dashing) {
      body.setVelocityY(Math.min(body.velocity.y, 18));
    }

    const wantDash =
      Phaser.Input.Keyboard.JustDown(this.keys.K) ||
      Phaser.Input.Keyboard.JustDown(this.keys.SHIFT) ||
      this.mobileDashQueued;
    this.mobileDashQueued = false;
    if (wantDash && time >= this.dashReadyAt) this.startDash(time);

    // 진행 방향을 조금 더 보여준다 — 앞에서 오는 몹을 늦게 보면 예고가 무의미해진다
    const cam = this.cameras.main;
    cam.followOffset.x = Phaser.Math.Linear(cam.followOffset.x, -this.facing * 90, 0.05);
  }

  private startDash(time: number): void {
    // 회피 트리거 — 대시는 이 게임의 '회피'다 (on_dodge)
    this.applyOutcome(this.opts.fire(time, this.triggerCtx('on_dodge', 0, false)), {
      x: this.player.x,
      y: this.player.y,
    });
    // 무기 특성 — 대시가 순간이동이 된다. 이동이 아니라 '사라졌다 나타난다'
    if (this.teleportDash) {
      const bounds = this.physics.world.bounds;
      const to = Phaser.Math.Clamp(
        this.player.x + this.facing * 190,
        bounds.x + 24,
        bounds.right - 24,
      );
      this.ghost();
      this.fx.deathBurst(this.player.x, this.player.y, 'summon');
      this.player.setPosition(to, this.player.y);
      this.fx.deathBurst(to, this.player.y, 'summon');
      this.dashReadyAt = time + DASH_COOLDOWN_MS;
      this.invulnUntil = Math.max(this.invulnUntil, time + (DASH_IFRAMES / 60) * 1000);
      this.player.body.setVelocity(0, 0);
      hud.notify('✦ 순간이동');
      return;
    }

    this.dashing = true;
    this.dashUntil = time + DASH_MS;
    this.dashReadyAt = time + DASH_COOLDOWN_MS;
    this.invulnUntil = Math.max(this.invulnUntil, time + (DASH_IFRAMES / 60) * 1000);
    const body = this.player.body;
    body.setAllowGravity(false);
    body.setVelocity(this.facing * DASH_SPEED, 0);
    this.ghost();
  }

  private ghost(): void {
    const img = this.add
      .image(this.player.x, this.player.y, this.player.texture.key)
      .setFlipX(this.player.flipX)
      .setTint(0xffa24b)
      .setAlpha(0.45)
      .setDepth(7);
    this.tweens.add({
      targets: img,
      alpha: 0,
      duration: 230,
      onComplete: () => img.destroy(),
    });
  }

  private handleCombat(): void {
    // 누르고 있으면 콤보가 이어진다. tryAttack 이 쿨다운을 스스로 판단하므로
    // 씬은 "때리고 싶다"만 전달하면 된다
    const pressed =
      this.keys.J.isDown ||
      this.mobileAttack ||
      (this.input.activePointer.isDown && this.input.activePointer.leftButtonDown());
    if (!pressed || this.dashing) return;
    const fired = this.attack.tryAttack(
      this.player.x,
      this.player.y,
      this.facing,
      this.spawner.group,
      this.stats.atk * this.atkMul, // buff_atk 가 실제 피해에 곱해진다
      this.stats.crit,
      this.stats.critDmg,
    );
    if (fired) this.swingUntil = combatNow(this) + 220; // 공격 포즈 유지 시간
  }

  /**
   * 몹 한 마리당 딱 한 번 도는 보정. 두 가지를 고친다.
   *
   * ① 파묻힘 — Mob 은 원 히트박스를 스프라이트 정중앙에 두므로 세로로 긴 몹
   *    (사수·방패병·골렘·보스)은 (h/2 - r) 만큼 바닥에 박혀 보인다. 원을 발밑으로
   *    내리고 지면에 앉힌다. 공격·접촉 판정은 body 가 아니라 (x, y, spec.radius) 를
   *    쓰므로 판정 크기는 그대로다.
   *
   * ② 바디 기본값 덮어쓰기 — Phaser 의 Arcade Group.add() 는 그룹 defaults 를
   *    **무조건** 다시 적용한다. Mob 생성자가 건 collideWorldBounds/dragX 가
   *    group.add 직후 0/false 로 지워진다. 그래서 돌진충이 벽에 안 부딪히고
   *    (스턴 1.5s 가 영영 안 나온다) 넉백이 감속 없이 미끄러진다. 여기서 되돌린다.
   */
  private fitMobs(): void {
    for (const child of this.spawner.group.getChildren()) {
      const mob = child as Mob;
      if (!mob.active || this.fitted.has(mob)) continue;
      this.fitted.add(mob);
      const body = mob.body as Phaser.Physics.Arcade.Body | null;
      if (!body) continue;

      const r = mob.spec.radius;
      body.setCircle(r, mob.width / 2 - r, mob.height - 2 * r - 2);
      body.setCollideWorldBounds(true);
      body.setDragX(mob.spec.tier === 'elite' || mob.spec.tier === 'boss' ? 900 : 420);
      // 스프라이트 y 를 직접 옮기지 않는다 — Arcade 는 postUpdate 에서 gameObject 에
      // 델타만 더하므로 손으로 옮기면 몸과 그림이 영구히 어긋난다. 겹친 만큼은
      // 지면 분리가 다음 스텝에 한 번에 밀어낸다.
    }
  }

  private updateGate(time: number): void {
    const g = this.gateG;
    const top = this.groundTop;
    const x = this.gateX;
    g.clear();

    if (this.isBossStage) return;

    g.fillStyle(0x0b0a08, 0.92);
    g.fillRect(x - GATE_W / 2, top - GATE_H, GATE_W, GATE_H);

    if (this.gateOpen) {
      const pulse = 0.4 + 0.3 * Math.sin(time * 0.005);
      g.fillStyle(0xff6a21, 0.14 + pulse * 0.2);
      g.fillRect(x - GATE_W / 2 + 7, top - GATE_H + 7, GATE_W - 14, GATE_H - 14);
      g.lineStyle(3, 0xffa24b, 0.9);
      // 진행 방향 화살표 — "여기로"를 문장 없이 말한다
      g.lineBetween(x - 14, top - GATE_H / 2, x + 14, top - GATE_H / 2);
      g.lineBetween(x + 14, top - GATE_H / 2, x + 2, top - GATE_H / 2 - 12);
      g.lineBetween(x + 14, top - GATE_H / 2, x + 2, top - GATE_H / 2 + 12);
      g.lineStyle(3, 0xff6a21, 1);
    } else {
      g.lineStyle(3, 0x3a322a, 1);
    }
    g.strokeRect(x - GATE_W / 2, top - GATE_H, GATE_W, GATE_H);

    // 대장간·인벤 도크를 조작하는 동안에는 출구 판정을 잠시 막아 창을 유지한다.
    // 도크를 닫은 뒤에는 기존처럼 문에 닿거나 Enter를 누르면 다음 구역으로 간다.
    if (!this.gateOpen || this.dockOpen) return;
    if (
      Math.abs(this.player.x - x) < GATE_W / 2 + 8 ||
      Phaser.Input.Keyboard.JustDown(this.keys.ENTER)
    ) {
      this.goNext();
    }
  }

  private paintPlayer(time: number): void {
    const body = this.player.body;
    const onGround = body.blocked.down || body.touching.down;

    let key = 'player-idle';
    if (time < this.swingUntil) {
      // 공격 2프레임 — 앞 40% 는 치켜듦(A), 뒤는 내려침(B)
      key = time < this.swingUntil - 130 ? 'player-atk-a' : 'player-atk-b';
    } else if (!onGround || this.dashing) {
      key = 'player-jump';
    } else if (Math.abs(body.velocity.x) > 24) {
      if (time >= this.stepAt) {
        this.stepAt = time + 110;
        this.stepFrame ^= 1;
      }
      key = this.stepFrame === 0 ? 'player-run-a' : 'player-run-b';
    }
    if (this.player.texture.key !== key) this.player.setTexture(key);

    // 무적 중 깜박임 — 맞았는지 아닌지가 보여야 대시를 배운다
    const invuln = time < this.invulnUntil;
    this.player.setAlpha(invuln && Math.floor(time / 55) % 2 === 0 ? 0.35 : 1);
  }
}
