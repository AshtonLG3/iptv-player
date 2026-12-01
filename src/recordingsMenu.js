const recordingIcons = {
  Play: '<svg aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" d="M8 4.5v15l12-7.5z"/></svg>',
  Delete: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6"/></svg>',
};

export function createRecordingsMenu({ bridge, getChannels, getCurrentChannel, sourcesFor, onInstant, onClose }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'recordings-dialog';
  dialog.setAttribute('aria-labelledby', 'recordings-title');
  dialog.innerHTML = `
    <header><h2 id="recordings-title">Recordings</h2><button type="button" data-close>Close</button></header>
    <div class="recording-quick-actions" hidden>
      <button type="button" data-instant>Record now</button>
      <button type="button" data-options>Recording options</button>
    </div>
    <form>
      <label>Find a live channel <input type="search" placeholder="Search channels" autocomplete="off"></label>
      <label>Channel <select name="channel" required></select></label>
      <div class="recording-time">
        <label>Start <select name="when"><option value="now">Now</option><option value="later">Schedule</option></select></label>
        <label data-start-time hidden>Date and time <input name="start" type="datetime-local"></label>
        <label>Duration (minutes) <input name="minutes" type="number" min="1" max="180" value="60" required></label>
      </div>
      <button type="button" data-permission hidden>Allow exact alarms</button>
      <button type="submit">Start recording</button>
      <p role="status" aria-live="polite" data-feedback></p>
    </form>
    <h3 data-activity-title>Recording activity</h3>
    <p role="status" data-library-feedback></p>
    <ul data-recording-list></ul>
    <p class="recording-location">Files save in Downloads → Rugare TV.</p>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const search = form.querySelector('input[type="search"]');
  const channel = form.elements.channel;
  const when = form.elements.when;
  const start = form.elements.start;
  const duration = form.elements.minutes;
  const submit = form.querySelector('[type="submit"]');
  const permission = form.querySelector('[data-permission]');
  const feedback = form.querySelector('[data-feedback]');
  const libraryFeedback = dialog.querySelector('[data-library-feedback]');
  const activity = dialog.querySelector('[data-recording-list]');
  const activityTitle = dialog.querySelector('[data-activity-title]');
  const closeButton = dialog.querySelector('[data-close]');
  const quickActions = dialog.querySelector('.recording-quick-actions');
  const instantButton = quickActions.querySelector('[data-instant]');
  const recordingLocation = dialog.querySelector('.recording-location');
  const states = {
    scheduled: 'Scheduled', starting: 'Starting', recording: 'Recording', saving: 'Saving',
    saved: 'Saved', missed: 'Missed', failed: 'Failed', cancelled: 'Cancelled',
  };
  let interval;
  let lastList = null;
  let pendingRequest = null;
  let confirmation = null;
  let touchEdit = null;
  let mode = 'combined';
  let lastControl = closeButton;
  let libraryActionPending = false;

  function formKey() {
    return JSON.stringify([channel.value, when.value, start.value, duration.value]);
  }

  function confirmed() {
    return confirmation?.key === formKey();
  }

  function updateChannels(preferred = channel.value) {
    const terms = search.value.toLowerCase().trim();
    const channels = getChannels();
    const selected = channels.find((entry) => entry.url === preferred);
    const options = channels.filter((entry) => entry.name.toLowerCase().includes(terms)).slice(0, 100);
    if (!terms && selected && !options.includes(selected)) options.unshift(selected);
    channel.replaceChildren(...options.map((entry) => new Option(entry.name, entry.url)));
    if (options.some((entry) => entry.url === preferred)) channel.value = preferred;
  }

  function updateForm() {
    const scheduled = when.value === 'later';
    start.closest('label').hidden = !scheduled;
    start.required = scheduled;
    const canSchedule = bridge.canScheduleRecordings();
    permission.hidden = !scheduled || canSchedule;
    submit.disabled = Boolean(pendingRequest) || confirmed() || !permission.hidden || !channel.value;
    submit.textContent = pendingRequest ? 'Saving request…' : confirmed() ? 'Recording scheduled'
      : scheduled ? 'Schedule recording' : 'Start recording';
    return canSchedule;
  }

  function refresh() {
    const canSchedule = updateForm();
    const raw = bridge.listRecordings(mode !== 'record');
    const listed = JSON.parse(raw);
    if (mode === 'quick') {
      const active = listed.find(({state}) => ['starting', 'recording', 'saving'].includes(state));
      instantButton.textContent = active?.state === 'starting' ? 'Starting recording…'
        : active?.state === 'saving' ? 'Saving recording…' : active ? 'Stop recording' : 'Record now';
      instantButton.disabled = active ? active.state !== 'recording' : !getCurrentChannel();
      return;
    }
    const snapshot = `${canSchedule}:${raw}`;
    if (snapshot === lastList) return;
    lastList = snapshot;
    const focus = activity.contains(document.activeElement) ? { ...document.activeElement.dataset } : null;
    const jobs = listed.filter(({ state }) => {
      if (mode === 'library') return state === 'saved';
      if (mode === 'record') return state !== 'saved';
      return true;
    }).sort((a, b) => b.start - a.start);
    activity.replaceChildren();
    if (!jobs.length) {
      const empty = document.createElement('li');
      empty.textContent = mode === 'record' ? 'No recording jobs yet.' : 'No saved recordings yet.';
      activity.append(empty);
    }
    for (const job of jobs) {
      const row = document.createElement('li');
      row.dataset.state = job.state;
      const info = document.createElement('div');
      info.className = 'recording-info';
      const label = document.createElement('strong');
      label.textContent = job.title;
      const detail = document.createElement('small');
      const state = job.state === 'scheduled' && !canSchedule
        ? 'Exact alarms permission needed' : states[job.state] || job.state;
      const date = job.start ? new Date(job.start).toLocaleString() : '';
      detail.textContent = [state, date, job.minutes ? `${job.minutes} min` : ''].filter(Boolean).join(' · ');
      info.append(label, detail);
      if (job.message && job.state !== 'scheduled' && job.state !== 'saved') {
        const message = document.createElement('small');
        message.textContent = job.message;
        info.append(message);
      }
      row.append(info);
      const action = {
        scheduled: ['Cancel schedule', () => bridge.stopRecordingJob(job.id)],
        starting: ['Stop recording', () => bridge.stopRecordingJob(job.id)],
        recording: ['Stop recording', () => bridge.stopRecordingJob(job.id)],
        failed: ['Dismiss', () => bridge.dismissRecordingJob(job.id)],
        missed: ['Dismiss', () => bridge.dismissRecordingJob(job.id)],
        cancelled: ['Dismiss', () => bridge.dismissRecordingJob(job.id)],
      }[job.state];
      const actions = job.state === 'saved' ? [
        ['Play', () => bridge.openRecording(job.id)],
        ['Delete', () => bridge.confirmDeleteRecording(job.id, job.title)],
      ] : action ? [action] : [];
      const buttons = document.createElement('div');
      buttons.className = 'recording-actions';
      for (const [name, run] of actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.job = job.id;
        button.dataset.action = name;
        if (job.state === 'saved') button.innerHTML = recordingIcons[name];
        else button.textContent = name;
        button.setAttribute('aria-label', `${name} · ${job.title}`);
        button.addEventListener('click', () => {
          if (job.state === 'scheduled' && job.start === confirmation?.timestamp
              && job.title === confirmation.title) {
            confirmation = null;
            feedback.textContent = '';
          }
          libraryFeedback.textContent = '';
          if (job.state === 'saved') libraryActionPending = true;
          run();
          if (job.state !== 'saved') window.setTimeout(() => { if (dialog.open) refresh(); }, 200);
        });
        buttons.append(button);
      }
      if (actions.length) row.append(buttons);
      activity.append(row);
    }
    if (focus) (Array.from(activity.querySelectorAll('button'))
      .find((button) => button.dataset.job === focus.job && button.dataset.action === focus.action)
      || closeButton).focus();
  }

  closeButton.addEventListener('click', () => dialog.close());
  instantButton.addEventListener('click', () => {
    dialog.close();
    onInstant?.();
  });
  quickActions.querySelector('[data-options]').addEventListener('click', () => {
    setMode('record');
    when.focus();
  });
  dialog.addEventListener('focusin', ({ target }) => {
    if (target.matches('input,select,button')) lastControl = target;
  });
  dialog.addEventListener('close', () => {
    clearInterval(interval);
    onClose?.();
  });
  dialog.addEventListener('pointerdown', (event) => {
    const field = event.target;
    if (event.pointerType !== 'touch' || !field.matches('input[type="search"], input[type="number"]')
        || field === document.activeElement) return;
    touchEdit = { field, id: event.pointerId, x: event.clientX, y: event.clientY };
    // Defer text focus until release so a swipe can scroll the dialog without opening the keyboard.
    event.preventDefault();
  });
  dialog.addEventListener('pointercancel', () => { touchEdit = null; });
  dialog.addEventListener('pointerup', (event) => {
    const edit = touchEdit;
    touchEdit = null;
    if (edit?.id === event.pointerId && event.target === edit.field
        && Math.hypot(event.clientX - edit.x, event.clientY - edit.y) < 8) {
      edit.field.focus({ preventScroll: true });
    }
  });
  search.addEventListener('input', () => updateChannels(''));
  function onEdit() {
    if (!pendingRequest) feedback.textContent = confirmed() ? confirmation.text : '';
    updateForm();
  }
  form.addEventListener('input', onEdit);
  form.addEventListener('change', onEdit);
  permission.addEventListener('click', () => bridge.requestRecordingAlarms());
  window.addEventListener('rugare-recording-library-focus', () => {
    libraryActionPending = false;
    if (dialog.open) (lastControl.isConnected ? lastControl : closeButton).focus();
  });
  window.addEventListener('rugare-recording-library-result', ({ detail }) => {
    libraryActionPending = false;
    if (!dialog.open) return;
    libraryFeedback.textContent = detail;
    refresh();
  });
  window.addEventListener('rugare-recording-result', ({ detail }) => {
    const request = pendingRequest;
    pendingRequest = null;
    if (!detail && request?.timestamp) {
      const text = `${request.title} is scheduled for ${new Date(request.timestamp).toLocaleString()} (${request.minutes} min).`;
      confirmation = { ...request, text };
      feedback.textContent = text;
    } else {
      feedback.textContent = detail || (request ? 'Recording request started.' : '');
    }
    if (dialog.open) refresh();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (pendingRequest || confirmed()) return;
    const entry = getChannels().find((item) => item.url === channel.value);
    if (!entry) return;
    const timestamp = when.value === 'later' ? new Date(start.value).getTime() : 0;
    if (when.value === 'later' && (!Number.isFinite(timestamp) || timestamp <= Date.now())) {
      feedback.textContent = 'Choose a date and time in the future.';
      start.focus();
      return;
    }
    const minutes = Number(duration.value);
    pendingRequest = { key: formKey(), title: entry.name, timestamp, minutes };
    feedback.textContent = '';
    updateForm();
    bridge.createRecording(entry.name, JSON.stringify(sourcesFor(entry)), timestamp, minutes);
  });

  function setMode(nextMode) {
    mode = nextMode;
    dialog.dataset.mode = mode;
    const quick = mode === 'quick';
    quickActions.hidden = !quick;
    form.hidden = quick || mode === 'library';
    dialog.querySelector('#recordings-title').textContent = mode === 'record' || quick ? 'Record' : 'Recordings';
    activityTitle.hidden = quick || mode === 'library';
    activityTitle.textContent = mode === 'record' ? 'Recording jobs' : 'Recording activity';
    activity.hidden = quick;
    recordingLocation.hidden = quick;
    lastList = null;
    search.value = '';
    libraryFeedback.textContent = '';
    updateChannels(getCurrentChannel()?.url || '');
    feedback.textContent = confirmed() ? confirmation.text : '';
    refresh();
  }

  return {
    isOpen: () => dialog.open,
    isLibraryOpen: () => dialog.open && mode === 'library',
    canAutoClose: () => !libraryActionPending,
    open(nextMode = 'combined') {
      if (dialog.open) return;
      libraryActionPending = false;
      setMode(nextMode);
      dialog.showModal();
      (mode === 'quick' && !instantButton.disabled ? instantButton : closeButton).focus();
      interval = window.setInterval(refresh, 1000);
    },
    close() { if (dialog.open) dialog.close(); },
    moveFocus(key) {
      const focused = document.activeElement;
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const sibling = key === 'ArrowLeft' ? focused.previousElementSibling : focused.nextElementSibling;
        if (!focused.closest('.recording-actions') || !sibling) return false;
        sibling.focus();
        return true;
      }
      const deleteColumn = focused.dataset.action === 'Delete';
      const controls = Array.from(dialog.querySelectorAll('input,select,button'))
        .filter((control) => !control.disabled && control.getClientRects().length
          && control.dataset.action !== (deleteColumn ? 'Play' : 'Delete'));
      const current = controls.indexOf(focused);
      const direction = key === 'ArrowUp' ? -1 : 1;
      const target = controls[(current + direction + controls.length) % controls.length];
      target?.focus();
      return true;
    },
  };
}
