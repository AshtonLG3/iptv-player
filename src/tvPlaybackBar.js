import { createChannelArtwork } from './ui.js?v=20261201j';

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
      <h2>History</h2>
      <div class="tv-playback-row tv-history-row"></div>
    </section>
    <section class="tv-playback-section tv-playback-actions" aria-label="Actions">
      <h2>Playback</h2>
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
      control.button.textContent = typeof control.label === 'function' ? control.label() : control.label;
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
