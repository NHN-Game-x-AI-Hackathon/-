/**
 * localStorage 래퍼. 소유: P3
 *
 * 토큰은 여기만 통해 접근한다. 직접 localStorage를 쓰지 말 것 —
 * 나중에 저장소를 바꿔야 할 때 한 파일만 고치면 되도록.
 */

const KEY_TOKEN = 'sinsakkyo.token';
const KEY_NICK = 'sinsakkyo.nick';

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // 시크릿 모드·저장소 차단 환경
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 저장 못 해도 게임은 계속 돌아가야 한다 */
  }
}

export const auth = {
  getToken: (): string | null => safeGet(KEY_TOKEN),
  getNick: (): string | null => safeGet(KEY_NICK),

  save(token: string, nick: string): void {
    safeSet(KEY_TOKEN, token);
    safeSet(KEY_NICK, nick);
  },

  clear(): void {
    try {
      localStorage.removeItem(KEY_TOKEN);
      localStorage.removeItem(KEY_NICK);
    } catch {
      /* noop */
    }
  },
};
