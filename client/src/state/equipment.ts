/**
 * 착용 상태 (GDD §7.1 2계열 분리). 소유: 인벤토리 트랙
 *
 * 장비(성능)와 아바타(외형)를 **저장소부터** 나눈다. 한 객체에 섞어두면
 * "아바타는 성능 0" 이라는 원칙이 언젠가 스탯 합산 루프에서 조용히 깨진다.
 * 여기서는 아바타 슬롯이 스탯 계산 경로에 아예 존재하지 않는다.
 *
 * 아바타는 에피소드가 끝나도 남는 유일한 시각적 전리품(§7.2)이라 영구 보존한다.
 * 장비 uid 는 런 스코프라 다음 판에서 사라질 수 있다 — 조회 측에서 없는 uid 는
 * "빈 슬롯"으로 취급한다. 여기서 지우지 않는 이유는, 같은 판으로 복귀했을 때
 * 착용이 그대로 살아 있어야 하기 때문이다.
 */

import type { AvatarSlot, EquippedSlots } from '@shared/types';

const KEY_GEAR = 'sinsakkyo.gear';
const KEY_AVATAR = 'sinsakkyo.avatar';

/** 성능이 붙는 슬롯. EquippedSlots 의 키 전부 */
export const GEAR_SLOTS: readonly (keyof EquippedSlots)[] = ['weapon', 'helm', 'chest', 'legs'];

/** 외형만 있는 슬롯. 스탯 합산에 절대 들어가지 않는다 */
export const AVATAR_SLOTS: readonly AvatarSlot[] = ['hair', 'top', 'bottom', 'back'];

/** 아바타는 인스턴스가 아니라 archetypeId 로 착용한다 — 개체가 아니라 외형이므로 */
export type AvatarSlots = Record<AvatarSlot, string | null>;

export interface EquipmentChange {
  kind: 'gear' | 'avatar';
  gear: EquippedSlots;
  avatar: AvatarSlots;
}

// ── 저장소 ─────────────────────────────────────
// storage.ts 와 같은 방어 규칙: 시크릿 모드·저장소 차단에서도 게임은 계속 돈다.

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 저장 못 해도 이번 판은 정상 동작해야 한다 */
  }
}

function readSlots<K extends string>(key: string, keys: readonly K[]): Record<K, string | null> {
  const out = {} as Record<K, string | null>;
  for (const k of keys) out[k] = null;

  const raw = safeGet(key);
  if (raw === null) return out;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return out;
    const rec = parsed as Record<string, unknown>;
    for (const k of keys) {
      const v = rec[k];
      if (typeof v === 'string' && v !== '') out[k] = v;
    }
  } catch {
    /* 형식이 바뀌었으면 맨몸으로 시작한다. 착용은 언제든 다시 하면 된다 */
  }
  return out;
}

// ── 캐시 ───────────────────────────────────────

let gearCache: EquippedSlots | null = null;
let avatarCache: AvatarSlots | null = null;

function gearState(): EquippedSlots {
  if (gearCache === null) gearCache = readSlots(KEY_GEAR, GEAR_SLOTS);
  return gearCache;
}

function avatarState(): AvatarSlots {
  if (avatarCache === null) avatarCache = readSlots(KEY_AVATAR, AVATAR_SLOTS);
  return avatarCache;
}

// ── 변경 통지 ──────────────────────────────────
// StageScene 은 무기가 바뀐 것을 알아야 리치·콤보를 갈아끼운다.

type Listener = (change: EquipmentChange) => void;
const listeners = new Set<Listener>();

/** 반환값은 해제 함수. 씬 shutdown 에서 반드시 부를 것 */
export function onEquipmentChange(fn: Listener): () => void {
  listeners.add(fn);
  return (): void => {
    listeners.delete(fn);
  };
}

function commit(kind: 'gear' | 'avatar'): void {
  if (kind === 'gear') safeSet(KEY_GEAR, JSON.stringify(gearState()));
  else safeSet(KEY_AVATAR, JSON.stringify(avatarState()));

  const change: EquipmentChange = { kind, gear: getGear(), avatar: getAvatar() };
  for (const fn of [...listeners]) fn(change);
}

// ── 조회 ───────────────────────────────────────

export function getGear(): EquippedSlots {
  return { ...gearState() };
}

export function getAvatar(): AvatarSlots {
  return { ...avatarState() };
}

export function gearSlotOfUid(uid: string): keyof EquippedSlots | null {
  const g = gearState();
  return GEAR_SLOTS.find((s) => g[s] === uid) ?? null;
}

export function isGearEquipped(uid: string): boolean {
  return gearSlotOfUid(uid) !== null;
}

export function avatarSlotOfId(archetypeId: string): AvatarSlot | null {
  const a = avatarState();
  return AVATAR_SLOTS.find((s) => a[s] === archetypeId) ?? null;
}

export function isAvatarEquipped(archetypeId: string): boolean {
  return avatarSlotOfId(archetypeId) !== null;
}

// ── 변경 ───────────────────────────────────────

/** 같은 슬롯에 이미 뭔가 있으면 밀어낸다. 슬롯당 1개가 규칙이다 */
export function equipGear(slot: keyof EquippedSlots, uid: string): EquippedSlots {
  const g = gearState();
  if (g[slot] === uid) return getGear();
  g[slot] = uid;
  commit('gear');
  return getGear();
}

export function unequipGear(slot: keyof EquippedSlots): EquippedSlots {
  const g = gearState();
  if (g[slot] === null) return getGear();
  g[slot] = null;
  commit('gear');
  return getGear();
}

/** 분해·소실처럼 아이템 자체가 사라질 때. 유령 uid 가 슬롯에 남지 않게 한다 */
export function releaseGearUid(uid: string): EquippedSlots {
  const slot = gearSlotOfUid(uid);
  return slot === null ? getGear() : unequipGear(slot);
}

/** ⚠ 성능에 영향 없음. 아바타는 스탯 합산 경로에 존재하지 않는다 (§7.1) */
export function equipAvatar(slot: AvatarSlot, archetypeId: string): AvatarSlots {
  const a = avatarState();
  if (a[slot] === archetypeId) return getAvatar();
  a[slot] = archetypeId;
  commit('avatar');
  return getAvatar();
}

export function unequipAvatar(slot: AvatarSlot): AvatarSlots {
  const a = avatarState();
  if (a[slot] === null) return getAvatar();
  a[slot] = null;
  commit('avatar');
  return getAvatar();
}

/**
 * 씬이 들고 있는 착용 상태를 저장소에 그대로 덮어쓴다.
 *
 * uid 는 런 스코프라, 지난 판의 uid 가 저장소에 남아 있으면 이번 판에서는 아무것도
 * 가리키지 않는 유령이 된다. 그래서 스테이지에 들어설 때마다 **씬을 정답으로 삼아**
 * 한 번 맞춘다. 슬롯별로 equipGear 를 4번 부르면 커밋도 4번 나가고 그때마다
 * 리스너가 돌아 스탯을 헛계산하므로, 여기서는 커밋 1회로 끝낸다.
 */
export function setGear(next: EquippedSlots): EquippedSlots {
  const g = gearState();
  if (GEAR_SLOTS.every((s) => g[s] === next[s])) return getGear();
  for (const s of GEAR_SLOTS) g[s] = next[s];
  commit('gear');
  return getGear();
}

/**
 * 저장된 착용이 하나도 없을 때만 채운다.
 * 처음 인벤을 연 사람에게 빈 슬롯 4개만 보여주면 이 화면이 뭘 하는 곳인지 안 읽힌다.
 * 이미 손으로 벗어둔 상태는 절대 덮어쓰지 않는다.
 */
export function seedGearIfEmpty(next: EquippedSlots): EquippedSlots {
  const g = gearState();
  if (GEAR_SLOTS.some((s) => g[s] !== null)) return getGear();
  let touched = false;
  for (const s of GEAR_SLOTS) {
    if (next[s] === null) continue;
    g[s] = next[s];
    touched = true;
  }
  if (touched) commit('gear');
  return getGear();
}
