import type { Difficulty, PlayerProfile } from '@shared/types';
import Phaser from 'phaser';
import { audio } from '../audio/engine';
import { api, flushPendingClears } from '../net/api';
import { type PartyEvent, partyClient } from '../net/party';
import { auth } from '../state/storage';
import { chatSystem, mountChat, unmountChat } from '../ui/chat';
import type { ItemView } from '../ui/components';
import { MOCK_ARCHETYPES, MOCK_NICK, MOCK_PROFILE } from '../ui/mockData';
import {
  addToForgeInventory,
  closeForge,
  forgeSnapshot,
  isForgeOpen,
  openForge,
  pushToForge,
} from '../ui/screens/Forge';
import { resetIntroSeen } from '../ui/screens/Intro';
import { closeInventory, openInventory } from '../ui/screens/Inventory';
import {
  type CoopRole,
  type LobbySelection,
  type RankingSelection,
  closeLobby,
  lobbyToast,
  openLobby,
  setMatchingStatus,
  updateLobby,
  updateRanking,
} from '../ui/screens/Lobby';

/**
 * 로비. 소유: P3 (개발문서/02 §3)
 *
 * 씬은 껍데기다 — 실제 화면은 ui/screens/Lobby.ts 가 HTML 오버레이로 그린다
 * (개발문서/01 §2.2). 여기가 하는 일은 데이터 조달과 씬 전환뿐이다.
 *
 * ⚠ 서버가 죽어도 로비는 반드시 뜬다(GDD §16 "링크를 누르면 게임이 돌아간다").
 *   목 프로필로 먼저 그리고, /api/me 가 돌아오면 그때 갈아끼운다.
 */
export class LobbyScene extends Phaser.Scene {
  private nick = MOCK_NICK;
  private profile: PlayerProfile = MOCK_PROFILE;
  /** 로비 위에 겹쳐 연 화면. 오버레이는 하나뿐이라 로비를 닫았다가 되돌린다 */
  private child: 'forge' | 'codex' | null = null;

  constructor() {
    super('Lobby');
  }

  init(data: { nick?: string }): void {
    this.nick = data?.nick ?? auth.getNick() ?? MOCK_NICK;
    this.profile = MOCK_PROFILE;
    this.child = null;
  }

  create(): void {
    audio.playBgm('lobby'); // 화로가 조용히 숨 쉰다
    this.showLobby();

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.closeAll());
    void this.refresh();
  }

  private showLobby(): void {
    this.child = null;
    openLobby(this.viewData(this.profile), {
      onEnter: (sel) => this.enterStage(sel),
      onForge: () => this.openForgeScreen(),
      onCodex: () => this.openCodexScreen(),
      onRanking: (selection) => this.loadRanking(selection),
      onLogout: () => this.logout(),
      onCoopQueue: (role, sel) => this.coopQueue(role, sel),
      onCoopCancel: () => this.coopCancel(),
      onBuy: (item) => this.buy(item),
    });
  }

  /** 상점 구매 — 성공하면 서버가 준 프로필로 화면을 갈아끼운다 */
  private buy(item: string): void {
    api
      .buy(item)
      .then((res) => {
        this.profile = res.profile;
        updateLobby(this.viewData(res.profile));
        lobbyToast('구매했습니다.');
      })
      .catch(() => lobbyToast('보석이 모자라거나 구매에 실패했습니다.'));
  }

  // ── 협동 (기획 §7) ────────────────────────────

  private offParty: (() => void) | null = null;

  private coopQueue(role: CoopRole, sel: LobbySelection): void {
    partyClient.connect();
    this.offParty?.();
    this.offParty = partyClient.on((ev) => this.onPartyEvent(ev, role));

    partyClient
      .queue(role, sel.episodeId, sel.difficulty)
      .then((res) => {
        // 상대가 이미 기다리고 있었다 — POST 응답으로 즉시 매칭될 수 있다
        const r = res as { status?: string } & PartyEvent;
        if (r.status === 'matched') this.onPartyEvent({ ...r, type: 'matched' }, role);
      })
      .catch(() => {
        setMatchingStatus('매칭 서버에 연결하지 못했습니다 — 취소 후 다시 시도해 주세요.');
      });
  }

  private coopCancel(): void {
    void partyClient.cancel();
    this.offParty?.();
    this.offParty = null;
    partyClient.disconnect();
  }

  private onPartyEvent(ev: PartyEvent, myRole: CoopRole): void {
    if (ev.type !== 'matched') return;
    this.offParty?.();
    this.offParty = null;

    const partner = ev.partnerNick ?? '상대';
    if ((ev.role ?? myRole) === 'hero') {
      // 용사 — 전투 씬으로. 대장간은 대장장이의 것이다
      closeLobby();
      this.scene.start('Stage', {
        nick: this.nick,
        episodeId: ev.episodeId ?? 1,
        difficulty: (ev.difficulty ?? 'easy') as LobbySelection['difficulty'],
        coopPartner: partner,
      });
    } else {
      // 대장장이 — 이동 없이 대장간이 곧 전장이다
      this.openSmithCoop(partner);
    }
  }

  /**
   * 대장장이 협동 화면 — **용사와 같은 4:2 화면을 본다** (260806 피드백).
   * 좌측: 용사의 게임 화면(P2P 스트림 관전). 우측: 대장간/인벤 도크 (I/F 전환).
   * 용사는 인게임만, 대장장이는 도크만 컨트롤한다 — 화면 구성은 동일하다.
   */
  private smithKeyHandler: ((ev: KeyboardEvent) => void) | null = null;

  private openSmithCoop(partner: string): void {
    closeLobby();
    this.child = 'forge';

    // 좌측 = 용사의 화면. 트랙이 오기 전까지는 대기 문구가 서 있는다
    document.body.classList.add('stage-dock', 'smith-coop');
    const host = document.getElementById('game-canvas');
    const video = document.createElement('video');
    video.id = 'coop-view';
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    const waiting = document.createElement('div');
    waiting.id = 'coop-view-wait';
    waiting.innerHTML =
      '⚔<br/>용사의 화면을 기다리는 중…<br/><span>P2P 연결이 막히면 채팅으로 소통해 주세요</span>';
    host?.appendChild(video);
    host?.appendChild(waiting);

    mountChat(partner, {
      polite: true,
      onVideo: (stream) => {
        video.srcObject = stream;
        waiting.remove();
      },
    });

    const cleanup = (): void => {
      window.clearInterval(mirrorTimer);
      this.smithKeyHandler && window.removeEventListener('keydown', this.smithKeyHandler);
      this.smithKeyHandler = null;
      unmountChat();
      partyClient.disconnect();
      document.body.classList.remove('stage-dock', 'smith-coop');
      video.remove();
      document.getElementById('coop-view-wait')?.remove();
    };

    // 이번 협동에서 용사가 흘려보낸 재료의 원장 — 화면 전환과 무관하게 쌓인다
    const drops: ItemView[] = [];
    const takeDrop = (item: ItemView): void => {
      if (!drops.some((v) => v.instance.uid === item.instance.uid)) drops.push(item);
      addToForgeInventory(item); // 대장간이 떠 있으면 픽커에 즉시 보인다
    };

    // 대장장이의 화면·데이터를 용사에게 흘린다 — "무엇을 벼리는 중인지"가 보여야 협동이다
    let lastSnap = '';
    const mirrorTimer = window.setInterval(() => {
      const snap = forgeSnapshot() ?? { screen: 'inv' as const };
      const key = JSON.stringify(snap);
      if (key !== lastSnap) {
        lastSnap = key;
        partyClient.send('smith-view', snap);
      }
    }, 700);

    const off = partyClient.on((ev) => {
      if (ev.type === 'drop') {
        const p = ev.payload as { item?: ItemView; items?: ItemView[] };
        if (p?.item) takeDrop(p.item);
        for (const it of p?.items ?? []) takeDrop(it); // 매칭 직후의 일괄 동기화
      } else if (ev.type === 'partner-left') {
        chatSystem('용사가 떠났습니다 — 협동이 종료됩니다.');
        off();
        cleanup();
        if (this.scene.isActive()) {
          closeForge();
          closeInventory();
          this.child = null;
          this.showLobby();
        }
      }
    });

    const openSmithForge = (): void => {
      openForge({
        nick: this.nick,
        inventory: drops.slice(),
        stackCount: {},
        onForged: (res) => {
          if (res.outcome === 'success' && res.archetype && res.instance) {
            partyClient.sendEquip({ instance: res.instance, archetype: res.archetype });
            chatSystem(`「${res.archetype.name}」 을 벼려 용사에게 입혔습니다.`);
          }
        },
        onClose: () => {
          // 대장장이가 스스로 나감 — 파티를 해산하고 로비로
          partyClient.leave();
          off();
          cleanup();
          if (this.child === 'forge' && this.scene.isActive()) {
            this.child = null;
            this.showLobby();
          }
        },
      });
    };

    // I/F — 대장장이의 도크 전환 (용사와 같은 조작 문법)
    this.smithKeyHandler = (ev: KeyboardEvent) => {
      const ae = document.activeElement;
      if (ae instanceof HTMLInputElement || ae instanceof HTMLTextAreaElement) return;
      const k = ev.key.toLowerCase();
      if (k === 'i') {
        openInventory({
          viewerNick: this.nick,
          items: drops.slice(),
          equipped: { weapon: null, helm: null, chest: null, legs: null },
          onClose: () => openSmithForge(),
        });
      } else if (k === 'f') {
        openSmithForge();
      }
    };
    window.addEventListener('keydown', this.smithKeyHandler);

    openSmithForge();
  }

  /** 토큰을 지우고 타이틀로. 서버에 세션 개념이 없으므로 로컬 삭제가 곧 로그아웃이다 */
  private logout(): void {
    auth.clear();
    resetIntroSeen(); // 다음에 만들 새 계정은 새 영혼 — 프롤로그를 다시 본다
    this.scene.start('Title');
  }

  private loadRanking(selection: RankingSelection): void {
    api
      .ranking(
        selection.kind,
        selection.kind === 'clear_time'
          ? {
              episodeId: selection.episodeId as number,
              difficulty: selection.difficulty as Difficulty,
            }
          : undefined,
      )
      .then((res) => updateRanking(selection, res.rows))
      .catch(() => updateRanking(selection, 'error'));
  }

  /** 대장간(§8). 닫으면 로비로 돌아온다 — 오버레이가 빈 화면으로 남지 않게 */
  private openForgeScreen(slots?: (ItemView | null)[]): void {
    closeLobby();
    this.child = 'forge';
    openForge({
      nick: this.nick,
      slots,
      onClose: () => {
        if (this.child === 'forge' && this.scene.isActive()) this.showLobby();
      },
    });
  }

  /** 인벤·도감(§7.4). [대장간에 넣기]는 대장간으로 넘긴다 */
  private openCodexScreen(): void {
    closeLobby();
    this.child = 'codex';
    openInventory({
      viewerNick: this.nick,
      profile: this.profile,
      onForge: (item) => {
        if (pushToForge(item)) return;
        closeInventory();
        this.openForgeScreen([item]);
      },
      onClose: () => {
        if (this.child === 'codex' && this.scene.isActive()) this.showLobby();
      },
    });
  }

  private closeAll(): void {
    this.child = null;
    if (isForgeOpen()) closeForge();
    closeInventory();
    closeLobby();
  }

  /** 프로필 → 화면이 쓰는 형태. 도감 분모·각인 수는 아직 서버가 주지 않는다 */
  private viewData(profile: PlayerProfile) {
    const nick = this.nick;
    return {
      nick,
      profile: { ...profile, nick },
      catalogTotal: MOCK_ARCHETYPES.length,
      engravedCount: MOCK_ARCHETYPES.filter((a) => a.firstMaker === nick).length,
    };
  }

  private async refresh(): Promise<void> {
    try {
      // 클리어 순간 통신이 실패해 큐에 남은 기록부터 민다 — 그래야 이번 me() 에
      // 해금 상태가 반영된다 ("이지 깼는데 노말이 안 열리는" 재발 방지)
      await flushPendingClears();
      const me = await api.me();
      if (!this.scene.isActive()) return; // 응답 전에 나갔으면 오버레이를 되살리지 않는다
      this.nick = me.nick;
      this.profile = me.profile;
      // 대장간·도감이 위에 떠 있으면 로비는 지금 없다. 돌아올 때 새 프로필로 다시 그려진다
      if (this.child === null) updateLobby(this.viewData(me.profile));
    } catch {
      /* 서버 없이도 로비는 돈다. 목 프로필이 이미 그려져 있다 */
    }
  }

  private enterStage(sel: LobbySelection): void {
    closeLobby();
    this.scene.start('Stage', {
      nick: this.nick,
      episodeId: sel.episodeId,
      difficulty: sel.difficulty,
    });
  }
}
