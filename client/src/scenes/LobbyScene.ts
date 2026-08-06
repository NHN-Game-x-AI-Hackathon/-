import type { PlayerProfile } from '@shared/types';
import Phaser from 'phaser';
import { api, flushPendingClears } from '../net/api';
import { auth } from '../state/storage';
import type { ItemView } from '../ui/components';
import { MOCK_ARCHETYPES, MOCK_NICK, MOCK_PROFILE } from '../ui/mockData';
import { closeForge, isForgeOpen, openForge, pushToForge } from '../ui/screens/Forge';
import { closeInventory, openInventory } from '../ui/screens/Inventory';
import {
  type LobbySelection,
  closeLobby,
  openLobby,
  openRankingView,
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
      onRanking: () => this.openRankingScreen(),
      onLogout: () => this.logout(),
    });
  }

  /** 토큰을 지우고 타이틀로. 서버에 세션 개념이 없으므로 로컬 삭제가 곧 로그아웃이다 */
  private logout(): void {
    auth.clear();
    this.scene.start('Title');
  }

  /** 최초 발견 랭킹 (결정 2). 로비 패널 안에서 갈아끼우므로 오버레이 전환이 없다 */
  private openRankingScreen(): void {
    openRankingView();
    api
      .ranking()
      .then((res) => updateRanking(res.rows))
      .catch(() => updateRanking('error'));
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
