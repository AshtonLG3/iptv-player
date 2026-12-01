const MAX_BYTES = 256 * 1024 * 1024;
const MAX_DURATION_MS = 60 * 60 * 1000;

export function createRecording({ video, bridge, nativePlayback, onState }) {
  const capture = video.captureStream || video.mozCaptureStream;
  const supported = nativePlayback
    ? bridge?.canRecordChannels?.() === true
    : typeof capture === 'function' && typeof MediaRecorder === 'function';
  let state = 'idle';
  let recorder;

  function update(nextState, message) {
    state = nextState;
    onState(state, message);
  }

  if (nativePlayback && supported) {
    window.addEventListener('rugare-recording', ({ detail }) => update(detail.state, detail.message));
  }

  function start(title) {
    if (!supported || state !== 'idle') return;
    if (nativePlayback) {
      update('starting', 'Starting recording…');
      bridge.startRecording();
      return;
    }

    let stream;
    try {
      if (video.mediaKeys) throw new Error();
      stream = capture.call(video);
      if (!stream.getVideoTracks().some((track) => track.readyState === 'live')) throw new Error();
      const active = new MediaRecorder(stream);
      const chunks = [];
      let bytes = 0;
      let failed = false;
      let timer;
      active.addEventListener('dataavailable', ({ data }) => {
        if (!data.size) return;
        chunks.push(data);
        bytes += data.size;
        if (bytes >= MAX_BYTES) stop();
      });
      active.addEventListener('error', () => {
        failed = true;
        stop();
      });
      active.addEventListener('stop', () => {
        clearTimeout(timer);
        stream.getTracks().forEach((track) => track.stop());
        recorder = null;
        if (failed || !bytes) {
          update('idle', failed ? 'Recording could not be saved.' : 'No video was recorded.');
          return;
        }
        const type = active.mimeType || chunks[0].type || 'video/webm';
        const extension = type.startsWith('video/mp4') ? 'mp4' : 'webm';
        const date = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
        const safeTitle = (title || 'Live TV').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 60);
        const link = document.createElement('a');
        link.download = `Rugare TV - ${safeTitle || 'Live TV'} - ${date}.${extension}`;
        link.href = URL.createObjectURL(new Blob(chunks, { type }));
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        update('idle', 'Recording download started.');
      }, { once: true });
      active.start(1000);
      recorder = active;
      timer = setTimeout(stop, MAX_DURATION_MS);
      update('recording', 'Recording live channel…');
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      update('idle', 'This channel could not be recorded in this browser.');
    }
  }

  function stop() {
    if (!['starting', 'recording'].includes(state)) return;
    update('saving', 'Saving recording…');
    if (nativePlayback) bridge.stopRecording();
    else if (recorder?.state !== 'inactive') recorder?.stop();
  }

  return { supported, start, stop, get state() { return state; } };
}
