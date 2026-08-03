import { NICK_MAX } from '@shared/types';
import Phaser from 'phaser';
import { ApiError, api } from '../net/api';
import { auth } from '../state/storage';
import { escapeHtml, overlay } from '../ui/Overlay';

/**
 * 타이틀 · 로그인. 소유: P3
 *
 * 비밀번호가 없는 것은 의도다. 심사자는 링크를 눌러 즉시 플레이해야 한다.
 * 토큰이 있으면 이 화면을 아예 건너뛴다.
 */
export class TitleScene extends Phaser.Scene {
  constructor() {
    super('Title');
  }

  create(): void {
    void this.boot();
  }

  private async boot(): Promise<void> {
    // 저장된 토큰이 있으면 자동 복귀 — 화면을 보여주지 않는다
    if (auth.getToken()) {
      try {
        const me = await api.me();
        this.enterGame(me.nick);
        return;
      } catch {
        auth.clear(); // 만료·서버 교체 등 → 새로 만든다
      }
    }
    this.showForm();
  }

  private showForm(errorKo?: string): void {
    const node = overlay.open(`
      <div style="max-width:420px;margin:14vh auto;text-align:center">
        <div style="font-size:13px;letter-spacing:.32em;color:#8a7f6d">NAN 2026</div>
        <h1 style="font-size:38px;margin:10px 0 6px;font-weight:700">SinSakKyo</h1>
        <p style="color:#a89c88;margin:0 0 26px;font-size:14px;line-height:1.6">
          AI가 벼리는 장비, 처음 찾아낸 사람의 이름이 새겨집니다.
        </p>

        <input id="nick" maxlength="${NICK_MAX}" placeholder="닉네임"
          autocomplete="off" spellcheck="false"
          style="width:100%;padding:13px 15px;font-size:16px;border-radius:9px;
                 border:1px solid #4a4034;background:#1d1913;color:#e8e3da;outline:none" />

        <div id="err" style="color:#d9705f;font-size:13px;min-height:19px;margin:9px 0 3px">
          ${errorKo ? escapeHtml(errorKo) : ''}
        </div>

        <button id="go"
          style="width:100%;padding:13px;font-size:16px;font-weight:700;border:0;
                 border-radius:9px;background:#c9a227;color:#1a1613;cursor:pointer">
          시작하기
        </button>

        <p style="color:#6f6555;font-size:12px;margin-top:16px;line-height:1.6">
          비밀번호가 없습니다. 이 브라우저에 자동으로 기억됩니다.
        </p>
      </div>
    `);
    if (!node) return;

    const input = node.querySelector<HTMLInputElement>('#nick');
    const button = node.querySelector<HTMLButtonElement>('#go');
    const err = node.querySelector<HTMLDivElement>('#err');
    if (!input || !button || !err) return;

    input.focus();

    const submit = async (): Promise<void> => {
      const nick = input.value.trim();
      if (!nick) {
        err.textContent = '닉네임을 입력해 주세요.';
        return;
      }
      button.disabled = true;
      button.textContent = '만드는 중…';

      try {
        const res = await api.signUp(nick);
        auth.save(res.token, res.nick);
        this.enterGame(res.nick);
      } catch (e) {
        button.disabled = false;
        button.textContent = '시작하기';
        err.textContent =
          e instanceof ApiError
            ? e.messageKo
            : '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.';
      }
    };

    button.addEventListener('click', () => void submit());
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') void submit();
    });
  }

  private enterGame(nick: string): void {
    overlay.close();
    this.scene.start('Lobby', { nick });
  }
}
