/**
 * LLM 출력 스키마. 소유: P2
 *
 * ⚠️ **JSON Schema 는 minimum / maximum 을 지원하지 않는다.**
 *    magnitude·duration_ms·visual.*_id 의 범위는 여기서 못 막는다.
 *    반드시 verify.ts 의 클램프를 통과시킬 것. 스키마만 믿으면 밸런스가 뚫린다.
 *
 * 전 필드 required 인 이유: nonsense 일 때도 result_name 등을 채우게 하는 편이
 * anyOf 판별 유니온보다 스키마 컴파일이 가볍고 첫 요청이 빠르다.
 * 코드는 verdict 만 본다.
 */

export const FORGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'verdict',
    'reason_ko',
    'result_name',
    'category',
    'tier_hint',
    'flavor_ko',
    'options',
    'visual',
  ],
  properties: {
    verdict: { type: 'string', enum: ['valid', 'nonsense'] },
    reason_ko: { type: 'string' },
    result_name: { type: 'string' },
    category: { type: 'string', enum: ['sword', 'greatsword', 'dagger'] },
    tier_hint: { type: 'string', enum: ['common', 'rare', 'epic', 'unique', 'legendary'] },
    flavor_ko: { type: 'string' },
    options: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'trigger',
          'condition',
          'effect',
          'magnitude',
          'duration_ms',
          'cooldown_ms',
          'flavor_ko',
        ],
        properties: {
          trigger: {
            type: 'string',
            enum: ['on_hit', 'on_crit', 'on_kill', 'on_dodge', 'on_damaged', 'on_hp_below'],
          },
          condition: {
            anyOf: [
              { type: 'null' },
              {
                type: 'object',
                additionalProperties: false,
                required: ['type', 'op', 'value'],
                properties: {
                  type: { type: 'string', enum: ['hp_ratio', 'enemy_count', 'combo_count'] },
                  op: { type: 'string', enum: ['lt', 'gt'] },
                  value: { type: 'number' },
                },
              },
            ],
          },
          effect: {
            type: 'string',
            enum: [
              'damage',
              'aoe_burst',
              'heal',
              'shield',
              'buff_atk',
              'buff_speed',
              'slow',
              'dot',
              'chain',
              'lifesteal',
              'knockback',
            ],
          },
          // ⚠️ 아래 세 숫자는 스키마로 상한을 못 건다 → clampOption()
          magnitude: { type: 'number' },
          duration_ms: { type: 'number' },
          cooldown_ms: { type: 'number' },
          flavor_ko: { type: 'string' },
        },
      },
    },
    visual: {
      type: 'object',
      additionalProperties: false,
      required: ['blade_id', 'hilt_id', 'palette_id', 'motif_id'],
      properties: {
        // ⚠️ 범위 제약 불가 → id % 배열길이 로 강제
        blade_id: { type: 'integer' },
        hilt_id: { type: 'integer' },
        palette_id: { type: 'integer' },
        motif_id: { type: 'integer' },
      },
    },
  },
} as const;

/** LLM 이 돌려주는 날것. 이 타입을 그대로 신뢰하지 않는다 — verify.ts 를 거친다 */
export interface LlmForgeOutput {
  verdict: 'valid' | 'nonsense';
  reason_ko: string;
  result_name: string;
  category: 'sword' | 'greatsword' | 'dagger';
  tier_hint: 'common' | 'rare' | 'epic' | 'unique' | 'legendary';
  flavor_ko: string;
  options: {
    trigger: string;
    condition: { type: string; op: string; value: number } | null;
    effect: string;
    magnitude: number;
    duration_ms: number;
    cooldown_ms: number;
    flavor_ko: string;
  }[];
  visual: { blade_id: number; hilt_id: number; palette_id: number; motif_id: number };
}
