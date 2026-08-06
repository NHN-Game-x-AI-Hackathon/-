import { NICK_MAX } from '@shared/types';
import Phaser from 'phaser';
import { ApiError, api } from '../net/api';
import { auth } from '../state/storage';
import { escapeHtml, overlay } from '../ui/Overlay';
import { introSeen, openIntro } from '../ui/screens/Intro';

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
        .ti-or {
          display:flex; align-items:center; gap:12px;
          margin:18px 0 12px; font-size:12px; color:#6f6555; letter-spacing:.12em;
        }
        .ti-or::before, .ti-or::after { content:''; flex:1; height:1px; background:#2e2820; }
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

          <button id="guest"
            style="width:100%;padding:14px;font-size:17px;font-weight:700;border:0;
                   border-radius:9px;background:#c9a227;color:#1a1613;cursor:pointer">
            바로 시작
          </button>

          <div class="ti-or">또는 이름을 새기고</div>

          <input id="nick" maxlength="${NICK_MAX}" placeholder="닉네임 (선택)"
            autocomplete="off" spellcheck="false"
            style="width:100%;padding:12px 15px;font-size:15px;border-radius:9px;
                   border:1px solid #4a4034;background:#1d1913;color:#e8e3da;outline:none" />

          <div id="err" style="color:#d9705f;font-size:13px;min-height:19px;margin:8px 0 2px">
            ${errorKo ? escapeHtml(errorKo) : ''}
          </div>

          <button id="go"
            style="width:100%;padding:11px;font-size:14px;font-weight:700;cursor:pointer;
                   border-radius:9px;border:1px solid #8a7b62;background:transparent;color:#c2b7a3">
            이 이름으로 시작
          </button>

          <p style="color:#6f6555;font-size:12px;margin-top:16px;line-height:1.6">
            계정도 비밀번호도 없습니다. 진행은 이 브라우저에 저장되어
            다음에 열어도 이어서 합니다. 이름은 랭킹과 각인에 그대로 남습니다.
          </p>

          <button id="ti-code-toggle"
            style="background:none;border:0;cursor:pointer;margin-top:6px;
                   color:#8a7f6d;font-size:12px;text-decoration:underline;text-underline-offset:3px">
            다른 기기에서 하던 계정이 있나요? — 복귀 코드로 이어하기
          </button>
          <div id="ti-code-row" style="display:none;margin-top:10px">
            <input id="code" placeholder="로비 · 계정 화면에서 복사한 복귀 코드"
              autocomplete="off" spellcheck="false"
              style="width:100%;padding:11px 15px;font-size:13px;border-radius:9px;
                     border:1px solid #4a4034;background:#1d1913;color:#e8e3da;outline:none;
                     font-family:ui-monospace,monospace" />
            <button id="code-go"
              style="width:100%;margin-top:8px;padding:10px;font-size:13px;font-weight:700;cursor:pointer;
                     border-radius:9px;border:1px solid #8a7b62;background:transparent;color:#c2b7a3">
              이 코드로 이어하기
            </button>
          </div>
        </div>
      </div>
    `);
    if (!node) return;

    const input = node.querySelector<HTMLInputElement>('#nick');
    const button = node.querySelector<HTMLButtonElement>('#go');
    const guest = node.querySelector<HTMLButtonElement>('#guest');
    const err = node.querySelector<HTMLDivElement>('#err');
    if (!input || !button || !guest || !err) return;

    // 포커스는 [바로 시작]에 — Enter 한 번이면 게임이다. 이름은 원하는 사람만 적는다
    guest.focus();

    const create = async (nick: string, busy: HTMLButtonElement, idleKo: string): Promise<void> => {
      guest.disabled = true;
      button.disabled = true;
      busy.textContent = '화로에 불 올리는 중…';
      try {
        const res = await api.signUp(nick);
        auth.save(res.token, res.nick);
        this.enterGame(res.nick, true); // 새 영혼 — 프롤로그를 튼다
      } catch (e) {
        guest.disabled = false;
        button.disabled = false;
        busy.textContent = idleKo;
        err.textContent =
          e instanceof ApiError
            ? e.messageKo
            : '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.';
      }
    };

    const submit = (): void => {
      const nick = input.value.trim();
      if (!nick) {
        err.textContent = '이름을 적거나, 위의 [바로 시작]을 눌러 주세요.';
        return;
      }
      void create(nick, button, '이 이름으로 시작');
    };

    // 손님 이름 — 대장간 톤의 무명씨. 서버가 #태그를 붙여 겹침을 푼다
    const drifters = ['떠돌이', '무명 야장', '잿손', '뜨내기', '불목하니', '밤손님', '담금장'];
    const startGuest = (): void => {
      const pick = drifters[Math.floor(Math.random() * drifters.length)] ?? '떠돌이';
      void create(pick, guest, '바로 시작');
    };

    guest.addEventListener('click', startGuest);
    button.addEventListener('click', submit);
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') submit();
    });

    // ── 복귀 코드 로그인 — 토큰이 곧 신원이라 서버 변경 없이 "로그인"이 된다
    const codeToggle = node.querySelector<HTMLButtonElement>('#ti-code-toggle');
    const codeRow = node.querySelector<HTMLDivElement>('#ti-code-row');
    const codeInput = node.querySelector<HTMLInputElement>('#code');
    const codeGo = node.querySelector<HTMLButtonElement>('#code-go');
    if (codeToggle && codeRow && codeInput && codeGo) {
      codeToggle.addEventListener('click', () => {
        const open = codeRow.style.display !== 'none';
        codeRow.style.display = open ? 'none' : 'block';
        if (!open) codeInput.focus();
      });

      const resume = async (): Promise<void> => {
        const code = codeInput.value.trim();
        if (!code) {
          err.textContent = '복귀 코드를 붙여넣어 주세요.';
          return;
        }
        codeGo.disabled = true;
        codeGo.textContent = '확인 중…';
        auth.save(code, ''); // api.me() 는 저장된 토큰으로 인증한다
        try {
          const me = await api.me();
          auth.save(code, me.nick);
          this.enterGame(me.nick);
        } catch {
          auth.clear(); // 틀린 코드를 남겨두면 다음 접속까지 401 이 계속된다
          codeGo.disabled = false;
          codeGo.textContent = '이 코드로 이어하기';
          err.textContent =
            '복귀 코드가 올바르지 않습니다. 복사한 그대로 붙여넣었는지 확인해 주세요.';
        }
      };
      codeGo.addEventListener('click', () => void resume());
      codeInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') void resume();
      });
    }
  }

  private enterGame(nick: string, fresh = false): void {
    // 인트로는 새 계정 + 처음 한 번만. 복귀(토큰·코드)에는 절대 틀지 않는다
    if (fresh && !introSeen()) {
      openIntro(() => this.scene.start('Lobby', { nick }));
      return;
    }
    overlay.close();
    this.scene.start('Lobby', { nick });
  }
}
