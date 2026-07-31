/**
 * HTML 오버레이 공통. 소유: P3
 *
 * UI는 Phaser가 아니라 DOM으로 만든다 (개발문서/01 §2.2).
 * 검색·스크롤·입력 폼이 공짜로 따라오고, 3×3 드래그앤드롭도 훨씬 싸다.
 */

const el = () => document.getElementById('ui-overlay') as HTMLDivElement | null;

export const overlay = {
  open(html: string): HTMLDivElement | null {
    const node = el();
    if (!node) return null;
    node.innerHTML = html;
    node.classList.add('open');
    return node;
  },

  close(): void {
    const node = el();
    if (!node) return;
    node.classList.remove('open');
    node.innerHTML = '';
  },

  isOpen(): boolean {
    return el()?.classList.contains('open') ?? false;
  },
};

/** 사용자 입력을 HTML에 넣기 전에 반드시 거친다 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
