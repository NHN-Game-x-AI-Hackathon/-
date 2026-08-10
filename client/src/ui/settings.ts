import { type AudioSettings, audio } from '../audio/engine';

/**
 * 사운드 설정 조각. 소유: P3 (260810)
 *
 * 로비(☰ 메뉴)와 인게임(ESC → 설정)이 **같은 마크업**을 쓴다.
 * 두 곳에 각각 만들면 한쪽만 고쳐지고, 플레이어는 "아까 그 화면과 다르다"고 느낀다.
 *
 * 이벤트는 위임으로 받는다 — 화면이 다시 그려져도 리스너를 다시 달 필요가 없다.
 */

export function soundSettingsHtml(): string {
  const s = audio.current;
  const row = (
    key: 'bgm' | 'sfx',
    labelKo: string,
    on: boolean,
    vol: number,
    descKo: string,
  ): string => `
    <div class="snd-row">
      <div class="snd-row__head">
        <span class="snd-row__name">${labelKo}</span>
        <button class="snd-toggle${on ? ' is-on' : ''}" data-act="snd-toggle" data-key="${key}"
          role="switch" aria-checked="${on}">
          <span class="snd-toggle__knob"></span>
          <span class="snd-toggle__label">${on ? '켜짐' : '꺼짐'}</span>
        </button>
      </div>
      <input class="snd-range" type="range" min="0" max="100" step="5"
        value="${Math.round(vol * 100)}" data-act="snd-vol" data-key="${key}"
        aria-label="${labelKo} 볼륨"${on ? '' : ' disabled'} />
      <div class="snd-row__desc">${descKo}</div>
    </div>`;

  return `<div class="snd">
    ${row('bgm', '배경음', s.bgmOn, s.bgmVolume, '화로의 드론과 망치질 박자. 장면마다 색이 다릅니다')}
    ${row('sfx', '효과음', s.sfxOn, s.sfxVolume, '타격·처치·드랍·벼리기')}
  </div>`;
}

/**
 * 설정 조각의 클릭·입력을 처리한다. 처리했으면 true 를 돌려주므로
 * 호출부는 그때만 다시 그리면 된다.
 */
export function handleSoundSettingEvent(target: HTMLElement): AudioSettings | null {
  const el = target.closest<HTMLElement>('[data-act^="snd-"]');
  if (!el) return null;
  const key = el.dataset.key === 'sfx' ? 'sfx' : 'bgm';

  if (el.dataset.act === 'snd-toggle') {
    const cur = audio.current;
    const next = key === 'bgm' ? !cur.bgmOn : !cur.sfxOn;
    const out = audio.set(key === 'bgm' ? { bgmOn: next } : { sfxOn: next });
    if (next) audio.sfx('ui'); // 켠 순간 소리로 확인시킨다
    return out;
  }

  if (el.dataset.act === 'snd-vol' && el instanceof HTMLInputElement) {
    const v = Number(el.value) / 100;
    const out = audio.set(key === 'bgm' ? { bgmVolume: v } : { sfxVolume: v });
    if (key === 'sfx') audio.sfx('ui'); // 지금 크기가 이 정도다
    return out;
  }
  return null;
}

/** 토글·라벨만 갱신한다 — 슬라이더를 잡고 있는 손에서 DOM 을 빼앗지 않기 위해 */
export function refreshSoundSettings(root: ParentNode): void {
  const s = audio.current;
  for (const key of ['bgm', 'sfx'] as const) {
    const on = key === 'bgm' ? s.bgmOn : s.sfxOn;
    const btn = root.querySelector<HTMLElement>(`[data-act="snd-toggle"][data-key="${key}"]`);
    if (btn) {
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-checked', String(on));
      const label = btn.querySelector('.snd-toggle__label');
      if (label) label.textContent = on ? '켜짐' : '꺼짐';
    }
    const range = root.querySelector<HTMLInputElement>(`[data-act="snd-vol"][data-key="${key}"]`);
    if (range) range.disabled = !on;
  }
}
