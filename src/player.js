import { normalizeQuality, selectQualityLevel } from './quality.js?v=20261201o';
export function createPlayer(videoEl, {
  HlsCtor = (typeof window !== 'undefined' ? window.Hls : undefined),
  androidBridge = globalThis.AndroidDevice,
  nativeEvents = globalThis.window,
  startupTimeoutMs = 30000,
  timers = { set: (callback, delay) => setTimeout(callback, delay), clear: (id) => clearTimeout(id) },
} = {}) {
  let hls = null;
  let nativeErrorListener = null;
  let errorHandler = () => {};
  let playSession = 0;
  let suspended = false;
  let startupTimer = null;
  let startupListener = null;
  let quality = 'auto';
  let nativeRequest = null;
  let nativePlaying = false;
  let captionsEnabled = false;

  function receiveNativeState(event) {
    const state = event.detail;
    if (!nativeRequest || state?.session !== playSession) return;
    const wasPlaying = nativePlaying;
    nativePlaying = Boolean(state.playing) && !suspended;
    if (state.error) { errorHandler(new Error(state.error)); return; }
    if (state.ended) videoEl.dispatchEvent?.(new Event('ended'));
    else if (state.ready && nativePlaying) videoEl.dispatchEvent?.(new Event('playing'));
    else if (!nativePlaying && (wasPlaying || state.ready)) videoEl.dispatchEvent?.(new Event('pause'));
  }
  nativeEvents?.addEventListener?.('rugare-native-playback', receiveNativeState);

  function clearStartupTimeout() {
    if (startupTimer !== null) timers.clear(startupTimer);
    startupTimer = null;
    if (startupListener) videoEl.removeEventListener('playing', startupListener);
    startupListener = null;
  }

  function watchStartup(session, fail) {
    clearStartupTimeout();
    startupListener = clearStartupTimeout;
    videoEl.addEventListener('playing', startupListener, { once: true });
    startupTimer = timers.set(() => {
      clearStartupTimeout();
      if (session === playSession && !suspended) fail(new Error(`Stream did not start within ${startupTimeoutMs / 1000} seconds`));
    }, startupTimeoutMs);
    startupTimer?.unref?.();
  }

  function onError(handler) {
    errorHandler = handler;
  }

  function stop() {
    if (nativeRequest) androidBridge.stopChannel?.();
    nativeRequest = null;
    nativePlaying = false;
    suspended = false;
    playSession += 1;
    cleanupPlayback();
  }

  function destroy() {
    stop();
    nativeEvents?.removeEventListener?.('rugare-native-playback', receiveNativeState);
  }

  function suspend() {
    clearStartupTimeout();
    suspended = true;
    if (nativeRequest) androidBridge.pauseChannel?.();
    nativePlaying = false;
    videoEl.pause?.();
    videoEl.muted = true;
    videoEl.volume = 0;
    hls?.stopLoad?.();
  }

  function resume() {
    suspended = false;
    if (nativeRequest) {
      androidBridge.resumeChannel?.();
      return Promise.resolve();
    }
    videoEl.muted = false;
    videoEl.volume = 1;
    hls?.startLoad?.(-1);
    return videoEl.play?.();
  }

  // Native HLS may expose embedded captions; keep every text track off.
  function disableTextTracks() {
    const tracks = videoEl.textTracks;
    if (!tracks) return;
    for (let i = 0; i < tracks.length; i += 1) tracks[i].mode = 'disabled';
    if (!tracks.onaddtrack) tracks.onaddtrack = (event) => {
      if (!captionsEnabled) event.track.mode = 'disabled';
    };
  }

  function cleanupPlayback() {
    clearStartupTimeout();
    if (hls) {
      hls.destroy();
      hls = null;
    }
    if (nativeErrorListener) {
      videoEl.removeEventListener('error', nativeErrorListener);
      nativeErrorListener = null;
    }
    videoEl.removeAttribute('src');
    videoEl.load?.();
  }

  function play(sources, options = {}) {
    quality = normalizeQuality(options.quality);
    suspended = false;
    captionsEnabled = false;
    videoEl.muted = Boolean(options.muted);
    videoEl.volume = 1;
    playSession += 1;
    const session = playSession;
    const allUrls = normalizeSources(sources);
    const urls = globalThis.location?.protocol === 'https:' && globalThis.location?.hostname !== 'appassets.androidplatform.net'
      ? allUrls.filter((url) => !/^http:/i.test(url)) : allUrls;
    cleanupPlayback();

    if (nativeRequest) androidBridge.stopChannel?.();
    nativeRequest = null;
    nativePlaying = false;
    if (typeof androidBridge?.playChannel === 'function' && allUrls.length && options.nativePlayback !== false) {
      nativeRequest = [JSON.stringify(allUrls), options.title || 'Rugare TV', quality, session];
      try {
        androidBridge.playChannel(...nativeRequest);
      } catch (error) {
        nativeRequest = null;
        errorHandler(error);
      }
      return;
    }

    if (!urls.length) {
      errorHandler(new Error(allUrls.length ? 'HTTP stream blocked on secure page' : 'No stream URL is available for this channel'));
      return;
    }

    trySource(urls, 0, session, []);
  }

  function trySource(urls, index, session, errors) {
    if (session !== playSession || suspended) return;
    if (index >= urls.length) {
      const lastError = errors[errors.length - 1];
      errorHandler(lastError || new Error('No playable stream source was found'));
      return;
    }

    const url = urls[index];
    tryNativeThenHls(url, session, (error) => {
      if (error?.name === 'NotAllowedError' || error?.name === 'AbortError') {
        errorHandler(error);
        return;
      }
      trySource(urls, index + 1, session, [...errors, error]);
    });
  }

  function tryNativeThenHls(url, session, next) {
    if (/\.(mp4|webm)(?:[?#]|$)/i.test(url)) {
      playNative(url, session, next);
      return;
    }
    if (quality !== 'auto' && HlsCtor?.isSupported()) {
      playWithHls(url, session, next);
      return;
    }
    if (canPlayNativeHls()) {
      playNative(url, session, (nativeError) => {
        if (nativeError?.name === 'NotAllowedError' || nativeError?.name === 'AbortError') {
          next(nativeError);
          return;
        }
        if (HlsCtor && HlsCtor.isSupported()) {
          playWithHls(url, session, (hlsError) => next(hlsError || nativeError));
          return;
        }
        next(nativeError);
      });
      return;
    }

    if (HlsCtor && HlsCtor.isSupported()) {
      playWithHls(url, session, next);
      return;
    }

    next(new Error('HLS playback is not supported in this browser'));
  }

  function canPlayNativeHls() {
    return ['application/vnd.apple.mpegurl', 'application/x-mpegURL', 'audio/x-mpegurl']
      .some((type) => Boolean(videoEl.canPlayType(type)));
  }

  function playNative(url, session, onFailure) {
    let failed = false;

    const fail = (error) => {
      if (failed || session !== playSession) return;
      failed = true;
      clearStartupTimeout();
      if (nativeErrorListener) {
        videoEl.removeEventListener('error', nativeErrorListener);
        nativeErrorListener = null;
      }
      onFailure(error);
    };

    videoEl.src = url;
    disableTextTracks();
    nativeErrorListener = () => fail(new Error('Native playback failed'));
    videoEl.addEventListener('error', nativeErrorListener, { once: true });
    watchStartup(session, fail);
    videoEl.play().catch(fail);
  }

  function playWithHls(url, session, onFailure) {
    cleanupPlayback();

    let recoveredNetworkError = false;
    let recoveredMediaError = false;
    let failed = false;

    const fail = (error) => {
      if (failed || session !== playSession) return;
      failed = true;
      if (error?.name === 'NotAllowedError') clearStartupTimeout();
      else cleanupPlayback();
      onFailure(error);
    };

    hls = new HlsCtor({
      startLevel: -1,
      capLevelToPlayerSize: quality === 'auto',
      maxBufferLength: 30,
      subtitleDisplay: false,
    });
    hls.on(HlsCtor.Events.ERROR, (_event, data) => {
      if (!data || !data.fatal) return;

      if (isNetworkError(data) && !recoveredNetworkError && typeof hls.startLoad === 'function') {
        recoveredNetworkError = true;
        hls.startLoad();
        return;
      }

      if (isMediaError(data) && !recoveredMediaError && typeof hls.recoverMediaError === 'function') {
        recoveredMediaError = true;
        hls.recoverMediaError();
        return;
      }

      fail(new Error(data.details || 'HLS playback failed'));
    });
    hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
      if (suspended) return;
      const level = selectQualityLevel(hls.levels, quality);
      if (level >= 0) {
        if (quality === 'high') hls.currentLevel = level;
        else hls.autoLevelCapping = level;
      }
      videoEl.play().catch(fail);
    });
    hls.loadSource(url);
    hls.attachMedia(videoEl);
    watchStartup(session, fail);
  }

  function normalizeSources(sources) {
    const urls = Array.isArray(sources) ? sources : [sources];
    return [...new Set(urls.filter(Boolean).map((url) => String(url).trim()).filter(Boolean))];
  }

  function isNetworkError(data) {
    return data.type === HlsCtor.ErrorTypes?.NETWORK_ERROR || data.type === 'networkError';
  }

  function isMediaError(data) {
    return data.type === HlsCtor.ErrorTypes?.MEDIA_ERROR || data.type === 'mediaError';
  }

  function pause() {
    if (nativeRequest) {
      nativePlaying = false;
      androidBridge.pauseChannel?.();
    } else videoEl.pause?.();
  }

  function isPlaying() {
    return nativeRequest ? nativePlaying : !videoEl.paused && !videoEl.ended;
  }

  function toggleCaptions() {
    if (nativeRequest) {
      androidBridge.toggleChannelCaptions?.();
      return '';
    }
    const track = Array.from(videoEl.textTracks || [])
      .find((item) => ['captions', 'subtitles'].includes(item.kind));
    if (hls?.subtitleTracks?.length) {
      captionsEnabled = !captionsEnabled;
      hls.subtitleDisplay = captionsEnabled;
      hls.subtitleTrack = captionsEnabled ? 0 : -1;
    } else if (track) {
      captionsEnabled = !captionsEnabled;
      track.mode = captionsEnabled ? 'showing' : 'disabled';
    } else return 'This feed has no selectable captions.';
    return captionsEnabled ? 'Captions on' : 'Captions off';
  }

  function cycleAudio() {
    if (nativeRequest) {
      androidBridge.cycleChannelAudio?.();
      return '';
    }
    const tracks = hls?.audioTracks || [];
    if (tracks.length < 2) return 'This feed has one audio track.';
    const next = (hls.audioTrack + 1) % tracks.length;
    hls.audioTrack = next;
    return tracks[next].name || tracks[next].lang || `Audio track ${next + 1}`;
  }

  return { play, onError, stop, destroy, suspend, resume, pause, isPlaying, toggleCaptions, cycleAudio };
}
