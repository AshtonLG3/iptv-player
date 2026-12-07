import { createOverlayIdle } from './src/overlayIdle.js?v=20261207';
import { createMultiview } from './src/multiview.js?v=20261207';
import { createRecording } from './src/recording.js?v=20261207';
import { createRecordingsMenu } from './src/recordingsMenu.js?v=20261207';
import { createTvPlaybackBar } from './src/tvPlaybackBar.js?v=20261207';
import { normalizeQuality } from './src/quality.js?v=20261207';
import * as playlistModule from './src/playlist.js?v=20261207';
import { groupChannelVariants, getPlaybackSources, describePlaybackError, getMediaSection } from './src/catalog.js?v=20261207';
import {
  COMPATIBLE_PLAYERS,
  CURATED_PLAYLISTS,
  FEATURED_OFFICIAL_SERVICE_IDS,
  OFFICIAL_SERVICES,
} from './src/constants.js?v=20261207';
import {
  createAndroidIntentUrl,
  isAndroidUserAgent,
  resolveShareablePlaylistUrl,
} from './src/playlistAccess.js?v=20261207';
import {
  getCategoryNames,
  getChannelInitials,
  renderApp,
  resolveChannelLogoUrl,
} from './src/ui.js?v=20261207';
import { createPlayer } from './src/player.js?v=20261207';
import { createEpgController } from './src/epg.js?v=20261207';
import { createFullscreenController } from './src/fullscreen.js?v=20261207';
import {
  createChannelRouteIndex,
  getChannelPath,
  getPlayerBasePath,
  getRequestedChannelSlug,
  supportsChannelRoutes,
} from './src/channelRoute.js?v=20261207';
import { updateMediaSession } from './src/mediaSession.js?v=20261207';
import {
  detectTelevision,
  createBackExitPolicy,
  dispatchNativeTvKey,
  getGlobalTvRemoteAction,
  getTvNavigationKey,
  getTvBackPanel,
  getToggledTvPanel,
  getTvHorizontalPanelAction,
  getTvVerticalPanelAction,
  getWrappedFocusIndex,
  shouldActivateTelevisionFromRemote,
} from './src/tvRemote.js?v=20261207';
import {
  getTheme,
  createFavoritesApi,
  setTheme,
  getLastWatched,
  setLastWatched,
  getWatchHistory,
  rememberWatchedChannel,
} from './src/storage.js?v=20261207';

const {
  clearPrivatePlaylist,
  getPrivatePlaylist,
  loadChannels,
  savePrivatePlaylist,
} = playlistModule;

async function main() {
  const root = document.getElementById('app');
  const videoEl = document.getElementById('video');
  const statusEl = document.getElementById('player-status');
  const retryButton = document.getElementById('retry-button');
  const previousChannelButton = document.getElementById('previous-channel-button');
  const playPauseButton = document.getElementById('play-pause-button');
  const nextChannelButton = document.getElementById('next-channel-button');
  const instantRecordButton = document.getElementById('instant-record-button');
  let fullscreenRecordButton = null;
  const recordStatus = document.getElementById('record-status');
  const layoutEl = document.querySelector('.layout');
  const playerPanelEl = document.querySelector('.player-panel');
  const playerFrameEl = document.querySelector('.player-frame');
  const playerPlaceholderEl = document.getElementById('player-placeholder');
  const playerPlaceholderLabel = document.getElementById('player-placeholder-label');
  const websiteLink = document.getElementById('website-link');
  const fullscreenToggle = document.getElementById('fullscreen-toggle');
  const featuredServiceList = document.getElementById('featured-service-list');
  const drawerHandle = document.getElementById('drawer-handle');
  const nowPlayingSummary = document.getElementById('now-playing-summary');
  const nowPlayingLogo = document.getElementById('now-playing-logo');
  const nowPlayingFallback = document.getElementById('now-playing-fallback');
  const nowPlayingState = document.getElementById('now-playing-state');
  const nowPlayingTitle = document.getElementById('now-playing-title');
  const nowPlayingCategory = document.getElementById('now-playing-category');
  const nowPlayingFavorite = document.getElementById('now-playing-favorite');
  const settingsToggle = document.getElementById('settings-toggle');
  const playerOrientationToggle = document.getElementById('player-orientation-toggle');
  const playerHud = document.getElementById('player-hud');
  const playerHudLogo = document.getElementById('player-hud-logo');
  const playerHudFallback = document.getElementById('player-hud-fallback');
  const playerHudTitle = document.getElementById('player-hud-title');
  const playerHudMeta = document.getElementById('player-hud-meta');
  const programmeGuide = document.getElementById('programme-guide');
  const landscapeDrawerQuery = window.matchMedia('(orientation: landscape) and (max-height: 540px)');
  const mobileFullscreenQuery = window.matchMedia('(orientation: landscape)');
  const officialServiceById = Object.fromEntries(OFFICIAL_SERVICES.map((service) => [service.id, service]));
  const vlcAndroid = COMPATIBLE_PLAYERS.find((playerLink) => playerLink.id === 'vlc-android');
  const CHANNEL_NAV_AUTO_HIDE_MS = 2600;
  const RECORD_DOUBLE_TAP_MS = 350;
  let touchStartX = 0;
  let touchStartY = 0;
  let channelDrawerGestureStarted = false;
  let channelNavHideTimer = null;
  let touchControlsRevealTimer = null;
  let channelTuneTimer = null;
  let playerPlaceholderTimer = null;
  let currentChannelHasPlayed = false;
  let playerHudHideTimer = null;
  let appView = null;
  let currentChannel = null;
  let catalog = [];
  const epg = createEpgController({ storage: window.localStorage, androidBridge: window.AndroidDevice });
  epg.start();
  let visibleChannels = [];
  let channelRoutes = createChannelRouteIndex([]);
  let tvPanel = 'none';
  let syncingTvPanel = false;
  const androidDeviceBridge = globalThis.AndroidDevice;
  const usesNativeChannelPlayer = typeof androidDeviceBridge?.playChannel === 'function';
  let returnToPlaybackBar = false;
  const recordingsMenu = typeof androidDeviceBridge?.createRecording === 'function'
    && androidDeviceBridge.canRecordChannels?.()
    ? createRecordingsMenu({
      bridge: androidDeviceBridge,
      getChannels: () => catalog.filter((channel) => getMediaSection(channel) === 'live'),
      getCurrentChannel: () => currentChannel,
      sourcesFor: (channel) => getPlaybackSources(channel, qualityApi.get()),
      onInstant: toggleInstantRecording,
      onClose: () => {
        if (returnToPlaybackBar) setTvPanel('playback', { showHud: false });
        returnToPlaybackBar = false;
      },
    }) : null;
  function openRecordings(mode = isTvMode ? 'library' : 'combined') {
    backExit.reset();
    returnToPlaybackBar = tvPanel === 'playback';
    if (isTvMode) setTvPanel('none', { showHud: false });
    else appView?.setMenuOpen(false);
    recordingsMenu?.open(mode);
    overlayIdle.activity();
  }
  let recordStatusTimer;
  let activeRecording = null;
  let instantRequestPending = false;
  function hasRecordableChannel() {
    return Boolean(currentChannel && getMediaSection(currentChannel) === 'live');
  }

  function showRecordingStatus(message) {
    clearTimeout(recordStatusTimer);
    recordStatus.textContent = message;
    recordStatusTimer = window.setTimeout(() => { recordStatus.textContent = ''; }, 6000);
  }

  function refreshRecordingShortcut(notify = true) {
    if (!recordingsMenu) return;
    const jobs = JSON.parse(androidDeviceBridge.listRecordings(false));
    const previous = activeRecording;
    activeRecording = jobs.find(({state}) => ['starting', 'recording', 'saving'].includes(state)) || null;
    const labels = {
      starting: 'Starting recording',
      recording: 'Stop recording',
      saving: 'Saving recording',
    };
    const label = activeRecording ? `${labels[activeRecording.state]} · ${activeRecording.title}` : 'Record now';
    for (const button of [instantRecordButton, fullscreenRecordButton]) {
      if (!button) continue;
      button.hidden = isTvMode || (!activeRecording && !hasRecordableChannel());
      button.disabled = instantRequestPending || Boolean(activeRecording && activeRecording.state !== 'recording');
      button.dataset.recording = String(Boolean(activeRecording));
      button.setAttribute('aria-label', label);
      button.title = label;
    }
    if (notify && previous && !activeRecording) {
      const finished = jobs.find(({id}) => id === previous.id);
      showRecordingStatus(finished?.state === 'saved' ? `Recording saved · ${previous.title}`
        : finished?.message || 'Recording ended.');
    } else if (notify && activeRecording?.state === 'recording' && previous?.state !== 'recording') {
      showRecordingStatus(`Recording · ${activeRecording.title}`);
    }
  }

  function startInstantRecording() {
    if (!recordingsMenu) {
      if (canStartBrowserRecording() && recording.state === 'idle') recording.start(currentChannel.name);
      return;
    }
    if (!recordingsMenu || !hasRecordableChannel() || instantRequestPending) return;
    refreshRecordingShortcut();
    if (activeRecording) {
      showRecordingStatus(`Recording in progress · ${activeRecording.title}`);
      return;
    }
    instantRequestPending = true;
    refreshRecordingShortcut(false);
    showRecordingStatus(`Starting recording · ${currentChannel.name}`);
    androidDeviceBridge.createRecording(currentChannel.name, JSON.stringify(getPlaybackSources(currentChannel, qualityApi.get())), 0, 15);
  }

  function toggleInstantRecording() {
    if (!recordingsMenu) {
      if (recording.state === 'recording') recording.stop();
      else startInstantRecording();
      return;
    }
    refreshRecordingShortcut();
    if (activeRecording?.state === 'recording') {
      androidDeviceBridge.stopRecordingJob(activeRecording.id);
      showRecordingStatus(`Saving recording · ${activeRecording.title}`);
    } else if (!activeRecording) startInstantRecording();
  }

  instantRecordButton.addEventListener('click', toggleInstantRecording);
  window.addEventListener('rugare-recording-result', ({detail}) => {
    if (instantRequestPending && detail) showRecordingStatus(detail);
    instantRequestPending = false;
    refreshRecordingShortcut();
  });
  const recording = createRecording({
    video: videoEl,
    onState(state, message) {
      clearTimeout(recordStatusTimer);
      recordStatus.textContent = message;
      updateRecordButton();
      tvPlayback.refresh();
      if (state === 'idle') {
        recordStatusTimer = window.setTimeout(() => { recordStatus.textContent = ''; }, 10000);
      }
    },
  });
  function canStartBrowserRecording() {
    return !usesNativeChannelPlayer && recording.supported && hasRecordableChannel()
      && currentChannelHasPlayed && statusEl.hidden && player.isPlaying();
  }

  function browserRecordingAvailable() {
    return canStartBrowserRecording() || recording.state !== 'idle';
  }

  function updateRecordButton() {
    if (recordingsMenu) return;
    const state = recording.state;
    const label = { recording: 'Stop recording', saving: 'Saving recording' }[state] || 'Record now';
    for (const button of [instantRecordButton, fullscreenRecordButton]) {
      if (!button) continue;
      button.hidden = !browserRecordingAvailable();
      button.disabled = state === 'saving';
      button.dataset.recording = String(state === 'recording');
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  }
  document.documentElement.classList.toggle('native-channel-player', usesNativeChannelPlayer);
  let lastBounds = '';
  function syncNativeBounds() {
    if (!usesNativeChannelPlayer) return;
    const rect = multiview.primaryBounds() || playerFrameEl.getBoundingClientRect();
    const bounds = JSON.stringify({
      left: rect.left, top: rect.top, width: rect.width, height: rect.height,
      viewportWidth: window.innerWidth,
      background: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0d0f12',
      visible: document.documentElement.classList.contains('native-channel-active')
        && document.visibilityState !== 'hidden',
    });
    if (bounds !== lastBounds) {
      lastBounds = bounds;
      androidDeviceBridge.setChannelBounds(bounds);
    }
  }
  if (usesNativeChannelPlayer) {
    new ResizeObserver(syncNativeBounds).observe(playerFrameEl);
    new MutationObserver(syncNativeBounds).observe(document.documentElement, { attributes: true });
    window.addEventListener('resize', syncNativeBounds);
    document.addEventListener('scroll', syncNativeBounds, true);
    document.addEventListener('visibilitychange', syncNativeBounds);
  }
  let isTvMode = detectTelevision({
    bridge: androidDeviceBridge,
    userAgent: navigator.userAgent,
  });
  const televisionDevice = isTvMode;
  const recordingStatusPoll = recordingsMenu ? window.setInterval(refreshRecordingShortcut, 1000) : null;
  let overlayComposing = null;
  const overlayIdle = createOverlayIdle({
    isActive: () => isTvMode && (tvPanel !== 'none' || recordingsMenu?.isLibraryOpen()
      || Boolean(document.getElementById('programme-guide')?.open)),
    canDismiss: () => !document.hidden && !multiview.isOpen() && overlayComposing !== document.activeElement
      && (!recordingsMenu?.isLibraryOpen() || recordingsMenu.canAutoClose()),
    onDismiss: () => {
      backExit.reset();
      if (recordingsMenu?.isLibraryOpen()) {
        returnToPlaybackBar = false;
        recordingsMenu.close();
      }
      appView?.closeQualityOptions();
      for (const detail of root.querySelectorAll('details[open]')) detail.open = false;
      const guide = document.getElementById('programme-guide');
      if (guide) guide.open = false;
      setTvPanel('none', { showHud: false });
      clearTimeout(playerHudHideTimer);
      playerHud.classList.remove('visible');
      playerHud.hidden = true;
    },
  });
  const overlayActivityEvents = ['pointerdown', 'pointermove', 'wheel', 'input', 'change', 'focusin', 'toggle', 'visibilitychange'];
  for (const type of overlayActivityEvents) document.addEventListener(type, overlayIdle.activity, true);
  window.addEventListener('rugare-recording-library-focus', overlayIdle.activity);
  function overlayComposition(event) {
    if (event.type === 'compositionstart') overlayComposing = event.target;
    else if (event.target === overlayComposing) overlayComposing = null;
    overlayIdle.activity();
  }
  const overlayCompositionEvents = ['compositionstart', 'compositionend', 'focusout'];
  for (const type of overlayCompositionEvents) document.addEventListener(type, overlayComposition, true);
  const backExit = createBackExitPolicy();
  const channelRouteBase = getPlayerBasePath(window.location.pathname);
  const channelRoutingEnabled = supportsChannelRoutes({
    locationObj: window.location,
    hasAndroidBridge: Boolean(androidDeviceBridge),
  });

  document.documentElement.classList.toggle('tv-mode', isTvMode);
  document.documentElement.classList.toggle('android-app', Boolean(androidDeviceBridge));

  function activateTelevisionMode() {
    if (isTvMode) return;
    isTvMode = true;
    tvPanel = 'none';
    document.documentElement.classList.add('tv-mode');
    fullscreenToggle.hidden = true;
  }

  function openWithAndroidExternalApp(event) {
    suspendCurrentVideo();
    if (typeof androidDeviceBridge?.openOfficialUrl !== 'function') return;
    event.preventDefault();
    androidDeviceBridge.openOfficialUrl(event.currentTarget.href);
  }

  function renderFeaturedServices(container, { showFullNames = false, serviceIds = FEATURED_OFFICIAL_SERVICE_IDS } = {}) {
    if (!container) return;
    container.replaceChildren();
    const services = serviceIds.map((id) => officialServiceById[id]);
    for (const service of services) {
      if (!service) continue;
      if (service.androidOnly && !androidDeviceBridge) continue;
      const link = document.createElement('a');
      link.href = service.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'featured-service-link';
      link.setAttribute('aria-label', `Open ${service.name}`);
      link.title = `${service.name} - ${service.note}`;
      if (service.logo) {
        const logo = document.createElement('img');
        logo.src = service.logo;
        logo.alt = '';
        logo.className = 'featured-service-logo';
        logo.loading = 'eager';
        logo.decoding = 'async';
        logo.addEventListener('error', () => logo.remove(), { once: true });
        link.appendChild(logo);
      } else {
        link.classList.add('text-only');
      }

      const label = document.createElement('span');
      label.className = 'featured-service-label';
      label.textContent = (showFullNames ? service.name : service.shortLabel) || service.name;

      link.appendChild(label);
      link.addEventListener('click', (event) => {
        if (
          service.androidPackage
          && typeof androidDeviceBridge?.openOfficialApp === 'function'
        ) {
          event.preventDefault();
          suspendCurrentVideo();
          androidDeviceBridge.openOfficialApp(
            service.androidPackage,
            service.url,
            service.androidDeepLink || '',
          );
          return;
        }
        openWithAndroidExternalApp(event);
      });
      container.appendChild(link);
    }
  }
  renderFeaturedServices(featuredServiceList);
  websiteLink.addEventListener('click', openWithAndroidExternalApp);

  const fullscreenController = createFullscreenController({
    documentObj: document,
    playerElement: layoutEl,
    videoElement: videoEl,
  });

  function updateFullscreenControl() {
    const active = fullscreenController.isActive();
    fullscreenToggle.setAttribute('aria-label', active ? 'Exit full screen' : 'Enter full screen');
    fullscreenToggle.setAttribute('aria-pressed', String(active));
    fullscreenToggle.title = active ? 'Exit full screen' : 'Full screen';
    playerFrameEl.classList.toggle('is-fullscreen', active);
    if (!televisionDevice) {
      const mobileFullscreen = active || (mobileFullscreenQuery.matches && (Boolean(androidDeviceBridge) || navigator.maxTouchPoints > 0));
      const changed = isTvMode !== mobileFullscreen;
      isTvMode = mobileFullscreen;
      document.documentElement.classList.toggle('tv-mode', mobileFullscreen);
      document.documentElement.classList.toggle('mobile-fullscreen', mobileFullscreen);
      if (changed) {
        backExit.reset();
        delete document.documentElement.dataset.menuPanel;
        if (mobileFullscreen) setTvPanel('none');
        else {
          tvPanel = 'none'; delete document.documentElement.dataset.tvPanel;
          layoutEl.classList.remove('tv-transparent-browse');
          appView?.setMenuOpen(false); setDrawerOpen(false);
        }
      }
    }
  }

  fullscreenToggle.hidden = isTvMode
    || Boolean(androidDeviceBridge)
    || !fullscreenController.isSupported();
  fullscreenToggle.addEventListener('click', async () => {
    try {
      await fullscreenController.toggle();
      updateFullscreenControl();
    } catch {
      statusEl.textContent = 'Full screen is not available in this browser.';
      statusEl.hidden = false;
    }
  });
  document.addEventListener('fullscreenchange', updateFullscreenControl);
  document.addEventListener('webkitfullscreenchange', updateFullscreenControl);
  mobileFullscreenQuery.addEventListener('change', updateFullscreenControl);

  videoEl.removeAttribute('controls');
  videoEl.controls = false;
  videoEl.disablePictureInPicture = true;
  videoEl.tabIndex = -1;
  if (isTvMode) {
    playerPanelEl.tabIndex = -1;
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
  }

  const favoritesApi = createFavoritesApi(window.localStorage);

  const themeApi = {
    get: () => getTheme(window.localStorage),
    set: (theme) => {
      const nextTheme = setTheme(window.localStorage, theme);
      applyTheme(nextTheme);
      return nextTheme;
    },
  };

  function readLocalPlaylistFile(file) {
    if (typeof file?.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener('load', () => resolve(String(reader.result || '')));
      reader.addEventListener('error', () => reject(new Error('The selected file could not be read.')));
      reader.readAsText(file);
    });
  }

  const privatePlaylistApi = androidDeviceBridge ? {
    getInfo: () => {
      const playlist = getPrivatePlaylist(window.localStorage);
      return playlist ? { name: playlist.name, channelCount: playlist.channels.length } : null;
    },
    importFile: async (file) => savePrivatePlaylist(window.localStorage, {
      name: file?.name,
      text: await readLocalPlaylistFile(file),
    }),
    clear: () => clearPrivatePlaylist(window.localStorage),
    reload: () => window.location.reload(),
  } : null;

  const playlistAccessApi = {
    playlists: CURATED_PLAYLISTS,
    compatiblePlayers: COMPATIBLE_PLAYERS,
    privatePlaylist: privatePlaylistApi,
    resolveUrl: (playlist) => resolveShareablePlaylistUrl(playlist, window.location.href),
    canShare: () => Boolean(navigator.share),
    canOpenInApp: () => isAndroidUserAgent(navigator.userAgent),
    copyUrl: copyText,
    sharePlaylist: ({ name, url }) => navigator.share({
      title: name,
      text: `${name} playlist`,
      url,
    }),
    openInApp: (url) => {
      window.location.href = createAndroidIntentUrl(url, vlcAndroid.url);
    },
  };

  applyTheme(themeApi.get());

  function setDrawerOpen(isOpen) {
    layoutEl.classList.toggle('drawer-open', isOpen);
    drawerHandle.setAttribute('aria-expanded', String(isOpen));
    drawerHandle.setAttribute('aria-label', isOpen ? 'Hide channels' : 'Show channels');
    if (isOpen) setChannelNavVisible(false);
  }

  function isLandscapeDrawerActive() {
    return isTvMode || landscapeDrawerQuery.matches;
  }

  function notifyNativeTvPanelState() {
    try {
      if (typeof androidDeviceBridge?.setPanel === 'function') {
        androidDeviceBridge.setPanel(tvPanel);
      } else {
        androidDeviceBridge?.setPanelOpen?.(tvPanel !== 'none');
      }
    } catch {
      // The browser build has no native Android TV state bridge.
    }
  }

  function setTvPanel(panel, { focus = true, overlay = false, showHud = true } = {}) {
    if (!isTvMode) return;

    const nextPanel = [
      'channels',
      'categories',
      'channel-services',
      'settings',
      'playback',
      'guide',
      'services',
      'browse',
      'apps',
      'preferences',
      'countries',
      'favorite',
    ].includes(panel)
      ? panel
      : 'none';
    if (tvPanel === 'guide' || nextPanel === 'guide') programmeGuide.open = nextPanel === 'guide';
    tvPanel = nextPanel;
    if (nextPanel === 'none') overlayComposing = null;
    document.documentElement.dataset.tvPanel = nextPanel;
    layoutEl.classList.toggle('tv-transparent-browse', overlay && ['channels', 'categories'].includes(nextPanel));
    if (showHud && ['none', 'channels', 'categories', 'browse'].includes(nextPanel)) showPlayerHud(currentChannel);
    syncingTvPanel = true;
    setDrawerOpen([
      'channels',
      'categories',
      'channel-services',
      'browse',
    ].includes(nextPanel));
    appView?.setMenuOpen(nextPanel === 'settings' || nextPanel === 'preferences');
    if (nextPanel === 'favorite') updateTvFavorite();
    setChannelNavVisible(nextPanel === 'services');
    if (nextPanel === 'playback') {
      clearTimeout(playerHudHideTimer);
      playerHud.classList.remove('visible');
      playerHud.hidden = true;
      const byUrl = new Map(catalog.map((item) => [item.url, item]));
      tvPlayback.show(currentChannel, getWatchHistory(window.localStorage).map((url) => byUrl.get(url)).filter(Boolean));
    } else tvPlayback.hide();
    syncingTvPanel = false;
    notifyNativeTvPanelState();
    overlayIdle.activity();

    if (!focus) return;
    if (nextPanel === 'playback') {
      tvPlayback.focus();
      return;
    }
    window.requestAnimationFrame(() => {
      if (tvPanel !== nextPanel) return;
      if (nextPanel === 'channels') appView?.focusChannel();
      if (nextPanel === 'categories' || nextPanel === 'browse') appView?.focusCategory();
      if (nextPanel === 'channel-services') appView?.focusChannelService();
      if (nextPanel === 'settings' || nextPanel === 'preferences') appView?.focusMenu();
      if (nextPanel === 'countries') appView?.focusCountry();
      if (nextPanel === 'favorite') tvFavoriteButton.focus();
      if (nextPanel === 'apps') appView?.focusChannelService();
      if (nextPanel === 'guide') programmeGuide.querySelector('summary')?.focus();
      if (nextPanel === 'services') focusFeaturedService();
      if (nextPanel === 'none') playerPanelEl.focus({ preventScroll: true });
    });
  }

  function toggleTvPanel(panel) {
    setTvPanel(getToggledTvPanel(tvPanel, panel));
  }

  drawerHandle.addEventListener('click', () => {
    if (isTvMode) {
      toggleTvPanel('channels');
      return;
    }
    if (isLandscapeDrawerActive()) {
      setDrawerOpen(!layoutEl.classList.contains('drawer-open'));
    }
  });

  layoutEl.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) return;
    touchStartX = event.touches[0].clientX;
    touchStartY = event.touches[0].clientY;
    const playerBounds = playerFrameEl.getBoundingClientRect();
    const touchIsInsidePlayer = touchStartX >= playerBounds.left
      && touchStartX <= playerBounds.right
      && touchStartY >= playerBounds.top
      && touchStartY <= playerBounds.bottom;
    if (touchIsInsidePlayer) showChannelNavFromTouch();
    if (!isLandscapeDrawerActive()) return;
    if (!isTvMode) {
      const videoBounds = videoEl.getBoundingClientRect();
      const swipeZoneWidth = Math.min(Math.max(videoBounds.width * 0.28, 96), 260);
      channelDrawerGestureStarted = !layoutEl.classList.contains('drawer-open')
        && !layoutEl.classList.contains('settings-open')
        && touchStartX >= videoBounds.right - swipeZoneWidth
        && touchStartX <= videoBounds.right
        && touchStartY >= videoBounds.top
        && touchStartY <= videoBounds.bottom;
    }
  }, { capture: true, passive: true });

  layoutEl.addEventListener('touchend', (event) => {
    if (!isLandscapeDrawerActive() || event.changedTouches.length !== 1) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - touchStartX;
    const dy = Math.abs(touch.clientY - touchStartY);
    const drawerIsOpen = layoutEl.classList.contains('drawer-open');

    if (!drawerIsOpen && !isTvMode && channelDrawerGestureStarted && dx < -70 && dy < 60) {
      setDrawerOpen(true);
    } else if (!drawerIsOpen && isTvMode && touchStartX < 36 && dx > 70 && dy < 60) {
      handleTvRemoteAction('left');
    } else if (drawerIsOpen && !isTvMode && dx > 70 && dy < 60) {
      setDrawerOpen(false);
    } else if (drawerIsOpen && isTvMode && dx < -70 && dy < 60) {
      handleTvRemoteAction('right');
    } else if (drawerIsOpen && isTvMode && dx > 70 && dy < 60) {
      handleTvRemoteAction('left');
    }
    channelDrawerGestureStarted = false;
  }, { capture: true, passive: true });

  landscapeDrawerQuery.addEventListener('change', () => {
    if (isTvMode) return;
    setDrawerOpen(false);
    setChannelNavVisible(false);
  });

  const player = createPlayer(videoEl);
  const qualityApi = {
    get: () => normalizeQuality(window.localStorage.getItem('rugare:quality')),
    set: (value) => {
      window.localStorage.setItem('rugare:quality', normalizeQuality(value));
      if (currentChannel) selectChannel(currentChannel, { historyMode: 'none', keepTvPanel: true });
    },
  };
  player.onError((err) => {
    recording.stop();
    renderPlayerError(err);
    statusEl.hidden = false;
    updateRecordButton();
  });

  function showPlayerPlaceholder(label) {
    clearTimeout(playerPlaceholderTimer);
    playerPlaceholderLabel.textContent = label;
    playerPlaceholderEl.hidden = false;
    playerFrameEl.classList.add('awaiting-media');
  }

  window.__ftaIptvTvReturnToChannels = () => setTvPanel('channels');

  function hidePlayerPlaceholder() {
    clearTimeout(playerPlaceholderTimer);
    playerPlaceholderEl.hidden = true;
    playerFrameEl.classList.remove('awaiting-media');
  }

  function scheduleWaitingPlaceholder() {
    if (!currentChannel || !playerPlaceholderEl.hidden || currentChannelHasPlayed) return;
    clearTimeout(playerPlaceholderTimer);
    playerPlaceholderTimer = window.setTimeout(() => {
      showPlayerPlaceholder('Loading channel…');
    }, 250);
  }

  function markCurrentChannelMediaReady() {
    if (!currentChannel) return;
    if (!currentChannelHasPlayed)
      rememberWatchedChannel(window.localStorage, currentChannel.url);
    currentChannelHasPlayed = true;
    hidePlayerPlaceholder();
  }

  videoEl.addEventListener('playing', markCurrentChannelMediaReady);
  videoEl.addEventListener('timeupdate', () => {
    if (!videoEl.paused && videoEl.currentTime > 0) markCurrentChannelMediaReady();
  });
  videoEl.addEventListener('waiting', scheduleWaitingPlaceholder);
  videoEl.addEventListener('stalled', scheduleWaitingPlaceholder);
  videoEl.addEventListener('ended', () => showPlayerPlaceholder('Channel ended'));

  function getOfficialFallback(channel) {
    if (!channel) return null;
    if (channel.tvgId?.split('@')[0] === '1KZNTV.za') return officialServiceById['sabc-1kzn'];
    const name = channel.name.toLowerCase();
    if (name.includes('sabc sport')) return officialServiceById['sabc-sport'];
    if (name.includes('sabc')) return officialServiceById['sabc-plus'];
    if (name.includes('zbc')) return officialServiceById.zplus;
    if (name === 'kozoom billiards') {
      return { name: 'Kozoom live events', url: 'https://tv.kozoom.com/en/tv-channel/live' };
    }
    if (name.includes('e.tv') || name.includes('etv') || name.includes('evod') || name.includes('emovies') || name.includes('eextra')) {
      return officialServiceById.evod;
    }
    return null;
  }

  function renderPlayerError(err) {
    const needsGesture = err?.name === 'NotAllowedError';
    updatePlaybackLabel(needsGesture ? 'Ready' : 'Unavailable');
    showPlayerPlaceholder(needsGesture ? 'Press Play to start' : 'Channel unavailable');
    statusEl.textContent = '';
    statusEl.append(document.createTextNode(describePlaybackError(err, currentChannel)));
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Retry';
    retry.addEventListener('click', () => { if (currentChannel) selectChannel(currentChannel, { historyMode: 'none', keepTvPanel: true }); });
    statusEl.append(document.createTextNode(' '), retry);

    const fallback = getOfficialFallback(currentChannel);
    if (!fallback) return;

    const link = document.createElement('a');
    link.href = fallback.url;
    link.target = '_blank';
    link.rel = 'noopener';
    link.dataset.inAppBrowser = 'true';
    link.textContent = `Open ${fallback.name}`;
    statusEl.append(document.createTextNode('  '));
    statusEl.appendChild(link);
  }

  function getChannelCategory(channel) {
    return getCategoryNames(channel?.category)[0] || 'Live TV';
  }

  function updateArtwork(image, fallback, channel) {
    fallback.textContent = getChannelInitials(channel?.name);
    fallback.hidden = Boolean(channel?.logo);
    image.hidden = !channel?.logo;
    image.onload = () => {
      image.hidden = false;
      fallback.hidden = true;
    };
    image.onerror = () => {
      image.hidden = true;
      fallback.hidden = false;
    };
    image.src = resolveChannelLogoUrl(channel?.logo);
  }

  function updateNowPlayingSummary(channel) {
    if (!channel) {
      nowPlayingSummary.hidden = true;
      return;
    }
    nowPlayingSummary.hidden = false;
    nowPlayingTitle.textContent = channel.name;
    nowPlayingCategory.textContent = getChannelCategory(channel);
    updateArtwork(nowPlayingLogo, nowPlayingFallback, channel);
    const favorite = favoritesApi.isFavorite(channel.url);
    nowPlayingFavorite.textContent = favorite ? '★' : '☆';
    nowPlayingFavorite.classList.toggle('selected', favorite);
    nowPlayingFavorite.setAttribute(
      'aria-label',
      `${favorite ? 'Remove' : 'Add'} ${channel.name} ${favorite ? 'from' : 'to'} favorites`,
    );
  }

  function updatePlaybackLabel(label) {
    nowPlayingState.textContent = label;
  }

  function showPlayerHud(channel) {
    if (!isTvMode || !channel) return;
    clearTimeout(playerHudHideTimer);
    updateArtwork(playerHudLogo, playerHudFallback, channel);
    playerHudTitle.textContent = channel.name;
    playerHudMeta.textContent = `${getChannelCategory(channel)} · Live`;
    playerHud.hidden = false;
    window.requestAnimationFrame(() => playerHud.classList.add('visible'));
    playerHudHideTimer = window.setTimeout(() => {
      if (tvPanel !== 'none') return;
      playerHud.classList.remove('visible');
      window.setTimeout(() => {
        if (!playerHud.classList.contains('visible')) playerHud.hidden = true;
      }, 180);
    }, 3200);
  }

  function syncChannelRoute(channel, historyMode) {
    if (!channelRoutingEnabled) return;
    const slug = channelRoutes.slugByUrl.get(channel.url);
    if (!slug) return;
    document.title = `${channel.name.replace(/\s*\(\d{3,4}[pi]\)\s*$/i, '')} - Rugare TV`;
    if (historyMode === 'none') return;
    const channelPath = getChannelPath(channelRouteBase, slug);
    const historyMethod = historyMode === 'replace' ? 'replaceState' : 'pushState';
    if (window.location.pathname !== channelPath) {
      window.history[historyMethod]({ channelSlug: slug }, '', channelPath);
    }
  }

  function selectChannel(channel, { historyMode = 'push', keepTvPanel = false } = {}) {
    backExit.reset();
    cancelTvRecordClick();
    recording.stop();
    player.suspend();
    currentChannel = channel;
    refreshRecordingShortcut(false);
    epg.setChannel(getMediaSection(channel) === 'live' ? channel : null);
    document.documentElement.classList.toggle('native-channel-active',
      usesNativeChannelPlayer && getMediaSection(channel) === 'live');
    videoEl.controls = getMediaSection(channel) !== 'live';
    currentChannelHasPlayed = false;
    statusEl.hidden = true;
    showPlayerPlaceholder(`Loading ${channel.name.replace(/\s*\(\d{3,4}[pi]\)\s*$/i, '')}…`);
    updateNowPlayingSummary(channel);
    updatePlaybackLabel('Tuning');
    showPlayerHud(channel);
    setLastWatched(window.localStorage, channel.url);
    appView?.setNowPlaying(channel.url);
    syncChannelRoute(channel, historyMode);
    updateChannelNavButtons();
    if (isTvMode) {
      if (!keepTvPanel) setTvPanel('none');
    } else if (isLandscapeDrawerActive() && !keepTvPanel) {
      setDrawerOpen(false);
    }

    clearTimeout(channelTuneTimer);
    const startPlayback = () => {
      const audible = multiview.isPrimaryAudible();
      player.play(getPlaybackSources(channel, qualityApi.get()), {
        quality: qualityApi.get(), title: channel.name, nativePlayback: getMediaSection(channel) === 'live', muted: !audible,
      });
      if (!audible) androidDeviceBridge?.setChannelAudible?.(false);
      syncMediaSession(true);
    };
    if (isTvMode) {
      channelTuneTimer = window.setTimeout(startPlayback, 180);
    } else {
      startPlayback();
    }
  }

  function setVisibleChannels(channels) {
    visibleChannels = channels;
    updateChannelNavButtons();
    syncMediaSession();
  }

  function navigateChannel(direction) {
    if (!visibleChannels.length) return;

    const currentIndex = currentChannel
      ? visibleChannels.findIndex((channel) => channel.url === currentChannel.url)
      : -1;
    const nextIndex = currentIndex === -1
      ? (direction > 0 ? 0 : visibleChannels.length - 1)
      : (currentIndex + direction + visibleChannels.length) % visibleChannels.length;

    selectChannel(visibleChannels[nextIndex]);
  }

  function navigateChannelFromButton(event, direction) {
    event.stopPropagation();
    navigateChannel(direction);
    if (!isTvMode) event.currentTarget.blur();
    showChannelNavTemporarily();
  }

  function updatePlayPauseButton() {
    const isPlaying = isPlaybackActive();
    playPauseButton.disabled = !currentChannel;
    playPauseButton.dataset.playing = String(isPlaying);
    playPauseButton.setAttribute('aria-pressed', String(isPlaying));
    playPauseButton.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    playPauseButton.title = isPlaying ? 'Pause' : 'Play';
    updateRecordButton();
    tvPlayback.refresh();
  }

  function updateChannelNavButtons() {
    const disabled = visibleChannels.length < 2;
    previousChannelButton.disabled = disabled;
    nextChannelButton.disabled = disabled;
    updatePlayPauseButton();
  }

  function setChannelNavVisible(isVisible) {
    clearTimeout(channelNavHideTimer);
    channelNavHideTimer = null;
    layoutEl.classList.toggle(
      'channel-nav-visible',
      Boolean(isVisible) && !isTvMode,
    );
  }

  function showChannelNavTemporarily() {
    setChannelNavVisible(true);
    channelNavHideTimer = window.setTimeout(() => {
      if (isTvMode && tvPanel !== 'none') return;
      setChannelNavVisible(false);
    }, CHANNEL_NAV_AUTO_HIDE_MS);
  }

  function isPlaybackActive(forcePlaying = false) {
    return Boolean(currentChannel) && (forcePlaying || player.isPlaying());
  }

  function syncMediaSession(forcePlaying = false) {
    updateMediaSession({
      mediaSession: navigator.mediaSession,
      MediaMetadataCtor: window.MediaMetadata,
      channel: currentChannel,
      canNavigate: visibleChannels.length > 1,
      isPlaying: isPlaybackActive(forcePlaying),
      onPrevious: () => navigateChannel(-1),
      onNext: () => navigateChannel(1),
    });
  }

  function playCurrentVideo() {
    void player.resume();
    syncMediaSession(true);
    updatePlayPauseButton();
  }

  function pauseCurrentVideo() {
    recording.stop();
    player.pause();
    syncMediaSession(false);
    updatePlayPauseButton();
  }

  function suspendCurrentVideo() {
    recording.stop();
    player.suspend();
    syncMediaSession(false);
    updatePlayPauseButton();
  }

  function toggleCurrentVideo() {
    if (!player.isPlaying()) {
      playCurrentVideo();
      return;
    }
    pauseCurrentVideo();
  }

  function getFeaturedServiceLinks() {
    return [...featuredServiceList.querySelectorAll('.featured-service-link')];
  }

  function focusFeaturedService(index = 0) {
    const links = getFeaturedServiceLinks();
    const target = links[index] || links[0];
    if (!target) return false;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  }

  function moveFeaturedServiceFocus(direction) {
    const links = getFeaturedServiceLinks();
    if (!links.length) return false;
    const currentIndex = links.indexOf(document.activeElement);
    const nextIndex = getWrappedFocusIndex(links.length, currentIndex, direction);
    return focusFeaturedService(nextIndex);
  }

  function handleTvRemoteAction(action, { nativeBack = false } = {}) {
    if (action === 'close' && !nativeBack && backExit.press().exit) return false;
    if (multiview.isOpen()) return action === 'close' ? multiview.back() : true;
    overlayIdle.activity();
    if (action !== 'close') backExit.reset();
    switch (action) {
      case 'left':
      case 'right':
        if (tvPanel === 'channels' && appView?.moveChannelActionFocus(action)) return true;
        setTvPanel(getTvHorizontalPanelAction(tvPanel, action), {
          overlay: (action === 'left' && tvPanel === 'none') || layoutEl.classList.contains('tv-transparent-browse'),
        });
        return true;
      case 'settings':
        toggleTvPanel('settings');
        return true;
      case 'channel-next':
        navigateChannel(1);
        return true;
      case 'channel-previous':
        navigateChannel(-1);
        return true;
      case 'play-pause':
        if (currentChannel) toggleCurrentVideo();
        return true;
      case 'close':
        if (tvPanel === 'preferences') {
          if (appView?.closeQualityOptions()) return true;
          const expanded = [...root.querySelectorAll('.overflow-menu-panel details[open]')];
          const submenu = expanded.find((item) => item.contains(document.activeElement)) || expanded.at(-1);
          if (submenu) {
            submenu.open = false;
            submenu.querySelector('summary')?.focus();
            return true;
          }
        }
        const parentPanel = getTvBackPanel(tvPanel);
        if (parentPanel === null) return false;
        setTvPanel(parentPanel);
        return true;
      default:
        return false;
    }
  }

  function handleTvKeydown(event) {
    overlayIdle.activity();
    const key = getTvNavigationKey(event);
    if (['Escape', 'BrowserBack'].includes(key) && event.repeat) { event.preventDefault(); return; }
    if (recordingsMenu?.isOpen()) {
      if (['Escape', 'BrowserBack'].includes(key)) {
        event.preventDefault();
        recordingsMenu.close();
      } else if (isTvMode && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)
          && recordingsMenu.moveFocus(key)) {
        event.preventDefault();
      }
      return;
    }
    if (multiview.isOpen()) {
      if (key === 'Escape' || key === 'BrowserBack') {
        if (handleAppBack()) event.preventDefault();
        else androidDeviceBridge?.exitApp?.();
      } else {
        backExit.reset();
        if (isTvMode) multiview.handleDirection(event, key);
      }
      return;
    }
    if (!['Escape', 'BrowserBack'].includes(key)) backExit.reset();
    if (!isTvMode && ['Escape', 'BrowserBack'].includes(key)) {
      if (handleAppBack()) event.preventDefault();
      else androidDeviceBridge?.exitApp?.();
      return;
    }
    if (!isTvMode && shouldActivateTelevisionFromRemote({
      event,
      viewportWidth: window.innerWidth,
      userAgent: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints,
    })) {
      activateTelevisionMode();
    }
    if (!isTvMode) return;

    if (key === 'Escape' || key === 'BrowserBack') {
      if (handleTvRemoteAction('close')) event.preventDefault();
      else androidDeviceBridge?.exitApp?.();
      return;
    }

    if (key === 'ArrowUp' && tvPanel === 'none' && catalog.length) {
      event.preventDefault();
      if (!event.repeat) openMultiview();
      return;
    }

    if (tvPanel === 'browse' || tvPanel === 'categories') {
      const direction = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
      if (direction && appView?.moveCategoryFocus(direction)) {
        event.preventDefault();
        return;
      }
    }
    if (tvPanel === 'countries') {
      const direction = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
      if (direction && appView?.moveCountryFocus(direction)) { event.preventDefault(); return; }
    }
    if (tvPanel === 'preferences' && document.activeElement?.matches('[data-theme-choice]') && ['ArrowLeft', 'ArrowRight'].includes(key)) {
      const choices = [...document.querySelectorAll('[data-theme-choice]')];
      choices[key === 'ArrowLeft' ? 0 : 1]?.focus();
      event.preventDefault(); return;
    }
    if (tvPanel === 'apps') {
      const direction = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
      if (direction && appView?.moveChannelServiceFocus(direction)) {
        event.preventDefault();
        return;
      }
    }
    if (tvPanel === 'playback') {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) {
        event.preventDefault();
        tvPlayback.move(key);
        return;
      }
    }
    if (tvPanel === 'guide' && ['ArrowUp', 'ArrowDown'].includes(key)) {
      programmeGuide.scrollBy(0, key === 'ArrowUp' ? -90 : 90);
      event.preventDefault();
      return;
    }
    const action = getGlobalTvRemoteAction({ key, code: event.code, keyCode: event.keyCode });
    if (action && handleTvRemoteAction(action)) {
      event.preventDefault();
      return;
    }
    const direction = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
    if (direction && tvPanel === 'channels' && appView?.moveChannelFocus(direction)) {
      event.preventDefault();
      return;
    }
    if (direction && (tvPanel === 'settings' || tvPanel === 'preferences') && appView?.moveMenuFocus(direction)) {
      event.preventDefault();
      return;
    }
    if (tvPanel === 'none' && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) {
      event.preventDefault();
      if ((key === 'Enter' || key === ' ') && !event.repeat) setTvPanel('playback');
    }
  }

  async function boot() {
    retryButton.hidden = true;
    root.textContent = 'Loading channels...';

    try {
      const channels = groupChannelVariants(await loadChannels({
        fetchImpl: window.fetch.bind(window),
        sessionStore: window.sessionStorage,
        privateStore: androidDeviceBridge ? window.localStorage : null,
      }));
      catalog = channels;
      channelRoutes = createChannelRouteIndex(channels);
      // Keep stars saved against an older quality variant visible after grouping.
      for (const channel of channels) {
        if (!favoritesApi.isFavorite(channel.url)
          && channel.variants.some((variant) => favoritesApi.isFavorite(variant.url))) {
          favoritesApi.toggle(channel.url);
        }
        for (const variant of channel.variants) {
          if (variant.url !== channel.url && favoritesApi.isFavorite(variant.url)) {
            favoritesApi.toggle(variant.url);
          }
        }
      }

      appView = renderApp({
        root,
        channels,
        favoritesApi,
        themeApi,
        qualityApi,
        playlistAccessApi,
        onSelectChannel: selectChannel,
        onMultiview: openMultiview,
        onRecordings: recordingsMenu ? () => openRecordings() : null,
        onHdmiInput: androidDeviceBridge?.hasHdmiInputs?.()
          ? () => androidDeviceBridge.openHdmiInput()
          : null,
        onVisibleChannelsChange: setVisibleChannels,
        onFavoriteChange: () => updateNowPlayingSummary(currentChannel),
        onBack: () => { if (!handleAppBack()) androidDeviceBridge?.exitApp?.(); },
        onBrowseSelection: (panel) => { if (isTvMode) setTvPanel(panel, { overlay: ['channels', 'categories'].includes(panel) }); else if (panel === 'channels') appView?.setMenuOpen(false); },
        onSettingsSelection: () => setTvPanel('preferences'),
        onMenuOpenChange: (isOpen) => {
          layoutEl.classList.toggle('settings-open', isOpen);
          if (!isTvMode || syncingTvPanel) return;
          if (isOpen && tvPanel !== 'settings' && tvPanel !== 'preferences') setTvPanel('settings');
          if (!isOpen && (tvPanel === 'settings' || tvPanel === 'preferences')) setTvPanel('browse');
        },
      });
      window.__rugareTvReady = true;
      epg.bind();
      epg.restore();
      renderFeaturedServices(document.getElementById('channel-featured-service-list'));
      renderFeaturedServices(document.getElementById('tv-app-list'), {
        showFullNames: true,
        serviceIds: [...FEATURED_OFFICIAL_SERVICE_IDS, 'sabc-1kzn'],
      });
      window.__ftaIptvUpdateStatus = (message) => appView?.setUpdateStatus(message);

      if (isTvMode) setTvPanel('none');

      const requestedSlug = channelRoutingEnabled
        ? getRequestedChannelSlug(window.location.pathname, channelRouteBase)
        : '';
      const requestedChannel = requestedSlug
        ? channelRoutes.channelBySlug.get(requestedSlug)
        : null;
      if (requestedChannel) {
        selectChannel(requestedChannel, { historyMode: 'replace' });
        window.requestAnimationFrame(() => appView?.scrollToChannel(requestedChannel.url));
        return;
      }

      if (requestedSlug) {
        statusEl.textContent = `Channel “${requestedSlug.replace(/-/g, ' ')}” was not found. Choose another channel.`;
        statusEl.hidden = false;
        if (isTvMode) setTvPanel('channels');
        return;
      }

      const lastWatchedUrl = getLastWatched(window.localStorage);
      const lastChannel = channels.find((c) => c.url === lastWatchedUrl || c.variants?.some((variant) => variant.url === lastWatchedUrl));
      if (lastChannel) {
        selectChannel(lastChannel, { historyMode: 'replace' });
        window.requestAnimationFrame(() => appView?.scrollToChannel(lastChannel.url));
      } else if (isTvMode) {
        setTvPanel('channels');
      }
    } catch (err) {
      root.textContent = `Failed to load channel list: ${err.message}`;
      retryButton.hidden = false;
    }
  }

  const tvFavoritePanel = document.createElement('section');
  tvFavoritePanel.className = 'tv-only tv-favorite-panel';
  const tvFavoriteTitle = document.createElement('p');
  const tvFavoriteButton = document.createElement('button');
  tvFavoriteButton.type = 'button';
  tvFavoritePanel.append(tvFavoriteTitle, tvFavoriteButton);
  layoutEl.appendChild(tvFavoritePanel);
  function updateTvFavorite() {
    tvFavoriteTitle.textContent = currentChannel?.name || 'Current channel';
    const favorite = currentChannel && favoritesApi.isFavorite(currentChannel.url);
    tvFavoriteButton.textContent = favorite ? '★ Remove from Favorites' : '☆ Add to Favorites';
    tvFavoriteButton.setAttribute('aria-pressed', String(Boolean(favorite)));
    tvFavoriteButton.disabled = !currentChannel;
  }
  tvFavoriteButton.addEventListener('click', () => {
    nowPlayingFavorite.click();
    updateTvFavorite();
  });
  nowPlayingFavorite.addEventListener('click', () => {
    if (!currentChannel) return;
    favoritesApi.toggle(currentChannel.url);
    updateNowPlayingSummary(currentChannel);
    appView?.refreshFavorites(currentChannel.url);
    tvPlayback.refresh();
  });

  let pictureMode = 'fit';
  const pictureLabels = { fit: 'Fit', zoom: 'Zoom', stretch: 'Stretch' };
  const tvPlayback = createTvPlaybackBar({
    actions: [
      { id: 'guide', label: 'TV guide', run: () => {
        if (programmeGuide.hidden) tvPlayback.message('Programme information is unavailable for this channel.');
        else setTvPanel('guide', { showHud: false });
      } },
      { id: 'search', label: 'Search', run: () => {
        setTvPanel('channels', { overlay: true, focus: false, showHud: false });
        appView?.openSearch();
      } },
      { id: 'channels', label: 'Channels', run: () => setTvPanel('channels', { overlay: true }) },
      { id: 'record', label: () => !recordingsMenu && recording.state === 'recording' ? 'Stop recording' : 'Record',
        icon: () => !recordingsMenu && recording.state === 'recording' ? 'stop' : 'record',
        visible: () => recordingsMenu || browserRecordingAvailable(),
        enabled: () => recordingsMenu || recording.state !== 'saving',
        run: () => { if (recordingsMenu) openRecordings('quick'); else toggleInstantRecording(); } },
      { id: 'recordings', label: 'Recordings', visible: () => Boolean(recordingsMenu),
        run: () => openRecordings('library') },
      { id: 'multiview', label: 'Multiview', enabled: () => catalog.length > 1, run: openMultiview },
      { id: 'quality', label: 'Quality', run: () => {
        setTvPanel('preferences');
        window.requestAnimationFrame(() => root.querySelector('#tv-quality-button')?.click());
      } },
      { id: 'audio', label: 'Audio', enabled: () => Boolean(currentChannel), run: () => {
        const message = player.cycleAudio();
        if (message) tvPlayback.message(message);
      } },
      { id: 'captions', label: 'Captions', enabled: () => Boolean(currentChannel), run: () => {
        const message = player.toggleCaptions();
        if (message) tvPlayback.message(message);
      } },
      { id: 'picture', label: () => `Picture · ${pictureLabels[pictureMode]}`, run: () => {
        pictureMode = { fit: 'zoom', zoom: 'stretch', stretch: 'fit' }[pictureMode];
        videoEl.style.objectFit = { fit: 'contain', zoom: 'cover', stretch: 'fill' }[pictureMode];
        androidDeviceBridge?.setChannelPictureMode?.(pictureMode);
        tvPlayback.message(`Picture · ${pictureLabels[pictureMode]}`);
        tvPlayback.refresh();
      } },
      { id: 'favorite', label: () => currentChannel && favoritesApi.isFavorite(currentChannel.url)
        ? 'Remove favorite' : 'Add favorite', enabled: () => Boolean(currentChannel),
        icon: () => currentChannel && favoritesApi.isFavorite(currentChannel.url) ? 'favorite-filled' : 'favorite',
        run: () => nowPlayingFavorite.click() },
      { id: 'pause', label: () => player.isPlaying() ? 'Pause' : 'Play', enabled: () => Boolean(currentChannel),
        icon: () => player.isPlaying() ? 'pause' : 'play',
        run: toggleCurrentVideo },
      { id: 'settings', label: 'Settings', run: () => setTvPanel('settings') },
    ],
    onChannel(channel) {
      if (channel.url === currentChannel?.url && isPlaybackActive()) setTvPanel('none');
      else selectChannel(channel);
    },
  });
  layoutEl.append(tvPlayback.element);
  window.addEventListener('rugare-playback-feedback', ({ detail }) => tvPlayback.message(detail));

  window.addEventListener('storage', (event) => {
    if (event.key !== 'fta-iptv:favorites' && event.key !== null) return;
    favoritesApi.reload();
    appView?.refreshFavorites();
    updateNowPlayingSummary(currentChannel);
  });

  settingsToggle.addEventListener('click', () => { backExit.reset(); if (isTvMode) setTvPanel('settings'); else appView?.setMenuOpen(true); });

  function updateOrientationButton() {
    const landscape = window.matchMedia('(orientation: landscape)').matches;
    const label = landscape ? 'Switch to portrait' : 'Switch to landscape';
    playerOrientationToggle.setAttribute('aria-label', label);
  }

  playerOrientationToggle.addEventListener('click', () => {
    try {
      androidDeviceBridge?.toggleOrientation?.();
    } catch {
      // The hosted browser build does not control device orientation.
    }
  });
  window.matchMedia('(orientation: landscape)').addEventListener('change', updateOrientationButton);
  updateOrientationButton();

  retryButton.addEventListener('click', boot);
  function canUseRecordingTap() {
    return !televisionDevice && (recordingsMenu ? hasRecordableChannel() : canStartBrowserRecording());
  }

  function showChannelNavFromTouch() {
    if (!canUseRecordingTap()) {
      showChannelNavTemporarily();
      return;
    }
    clearTimeout(touchControlsRevealTimer);
    // Give the second tap a chance to reach the picture before overlay buttons appear.
    touchControlsRevealTimer = window.setTimeout(showChannelNavTemporarily, RECORD_DOUBLE_TAP_MS);
  }
  let recordingTap = null;
  let priorRecordingTap = null;
  playerFrameEl.addEventListener('pointerdown', (event) => {
    recordingTap = null;
    if (!canUseRecordingTap() || event.pointerType !== 'touch' || !event.isPrimary
        || multiview.isOpen() || recordingsMenu?.isOpen() || event.target.closest('button,a,input,select,details')) {
      priorRecordingTap = null;
      return;
    }
    recordingTap = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
  });
  playerFrameEl.addEventListener('pointercancel', () => { recordingTap = null; priorRecordingTap = null; });
  playerFrameEl.addEventListener('pointerup', (event) => {
    const tap = recordingTap;
    recordingTap = null;
    if (!tap || tap.id !== event.pointerId || event.timeStamp - tap.time > 250
        || Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 12) {
      priorRecordingTap = null;
      return;
    }
    if (priorRecordingTap?.channel === currentChannel && event.timeStamp - priorRecordingTap.time <= RECORD_DOUBLE_TAP_MS
        && Math.hypot(tap.x - priorRecordingTap.x, tap.y - priorRecordingTap.y) <= 36) {
      priorRecordingTap = null;
      startInstantRecording();
    } else {
      priorRecordingTap = { ...tap, time: event.timeStamp, channel: currentChannel };
    }
  });
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    playerPanelEl.addEventListener('mousemove', showChannelNavTemporarily);
  }
  videoEl.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents) showChannelNavFromTouch();
    else showChannelNavTemporarily();
  });
  previousChannelButton.addEventListener('click', (event) => {
    navigateChannelFromButton(event, -1);
  });
  playPauseButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (currentChannel) toggleCurrentVideo();
    if (!isTvMode) event.currentTarget.blur();
    showChannelNavTemporarily();
  });
  nextChannelButton.addEventListener('click', (event) => {
    navigateChannelFromButton(event, 1);
  });
  videoEl.addEventListener('playing', () => {
    statusEl.hidden = true;
    updatePlaybackLabel('Now playing');
    syncMediaSession(true);
    updatePlayPauseButton();
  });
  videoEl.addEventListener('play', () => {
    syncMediaSession(true);
    updatePlayPauseButton();
  });
  videoEl.addEventListener('pause', () => {
    if (!usesNativeChannelPlayer) recording.stop();
    if (currentChannel) updatePlaybackLabel('Paused');
    syncMediaSession(false);
    updatePlayPauseButton();
  });
  videoEl.addEventListener('ended', () => {
    recording.stop();
    if (currentChannel) updatePlaybackLabel('Ended');
    syncMediaSession(false);
    updatePlayPauseButton();
  });
  document.addEventListener('keydown', handleTvKeydown);
  let tvRecordClick = null;
  let tvRecordPress = null;
  function cancelTvRecordClick() {
    clearTimeout(tvRecordClick);
    tvRecordClick = null;
  }
  function handleTvRecordPress(repeatCount, phase) {
    if (phase === 'up') {
      const press = tvRecordPress;
      tvRecordPress = null;
      if (!press || press.held || press.channel !== currentChannel || tvPanel !== 'none') return true;
      if (press.second) startInstantRecording();
      else tvRecordClick = window.setTimeout(() => {
        tvRecordClick = null;
        if (tvPanel === 'none' && !recordingsMenu.isOpen() && !multiview.isOpen()) setTvPanel('playback');
      }, 320);
      return true;
    }
    if (tvRecordPress && repeatCount > 0) {
      if (!tvRecordPress.held) {
        tvRecordPress.held = true;
        openRecordings('quick');
      }
      return true;
    }
    if (repeatCount || !recordingsMenu || !hasRecordableChannel() || tvPanel !== 'none'
        || multiview.isOpen() || recordingsMenu.isOpen()) return false;
    tvRecordPress = { channel: currentChannel, second: tvRecordClick !== null, held: false };
    cancelTvRecordClick();
    return true;
  }
  window.__ftaIptvTvKey = (keyCode, repeatCount = 0, phase = '') => {
    activateTelevisionMode();
    if (phase && handleTvRecordPress(repeatCount, phase)) return true;
    if (phase !== 'up') cancelTvRecordClick();
    return dispatchNativeTvKey(keyCode, repeatCount, {
      onKeydown: handleTvKeydown,
      activeElement: () => document.activeElement,
    });
  };
  window.addEventListener('popstate', () => {
    if (multiview.isOpen()) multiview.close();
    const slug = getRequestedChannelSlug(window.location.pathname, channelRouteBase);
    const channel = channelRoutes.channelBySlug.get(slug);
    if (channel && channel.url !== currentChannel?.url) {
      selectChannel(channel, { historyMode: 'none' });
    }
  });
  window.__ftaIptvPreviousChannel = () => { if (!multiview.isOpen()) navigateChannel(-1); };
  window.__ftaIptvNextChannel = () => { if (!multiview.isOpen()) navigateChannel(1); };
  window.__ftaIptvPlay = () => { if (!multiview.isOpen()) playCurrentVideo(); };
  window.__ftaIptvPause = () => { if (!multiview.isOpen()) pauseCurrentVideo(); };
  window.__ftaIptvSuspendPlayback = () => { multiview.suspend(); suspendCurrentVideo(); };
  window.__ftaIptvTogglePlayback = () => { if (!multiview.isOpen()) toggleCurrentVideo(); };
  window.__ftaIptvShowControlsAt = (relativeX, relativeY) => {
    const playerBounds = playerFrameEl.getBoundingClientRect();
    const touchX = Number(relativeX) * window.innerWidth;
    const touchY = Number(relativeY) * window.innerHeight;
    if (touchX >= playerBounds.left && touchX <= playerBounds.right
      && touchY >= playerBounds.top && touchY <= playerBounds.bottom) {
      showChannelNavFromTouch();
    }
  };
  window.__ftaIptvOpenChannels = () => {
    if (isTvMode) { handleTvRemoteAction('left'); return; }
    if (!isLandscapeDrawerActive()) return;
    appView?.setMenuOpen(false);
    setDrawerOpen(true);
  };
  window.__ftaIptvTvLeft = () => handleTvRemoteAction('left');
  window.__ftaIptvTvRight = () => handleTvRemoteAction('right');
  window.__ftaIptvTvToggleChannels = () => toggleTvPanel('channels');
  window.__ftaIptvTvToggleMenu = () => {
    backExit.reset();
    if (multiview.isOpen()) multiview.toggleControls();
    else toggleTvPanel('settings');
  };
  function handleAppBack() {
    if (recordingsMenu?.isOpen()) {
      recordingsMenu.close();
      return true;
    }
    if (isTvMode) return handleTvRemoteAction('close');
    if (multiview.isOpen() && !androidDeviceBridge) return multiview.back();
    if (backExit.press().exit) return false;
    if (multiview.isOpen()) return multiview.back();
    return Boolean(appView?.closeMenuPanel());
  }
  window.__ftaIptvCloseMenu = handleAppBack;
  window.__ftaIptvResumeChannel = () => {
    if (multiview.isOpen()) multiview.resume();
    else if (currentChannel) selectChannel(currentChannel, { historyMode: 'none', keepTvPanel: true });
  };
  function openMultiview() {
    backExit.reset();
    recording.stop();
    if (isTvMode) setTvPanel('none', { focus: false, showHud: false });
    else appView?.setMenuOpen(false);
    multiview.open(catalog, currentChannel);
  }
  const multiview = createMultiview({
    bridge: androidDeviceBridge,
    video: videoEl,
    isFavorite: (url) => favoritesApi.isFavorite(url),
    onChoosePrimary: (channel) => selectChannel(channel),
    onDropPrimary: (replacement) => {
      clearTimeout(channelTuneTimer);
      player.stop();
      currentChannel = null;
      setLastWatched(window.localStorage, replacement.url);
      document.documentElement.classList.remove('native-channel-active');
      syncMediaSession();
    },
    onPrimaryAudio: (enabled) => {
      if (usesNativeChannelPlayer) androidDeviceBridge.setChannelAudible?.(enabled);
      else videoEl.muted = !enabled;
    },
    onResumePrimary: () => { if (currentChannel) player.resume()?.catch(() => {}); },
    onLayoutChange: syncNativeBounds,
    onClose: () => {
      if (isTvMode) playerPanelEl.focus({ preventScroll: true });
      overlayIdle.activity();
    },
  });
  root.addEventListener('click', event => { if (!event.target.closest('.mobile-menu-back, .mobile-category-back')) backExit.reset(); });
  const touchControls = document.createElement('nav');
  touchControls.className = 'mobile-fullscreen-controls';
  touchControls.setAttribute('aria-label', 'Fullscreen navigation');
  if (recordingsMenu || recording.supported) {
    fullscreenRecordButton = document.createElement('button');
    fullscreenRecordButton.type = 'button';
    fullscreenRecordButton.className = 'fullscreen-record-button';
    fullscreenRecordButton.hidden = true;
    fullscreenRecordButton.addEventListener('click', toggleInstantRecording);
    touchControls.append(fullscreenRecordButton);
  }
  for (const [label, glyph, action] of [
    ['Channels and categories', '☰', () => handleTvRemoteAction('left')],
    ['Back', '‹', () => { if (!handleAppBack()) androidDeviceBridge?.exitApp?.(); }],
    ['Favorite current channel', '☆', () => { backExit.reset(); setTvPanel('favorite'); }],
    ['Play or pause', '⏯', toggleCurrentVideo],
    ['Exit full screen', '↗', () => { backExit.reset(); if (androidDeviceBridge) androidDeviceBridge.toggleOrientation?.(); else fullscreenController.toggle(); }],
  ]) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = glyph; button.setAttribute('aria-label', label);
    button.addEventListener('click', action); touchControls.appendChild(button);
  }
  layoutEl.appendChild(touchControls);
  updateFullscreenControl();
  window.__ftaIptvTvClosePanel = () => {
    cancelTvRecordClick();
    if (recordingsMenu?.isOpen()) {
      recordingsMenu.close();
      return true;
    }
    return handleTvRemoteAction('close', { nativeBack: true });
  };
  window.addEventListener('pagehide', () => {
    cancelTvRecordClick();
    clearInterval(recordingStatusPoll);
    recording.stop();
    multiview.suspend();
    overlayIdle.dispose();
    for (const type of overlayCompositionEvents) document.removeEventListener(type, overlayComposition, true);
    for (const type of overlayActivityEvents) document.removeEventListener(type, overlayIdle.activity, true);
    window.removeEventListener('rugare-recording-library-focus', overlayIdle.activity);
    delete window.__ftaIptvUpdateStatus;
    clearTimeout(channelTuneTimer);
    clearTimeout(channelNavHideTimer);
    clearTimeout(touchControlsRevealTimer);
    clearTimeout(playerHudHideTimer);
    clearTimeout(playerPlaceholderTimer);
    player.destroy();
  }, { once: true });
  boot();
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.setAttribute('readonly', '');
  textArea.style.position = 'fixed';
  textArea.style.opacity = '0';
  document.body.appendChild(textArea);
  textArea.select();
  document.execCommand('copy');
  textArea.remove();
}

main().catch((err) => {
  const root = document.getElementById('app');
  const retryButton = document.getElementById('retry-button');
  if (root) root.textContent = `Failed to start Rugare TV: ${err.message}`;
  if (retryButton) {
    retryButton.hidden = false;
    retryButton.textContent = 'Reload';
    retryButton.onclick = () => window.location.reload();
  }
});
