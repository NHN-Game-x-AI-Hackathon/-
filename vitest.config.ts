import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * 단위 테스트. E2E(Playwright)와 역할이 다르다.
 * 여기서는 **API 키 없이 검증할 수 있는 것**만 다룬다 —
 * 레시피 키, 사전 필터, LLM 출력 검증기, 캐시·각인 경로.
 */
export default defineConfig({
  resolve: {
    alias: { '@shared': resolve(import.meta.dirname, 'shared') },
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
  },
});
