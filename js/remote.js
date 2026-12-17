/**
 * High-Performance Remote Control Manager for LG webOS TV
 * - Single-listener capture architecture (prevents double-jump)
 * - Fast vertical D-pad hold tracking + 170ms release watchdog (webOS & Android TV)
 * - Zero-allocation keydown hot path + rolling dispatch latency telemetry
 * - Center Button (OK / Enter) = Play/Pause in Fullscreen, Confirm/Select in menus
 * - Yellow Button (405) = Open 7-Day Channel Program Guide
 */
class RemoteController {
  constructor(app) {
    this.app = app;
    this.numberBuffer = '';
    this.numberTimer = null;

    this.lastKeyCode = 0;
    this.lastKeySig = null;
    this.lastKeyTime = 0;
    this.lastBackTime = 0;

    this._heldSeekKey = null;
    this._seekRepeatTimer = null;
    this._okDownTime = 0;
    this._okLongPressTimer = null;
    this._okLongPressFired = false;

    this._ensureRemoteRuntimeState();

    this.bindEvents();
    this.exposeAndroidTVBridge();
    this.ensureFocus();
  }

  _ensureRemoteRuntimeState() {
    if (typeof this.isHoldingVerticalArrow !== 'boolean') {
      this.isHoldingVerticalArrow = false;
    }
    if (typeof this._lastVerticalArrowTime !== 'number') {
      this._lastVerticalArrowTime = 0;
    }
    if (typeof this._verticalHoldWatchdogTimer === 'undefined') {
      this._verticalHoldWatchdogTimer = null;
    }
    if (typeof this.lastDispatchMs !== 'number') {
      this.lastDispatchMs = 0;
    }
    if (typeof this.avgDispatchMs !== 'number') {
      this.avgDispatchMs = 0;
    }
    if (typeof this._dispatchSamples !== 'number') {
      this._dispatchSamples = 0;
    }
    if (typeof this._audioUnlocked !== 'boolean') {
      this._audioUnlocked = false;
    }
    if (!this._jumpOverlayEl) {
      this._jumpOverlayEl = null;
    }
    if (!this._digitStrings) {
      this._digitStrings = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
    }
    if (!this._tvKeyCodeMap) {
      // Precomputed O(1) key lookup maps (zero per-keydown array allocations on TV)
      this._tvKeyCodeMap = {
        13: true, 19: true, 27: true, 33: true, 34: true, 37: true, 38: true, 39: true, 40: true,
        179: true, 231: true, 403: true, 404: true, 405: true, 406: true, 412: true, 413: true, 415: true,
        417: true, 427: true, 428: true, 457: true, 458: true, 461: true
      };
    }
    if (!this._tvKeyNameMap) {
      this._tvKeyNameMap = {
        ArrowUp: true, ArrowDown: true, ArrowLeft: true, ArrowRight: true,
        Up: true, Down: true, Left: true, Right: true,
        Enter: true, Select: true, Accept: true, DPAD_CENTER: true,
        Back: true, GoBack: true, Escape: true, XF86Back: true,
        Red: true, ColorF0Red: true, Green: true, ColorF1Green: true,
        Yellow: true, ColorF2Yellow: true, Blue: true, ColorF3Blue: true,
        Rewind: true, MediaRewind: true, MediaTrackPrevious: true,
        FastForward: true, MediaFastForward: true, MediaTrackNext: true,
        Play: true, Pause: true, MediaPlayPause: true, Stop: true, MediaStop: true,
        ChannelUp: true, ChannelDown: true, Info: true, Guide: true,
        Search: true, VoiceAssist: true
      };
    }
    if (!this._seekDescriptors) {
      const self = this;
      this._seekDescriptors = {
        left: { id: 'left', run: function () { if (self.app) self.app.navigate('left'); } },
        right: { id: 'right', run: function () { if (self.app) self.app.navigate('right'); } },
        rewind: { id: 'rewind', run: function () { if (self.app) self.app.onGreenButton(); } },
        ff: { id: 'ff', run: function () { if (self.app) self.app.handleSeekKeyHold(1, self.app.getSeekStepSec()); } }
      };
    }
    if (!this._boundVerticalHoldWatchdog) {
      const self = this;
      this._boundVerticalHoldWatchdog = function () {
        self._verticalHoldWatchdogTimer = null;
        self._endVerticalArrowHold();
      };
    }
  }

  _perfNow() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  _recordDispatchTiming(startMs) {
    const dt = this._perfNow() - startMs;
    const clamped = dt >= 0 ? dt : 0;
    const rounded = Math.round(clamped * 100) / 100;
    this.lastDispatchMs = rounded;
    if (this._dispatchSamples === 0) {
      this.avgDispatchMs = rounded;
    } else {
      this.avgDispatchMs = Math.round(((this.avgDispatchMs * 0.8) + (clamped * 0.2)) * 100) / 100;
    }
    this._dispatchSamples++;
  }

  getPerfStats() {
    this._ensureRemoteRuntimeState();
    return {
      lastDispatchMs: this.lastDispatchMs,
      avgDispatchMs: this.avgDispatchMs,
      samples: this._dispatchSamples,
      isHoldingVerticalArrow: this.isHoldingVerticalArrow,
      audioUnlocked: this._audioUnlocked
    };
  }

  _noteVerticalArrowDown(now, isRepeat) {
    const prevTime = this._lastVerticalArrowTime || 0;
    const isRapidRepeat = Boolean(isRepeat) || (prevTime > 0 && (now - prevTime) < 190);
    this._lastVerticalArrowTime = now;

    if (isRapidRepeat) {
      this.isHoldingVerticalArrow = true;
      if (this._verticalHoldWatchdogTimer) {
        clearTimeout(this._verticalHoldWatchdogTimer);
      }
      this._verticalHoldWatchdogTimer = setTimeout(this._boundVerticalHoldWatchdog, 170);
    }
  }

  _endVerticalArrowHold() {
    if (this._verticalHoldWatchdogTimer) {
      clearTimeout(this._verticalHoldWatchdogTimer);
      this._verticalHoldWatchdogTimer = null;
    }
    this._lastVerticalArrowTime = 0;
    if (this.isHoldingVerticalArrow) {
      this.isHoldingVerticalArrow = false;
      if (this.app && typeof this.app.onVerticalHoldEnd === 'function') {
        this.app.onVerticalHoldEnd();
      }
    }
  }

  ensureFocus() {
    try {
      window.focus();
      const body = document.body;
      const activeEl = document.activeElement;
      if (
        body &&
        activeEl !== body &&
        (!activeEl || (activeEl.tagName !== 'INPUT' && activeEl.tagName !== 'TEXTAREA'))
      ) {
        body.focus();
      }
    } catch (e) {}
  }

  exposeAndroidTVBridge() {
    if (typeof window === 'undefined') return;
    window.AndroidTVBridge = {
      dispatchKey: (action) => this.dispatchAndroidAction(action)
    };
  }

  dispatchAndroidAction(action) {
    if (!this.app || !action) return false;
    this._ensureRemoteRuntimeState();

    if (typeof this.app.noteUserActivity === 'function') {
      this.app.noteUserActivity();
    }
    if (this.app.isPowerSaveMode && typeof this.app.exitPowerSaveMode === 'function') {
      this.app.exitPowerSaveMode();
      return true;
    }
    if (this.app._sleepWarningActive && typeof this.app.cancelSleepWarning === 'function') {
      this.app.cancelSleepWarning();
      return true;
    }

    const raw = typeof action === 'string' ? action : String(action);
    const act = raw.toLowerCase();
    const now = Date.now();
    const t0 = this._perfNow();

    if (this.app.mode === 'DISCLAIMER') {
      if (act === 'up' || act === 'down' || act === 'left' || act === 'right') {
        this.app.navigate(act);
        this._recordDispatchTiming(t0);
        return true;
      }
      if (act === 'ok') {
        this.confirmOrSelectOk();
        this._recordDispatchTiming(t0);
        return true;
      }
      if (act === 'back') {
        this.app.handleBack();
        this._recordDispatchTiming(t0);
        return true;
      }
      return false;
    }

    // Zero-regex O(1) ASCII digit check ('0'..'9')
    if (act.length === 1) {
      const chCode = act.charCodeAt(0);
      if (chCode >= 48 && chCode <= 57) {
        if (this.isHoldingVerticalArrow) {
          this._endVerticalArrowHold();
        }
        if (!this._audioUnlocked) {
          this.unlockAudioOnGesture();
        }
        this.handleNumberKey(act);
        this._recordDispatchTiming(t0);
        return true;
      }
    }

    if (act !== 'up' && act !== 'down' && this.isHoldingVerticalArrow) {
      this._endVerticalArrowHold();
    }

    let handled = false;
    switch (act) {
      case 'up':
        this._noteVerticalArrowDown(now, false);
        if (this.app.mode === 'BROWSE' && typeof this.app.cancelPendingPreviewPlayback === 'function') {
          this.app.cancelPendingPreviewPlayback();
        }
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.navigate('up');
        handled = true;
        break;
      case 'down':
        this._noteVerticalArrowDown(now, false);
        if (this.app.mode === 'BROWSE' && typeof this.app.cancelPendingPreviewPlayback === 'function') {
          this.app.cancelPendingPreviewPlayback();
        }
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.navigate('down');
        handled = true;
        break;
      case 'left':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.navigate('left');
        handled = true;
        break;
      case 'right':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.navigate('right');
        handled = true;
        break;
      case 'ok':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.confirmOrSelectOk();
        handled = true;
        break;
      case 'back':
        this.app.handleBack();
        handled = true;
        break;
      case 'red':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.onRedButton();
        handled = true;
        break;
      case 'green':
      case 'rewind':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.onGreenButton();
        handled = true;
        break;
      case 'yellow':
        this.app.onYellowButton();
        handled = true;
        break;
      case 'blue':
        this.app.onBlueButton();
        handled = true;
        break;
      case 'fast_forward':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.handleSeekKeyHold(1, this.app.getSeekStepSec());
        handled = true;
        break;
      case 'play_pause':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.togglePlayPause();
        handled = true;
        break;
      case 'ch_up':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.changeChannelByOffset(1);
        handled = true;
        break;
      case 'ch_down':
        if (!this._audioUnlocked) this.unlockAudioOnGesture();
        this.app.changeChannelByOffset(-1);
        handled = true;
        break;
      case 'info':
        this.app.showOSD();
        handled = true;
        break;
      case 'voice':
      case 'search':
        if (typeof this.app.startVoiceCommand === 'function') {
          this.app.startVoiceCommand();
          handled = true;
        }
        break;
      case 'vod':
        if (typeof this.app.openGuideModal === 'function') {
          this.app.openGuideModal('vod');
          handled = true;
        }
        break;
      case 'end_seek':
        this.clearSeekHold();
        this._endVerticalArrowHold();
        handled = true;
        break;
      default:
        handled = false;
        break;
    }

    if (handled) {
      this._recordDispatchTiming(t0);
    }
    return handled;
  }

  resetAudioUnlock() {
    this._audioUnlocked = false;
  }

  unlockAudioOnGesture() {
    if (this._audioUnlocked) return;
    if (this.app && this.app.player && this.app.player.video) {
      const video = this.app.player.video;
      if (video.muted && !this.app.player.userPaused) {
        video.muted = false;
      }
      if (typeof this.app.player.applyEffectiveVolume === 'function') {
        this.app.player.applyEffectiveVolume();
      } else if (video.volume < 1.0) {
        video.volume = 1.0;
      }
      let pipelineReady = true;
      if (typeof this.app.player.resumeAudioPipeline === 'function') {
        const avPrefs = typeof this.app.getAvPrefs === 'function' ? this.app.getAvPrefs() : null;
        if (!avPrefs || avPrefs.audioNormMode !== 'off' || avPrefs.audioVoiceBoost) {
          this.app.player.resumeAudioPipeline();
          if (this.app.player._audioCtx && this.app.player._audioCtx.state === 'suspended') {
            pipelineReady = false;
          }
        }
      }
      if (!video.muted && pipelineReady) {
        this._audioUnlocked = true;
      }
    }
  }

  clearSeekHold() {
    clearTimeout(this._seekRepeatTimer);
    this._seekRepeatTimer = null;
    this._heldSeekKey = null;
    if (this.app && typeof this.app.endSeekHold === 'function') {
      this.app.endSeekHold();
    }
  }

  clearAllHoldStates() {
    this.clearSeekHold();
    this._endVerticalArrowHold();
    if (this._okLongPressTimer) {
      clearTimeout(this._okLongPressTimer);
      this._okLongPressTimer = null;
    }
    this._okLongPressFired = false;
    this._okDownTime = 0;
  }

  _getJumpOverlayEl() {
    if (this._jumpOverlayEl && this._jumpOverlayEl.parentNode) {
      return this._jumpOverlayEl;
    }
    if (typeof document !== 'undefined') {
      this._jumpOverlayEl = document.getElementById('channel-number-jump');
    }
    return this._jumpOverlayEl;
  }

  confirmOrSelectOk() {
    if (this.numberBuffer && this.numberBuffer.length > 0 && !this.app.isModalOpen()) {
      clearTimeout(this.numberTimer);
      const channelNum = parseInt(this.numberBuffer, 10);
      this.numberBuffer = '';
      const overlay = this._getJumpOverlayEl();
      if (overlay) overlay.classList.add('hidden');
      if (!isNaN(channelNum)) {
        this.app.jumpToChannelNumber(channelNum);
      }
      return;
    }
    this.app.selectCurrent();
  }

  getSeekKeyInfo(code, key) {
    if (!this._seekDescriptors) {
      this._ensureRemoteRuntimeState();
    }
    const isFullscreen = Boolean(this.app && this.app.mode === 'FULLSCREEN');
    const isOsdVisible = isFullscreen && typeof this.app.isOsdVisible === 'function' && this.app.isOsdVisible();
    if (code === 37 || key === 'ArrowLeft' || key === 'Left') {
      return (isFullscreen && !isOsdVisible) ? this._seekDescriptors.left : null;
    }
    if (code === 39 || key === 'ArrowRight' || key === 'Right') {
      return (isFullscreen && !isOsdVisible) ? this._seekDescriptors.right : null;
    }
    if (
      code === 404 || key === 'Green' || key === 'ColorF1Green' ||
      code === 412 || key === 'Rewind' || key === 'MediaRewind' || key === 'MediaTrackPrevious'
    ) {
      return this._seekDescriptors.rewind;
    }
    if (
      code === 417 || key === 'FastForward' || key === 'MediaFastForward' || key === 'MediaTrackNext'
    ) {
      return this._seekDescriptors.ff;
    }
    return null;
  }

  triggerSeekWithRepeat(seekInfo, isRepeatEvent) {
    clearTimeout(this._seekRepeatTimer);
    this._seekRepeatTimer = null;
    this._heldSeekKey = seekInfo.id;

    seekInfo.run();

    const scheduleFallback = (delayMs) => {
      clearTimeout(this._seekRepeatTimer);
      this._seekRepeatTimer = setTimeout(() => {
        if (this._heldSeekKey !== seekInfo.id) return;
        this.lastKeyTime = Date.now();
        seekInfo.run();
        scheduleFallback(135);
      }, delayMs);
    };

    scheduleFallback(isRepeatEvent ? 160 : 240);
  }

  bindEvents() {
    window.addEventListener('keydown', (e) => this.handleKeyEvent(e), true);
    window.addEventListener('keyup', (e) => this.handleKeyUp(e), true);

    window.addEventListener('blur', () => {
      this.clearAllHoldStates();
      setTimeout(() => this.ensureFocus(), 80);
    });

    document.addEventListener('webOSLaunch', () => {
      this.ensureFocus();
    });
  }

  handleKeyUp(e) {
    const code = e.keyCode || e.which || 0;
    const key = e.key || '';

    if (
      code === 38 || code === 40 ||
      key === 'ArrowUp' || key === 'ArrowDown' || key === 'Up' || key === 'Down'
    ) {
      if (this.isHoldingVerticalArrow || this._verticalHoldWatchdogTimer) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        this.lastKeySig = null;
        this._endVerticalArrowHold();
      } else {
        this._lastVerticalArrowTime = 0;
      }
      return;
    }

    if (code === 461 || key === 'Back' || key === 'GoBack' || key === 'XF86Back') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      return;
    }

    const isOkKey =
      code === 13 || key === 'Enter' || key === 'Select' || key === 'Accept' || key === 'DPAD_CENTER';
    if (isOkKey) {
      if (this._okLongPressTimer || this._okLongPressFired) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        clearTimeout(this._okLongPressTimer);
        this._okLongPressTimer = null;
        const alreadyFired = this._okLongPressFired;
        this._okLongPressFired = false;
        this._okDownTime = 0;
        this.lastKeySig = null;
        if (!alreadyFired && this.app) {
          this.app.selectCurrent();
        }
      }
      return;
    }

    const isSeekUpKey =
      code === 37 || key === 'ArrowLeft' || key === 'Left' ||
      code === 39 || key === 'ArrowRight' || key === 'Right' ||
      code === 404 || key === 'Green' || key === 'ColorF1Green' ||
      code === 406 || key === 'Blue' || key === 'ColorF3Blue' ||
      code === 412 || key === 'Rewind' || key === 'MediaRewind' || key === 'MediaTrackPrevious' ||
      code === 417 || key === 'FastForward' || key === 'MediaFastForward' || key === 'MediaTrackNext';

    if (isSeekUpKey && (this._heldSeekKey || (this.app && this.app.mode === 'FULLSCREEN'))) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      this.lastKeySig = null;
      this.clearSeekHold();
    }
  }

  handleKeyEvent(e) {
    const code = e.keyCode || e.which || 0;
    const key = e.key || '';
    const now = Date.now();
    const app = this.app;

    if (!this._seekDescriptors) {
      this._ensureRemoteRuntimeState();
    }

    if (app && typeof app.noteUserActivity === 'function') {
      app.noteUserActivity();
    }

    if (app && app.isPowerSaveMode && typeof app.exitPowerSaveMode === 'function') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      app.exitPowerSaveMode();
      return;
    }

    if (app && app._sleepWarningActive && typeof app.cancelSleepWarning === 'function') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      app.cancelSleepWarning();
      return;
    }

    if (this.isTvControlKey(code, key)) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    }

    // Single cached activeElement inspection for the entire keydown hot path
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const activeTag = activeEl ? activeEl.tagName : '';
    const isTextInputEl = activeTag === 'INPUT' || activeTag === 'TEXTAREA';
    const isTextInputFocused = isTextInputEl || Boolean(activeEl && activeEl.isContentEditable);

    const seekInfo = this.getSeekKeyInfo(code, key);
    if (!seekInfo && this._heldSeekKey) {
      this.clearSeekHold();
    }

    const isVerticalArrow =
      code === 38 || code === 40 ||
      key === 'ArrowUp' || key === 'ArrowDown' || key === 'Up' || key === 'Down';
    const isArrow =
      isVerticalArrow ||
      code === 37 || code === 39 ||
      key === 'ArrowLeft' || key === 'ArrowRight' || key === 'Left' || key === 'Right';

    const appMode = app ? app.mode : '';

    // Immediately cancel any pending preview playback timer on rapid vertical D-pad holds
    if (isVerticalArrow && appMode === 'BROWSE') {
      if (typeof app.cancelPendingPreviewPlayback === 'function') {
        app.cancelPendingPreviewPlayback();
      }
    }

    // Crisp 50fps (20ms) vertical arrow debounce during rapid holds in BROWSE / GUIDE, 30ms standard arrows, 110ms seek, 140ms action keys
    const isRapidListHold =
      isVerticalArrow &&
      (appMode === 'BROWSE' || appMode === 'GUIDE' || appMode === 'PROGRAM_EPISODES') &&
      (Boolean(e.repeat) || this.isHoldingVerticalArrow || (this._lastVerticalArrowTime > 0 && (now - this._lastVerticalArrowTime) < 190));
    const minGap = seekInfo ? 110 : (isRapidListHold ? 20 : (isArrow ? 30 : 140));
    const keySig = code !== 0 ? code : key;

    if (keySig && keySig === this.lastKeySig && (now - this.lastKeyTime) < minGap) {
      return;
    }
    this.lastKeyCode = code;
    this.lastKeySig = keySig;
    this.lastKeyTime = now;

    if (isVerticalArrow) {
      this._noteVerticalArrowDown(now, Boolean(e.repeat));
    } else if (this.isHoldingVerticalArrow) {
      this._endVerticalArrowHold();
    }

    const t0 = this._perfNow();

    // Unmute & unlock hardware audio once on first user gesture (zero per-keydown overhead afterwards)
    if (!this._audioUnlocked) {
      this.unlockAudioOnGesture();
    }

    // Number keys (0-9): 48-57 or 96-105 (zero string allocation via precomputed _digitStrings)
    if (!isTextInputFocused && ((code >= 48 && code <= 57) || (code >= 96 && code <= 105))) {
      const digitIdx = code >= 96 ? (code - 96) : (code - 48);
      this.handleNumberKey(this._digitStrings[digitIdx]);
      this._recordDispatchTiming(t0);
      return;
    }

    // Active Seek keys (ArrowLeft/ArrowRight in Fullscreen, Green, MediaRewind/MediaFastForward)
    if (seekInfo) {
      const isRepeatEvent = Boolean(e.repeat || this._heldSeekKey === seekInfo.id);
      this.triggerSeekWithRepeat(seekInfo, isRepeatEvent);
      this._recordDispatchTiming(t0);
      return;
    }

    // D-Pad Navigation
    if (code === 37 || key === 'ArrowLeft' || key === 'Left') {
      app.navigate('left');
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 38 || key === 'ArrowUp' || key === 'Up') {
      app.navigate('up');
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 39 || key === 'ArrowRight' || key === 'Right') {
      app.navigate('right');
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 40 || key === 'ArrowDown' || key === 'Down') {
      app.navigate('down');
      this._recordDispatchTiming(t0);
      return;
    }

    // Center Button: OK / Enter (Long-press in Fullscreen toggles Start-Over; Short press opens OSD / Play-Pause)
    if (code === 13 || key === 'Enter' || key === 'Select' || key === 'Accept' || key === 'DPAD_CENTER') {
      const isFullscreenNormalOk =
        app &&
        appMode === 'FULLSCREEN' &&
        !app.isSurfing &&
        !(this.numberBuffer && this.numberBuffer.length > 0);

      if (isFullscreenNormalOk) {
        if (e.repeat || this._okLongPressTimer || this._okLongPressFired) {
          return;
        }
        this._okDownTime = now;
        this._okLongPressFired = false;
        this._okLongPressTimer = setTimeout(() => {
          this._okLongPressFired = true;
          this._okLongPressTimer = null;
          if (this.app) {
            this.app.onRedButton();
          }
        }, 550);
        return;
      }

      this.confirmOrSelectOk();
      this._recordDispatchTiming(t0);
      return;
    }

    // Back key (webOS 461, Escape 27, Backspace 8)
    if (code === 461 || code === 27 || key === 'Back' || key === 'GoBack' || key === 'Escape' || key === 'XF86Back') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (now - this.lastBackTime < 180) {
        return;
      }
      this.lastBackTime = now;
      app.handleBack();
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 8 || key === 'Backspace') {
      if (isTextInputEl) {
        return;
      }
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (now - this.lastBackTime < 180) {
        return;
      }
      this.lastBackTime = now;
      app.handleBack();
      this._recordDispatchTiming(t0);
      return;
    }

    // Channel Up / Down Rocker (scrolls active modal if open; otherwise CH+ = +1 Next, CH- = -1 Prev)
    if (code === 33 || code === 427 || key === 'ChannelUp' || key === 'PageUp') {
      if (app && typeof app.isModalOpen === 'function' && app.isModalOpen()) {
        if (typeof app.scrollActiveModalBy === 'function') {
          app.scrollActiveModalBy(-280);
        }
        this._recordDispatchTiming(t0);
        return;
      }
      app.changeChannelByOffset(1);
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 34 || code === 428 || key === 'ChannelDown' || key === 'PageDown') {
      if (app && typeof app.isModalOpen === 'function' && app.isModalOpen()) {
        if (typeof app.scrollActiveModalBy === 'function') {
          app.scrollActiveModalBy(280);
        }
        this._recordDispatchTiming(t0);
        return;
      }
      app.changeChannelByOffset(-1);
      this._recordDispatchTiming(t0);
      return;
    }

    // While Legal Disclaimer is open, prevent Guide/Color/OSD/Media/Voice hotkeys from opening behind/over it
    if (app && appMode === 'DISCLAIMER') {
      return;
    }

    // Direct 1-Key Instant Programme Episodes ('E' key)
    if (!isTextInputFocused && (code === 69 || key === 'e' || key === 'E')) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (app && typeof app.onBlueButton === 'function') {
        app.onBlueButton();
      }
      this._recordDispatchTiming(t0);
      return;
    }

    // 1-Press Voice Command shortcut ('V', Search 84, VoiceAssist 231)
    const isVoiceRemoteKey =
      key === 'Search' ||
      key === 'VoiceAssist' ||
      code === 231 ||
      (!isTextInputFocused && (code === 86 || key === 'v' || key === 'V' || (code === 84 && key !== 't' && key !== 'T')));
    if (isVoiceRemoteKey) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (app && typeof app.startVoiceCommand === 'function') {
        app.startVoiceCommand();
      }
      this._recordDispatchTiming(t0);
      return;
    }

    // Info / Guide keys (LG 457 Info, 458 Guide)
    if (code === 457 || key === 'Info') {
      app.showOSD();
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 458 || key === 'Guide') {
      app.onYellowButton();
      this._recordDispatchTiming(t0);
      return;
    }

    // Color keys
    // Red (403): Start Over / Exit Start Over
    if (code === 403 || key === 'Red' || key === 'ColorF0Red') {
      app.onRedButton();
      this._recordDispatchTiming(t0);
      return;
    }
    // Green (404): Rewind 30s
    if (code === 404 || key === 'Green' || key === 'ColorF1Green') {
      app.onGreenButton();
      this._recordDispatchTiming(t0);
      return;
    }
    // Yellow (405): Channel Program Guide (7 Days)
    if (code === 405 || key === 'Yellow' || key === 'ColorF2Yellow') {
      app.onYellowButton();
      this._recordDispatchTiming(t0);
      return;
    }
    // Blue (406): Instant 7-Day Programme Episodes (Start-Over / VOD)
    if (code === 406 || key === 'Blue' || key === 'ColorF3Blue') {
      app.onBlueButton();
      this._recordDispatchTiming(t0);
      return;
    }

    // Dedicated Hardware Media keys
    if (code === 415 || code === 19 || code === 179 || key === 'Play' || key === 'Pause' || key === 'MediaPlayPause') {
      app.togglePlayPause();
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 412 || key === 'Rewind' || key === 'MediaRewind' || key === 'MediaTrackPrevious') {
      app.onGreenButton();
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 417 || key === 'FastForward' || key === 'MediaFastForward' || key === 'MediaTrackNext') {
      app.handleSeekKeyHold(1, app.getSeekStepSec());
      this._recordDispatchTiming(t0);
      return;
    }
    if (code === 413 || key === 'Stop' || key === 'MediaStop') {
      app.stopPlayback();
      this._recordDispatchTiming(t0);
      return;
    }
  }

  isTvControlKey(code, key) {
    if (this._tvKeyCodeMap && this._tvKeyCodeMap[code]) return true;
    if (key && this._tvKeyNameMap && this._tvKeyNameMap[key]) return true;
    return false;
  }

  handleNumberKey(digit) {
    if (this.app.isModalOpen()) {
      this.app.handleModalNumberKey(digit);
      return;
    }

    this.numberBuffer += digit;
    this.app.showNumberInputOverlay(this.numberBuffer);

    const jumpMs = (this.app && typeof this.app.getNumericJumpMs === 'function')
      ? this.app.getNumericJumpMs()
      : 1200;

    clearTimeout(this.numberTimer);
    this.numberTimer = setTimeout(() => {
      const channelNum = parseInt(this.numberBuffer, 10);
      this.numberBuffer = '';
      if (!isNaN(channelNum)) {
        this.app.jumpToChannelNumber(channelNum);
      }
    }, jumpMs);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = RemoteController;
}
