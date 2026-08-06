import { auth } from '../state/storage';
import type { ItemView } from '../ui/components';

/**
 * 협동 파티 클라이언트. 소유: P3 (기획/260806_스토리기획_리셋.md §7)
 *
 * 서버는 우체부다 — 여기서도 상태는 최소만 든다: 연결 하나, 리스너 목록 하나.
 * 끊기면 EventSource 가 알아서 재접속하고, 파티가 죽었으면 partner-left 가 온다.
 */

export type PartyEventType =
  | 'matched'
  | 'chat'
  | 'drop'
  | 'equip'
  | 'signal'
  | 'smith-view'
  | 'partner-left';

export interface PartyEvent {
  type: PartyEventType;
  from?: string;
  payload?: unknown;
  // matched 전용
  partyId?: string;
  role?: 'hero' | 'smith';
  partnerNick?: string;
  episodeId?: number;
  difficulty?: string;
  reason?: 'left' | 'gone';
}

type Listener = (ev: PartyEvent) => void;

let es: EventSource | null = null;
const listeners = new Set<Listener>();

function headers(): Record<string, string> {
  const token = auth.getToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export const partyClient = {
  /** SSE 연결. 이미 연결돼 있으면 재사용 */
  connect(): void {
    if (es !== null) return;
    const token = auth.getToken();
    if (!token) return;
    es = new EventSource(`/api/party/stream?token=${encodeURIComponent(token)}`);
    es.onmessage = (m) => {
      try {
        const ev = JSON.parse(m.data) as PartyEvent;
        for (const l of [...listeners]) l(ev);
      } catch {
        /* ping 등 — 무시 */
      }
    };
  },

  disconnect(): void {
    es?.close();
    es = null;
  },

  on(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  async queue(
    role: 'hero' | 'smith',
    episodeId: number,
    difficulty: string,
  ): Promise<PartyEvent | { status: 'queued' }> {
    const res = await fetch('/api/party/queue', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ role, episodeId, difficulty }),
    });
    if (!res.ok) throw new Error(`queue_${res.status}`);
    return (await res.json()) as PartyEvent | { status: 'queued' };
  },

  async cancel(): Promise<void> {
    await fetch('/api/party/queue', { method: 'DELETE', headers: headers() }).catch(() => {});
  },

  /** 파티 상대에게 이벤트를 보낸다. 실패는 조용히 삼킨다 — 게임이 멈추면 안 된다 */
  send(
    type: 'chat' | 'drop' | 'equip' | 'signal' | 'smith-view' | 'leave',
    payload?: unknown,
  ): void {
    void fetch('/api/party/event', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ type, payload }),
    }).catch(() => {});
  },

  sendChat(text: string): void {
    partyClient.send('chat', { text: text.slice(0, 300) });
  },

  sendDrop(item: ItemView): void {
    partyClient.send('drop', { item });
  },

  /** 매칭 직후 — 지금까지 주운 것 전부를 대장장이에게 한 번에 넘긴다 */
  sendDropBatch(items: ItemView[]): void {
    if (items.length > 0) partyClient.send('drop', { items });
  },

  sendEquip(item: ItemView): void {
    partyClient.send('equip', { item });
  },

  leave(): void {
    partyClient.send('leave');
  },
};
