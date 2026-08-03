import { defineConfig, devices } from '@playwright/test';

/**
 * E2E 설정. 소유: 공동
 *
 * 목적은 "빌드가 통과했다"가 아니라 "게임이 실제로 동작한다"를 확인하는 것이다.
 * 판정 기준은 개발문서/08_체크리스트.md 의 [A] 표기 항목.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  expect: { timeout: 6_000 },
  fullyParallel: false, // 게임 서버가 하나뿐이라 순차 실행
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'tests/report.json' }]],

  use: {
    baseURL: 'http://localhost:5173',
    viewport: { width: 1280, height: 720 },
    screenshot: 'only-on-failure',
    video: 'off',
    trace: 'retain-on-failure',
    actionTimeout: 6_000,
  },

  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],

  // 개발 서버(vite 5173 + api 3000)를 자동 기동한다
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
