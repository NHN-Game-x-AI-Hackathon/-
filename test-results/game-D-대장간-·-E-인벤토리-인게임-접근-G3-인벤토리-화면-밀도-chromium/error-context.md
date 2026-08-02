# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: game.spec.ts >> D. 대장간 · E. 인벤토리 (인게임 접근) >> [G3] 인벤토리 화면 밀도
- Location: tests\e2e\game.spec.ts:149:3

# Error details

```
Error: 버튼 5개 (하드룰 ≤3)

expect(received).toBeLessThanOrEqual(expected)

Expected: <= 3
Received:    5
```

# Page snapshot

```yaml
- generic [ref=e2]:
  - dialog [ref=e5]:
    - generic [ref=e6]:
      - generic [ref=e7]:
        - heading "인벤토리" [level=2] [ref=e8]
        - generic [ref=e9]:
          - text: 27 / 40
          - button "닫기" [ref=e10] [cursor=pointer]
      - generic [ref=e12]:
        - complementary [ref=e13]:
          - img "밀도#7233 의 착용 외형" [ref=e14]
          - generic [ref=e21]:
            - generic [ref=e22]: 착용 중
            - generic [ref=e23]:
              - generic [ref=e24]:
                - gridcell "부러진 맹세의 대검 · 레전드리" [ref=e25]:
                  - generic [ref=e26]: 레
                  - generic [ref=e27]: 부러진 맹세의 대검
                - generic [ref=e28]: 무기
              - generic [ref=e29]:
                - gridcell "잿빛 늑대 투구 · 유니크" [ref=e30]:
                  - generic [ref=e31]: 유
                  - generic [ref=e32]: 잿빛 늑대 투구
                - generic [ref=e33]: 투구
              - generic [ref=e34]:
                - gridcell "이끼 낀 판금 흉갑 · 에픽" [ref=e35]:
                  - generic [ref=e36]: 에
                  - generic [ref=e37]: 이끼 낀 판금 흉갑
                - generic [ref=e38]: 상의
              - generic [ref=e39]:
                - gridcell "잉걸불 정강이받이 · 에픽" [ref=e40]:
                  - generic [ref=e41]: 에
                  - generic [ref=e42]: 잉걸불 정강이받이
                - generic [ref=e43]: 하의
          - generic [ref=e44]:
            - generic [ref=e45]: 착용 합계
            - generic [ref=e46]:
              - generic [ref=e47]:
                - generic [ref=e48]: ATK
                - generic [ref=e49]: "118"
              - generic [ref=e50]:
                - generic [ref=e51]: HP
                - generic [ref=e52]: "381"
              - generic [ref=e53]:
                - generic [ref=e54]: DEF
                - generic [ref=e55]: "87"
              - generic [ref=e56]:
                - generic [ref=e57]: CRIT
                - generic [ref=e58]: 18.5%
              - generic [ref=e59]:
                - generic [ref=e60]: CRIT DMG
                - generic [ref=e61]: 62%
              - generic [ref=e62]:
                - generic [ref=e63]: ATK SPD
                - generic [ref=e64]: +5%
              - generic [ref=e65]:
                - generic [ref=e66]: MOVE
                - generic [ref=e67]: +9%
        - generic [ref=e68]:
          - generic [ref=e69]:
            - generic [ref=e70]:
              - generic [ref=e71]: 🔍
              - searchbox [active] [ref=e72]: i
            - generic [ref=e73]:
              - combobox "등급 필터" [ref=e74]:
                - option "등급 전체" [selected]
                - option "일반"
                - option "레어"
                - option "에픽"
                - option "유니크"
                - option "레전드리"
              - combobox "종류 필터" [ref=e75]:
                - option "종류 전체" [selected]
                - option "무기"
                - option "방어구"
              - combobox "정렬" [ref=e76]:
                - option "정렬 · 등급순" [selected]
                - option "정렬 · 최신순"
                - option "정렬 · 이름순"
          - tablist [ref=e78]:
            - tab "장비17" [selected] [ref=e79] [cursor=pointer]
            - tab "아바타3" [ref=e80] [cursor=pointer]
            - tab "재료10" [ref=e81] [cursor=pointer]
            - tab "도감25" [ref=e82] [cursor=pointer]
          - generic [ref=e84]:
            - generic [ref=e85]: "'i' 에 걸리는 것이 없습니다"
            - generic [ref=e86]: 이름 일부만 입력해도 됩니다
          - generic [ref=e88]:
            - generic [ref=e89]: 칸을 고르면 여기에 이름과 각인이 보입니다
            - generic [ref=e90]: 칸을 두 번 누르면 곧장 대장간으로 보냅니다
      - generic [ref=e91]:
        - generic [ref=e92]: 칸을 두 번 누르면 대장간으로 보냅니다
        - generic [ref=e93]: Esc · 닫기
  - generic:
    - status "체력":
      - generic:
        - generic: 체력
        - generic: 100 / 100
    - timer "세션 잔여 시간":
      - generic: ⏳
      - generic: 잔여
      - generic: 59:56
    - status "스테이지 진행도":
      - generic:
        - generic: 1-1 무너진 작업장
        - generic: 0 / 22
    - log "드랍 알림"
```

# Test source

```ts
  58  | test.describe('B. 화면 전환', () => {
  59  |   test('[B1][B2] 로그인 → 로비 → 전투까지 실제로 이어진다', async ({ page }) => {
  60  |     const scenes = await enterGame(page, '흐름');
  61  |     console.log('진입 후 활성 씬:', JSON.stringify(scenes));
  62  |     expect(scenes, 'Stage 씬에 도달하지 못했다').toContain('Stage');
  63  |   });
  64  | 
  65  |   test('[B7] 전투 진입 후 오버레이가 닫혀 캔버스를 만질 수 있다', async ({ page }) => {
  66  |     await enterGame(page, '오버레이');
  67  |     const open = await overlayOpen(page);
  68  |     expect(open, '전투 중인데 오버레이가 캔버스를 덮고 있다').toBe(false);
  69  |   });
  70  | });
  71  | 
  72  | test.describe('C. 인게임 ★핵심', () => {
  73  |   test('[C1] 화면에 실제로 무언가 그려진다 (스크린샷 근거)', async ({ page }) => {
  74  |     await enterGame(page, '전투');
  75  |     await page.waitForTimeout(2500);
  76  |     const r = await rendererType(page);
  77  |     const s = await shotStats(page);
  78  |     console.log(`렌더러=${r} · 스크린샷 ${s.bytes}바이트 · 단색추정=${s.looksBlank}`);
  79  |     expect(s.looksBlank, `화면이 사실상 단색이다 (PNG ${s.bytes}바이트)`).toBe(false);
  80  |   });
  81  | 
  82  |   test('[C3] 화면이 스스로 움직인다 (몹 AI 근거)', async ({ page }) => {
  83  |     await enterGame(page, '이동');
  84  |     const d = await shotDiff(page, 2500);
  85  |     console.log(`2.5초간 화면 변화율: ${(d * 100).toFixed(2)}%`);
  86  |     expect(d, '화면 정지 — 몹이 안 움직이거나 스폰되지 않음').toBeGreaterThan(0.001);
  87  |   });
  88  | 
  89  |   test('[C6][C7] 공격 입력이 화면을 바꾼다', async ({ page }) => {
  90  |     await enterGame(page, '공격');
  91  |     const before = await page.locator('canvas').screenshot();
  92  |     for (let i = 0; i < 8; i++) {
  93  |       await page.keyboard.press('j');
  94  |       await page.waitForTimeout(100);
  95  |     }
  96  |     const after = await page.locator('canvas').screenshot();
  97  |     const changed = before.length !== after.length || !before.equals(after);
  98  |     console.log(`공격 전 ${before.length}바이트 → 후 ${after.length}바이트, 변화=${changed}`);
  99  |     expect(changed, '공격해도 화면에 아무 변화가 없다').toBe(true);
  100 |   });
  101 | 
  102 |   test('[C16] 이동하면 화면이 스크롤된다', async ({ page }) => {
  103 |     await enterGame(page, '스크롤');
  104 |     const before = await page.locator('canvas').screenshot();
  105 |     await page.keyboard.down('ArrowRight');
  106 |     await page.waitForTimeout(1800);
  107 |     await page.keyboard.up('ArrowRight');
  108 |     const after = await page.locator('canvas').screenshot();
  109 |     const changed = before.length !== after.length || !before.equals(after);
  110 |     console.log(`이동 전 ${before.length}바이트 → 후 ${after.length}바이트, 변화=${changed}`);
  111 |     expect(changed, '이동해도 화면이 그대로 — 카메라가 안 따라감').toBe(true);
  112 |   });
  113 | 
  114 |   test('[I5] 플레이 중 콘솔 에러가 없다', async ({ page }) => {
  115 |     const errors = collectErrors(page);
  116 |     await enterGame(page, '에러체크');
  117 |     for (const k of ['ArrowRight', 'j', 'k', 'ArrowLeft', 'Space', 'j']) {
  118 |       await page.keyboard.press(k);
  119 |       await page.waitForTimeout(250);
  120 |     }
  121 |     await page.waitForTimeout(1500);
  122 |     expect(errors, `런타임 에러:\n${errors.slice(0, 10).join('\n')}`).toHaveLength(0);
  123 |   });
  124 | });
  125 | 
  126 | test.describe('D. 대장간 · E. 인벤토리 (인게임 접근)', () => {
  127 |   test('[E1] 전투 중 I 키로 인벤토리가 열린다', async ({ page }) => {
  128 |     await enterGame(page, '인벤');
  129 |     await page.keyboard.press('i');
  130 |     await page.waitForTimeout(1500);
  131 |     expect(await overlayOpen(page), 'I 키를 눌러도 인벤토리가 안 열린다').toBe(true);
  132 |   });
  133 | 
  134 |   test('[D1] 전투 중 F 키로 대장간이 열린다', async ({ page }) => {
  135 |     await enterGame(page, '대장간');
  136 |     await page.keyboard.press('f');
  137 |     await page.waitForTimeout(1500);
  138 |     const info = await page.evaluate(() => {
  139 |       const root = document.getElementById('ui-overlay');
  140 |       return {
  141 |         open: root?.classList.contains('open') ?? false,
  142 |         text: (root?.textContent ?? '').slice(0, 120),
  143 |       };
  144 |     });
  145 |     console.log('F 키 결과:', JSON.stringify(info));
  146 |     expect(info.open && /대장간|벼리기|조합/.test(info.text), '인게임 대장간 미구현').toBe(true);
  147 |   });
  148 | 
  149 |   test('[G3] 인벤토리 화면 밀도', async ({ page }) => {
  150 |     await enterGame(page, '밀도');
  151 |     await page.keyboard.press('i');
  152 |     await page.waitForTimeout(1500);
  153 |     const d = await overlayDensity(page);
  154 |     console.log('인벤토리 밀도:', JSON.stringify(d));
  155 |     expect(d, '인벤토리가 안 열려 측정 불가').not.toBeNull();
  156 |     if (d) {
  157 |       expect(d.panels, `패널 ${d.panels}개 (하드룰 ≤2)`).toBeLessThanOrEqual(2);
> 158 |       expect(d.buttons, `버튼 ${d.buttons}개 (하드룰 ≤3)`).toBeLessThanOrEqual(3);
      |                                                      ^ Error: 버튼 5개 (하드룰 ≤3)
  159 |     }
  160 |   });
  161 | 
  162 |   test('[G1] 로비 화면 밀도', async ({ page }) => {
  163 |     await login(page, '로비밀도');
  164 |     await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });
  165 |     const d = await overlayDensity(page);
  166 |     console.log('로비 밀도:', JSON.stringify(d));
  167 |     expect(d).not.toBeNull();
  168 |     if (d) {
  169 |       expect(d.panels, `패널 ${d.panels}개 (하드룰 ≤2)`).toBeLessThanOrEqual(2);
  170 |       expect(d.buttons, `버튼 ${d.buttons}개 (하드룰 ≤3)`).toBeLessThanOrEqual(3);
  171 |     }
  172 |   });
  173 | });
  174 | 
  175 | test.describe('E. 아바타 착용', () => {
  176 |   test('[E7][E11] 인벤토리에서 착용 액션이 존재한다', async ({ page }) => {
  177 |     await enterGame(page, '착용');
  178 |     await page.keyboard.press('i');
  179 |     await page.waitForTimeout(1500);
  180 |     const found = await page.evaluate(() => {
  181 |       const root = document.getElementById('ui-overlay');
  182 |       if (!root) return { equip: 0, avatarTab: false };
  183 |       const txt = root.textContent ?? '';
  184 |       return {
  185 |         equip: root.querySelectorAll('[data-act="equip"], [data-act="wear"]').length,
  186 |         avatarTab: /아바타/.test(txt),
  187 |       };
  188 |     });
  189 |     console.log('착용 UI:', JSON.stringify(found));
  190 |     expect(found.equip, '착용 버튼(data-act=equip)이 하나도 없다').toBeGreaterThan(0);
  191 |   });
  192 | });
  193 | 
```