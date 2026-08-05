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
    // 순수 검정 폼은 SaaS 로그인으로 읽힌다 — 화로 글로우 + 명조 로고로 "지하 대장간"을 먼저 말한다
    const node = overlay.open(`
      <style>
        .ti-wrap { position:relative; min-height:100%; display:flex; align-items:center; justify-content:center; }
        .ti-glow {
          position:fixed; left:0; right:0; bottom:0; height:52vh; pointer-events:none;
          background:
            radial-gradient(58% 90% at 50% 118%, rgba(255,122,26,0.16), transparent 62%),
            radial-gradient(34% 55% at 50% 112%, rgba(255,168,76,0.10), transparent 70%);
        }
        .ti-glow::after {
          content:''; position:absolute; left:50%; bottom:-2px; transform:translateX(-50%);
          width:min(520px, 80vw); height:1px;
          background:linear-gradient(90deg, transparent, rgba(255,140,50,0.55), transparent);
        }
        .ti-mark {
          font-family: var(--font-serif, serif); font-size:15px; letter-spacing:.6em;
          color:#8a7f6d; text-indent:.6em;
        }
        .ti-logo {
          font-family: var(--font-serif, serif); font-weight:700;
          font-size:64px; line-height:1.15; letter-spacing:.04em; margin:14px 0 2px; color:#efe8db;
          text-shadow: 0 0 38px rgba(255,122,26,0.26);
        }
        .ti-sub {
          font-family: var(--font-serif, serif); font-size:15px; letter-spacing:.42em;
          text-indent:.42em; color:#b3a58e; margin:0 0 24px;
        }
        #nick { transition: border-color .16s ease, box-shadow .16s ease; }
        #nick:focus { border-color:#c9a227; box-shadow:0 0 0 3px rgba(201,162,39,0.18); }
      </style>
      <div class="ti-wrap">
        <div class="ti-glow" aria-hidden="true"></div>
        <div style="max-width:420px;width:100%;text-align:center;padding:0 20px;
                    margin-top:-4vh">
          <div class="ti-mark">NAN 2026</div>
          <h1 class="ti-logo">銘</h1>
          <div class="ti-sub">SINSAKKYO</div>
          <p style="color:#a89c88;margin:0 0 30px;font-size:14px;line-height:1.6">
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
