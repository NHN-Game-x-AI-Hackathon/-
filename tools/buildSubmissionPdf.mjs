import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
/**
 * 제출 문서 HTML → PDF.
 *
 * pandoc / wkhtmltopdf 가 이 환경에 없어서, 이미 설치된 Playwright 의 Chromium 으로 찍는다.
 * 어차피 게임을 E2E 로 검증하는 그 브라우저다 — 의존성을 새로 늘리지 않는다.
 *
 *   node tools/buildSubmissionPdf.mjs   (SinSakKyo 안에서 실행 — Playwright 해석 때문)
 */
import { chromium } from '@playwright/test';

const here = resolve(dirname(fileURLToPath(import.meta.url)), '../../제출물');

const DOCS = [
  ['1_게임소개및설명', '명(銘) — 게임 소개 및 설명 문서'],
  ['2_AI활용기술문서', '명(銘) — AI 활용 기술 문서'],
  ['3_팀원롤기술서', '명(銘) — 팀원 롤 기술서'],
];

const browser = await chromium.launch();
const page = await browser.newPage();

for (const [base, title] of DOCS) {
  const src = resolve(here, `${base}.html`);
  await page.goto(pathToFileURL(src).href, { waitUntil: 'networkidle' });
  await page.emulateMedia({ media: 'print' });
  await page.pdf({
    path: resolve(here, `${base}.pdf`),
    format: 'A4',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    // 표지에는 푸터가 없어야 해서 1페이지는 여백으로 밀어낸다 — CSS 로는 못 막는다
    footerTemplate: `<div style="width:100%;font-size:7.5pt;color:#9a8f7f;
      font-family:'Malgun Gothic',sans-serif;padding:0 15mm;display:flex;
      justify-content:space-between;">
      <span>${title}</span><span class="pageNumber"></span></div>`,
    margin: { top: '16mm', right: '15mm', bottom: '18mm', left: '15mm' },
  });
  console.log(`✓ ${base}.pdf`);
}

await browser.close();
