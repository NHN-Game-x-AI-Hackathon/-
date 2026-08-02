# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: game.spec.ts >> D. 대장간 · E. 인벤토리 (인게임 접근) >> [G1] 로비 화면 밀도
- Location: tests\e2e\game.spec.ts:162:3

# Error details

```
Error: 버튼 10개 (하드룰 ≤3)

expect(received).toBeLessThanOrEqual(expected)

Expected: <= 3
Received:    10
```

# Page snapshot

```yaml
- dialog [ref=e5]:
  - generic [ref=e6]:
    - generic [ref=e7]:
      - heading "로비" [level=2] [ref=e8]
      - generic [ref=e9]: 최속 클리어 12분 · 하드캡 60분
    - generic [ref=e10]:
      - generic [ref=e11]:
        - generic [ref=e12]: 대장장이
        - generic [ref=e13]:
          - generic [ref=e14]: 로비
          - generic [ref=e16]:
            - generic [ref=e17]: 대장장이
            - generic [ref=e18]: 로비밀도#8476
          - generic [ref=e19]:
            - generic [ref=e20]:
              - generic [ref=e21]: 마일스톤
              - generic [ref=e22]: +0.0%
            - generic [ref=e23]:
              - generic [ref=e24]: 각인(최초 제작)
              - generic [ref=e25]: 아직 없음
            - generic [ref=e26]:
              - generic [ref=e27]: 도감
              - generic [ref=e28]: 0 / 25
            - generic [ref=e29]:
              - generic [ref=e30]: 아바타
              - generic [ref=e31]: 0 종
            - generic [ref=e32]:
              - generic [ref=e33]: 최고 기록
              - generic [ref=e34]: 미기록
        - paragraph [ref=e35]: 마일스톤 0 / 50 pt — 기본 스탯 +0.0% 적용 중 (포인트당 +0.3% · 상한 +15%)
      - generic [ref=e36]:
        - generic [ref=e37]: 에피소드
        - generic [ref=e38]:
          - button "에피소드 1 · 폐허가 된 대장간 지대 스테이지 3 + 보스 1 · 금속/목재 재료 · 한손검 · 대검 · 단검 개방 1런 = 12~60분" [pressed] [ref=e39] [cursor=pointer]:
            - generic [ref=e40]: ◆
            - generic [ref=e41]:
              - generic [ref=e42]: 에피소드 1 · 폐허가 된 대장간 지대
              - generic [ref=e43]: 스테이지 3 + 보스 1 · 금속/목재 재료 · 한손검 · 대검 · 단검
            - generic [ref=e44]:
              - generic [ref=e45]: 개방
              - generic [ref=e46]: 1런 = 12~60분
          - button "에피소드 2 · 식은 주조로 같은 지대의 안쪽. 엘리트 밀도 상승 · 재료 계통 확장 에피소드 1을 클리어하면 열립니다 잠김" [disabled] [ref=e47]:
            - generic [ref=e48]: 🔒
            - generic [ref=e49]:
              - generic [ref=e50]: 에피소드 2 · 식은 주조로
              - generic [ref=e51]: 같은 지대의 안쪽. 엘리트 밀도 상승 · 재료 계통 확장
              - generic [ref=e52]:
                - generic [ref=e53]: ⚠
                - text: 에피소드 1을 클리어하면 열립니다
            - generic [ref=e54]: 잠김
          - button "에피소드 3 · 서리 광맥 어귀 Act II 진입부 · 결정/광물 계통 · 2슬롯 동시 산출 조합 정식 서비스 로드맵 (GDD §14.1 Act II) 잠김" [disabled] [ref=e56]:
            - generic [ref=e57]: 🔒
            - generic [ref=e58]:
              - generic [ref=e59]: 에피소드 3 · 서리 광맥 어귀
              - generic [ref=e60]: Act II 진입부 · 결정/광물 계통 · 2슬롯 동시 산출 조합
              - generic [ref=e61]:
                - generic [ref=e62]: ⚠
                - text: 정식 서비스 로드맵 (GDD §14.1 Act II)
            - generic [ref=e63]: 잠김
        - paragraph [ref=e65]:
          - generic [ref=e66]: ·
          - generic [ref=e67]: P0 데모는 에피소드 1만 포함합니다. 2·3은 로드맵 예고입니다.
      - generic [ref=e68]:
        - generic [ref=e69]: 난이도
        - generic [ref=e70]:
          - button "이지 몹 HP ×1.0 · ATK ×1.0 최고 등급 에픽 기본 개방" [pressed] [ref=e71] [cursor=pointer]:
            - generic [ref=e72]:
              - generic [ref=e73]: ◆
              - generic [ref=e74]: 이지
            - generic [ref=e75]:
              - generic [ref=e76]: 몹 HP ×1.0 · ATK ×1.0
              - generic [ref=e77]:
                - text: 최고 등급
                - generic [ref=e78]: 에픽
              - generic [ref=e79]:
                - generic [ref=e80]: ✓
                - text: 기본 개방
          - button "노말 몹 HP ×1.6 · ATK ×1.4 최고 등급 유니크 이지 클리어 또는 재화 지불" [disabled] [ref=e81]:
            - generic [ref=e82]:
              - generic [ref=e83]: 🔒
              - generic [ref=e84]: 노말
            - generic [ref=e85]:
              - generic [ref=e86]: 몹 HP ×1.6 · ATK ×1.4
              - generic [ref=e87]:
                - text: 최고 등급
                - generic [ref=e88]: 유니크
              - generic [ref=e89]:
                - generic [ref=e90]: ⚠
                - text: 이지 클리어 또는 재화 지불
          - button "하드 몹 HP ×2.5 · ATK ×1.9 최고 등급 레전드리 노말을 20분 이내 클리어" [disabled] [ref=e91]:
            - generic [ref=e92]:
              - generic [ref=e93]: 🔒
              - generic [ref=e94]: 하드
            - generic [ref=e95]:
              - generic [ref=e96]: 몹 HP ×2.5 · ATK ×1.9
              - generic [ref=e97]:
                - text: 최고 등급
                - generic [ref=e98]: 레전드리
              - generic [ref=e99]:
                - generic [ref=e100]: ⚠
                - text: 노말을 20분 이내 클리어
      - generic [ref=e101]:
        - generic [ref=e102]: 출정 전
        - generic [ref=e103]:
          - generic [ref=e104]:
            - generic [ref=e105]: 최속 클리어
            - generic [ref=e106]: 12분
          - generic [ref=e107]:
            - generic [ref=e108]: 표준 플레이
            - generic [ref=e109]: 25~35분
          - generic [ref=e110]:
            - generic [ref=e111]: 하드캡
            - generic [ref=e112]: 60분
          - generic [ref=e113]:
            - generic [ref=e114]: 에너지
            - generic [ref=e115]: ∞ 무제한
        - paragraph [ref=e116]: 한 판(=에피소드 1개)은 최소 경로로 12분이면 끝납니다. 60분은 무한 제작을 막는 상한일 뿐입니다.
        - paragraph [ref=e117]:
          - generic [ref=e118]: ✓
          - generic [ref=e119]: "데모에서는 에너지를 소모하지 않습니다 (정식: 최대 5 · 12분당 1 회복 · 보스전 무료)"
    - generic [ref=e120]:
      - button "대장간" [ref=e121] [cursor=pointer]
      - button "도감" [ref=e122] [cursor=pointer]
      - button "랭킹" [ref=e123] [cursor=pointer]
      - generic [ref=e124]:
        - generic [ref=e125]: 에피소드 1 · 이지
        - button "입장" [active] [ref=e126] [cursor=pointer]
```

# Test source

```ts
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
  158 |       expect(d.buttons, `버튼 ${d.buttons}개 (하드룰 ≤3)`).toBeLessThanOrEqual(3);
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
> 170 |       expect(d.buttons, `버튼 ${d.buttons}개 (하드룰 ≤3)`).toBeLessThanOrEqual(3);
      |                                                      ^ Error: 버튼 10개 (하드룰 ≤3)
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