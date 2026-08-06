import { partyClient } from '../net/party';
import { escapeHtml } from './Overlay';

/**
 * 협동 채팅 위젯 + 보이스. 소유: P3
 *
 * 오버레이(#ui-overlay)와 독립인 고정 위젯이다 — 용사의 도크가 대장간을 보여주는 동안에도,
 * 대장장이의 화면이 벼리기 중일 때도 채팅은 떠 있어야 한다.
 *
 * 보이스는 **기본 꺼짐**(기획 §7). 켜면 WebRTC P2P 를 시도한다 — 시그널링은 파티 SSE 를
 * 그대로 쓴다(서버는 우체부). NAT 뚫기가 실패할 수 있으므로 실패해도 채팅은 살아 있다.
 */

let root: HTMLDivElement | null = null;
let voiceOn = false;
let pc: RTCPeerConnection | null = null;
let localStream: MediaStream | null = null;
let offParty: (() => void) | null = null;

function log(html: string): void {
  const list = root?.querySelector<HTMLElement>('#chat-log');
  if (!list) return;
  const row = document.createElement('div');
  row.className = 'chat-row';
  row.innerHTML = html;
  list.appendChild(row);
  while (list.children.length > 60) list.firstChild?.remove();
  list.scrollTop = list.scrollHeight;
}

export function chatSystem(textKo: string): void {
  log(`<span class="chat-sys">${escapeHtml(textKo)}</span>`);
}

export function chatMessage(from: string, text: string): void {
  log(`<b class="chat-from">${escapeHtml(from)}</b> ${escapeHtml(text)}`);
}

// ── 보이스 (WebRTC P2P · 오디오만) ─────────────

async function ensurePeer(): Promise<RTCPeerConnection> {
  if (pc) return pc;
  pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  pc.onicecandidate = (e) => {
    if (e.candidate) partyClient.send('signal', { ice: e.candidate.toJSON() });
  };
  pc.ontrack = (e) => {
    let audio = document.getElementById('coop-voice') as HTMLAudioElement | null;
    if (!audio) {
      audio = document.createElement('audio');
      audio.id = 'coop-voice';
      audio.autoplay = true;
      document.body.appendChild(audio);
    }
    audio.srcObject = e.streams[0] ?? null;
  };
  return pc;
}

async function startVoice(): Promise<void> {
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const peer = await ensurePeer();
  for (const track of localStream.getTracks()) peer.addTrack(track, localStream);
  const offer = await peer.createOffer();
  await peer.setLocalDescription(offer);
  partyClient.send('signal', { sdp: peer.localDescription });
}

function stopVoice(): void {
  for (const t of localStream?.getTracks() ?? []) t.stop();
  localStream = null;
  pc?.close();
  pc = null;
  document.getElementById('coop-voice')?.remove();
  partyClient.send('signal', { off: true });
}

/** 상대의 시그널 처리. 상대가 켰는데 내가 꺼져 있으면 수신 전용으로 응답한다 */
async function onSignal(payload: unknown): Promise<void> {
  const p = payload as {
    sdp?: RTCSessionDescriptionInit;
    ice?: RTCIceCandidateInit;
    off?: boolean;
  };
  try {
    if (p.off) {
      chatSystem('상대가 보이스를 껐습니다.');
      return;
    }
    const peer = await ensurePeer();
    if (p.sdp) {
      await peer.setRemoteDescription(p.sdp);
      if (p.sdp.type === 'offer') {
        if (voiceOn && localStream) {
          // 이미 내 트랙이 붙어 있다 — 답만 만든다
        }
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        partyClient.send('signal', { sdp: peer.localDescription });
        if (!voiceOn)
          chatSystem('상대가 보이스를 켰습니다 — 듣기만 합니다. 🎙 버튼으로 참여하세요.');
      }
    } else if (p.ice) {
      await peer.addIceCandidate(p.ice);
    }
  } catch {
    chatSystem('보이스 연결에 실패했습니다 — 채팅을 이용해 주세요.');
  }
}

// ── 마운트 ─────────────────────────────────────

export function mountChat(partnerNick: string): void {
  if (root) unmountChat();
  root = document.createElement('div');
  root.id = 'coop-chat';
  root.innerHTML = `
    <div class="chat-head">
      <span class="chat-title">⚒⚔ ${escapeHtml(partnerNick)}</span>
      <button id="chat-voice" title="보이스 — 기본 꺼짐">🎙 끔</button>
      <button id="chat-fold" title="접기">▁</button>
    </div>
    <div id="chat-log" class="chat-log"></div>
    <form id="chat-form" class="chat-form" autocomplete="off">
      <input id="chat-input" maxlength="300" placeholder="메시지…" />
      <button type="submit">전송</button>
    </form>`;
  document.body.appendChild(root);

  const form = root.querySelector<HTMLFormElement>('#chat-form');
  const input = root.querySelector<HTMLInputElement>('#chat-input');
  form?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = input?.value.trim() ?? '';
    if (!text) return;
    partyClient.sendChat(text);
    chatMessage('나', text);
    if (input) input.value = '';
    input?.blur(); // 채팅 후 곧장 조작으로 — 포커스가 남으면 방향키를 먹는다
  });
  // 게임 키 입력과의 충돌 방지 — 입력창에 있을 때만 키를 삼킨다
  input?.addEventListener('keydown', (ev) => ev.stopPropagation());

  const voiceBtn = root.querySelector<HTMLButtonElement>('#chat-voice');
  voiceBtn?.addEventListener('click', () => {
    if (!voiceOn) {
      voiceOn = true;
      voiceBtn.textContent = '🎙 켬';
      chatSystem('보이스를 켰습니다 — 연결을 시도합니다.');
      startVoice().catch(() => {
        voiceOn = false;
        voiceBtn.textContent = '🎙 끔';
        chatSystem('마이크를 열 수 없습니다 — 권한을 확인해 주세요.');
      });
    } else {
      voiceOn = false;
      voiceBtn.textContent = '🎙 끔';
      stopVoice();
      chatSystem('보이스를 껐습니다.');
    }
  });

  root.querySelector<HTMLButtonElement>('#chat-fold')?.addEventListener('click', () => {
    root?.classList.toggle('is-folded');
  });

  offParty = partyClient.on((ev) => {
    if (ev.type === 'chat') {
      const text = (ev.payload as { text?: string })?.text ?? '';
      chatMessage(ev.from ?? '상대', text);
    } else if (ev.type === 'signal') {
      void onSignal(ev.payload);
    }
  });

  chatSystem(`${partnerNick} 님과 연결됐습니다. 보이스는 기본 꺼짐입니다.`);
}

export function unmountChat(): void {
  offParty?.();
  offParty = null;
  if (voiceOn) stopVoice();
  voiceOn = false;
  root?.remove();
  root = null;
}
