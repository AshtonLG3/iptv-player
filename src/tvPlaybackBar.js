import { createChannelArtwork } from './ui.js?v=20261201p';

const icons = {
  guide: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4m8-4v4M3 10h18m-12 0v11m6-11v11M3 15h18"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  channels: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/>',
  record: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" stroke="none"/>',
  recordings: '<path d="M3 7V5h6l2 2h10v13H3Z"/><path d="m10 10 5 3.5-5 3.5z" fill="currentColor" stroke="none"/>',
  multiview: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14M12 12h9"/>',
  quality: '<path d="M4 18v-4m5 4v-7m5 7V8m5 10V5"/>',
  audio: '<path d="M11 5 6 9H3v6h3l5 4V5Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  captions: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M6 12h4m3 0h5M6 15h7m3 0h2"/>',
  picture: '<path d="M3 9V5h4m10 0h4v4m0 6v4h-4m-10 0H3v-4"/><rect x="8" y="9" width="8" height="6" rx="1"/>',
  favorite: '<path d="M12 20 4.7 13A4.5 4.5 0 0 1 12 7.6a4.5 4.5 0 0 1 7.3 5.4Z"/>',
  'favorite-filled': '<path fill="currentColor" d="M12 20 4.7 13A4.5 4.5 0 0 1 12 7.6a4.5 4.5 0 0 1 7.3 5.4Z"/>',
  play: '<path fill="currentColor" stroke="none" d="M8 4.5v15l12-7.5z"/>',
  pause: '<path d="M9 5v14m6-14v14" stroke-width="3"/>',
  settings: '<path d="m10 3-.6 2.4-1.8 1-2.4-.7-2 3.5 1.8 1.7v2.2l-1.8 1.7 2 3.5 2.4-.7 1.8 1 .6 2.4h4l.6-2.4 1.8-1 2.4.7 2-3.5-1.8-1.7v-2.2l1.8-1.7-2-3.5-2.4.7-1.8-1L14 3Z"/><circle cx="12" cy="12" r="3"/>',
};

export function createTvPlaybackBar({ actions, onChannel }) {
  const element = document.createElement('section');
  element.className = 'tv-playback-bar';
  element.setAttribute('aria-label', 'Playback controls');
  element.hidden = true;
  element.innerHTML = `
    <div class="tv-playback-summary">
      <strong data-tv-current></strong>
      <span data-tv-feedback role="status" aria-live="polite"></span>
    </div>
    <section class="tv-playback-section" aria-label="History">
      <div class="tv-playback-row tv-history-row"></div>
    </section>
    <section class="tv-playback-section tv-playback-actions" aria-label="Actions">
      <div class="tv-playback-row tv-action-row"></div>
    </section>`;
  const history = element.querySelector('.tv-history-row');
  const actionRow = element.querySelector('.tv-action-row');
  const summary = element.querySelector('[data-tv-current]');
  const feedback = element.querySelector('[data-tv-feedback]');
  const controls = actions.map((action) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action.id;
    button.addEventListener('click', action.run);
    actionRow.append(button);
    return { ...action, button };
  });
  let lastHistory = 0;
  let lastAction = 0;

  function available(row) {
    return [...row.querySelectorAll('button:not(:disabled):not([hidden])')];
  }

  function focus(row, index) {
    const items = available(row);
    const control = items[Math.max(0, Math.min(items.length - 1, index))];
    if (!control) return;
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function refresh() {
    for (const control of controls) {
      control.button.hidden = control.visible?.() === false;
      control.button.disabled = control.enabled?.() === false;
      const label = typeof control.label === 'function' ? control.label() : control.label;
      const icon = control.icon?.() || control.id;
      control.button.setAttribute('aria-label', label);
      if (control.button.dataset.icon !== icon) {
        control.button.dataset.icon = icon;
        control.button.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[icon]}</svg>`;
      }
    }
  }

  return {
    element,
    show(current, channels) {
      summary.textContent = current?.name || 'Live TV';
      feedback.textContent = '';
      lastHistory = 0;
      lastAction = 0;
      history.replaceChildren();
      for (const channel of channels) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', channel.name);
        button.append(createChannelArtwork(channel));
        if (channel.url === current?.url) button.setAttribute('aria-current', 'true');
        button.addEventListener('click', () => onChannel(channel));
        history.append(button);
      }
      if (!channels.length) {
        const empty = document.createElement('span');
        empty.textContent = 'Recently watched channels appear here.';
        history.append(empty);
      }
      refresh();
      element.hidden = false;
    },
    hide() { element.hidden = true; },
    refresh() { if (!element.hidden) refresh(); },
    focus() { focus(available(history).length ? history : actionRow, 0); },
    message(text) { feedback.textContent = text; },
    move(key) {
      const active = document.activeElement;
      const inHistory = history.contains(active);
      const row = inHistory ? history : actionRow;
      const position = available(row).indexOf(active);
      if (key === 'ArrowDown') {
        if (inHistory) { lastHistory = Math.max(0, position); focus(actionRow, lastAction); }
      } else if (key === 'ArrowUp') {
        if (!inHistory) { lastAction = Math.max(0, position); focus(history, lastHistory); }
      } else {
        focus(row, Math.max(0, position + (key === 'ArrowLeft' ? -1 : 1)));
      }
    },
  };
}
