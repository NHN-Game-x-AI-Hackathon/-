/**
 * 조립식 스프라이트 팔레트 16종. 소유: P3 (GDD §6.5 · 부록 B "팔레트 16색 이내")
 *
 * 에셋이 0바이트다. 무기의 "재질감"을 만들 수 있는 건 색뿐이므로
 * 팔레트가 사실상 이 게임의 아트 전부다.
 *
 * 한 팔레트 = 금속 3단(lo/base/hi) + 악센트 1 = 4색.
 * 5번째 색을 두지 않는다 — 광채(glow)는 accent 를 그대로 재사용한다.
 * (부록 B의 "16색 이내" 제약을 팔레트당이 아니라 전체 기조로 지키기 위해서다)
 *
 * ornate 는 "등급이 높을수록 화려하게"를 코드가 읽을 수 있게 만든 축이다.
 *   0 = 무광. 홈·리벳 없음                 → 일반/레어 재료
 *   1 = 광 있음. 날 위쪽에 하이라이트 선   → 레어/에픽
 *   2 = 광채. 날 전체에 accent 글로우 + 보석 → 유니크/레전드리
 */

import type { Tier } from '@shared/types';

export interface Palette {
  id: number;
  nameKo: string;
  /** 금속 그늘 (날 아래쪽·외곽선) */
  lo: string;
  /** 금속 본체 */
  base: string;
  /** 금속 광 (날 위쪽 = 빛이 위에서 온다) */
  hi: string;
  /** 자루·보석·모티프. ornate 2 에서는 광채로도 재사용된다 */
  accent: string;
  ornate: 0 | 1 | 2;
}

/** id 순서가 곧 화려함의 순서다. 0이 가장 수수하고 15가 가장 화려하다 */
export const PALETTES: readonly Palette[] = [
  {
    id: 0,
    nameKo: '무쇠',
    lo: '#3a3f45',
    base: '#6b737c',
    hi: '#a9b2bb',
    accent: '#8a8f96',
    ornate: 0,
  },
  {
    id: 1,
    nameKo: '녹슨 쇠',
    lo: '#4a3227',
    base: '#7e5a41',
    hi: '#b98a62',
    accent: '#9c6b3f',
    ornate: 0,
  },
  {
    id: 2,
    nameKo: '잿빛 늑대',
    lo: '#3c3a36',
    base: '#736e64',
    hi: '#b0a897',
    accent: '#d8cdb4',
    ornate: 0,
  },
  {
    id: 3,
    nameKo: '무두질 가죽',
    lo: '#3b2a1c',
    base: '#7a5a34',
    hi: '#b98f57',
    accent: '#d9b87c',
    ornate: 0,
  },
  {
    id: 4,
    nameKo: '늪 이끼',
    lo: '#23301f',
    base: '#4d6a3c',
    hi: '#86a45f',
    accent: '#b8c46a',
    ornate: 0,
  },
  {
    id: 5,
    nameKo: '서리 강철',
    lo: '#2b3a44',
    base: '#5c7d8e',
    hi: '#a8cbd9',
    accent: '#d7f0f7',
    ornate: 1,
  },
  {
    id: 6,
    nameKo: '오래된 놋쇠',
    lo: '#4a3711',
    base: '#8c6a22',
    hi: '#d0a848',
    accent: '#f0cf7a',
    ornate: 1,
  },
  {
    id: 7,
    nameKo: '별 부스러기',
    lo: '#2c2b40',
    base: '#5d5c80',
    hi: '#a9a6cf',
    accent: '#e6e2ff',
    ornate: 1,
  },
  {
    id: 8,
    nameKo: '잉걸 화로',
    lo: '#401307',
    base: '#8c3410',
    hi: '#e0722a',
    accent: '#ffb85c',
    ornate: 1,
  },
  {
    id: 9,
    nameKo: '검은 물',
    lo: '#0d1016',
    base: '#232b3a',
    hi: '#4d5b78',
    accent: '#7fa0c8',
    ornate: 1,
  },
  {
    id: 10,
    nameKo: '백은',
    lo: '#4b5157',
    base: '#9aa3ab',
    hi: '#e6ecf1',
    accent: '#f2f6f9',
    ornate: 1,
  },
  {
    id: 11,
    nameKo: '청동 녹',
    lo: '#22382f',
    base: '#3f6b57',
    hi: '#6fa889',
    accent: '#b6e0c0',
    ornate: 1,
  },
  {
    id: 12,
    nameKo: '자수정',
    lo: '#2e1c43',
    base: '#5c3a86',
    hi: '#9b6cd0',
    accent: '#d9b3ff',
    ornate: 2,
  },
  {
    id: 13,
    nameKo: '심홍',
    lo: '#3d0f12',
    base: '#7f2027',
    hi: '#c94a4a',
    accent: '#f0b45c',
    ornate: 2,
  },
  {
    id: 14,
    nameKo: '백열',
    lo: '#5c3a06',
    base: '#b3801a',
    hi: '#f2cf62',
    accent: '#fff3dc',
    ornate: 2,
  },
  {
    id: 15,
    nameKo: '흑금',
    lo: '#14110c',
    base: '#2b241a',
    hi: '#6b5a34',
    accent: '#f0c86a',
    ornate: 2,
  },
] as const;

export const PALETTE_COUNT = PALETTES.length;

/** 범위 밖 id 는 자른다. AI 응답이 17을 보내도 화면이 비면 안 된다 */
export function getPalette(id: number): Palette {
  const i = Number.isFinite(id) ? Math.abs(Math.trunc(id)) % PALETTE_COUNT : 0;
  return PALETTES[i];
}

/**
 * 등급이 높을수록 화려한 팔레트만 뽑히게 하는 후보군.
 * 프리베이크/드랍이 외형을 고를 때 쓰라고 열어둔다 — 렌더러 자신은 쓰지 않는다.
 */
export const TIER_PALETTE_POOL: Record<Tier, readonly number[]> = {
  common: [0, 1, 2, 3],
  rare: [3, 4, 5, 9, 11],
  epic: [5, 6, 7, 8, 10],
  unique: [6, 8, 12, 13],
  legendary: [13, 14, 15],
};

// ── 색 유틸 ────────────────────────────────────
// 팔레트가 4색뿐이라 중간 톤은 계산으로 만든다. 색 수를 늘리는 대신 섞는다.

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = Number.parseInt(
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h,
    16,
  );
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function toHex(v: number): string {
  return clampByte(v).toString(16).padStart(2, '0');
}

/**
 * amount > 0 이면 흰쪽, < 0 이면 검은쪽.
 * ⚠ 반드시 hex 로 돌려준다 — 결과를 다시 rgba() 에 넣는 자리가 여럿이라
 *   'rgb(…)' 문자열을 반환하면 파싱이 NaN 이 되고 canvas 가 조용히 이전 색을 쓴다.
 */
export function shade(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  const t = amount > 0 ? 255 : 0;
  const a = Math.abs(amount);
  return `#${toHex(r + (t - r) * a)}${toHex(g + (t - g) * a)}${toHex(b + (t - b) * a)}`;
}
