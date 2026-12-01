export function createRecordingsMenu({ bridge, getChannels, getCurrentChannel, sourcesFor }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'recordings-dialog';
  dialog.setAttribute('aria-labelledby', 'recordings-title');
  dialog.innerHTML = `
    <header><h2 id="recordings-title">Recordings</h2><button type="button" data-close>Close</button></header>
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
    <h3>Recording activity</h3>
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
  const activity = dialog.querySelector('[data-recording-list]');
  const closeButton = dialog.querySelector('[data-close]');
  const states = {
    scheduled: 'Scheduled', starting: 'Starting', recording: 'Recording', saving: 'Saving',
    saved: 'Saved', missed: 'Missed', failed: 'Failed', cancelled: 'Cancelled',
  };
  let interval;
  let lastList = null;
  let submitting = false;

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
    submit.disabled = submitting || !permission.hidden || !channel.value;
    submit.textContent = scheduled ? 'Schedule recording' : 'Start recording';
    return canSchedule;
  }

  function refresh() {
    const canSchedule = updateForm();
    const raw = bridge.listRecordings();
    const snapshot = `${canSchedule}:${raw}`;
    if (snapshot === lastList) return;
    lastList = snapshot;
    const focus = activity.contains(document.activeElement) ? document.activeElement.dataset.job : null;
    const jobs = JSON.parse(raw);
    activity.replaceChildren();
    if (!jobs.length) {
      const empty = document.createElement('li');
      empty.textContent = 'No recordings yet.';
      activity.append(empty);
    }
    for (const job of jobs) {
      const row = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = job.title;
      const detail = document.createElement('small');
      const state = job.state === 'scheduled' && !canSchedule
        ? 'Exact alarms permission needed' : states[job.state] || job.state;
      detail.textContent = `${state} · ${new Date(job.start).toLocaleString()} · ${job.minutes} min`;
      row.append(label, detail);
      if (job.message && job.state !== 'scheduled') {
        const message = document.createElement('small');
        message.textContent = job.message;
        row.append(message);
      }
      const action = {
        scheduled: ['Cancel schedule', () => bridge.stopRecordingJob(job.id)],
        starting: ['Stop recording', () => bridge.stopRecordingJob(job.id)],
        recording: ['Stop recording', () => bridge.stopRecordingJob(job.id)],
        saved: ['Play recording', () => bridge.openRecording(job.id)],
      }[job.state];
      if (action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.job = job.id;
        button.textContent = action[0];
        button.setAttribute('aria-label', `${action[0]} · ${job.title}`);
        button.addEventListener('click', () => {
          action[1]();
          if (job.state !== 'saved') window.setTimeout(() => { if (dialog.open) refresh(); }, 200);
        });
        row.append(button);
      }
      activity.append(row);
    }
    if (focus) (Array.from(activity.querySelectorAll('button'))
      .find((button) => button.dataset.job === focus) || closeButton).focus();
  }

  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => clearInterval(interval));
  search.addEventListener('input', () => { updateChannels(''); updateForm(); });
  channel.addEventListener('change', updateForm);
  when.addEventListener('change', updateForm);
  permission.addEventListener('click', () => bridge.requestRecordingAlarms());
  window.addEventListener('rugare-recording-result', ({ detail }) => {
    feedback.textContent = detail || (submitting
      ? (when.value === 'later' ? 'Recording scheduled.' : 'Recording request started.') : '');
    submitting = false;
    if (dialog.open) refresh();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submitting) return;
    const entry = getChannels().find((item) => item.url === channel.value);
    if (!entry) return;
    const timestamp = when.value === 'later' ? new Date(start.value).getTime() : 0;
    if (when.value === 'later' && (!Number.isFinite(timestamp) || timestamp <= Date.now())) {
      feedback.textContent = 'Choose a date and time in the future.';
      start.focus();
      return;
    }
    submitting = true;
    feedback.textContent = '';
    updateForm();
    bridge.createRecording(entry.name, JSON.stringify(sourcesFor(entry)), timestamp, Number(duration.value));
  });

  return {
    isOpen: () => dialog.open,
    open() {
      if (dialog.open) return;
      search.value = '';
      feedback.textContent = '';
      submitting = false;
      updateChannels(getCurrentChannel()?.url || '');
      dialog.showModal();
      refresh();
      closeButton.focus();
      interval = window.setInterval(refresh, 1000);
    },
    close() { if (dialog.open) dialog.close(); },
    moveFocus(direction) {
      const controls = Array.from(dialog.querySelectorAll('input,select,button'))
        .filter((control) => !control.disabled && control.getClientRects().length);
      const current = controls.indexOf(document.activeElement);
      const target = controls[(current + direction + controls.length) % controls.length];
      target?.focus();
    },
  };
}
