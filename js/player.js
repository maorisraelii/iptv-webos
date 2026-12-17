/**
 * Progressive Quality Ramp-Up (Smart ABR), LG webOS Hardware Starfish Pipeline &
 * Anti-Freeze Video/Audio Engine for LG webOS TV (Chromium 53 / webOS 4.x+) & Android TV
 *
 * v5.8.0 LG webOS Performance Overhaul (Iterations 1-25):
 *  1. Native webOS Hardware Starfish HLS pipeline mode (preferNativeHls)
 *  2. Split-screen Preview Window Resolution Capping (setPreviewMode + _applyPreviewLevelCap)
 *  3. Offload TS demuxing from main UI thread via Web Worker (enableWorker)
 *  4. Disable unused HLS text/subtitle parsers on TV (WebVTT, IMSC1, CEA-708)
 *  5. Direct Hardware Audio Bypass (audioDspBypass + direct hardware video.volume trim/gain)
 *  6. Low-RAM webOS MSE Buffer ceiling (16MB / 14s forward / 6s back buffer)
 *  7. Rapid Channel-Zap Coalescing (zapCoalesceMs + immediate in-flight abort)
 *  8. Fast Hls instance reuse (_canReuseHlsInstance: stopLoad -> loadSource -> startLoad(-1))
 *  9. Instant first-frame start (startLevel: 0 + capLevelToPlayerSize when previewing)
 * 10. Skip redundant video.load() on clean transitions when no native src was attached
 * 11. Bounded 300-entry LRU loudness dictionary + >=12s debounced localStorage flash writes
 * 12. Adaptive RMS loudness sampling interval (450ms on TV vs 250ms on desktop)
 * 13. Immediate watchdogInterval fast-pause when idle, user-paused, or in power-save
 * 14. Cached bound video DOM & HLS instance event listeners (zero per-play closure allocations)
 * 15. Throttled getStreamStats() (>=950ms memoized snapshot, zero getVideoPlaybackQuality spam)
 * 16. Pre-sorted manifestParsed level-height cache (_sortedLevelHeights) for O(1) preview caps
 * 17. Dirty-checked CSS filter & quality-cap signatures (_lastVideoCssFilterSig)
 * 18. Fail-fast network retry tuning (2 retries) on fast/TV profiles to prevent UI hangs
 * 19. 4-slot LRU <link rel="preconnect"> pool for warm favorite channel origins
 * 20. Zero-Date/zero-regex playback progress & catchup offset calculation (getPlaybackTimingInfo)
 * 21. Fast non-blocking cleanUp() short-circuit (_isAlreadyClean)
 * 22. AudioParam automation delta guard (>0.002 threshold via _lastAppliedAudioSig)
 * 23. Persistent Progressive ABR bandwidth seed (zenplay_last_bw_est)
 * 24. Immediate MSE & cache flush helper (trimPlaybackBuffersNow)
 * 25. Live player telemetry API (getPlayerPerfDiagnostics) for Settings Turbo panel
 */

const BUFFER_STORAGE_KEY = 'zenplay_iptv_buffer_mode_v4';
const PLAYER_AV_PREFS_KEY = 'zenplay_av_prefs_v1';
const PLAYER_LOUDNESS_KEY = 'zenplay_channel_loudness_v1';
const PLAYER_BW_SEED_KEY = 'zenplay_last_bw_est';

const PLAYER_LOUDNESS_MAX_LEARNED = 300;
const PLAYER_LOUDNESS_SAVE_DEBOUNCE_MS = 12000;
const PLAYER_BW_SAVE_INTERVAL_MS = 30000;
const PLAYER_ZAP_FADE_MS = 280;
const PLAYER_ZAP_FADE_START = 0.15;
const PLAYER_LOUDNESS_SAMPLE_DESKTOP_MS = 250;
const PLAYER_LOUDNESS_SAMPLE_TV_MS = 450;
const PLAYER_STREAM_STATS_TTL_MS = 950;
const PLAYER_MAX_PRECONNECT_LINKS = 4;
const PLAYER_RAPID_ZAP_WINDOW_MS = 45;
const PLAYER_DEFAULT_ZAP_COALESCE_MS = 65;

const RE_CATCHUP_START = /\$\{start\}|\{utc\}|\{start\}/gi;
const RE_CATCHUP_STOP = /\$\{stop\}|\{stop\}/gi;
const RE_CATCHUP_LUTC = /\{lutc\}|\$\{lutc\}/gi;
const RE_CATCHUP_NOW = /\{timestamp\}|\$\{now\}|\{now\}/gi;
const RE_CATCHUP_DURATION = /\$\{duration\}|\{duration\}/gi;
const RE_CATCHUP_OFFSET = /\$\{offset\}|\{offset\}/gi;

const PLAYER_DEFAULT_AV_PREFS = {
  audioNormMode: 'off',
  audioVoiceBoost: false,
  audioZapFade: true,
  videoQualityMode: 'smart',
  streamLatencyMode: 'standard',
  memorySaverMode: 'auto'
};

const PLAYER_DEFAULT_WEBOS_PERF_CFG = {
  preferNativeHls: false,
  previewMaxHeight: 0,
  audioDspBypass: false,
  enableHlsWorker: true,
  lowRamBuffer: false,
  zapCoalesceMs: 0,
  isFullscreen: false
};

const PLAYER_AUDIO_NORM_CURVES = {
  off: { threshold: 0, ratio: 1, knee: 0, attack: 0.003, release: 0.25, targetDb: -18, makeup: 1.0 },
  gentle: { threshold: -20, ratio: 3, knee: 18, attack: 0.01, release: 0.25, targetDb: -18, makeup: 1.05 },
  broadcast: { threshold: -26, ratio: 6, knee: 14, attack: 0.005, release: 0.22, targetDb: -16, makeup: 1.15 },
  night: { threshold: -34, ratio: 10, knee: 10, attack: 0.003, release: 0.18, targetDb: -22, makeup: 1.3 }
};

const PLAYER_QUALITY_MODES = { smart: true, max: true, hd1080: true, hd720: true };
const PLAYER_LATENCY_MODES = { standard: true, low: true };
const PLAYER_MEMORY_MODES = { auto: true, aggressive: true, off: true };
const PLAYER_PRECOMPUTED_CAP_HEIGHTS = [360, 480, 540, 576, 720, 1080, 1440, 2160];

const BUFFER_PROFILES = {
  smart: {
    id: 'smart',
    label: 'אוטומטי חכם — איכות מדורגת לפי באפר (מומלץ)',
    maxBufferLength: 65,
    maxMaxBufferLength: 120,
    backBufferLength: 45,
    liveSyncDurationCount: 3,
    liveMaxLatencyDurationCount: 10,
    progressiveQuality: true
  },
  fast: {
    id: 'fast',
    label: 'מהיר (15 שניות)',
    maxBufferLength: 15,
    maxMaxBufferLength: 30,
    backBufferLength: 15,
    liveSyncDurationCount: 3,
    liveMaxLatencyDurationCount: 6,
    progressiveQuality: false
  },
  balanced: {
    id: 'balanced',
    label: 'מאוזן (35 שניות)',
    maxBufferLength: 35,
    maxMaxBufferLength: 70,
    backBufferLength: 30,
    liveSyncDurationCount: 4,
    liveMaxLatencyDurationCount: 9,
    progressiveQuality: false
  },
  deep: {
    id: 'deep',
    label: 'באפר גבוה נגד תקיעות (65 שניות)',
    maxBufferLength: 65,
    maxMaxBufferLength: 120,
    backBufferLength: 45,
    liveSyncDurationCount: 5,
    liveMaxLatencyDurationCount: 12,
    progressiveQuality: false
  },
  extreme: {
    id: 'extreme',
    label: 'אקסטרים (120 שניות)',
    maxBufferLength: 120,
    maxMaxBufferLength: 180,
    backBufferLength: 60,
    liveSyncDurationCount: 7,
    liveMaxLatencyDurationCount: 16,
    progressiveQuality: false
  }
};

function parsePerfBool(val, fallback) {
  if (typeof val === 'boolean') return val;
  if (val === 'on' || val === 'true' || val === 1 || val === '1') return true;
  if (val === 'off' || val === 'false' || val === 0 || val === '0') return false;
  return Boolean(fallback);
}

class VideoPlayer {
  constructor(videoElement, callbacks) {
    this.video = videoElement;
    this.callbacks = callbacks || {};
    this.hls = null;
    this.currentChannel = null;
    this.currentProgramme = null;
    this.catchupOriginStartMs = 0;
    this._streamCatchupOriginMs = 0;
    this._pendingCatchupTargetMs = 0;
    this._catchupSeekDebounceTimer = null;
    this._lastBoundaryCheckMs = 0;
    this._catchupLevelLive = null;
    this._catchupLevelDuration = 0;
    this._catchupContinuationInFlight = false;
    this._catchupContinuationCount = 0;
    this._lastCatchupContinuationMs = 0;
    this.retryCount = 0;
    this.maxRetries = 3;
    this.retryTimer = null;
    this._networkRetryTimer = null;
    this._unmuteTimer = null;
    this.usedNativeFallback = false;
    this._isNativePlayback = false;
    this._nativeStarfishActive = false;
    this._nativeSrcAttached = false;
    this._enteringNative = false;
    this._isCleaningUp = false;
    this._isAlreadyClean = true;
    this._isPlaying = false;
    this.userPaused = false;
    this.lastMediaRecoveryMs = 0;
    this._mediaRecoveryAttempts = 0;
    this._hlsIsCatchup = false;
    this._hlsReused = false;
    this._hlsWorkerActive = false;
    this._currentUrl = '';
    this.currentQualityTier = 'auto';

    // Rapid zap coalescing state
    this._zapCoalesceTimer = null;
    this._lastPlayCallMs = 0;
    this._playSeq = 0;
    this._inFlightLoad = false;

    // Watchdog & Progressive Quality Ramp-Up timer
    this.watchdogInterval = null;
    this.lastWatchdogTime = -1;
    this.stallTicks = 0;
    this._stallRecoveryAttempts = 0;
    this._lastStallRecoveryMs = 0;

    // 4-slot preconnect LRU pool
    this._lastPreconnectOrigin = '';
    this._preconnectLinkEl = null;
    this._preconnectLru = [];

    // Cached level-height sort table & CSS/Quality dirty signatures
    this._sortedLevelHeights = null;
    this._cachedLevelsRef = null;
    this._levelCapByHeight = null;
    this._maxBitrateLevelIdx = -1;
    this._previewCapActive = false;
    this._lastVideoCssFilterSig = null;
    this._hasExplicitPictureCalibration = false;
    this._picBrightness = 100;
    this._picContrast = 100;
    this._picSaturation = 100;

    // Throttled telemetry & ABR bandwidth seed
    this._streamStatsCache = null;
    this._streamStatsCacheMs = 0;
    this._lastBandwidthEst = 0;
    this._lastBandwidthSaveMs = 0;
    this._lastSavedBandwidthEst = 0;
    this._bandwidthDirty = false;

    // Cached DOM & HLS event listeners
    this._boundVideoListeners = null;
    this._boundWatchdogTick = null;
    this._boundZapFadeStep = null;
    this._boundLoudnessTick = null;

    // AV Audio & Quality Engine + webOS Perf runtime state
    this._avPrefs = null;
    this._webosPerfCfg = null;
    this._loudnessData = null;
    this._zapFadeFactor = 1.0;
    this._zapFadeTimer = null;
    this._zapFadeRaf = null;
    this._zapFadeStartMs = 0;
    this._audioCtx = null;
    this._mediaSourceNode = null;
    this._mediaSourceVideo = null;
    this._highPassFilter = null;
    this._voiceBoostFilter = null;
    this._rmsAutoGainNode = null;
    this._compressorNode = null;
    this._makeupGainNode = null;
    this._analyserNode = null;
    this._analyserFloatBuf = typeof Float32Array === 'function' ? new Float32Array(512) : null;
    this._analyserByteBuf = null;
    this._webAudioGraphReady = false;
    this._lastAppliedAudioSig = null;
    this._loudnessSampleTimer = null;
    this._loudnessSampleIntervalMs = 0;
    this._loudnessSaveTimer = null;
    this._loudnessDirty = false;
    this._isPowerSaveMode = false;
    this._currentRmsGain = 1.0;
    this._lastSampledDb = null;
    this._lastLoudnessPersistMs = 0;
    this._lastPersistedLoudnessChId = '';
    this._lastPersistedGain = 1.0;

    this.bufferMode = this.loadBufferMode();
    this._ensureAvRuntimeState();
    this.initListeners();
    this.startWatchdogAndQualityRamp();
  }

  _ensureAvRuntimeState() {
    if (!this._avPrefs) {
      this._avPrefs = this.loadAvPrefs();
    }
    if (!this._webosPerfCfg) {
      this._webosPerfCfg = this._sanitizeWebosPerfConfig(null, PLAYER_DEFAULT_WEBOS_PERF_CFG);
    }
    if (!this._loudnessData) {
      this._loudnessData = this.loadLoudnessData();
    }
    if (!this._lastBandwidthEst || !isFinite(this._lastBandwidthEst)) {
      this._lastBandwidthEst = this._loadBandwidthSeed();
      this._lastSavedBandwidthEst = this._lastBandwidthEst;
    }
    if (!this._analyserFloatBuf && typeof Float32Array === 'function') {
      this._analyserFloatBuf = new Float32Array(512);
    }
    if (!Array.isArray(this._preconnectLru)) {
      this._preconnectLru = [];
    }
    if (typeof this._isPowerSaveMode !== 'boolean') {
      this._isPowerSaveMode = false;
    }
    if (typeof this._stallRecoveryAttempts !== 'number') {
      this._stallRecoveryAttempts = 0;
    }
    if (typeof this._lastStallRecoveryMs !== 'number') {
      this._lastStallRecoveryMs = 0;
    }
    if (typeof this._lastPreconnectOrigin !== 'string') {
      this._lastPreconnectOrigin = '';
    }
    if (typeof this._zapFadeFactor !== 'number' || !isFinite(this._zapFadeFactor)) {
      this._zapFadeFactor = 1.0;
    }
    if (typeof this._currentRmsGain !== 'number' || !isFinite(this._currentRmsGain)) {
      this._currentRmsGain = 1.0;
    }
    if (typeof this._webAudioGraphReady !== 'boolean') {
      this._webAudioGraphReady = false;
    }
    if (typeof this._isAlreadyClean !== 'boolean') {
      this._isAlreadyClean = false;
    }
    if (typeof this._playSeq !== 'number') {
      this._playSeq = 0;
    }
  }

  _sanitizeWebosPerfConfig(raw, base) {
    const fallback = base || PLAYER_DEFAULT_WEBOS_PERF_CFG;
    const src = raw && typeof raw === 'object' ? raw : {};

    let previewMaxHeight = fallback.previewMaxHeight;
    if (src.previewMaxHeight !== undefined && src.previewMaxHeight !== null) {
      const parsedH = parseInt(src.previewMaxHeight, 10);
      previewMaxHeight = (!isNaN(parsedH) && parsedH > 0) ? parsedH : 0;
    }

    let zapCoalesceMs = fallback.zapCoalesceMs;
    if (typeof src.zapCoalesceMs === 'boolean') {
      zapCoalesceMs = src.zapCoalesceMs ? PLAYER_DEFAULT_ZAP_COALESCE_MS : 0;
    } else if (src.zapCoalesceMs !== undefined && src.zapCoalesceMs !== null) {
      const parsedZap = parseInt(src.zapCoalesceMs, 10);
      if (!isNaN(parsedZap)) {
        zapCoalesceMs = Math.max(0, Math.min(500, parsedZap));
      }
    }

    return {
      preferNativeHls: parsePerfBool(src.preferNativeHls, fallback.preferNativeHls),
      previewMaxHeight: previewMaxHeight,
      audioDspBypass: parsePerfBool(src.audioDspBypass, fallback.audioDspBypass),
      enableHlsWorker: src.enableHlsWorker === undefined ? Boolean(fallback.enableHlsWorker) : parsePerfBool(src.enableHlsWorker, fallback.enableHlsWorker),
      lowRamBuffer: parsePerfBool(src.lowRamBuffer, fallback.lowRamBuffer),
      zapCoalesceMs: zapCoalesceMs,
      isFullscreen: parsePerfBool(src.isFullscreen, fallback.isFullscreen)
    };
  }

  getWebosPerfConfig() {
    this._ensureAvRuntimeState();
    const cfg = this._webosPerfCfg;
    return {
      preferNativeHls: cfg.preferNativeHls,
      previewMaxHeight: cfg.previewMaxHeight,
      audioDspBypass: cfg.audioDspBypass,
      enableHlsWorker: cfg.enableHlsWorker,
      lowRamBuffer: cfg.lowRamBuffer,
      zapCoalesceMs: cfg.zapCoalesceMs,
      isFullscreen: cfg.isFullscreen
    };
  }

  setWebosPerfConfig(cfg) {
    this._ensureAvRuntimeState();
    const prev = this._webosPerfCfg;
    const next = this._sanitizeWebosPerfConfig(cfg, prev);
    this._webosPerfCfg = next;
    this._streamStatsCache = null;

    if (next.audioDspBypass) {
      this._stopLoudnessSampler();
      if (this._webAudioGraphReady) {
        this._updateWebAudioParams();
      }
      this.applyEffectiveVolume();
    } else if (prev.audioDspBypass && !next.audioDspBypass) {
      if ((this._avPrefs.audioNormMode !== 'off' || this._avPrefs.audioVoiceBoost) && this.hls && !this._isNativePlayback) {
        this.ensureWebAudioPipeline();
      }
      if (this._webAudioGraphReady) {
        this._updateWebAudioParams();
      }
      this._syncLoudnessSamplerState();
      this.applyEffectiveVolume();
    }

    // Live pipeline switch when toggling preferNativeHls while actively playing a live HLS channel
    const wasActiveSession = Boolean((this.hls || this._nativeStarfishActive) && this.currentChannel && this._currentUrl && !this._hlsIsCatchup);
    if (wasActiveSession && prev.preferNativeHls !== next.preferNativeHls) {
      const activeUrl = this._currentUrl;
      const isHls = activeUrl.indexOf('.m3u8') !== -1 || activeUrl.indexOf('m3u8') !== -1;
      if (isHls) {
        const shouldNative = this._shouldUseNativeStarfishHls(true, false);
        const hasHlsLib = typeof window !== 'undefined' && Boolean(window.Hls && window.Hls.isSupported());
        if (shouldNative && !this._isNativePlayback) {
          this.cleanUp();
          this._isAlreadyClean = false;
          this._nativeStarfishActive = true;
          this.playNative(activeUrl);
          return this.getWebosPerfConfig();
        }
        if (!shouldNative && this._nativeStarfishActive && hasHlsLib) {
          this.cleanUp();
          this._isAlreadyClean = false;
          this._nativeStarfishActive = false;
          this.playHls(activeUrl, false);
          return this.getWebosPerfConfig();
        }
      }
    }

    if (this.hls) {
      this._applyHlsConfigTuning(this._hlsIsCatchup);
      this.applyVideoQualityMode();
    }

    return this.getWebosPerfConfig();
  }

  setPreviewMode(isPreview) {
    this._ensureAvRuntimeState();
    const preview = Boolean(isPreview);
    this._webosPerfCfg.isFullscreen = !preview;
    if (this.hls && this.hls.config) {
      this.hls.config.capLevelToPlayerSize = Boolean(preview && this._webosPerfCfg.previewMaxHeight > 0);
    }
    this._applyPreviewLevelCap();
    this._streamStatsCache = null;
    return !preview;
  }

  _applyPreviewLevelCap() {
    this._ensureAvRuntimeState();
    if (!this.hls) {
      this._previewCapActive = false;
      return -1;
    }

    const qMode = this._avPrefs.videoQualityMode || 'smart';
    const isPreview = !this._webosPerfCfg.isFullscreen;
    const maxPreviewH = this._webosPerfCfg.previewMaxHeight;

    if (isPreview && maxPreviewH > 0) {
      const effectiveMaxH = qMode === 'hd720' ? Math.min(720, maxPreviewH) : (qMode === 'hd1080' ? Math.min(1080, maxPreviewH) : maxPreviewH);
      const capIdx = this._resolveLevelCapForHeight(effectiveMaxH);
      if (capIdx >= 0) {
        this.hls.autoLevelCapping = capIdx;
        if (typeof this.hls.nextLevel === 'number' && this.hls.nextLevel > capIdx) {
          this.hls.nextLevel = -1;
        }
        if (typeof this.hls.currentLevel === 'number' && this.hls.currentLevel > capIdx) {
          this.hls.currentLevel = -1;
        }
        this._previewCapActive = true;
        return capIdx;
      }
    }

    this._previewCapActive = false;
    if (qMode === 'hd720' || qMode === 'hd1080') {
      const explicitCap = this._resolveLevelCapForHeight(qMode === 'hd720' ? 720 : 1080);
      this.hls.autoLevelCapping = explicitCap;
      return explicitCap;
    }

    this.hls.autoLevelCapping = -1;
    return -1;
  }

  _buildLevelHeightCache(levels) {
    const arr = Array.isArray(levels) ? levels : [];
    this._cachedLevelsRef = levels;
    if (arr.length === 0) {
      this._sortedLevelHeights = [];
      this._levelCapByHeight = {};
      this._maxBitrateLevelIdx = -1;
      return;
    }

    const sorted = new Array(arr.length);
    let maxBrIdx = arr.length - 1;
    let bestBr = -1;

    for (let i = 0; i < arr.length; i++) {
      const lvl = arr[i] || {};
      const h = typeof lvl.height === 'number' && lvl.height > 0 ? lvl.height : 0;
      const br = typeof lvl.bitrate === 'number' && lvl.bitrate > 0 ? lvl.bitrate : 0;
      sorted[i] = { index: i, height: h, bitrate: br };
      if (br >= bestBr) {
        bestBr = br;
        maxBrIdx = i;
      }
    }

    sorted.sort(function (a, b) {
      if (a.height !== b.height) return a.height - b.height;
      if (a.bitrate !== b.bitrate) return a.bitrate - b.bitrate;
      return a.index - b.index;
    });

    this._sortedLevelHeights = sorted;
    this._maxBitrateLevelIdx = maxBrIdx;

    // Precompute O(1) lookup table for common TV & preview resolution caps
    const capMap = {};
    for (let c = 0; c < PLAYER_PRECOMPUTED_CAP_HEIGHTS.length; c++) {
      const targetH = PLAYER_PRECOMPUTED_CAP_HEIGHTS[c];
      capMap[targetH] = this._computeCapIndexFromLevels(arr, sorted, targetH);
    }
    this._levelCapByHeight = capMap;
  }

  _computeCapIndexFromLevels(levels, sorted, maxH) {
    if (!levels || levels.length === 0) return -1;
    let capIdx = -1;
    for (let i = 0; i < levels.length; i++) {
      const lvl = levels[i];
      if (lvl && (!lvl.height || lvl.height <= maxH)) {
        capIdx = i;
      }
    }
    if (capIdx === -1) {
      capIdx = sorted && sorted.length > 0 ? sorted[0].index : 0;
    }
    return capIdx;
  }

  _resolveLevelCapForHeight(maxH) {
    if (!this.hls) return -1;
    const levels = this.hls.levels;
    if (!levels || levels.length === 0) return -1;
    if (this._cachedLevelsRef !== levels || !this._sortedLevelHeights || !this._levelCapByHeight) {
      this._buildLevelHeightCache(levels);
    }
    if (this._levelCapByHeight && typeof this._levelCapByHeight[maxH] === 'number') {
      return this._levelCapByHeight[maxH];
    }
    // Binary search on pre-sorted _sortedLevelHeights for custom height thresholds
    const sorted = this._sortedLevelHeights;
    let lo = 0;
    let hi = sorted.length - 1;
    let bestPos = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid].height <= maxH) {
        bestPos = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (bestPos === -1) {
      return sorted[0].index;
    }
    let maxIndex = sorted[0].index;
    for (let i = 0; i <= bestPos; i++) {
      if (sorted[i].index > maxIndex) {
        maxIndex = sorted[i].index;
      }
    }
    return maxIndex;
  }

  _loadBandwidthSeed() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(PLAYER_BW_SEED_KEY);
        if (raw) {
          const val = parseInt(raw, 10);
          if (!isNaN(val) && val >= 400000 && val <= 50000000) {
            return val;
          }
        }
      }
    } catch (e) {}
    return 2500000;
  }

  _recordBandwidthSample(bwEstimate, forcePersist) {
    if (typeof bwEstimate === 'number' && isFinite(bwEstimate) && bwEstimate >= 400000 && bwEstimate <= 50000000) {
      const prev = this._lastBandwidthEst || 2500000;
      this._lastBandwidthEst = Math.round(prev * 0.65 + bwEstimate * 0.35);
      this._bandwidthDirty = true;
    }
    if (!this._bandwidthDirty) return;
    const now = Date.now();
    const savedBase = this._lastSavedBandwidthEst || 2500000;
    const relDelta = Math.abs(this._lastBandwidthEst - savedBase) / Math.max(1, savedBase);
    if (forcePersist || (!this._lastBandwidthSaveMs || (now - this._lastBandwidthSaveMs >= PLAYER_BW_SAVE_INTERVAL_MS && relDelta >= 0.15))) {
      this._lastBandwidthSaveMs = now;
      this._lastSavedBandwidthEst = this._lastBandwidthEst;
      this._bandwidthDirty = false;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(PLAYER_BW_SEED_KEY, String(Math.round(this._lastBandwidthEst)));
        }
      } catch (e) {}
    }
  }

  _sanitizeAvPrefs(raw, base) {
    const fallback = base || PLAYER_DEFAULT_AV_PREFS;
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      audioNormMode: PLAYER_AUDIO_NORM_CURVES[src.audioNormMode] ? src.audioNormMode : fallback.audioNormMode,
      audioVoiceBoost: typeof src.audioVoiceBoost === 'boolean' ? src.audioVoiceBoost : Boolean(fallback.audioVoiceBoost),
      audioZapFade: typeof src.audioZapFade === 'boolean' ? src.audioZapFade : Boolean(fallback.audioZapFade),
      videoQualityMode: PLAYER_QUALITY_MODES[src.videoQualityMode] ? src.videoQualityMode : fallback.videoQualityMode,
      streamLatencyMode: PLAYER_LATENCY_MODES[src.streamLatencyMode] ? src.streamLatencyMode : fallback.streamLatencyMode,
      memorySaverMode: PLAYER_MEMORY_MODES[src.memorySaverMode] ? src.memorySaverMode : fallback.memorySaverMode
    };
  }

  loadAvPrefs() {
    let parsed = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(PLAYER_AV_PREFS_KEY);
        if (raw) parsed = JSON.parse(raw);
      }
    } catch (e) {}
    return this._sanitizeAvPrefs(parsed, PLAYER_DEFAULT_AV_PREFS);
  }

  getAvPrefs() {
    this._ensureAvRuntimeState();
    return {
      audioNormMode: this._avPrefs.audioNormMode,
      audioVoiceBoost: this._avPrefs.audioVoiceBoost,
      audioZapFade: this._avPrefs.audioZapFade,
      videoQualityMode: this._avPrefs.videoQualityMode,
      streamLatencyMode: this._avPrefs.streamLatencyMode,
      memorySaverMode: this._avPrefs.memorySaverMode
    };
  }

  setAvPrefs(prefs) {
    this._ensureAvRuntimeState();
    const prev = this._avPrefs;
    const next = this._sanitizeAvPrefs(prefs, prev);
    this._avPrefs = next;
    this._streamStatsCache = null;

    if (prefs && typeof prefs === 'object') {
      if (typeof prefs.picBrightness === 'number' && typeof prefs.picContrast === 'number' && typeof prefs.picSaturation === 'number') {
        this._hasExplicitPictureCalibration = true;
        this._picBrightness = prefs.picBrightness;
        this._picContrast = prefs.picContrast;
        this._picSaturation = prefs.picSaturation;
      }
    }

    try {
      if (typeof localStorage !== 'undefined') {
        const merged = {};
        const existingRaw = localStorage.getItem(PLAYER_AV_PREFS_KEY);
        if (existingRaw) {
          try {
            const existingObj = JSON.parse(existingRaw);
            if (existingObj && typeof existingObj === 'object') {
              const keys = Object.keys(existingObj);
              for (let i = 0; i < keys.length; i++) {
                merged[keys[i]] = existingObj[keys[i]];
              }
            }
          } catch (e) {}
        }
        merged.audioNormMode = next.audioNormMode;
        merged.audioVoiceBoost = next.audioVoiceBoost;
        merged.audioZapFade = next.audioZapFade;
        merged.videoQualityMode = next.videoQualityMode;
        merged.streamLatencyMode = next.streamLatencyMode;
        merged.memorySaverMode = next.memorySaverMode;
        localStorage.setItem(PLAYER_AV_PREFS_KEY, JSON.stringify(merged));
      }
    } catch (e) {}

    if (next.audioNormMode === 'off') {
      this._currentRmsGain = 1.0;
      this._stopLoudnessSampler();
    } else if (prev.audioNormMode === 'off') {
      const chId = this._getCurrentChannelId();
      const learned = chId && this._loudnessData && this._loudnessData.learned ? this._loudnessData.learned[chId] : null;
      if (learned && typeof learned.gain === 'number' && isFinite(learned.gain)) {
        this._currentRmsGain = Math.max(0.35, Math.min(2.4, learned.gain));
      } else {
        this._currentRmsGain = 1.0;
      }
    }

    if (!next.audioZapFade) {
      this._cancelZapFade();
      this._zapFadeFactor = 1.0;
    }

    if (!this._isAudioDspBypassed()) {
      if (this.hls && !this._isNativePlayback) {
        this.ensureWebAudioPipeline();
      }
    } else {
      this._stopLoudnessSampler();
    }

    if (this._webAudioGraphReady) {
      this._updateWebAudioParams();
    }
    this._syncLoudnessSamplerState();
    this.applyEffectiveVolume();

    if (this.hls) {
      this._applyHlsConfigTuning(this._hlsIsCatchup);
    }
    this.applyVideoQualityMode();

    return this.getAvPrefs();
  }

  _isAudioDspBypassed() {
    this._ensureAvRuntimeState();
    if (this._webosPerfCfg && this._webosPerfCfg.audioDspBypass) {
      return true;
    }
    return Boolean(this._avPrefs.audioNormMode === 'off' && !this._avPrefs.audioVoiceBoost);
  }

  _getChannelLoudnessId(channelOrId) {
    if (typeof channelOrId === 'string') return channelOrId.trim();
    if (typeof channelOrId === 'number' && isFinite(channelOrId)) return String(channelOrId);
    if (channelOrId && typeof channelOrId === 'object') {
      const id = channelOrId.id || channelOrId.uid || channelOrId.url || '';
      return id ? String(id) : '';
    }
    return '';
  }

  _getCurrentChannelId() {
    return this._getChannelLoudnessId(this.currentChannel);
  }

  _pruneLoudnessLru(learnedMap) {
    if (!learnedMap || typeof learnedMap !== 'object') return;
    const keys = Object.keys(learnedMap);
    if (keys.length <= PLAYER_LOUDNESS_MAX_LEARNED) return;
    keys.sort(function (a, b) {
      const ta = learnedMap[a] && typeof learnedMap[a].ts === 'number' ? learnedMap[a].ts : 0;
      const tb = learnedMap[b] && typeof learnedMap[b].ts === 'number' ? learnedMap[b].ts : 0;
      return ta - tb;
    });
    const toRemove = keys.length - PLAYER_LOUDNESS_MAX_LEARNED;
    for (let i = 0; i < toRemove; i++) {
      delete learnedMap[keys[i]];
    }
  }

  loadLoudnessData() {
    const empty = { trim: {}, learned: {} };
    try {
      if (typeof localStorage === 'undefined') return empty;
      const raw = localStorage.getItem(PLAYER_LOUDNESS_KEY);
      if (!raw) return empty;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return empty;
      const trim = parsed.trim && typeof parsed.trim === 'object' ? parsed.trim : {};
      const learned = parsed.learned && typeof parsed.learned === 'object' ? parsed.learned : {};
      this._pruneLoudnessLru(learned);
      return { trim: trim, learned: learned };
    } catch (e) {
      return empty;
    }
  }

  _saveLoudnessData(immediate) {
    this._ensureAvRuntimeState();
    if (immediate === false) {
      this._loudnessDirty = true;
      const now = Date.now();
      const elapsed = this._lastLoudnessPersistMs > 0 ? (now - this._lastLoudnessPersistMs) : 0;
      if (!this._loudnessSaveTimer) {
        const delayMs = this._lastLoudnessPersistMs > 0
          ? Math.max(PLAYER_LOUDNESS_SAVE_DEBOUNCE_MS, PLAYER_LOUDNESS_SAVE_DEBOUNCE_MS - elapsed)
          : PLAYER_LOUDNESS_SAVE_DEBOUNCE_MS;
        this._loudnessSaveTimer = setTimeout(() => {
          this._loudnessSaveTimer = null;
          if (this._loudnessDirty) {
            this._saveLoudnessData(true);
          }
        }, delayMs);
      }
      return;
    }

    if (this._loudnessSaveTimer) {
      clearTimeout(this._loudnessSaveTimer);
      this._loudnessSaveTimer = null;
    }
    this._loudnessDirty = false;
    this._lastLoudnessPersistMs = Date.now();
    this._pruneLoudnessLru(this._loudnessData.learned);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(PLAYER_LOUDNESS_KEY, JSON.stringify(this._loudnessData));
      }
    } catch (e) {}
  }

  setChannelVolumeTrim(channelId, trimDb) {
    this._ensureAvRuntimeState();
    const chId = (channelId === null || channelId === undefined)
      ? this._getCurrentChannelId()
      : this._getChannelLoudnessId(channelId);
    if (!chId) return 0;
    const num = Number(trimDb);
    if (!isFinite(num)) return this.getChannelVolumeTrim(chId);
    const clamped = Math.max(-6, Math.min(6, Math.round(num)));
    if (clamped === 0) {
      delete this._loudnessData.trim[chId];
    } else {
      this._loudnessData.trim[chId] = clamped;
    }
    this._streamStatsCache = null;
    this._saveLoudnessData(true);
    if (this._webAudioGraphReady) {
      this._updateWebAudioParams();
    }
    this.applyEffectiveVolume();
    return clamped;
  }

  getChannelVolumeTrim(channelId) {
    this._ensureAvRuntimeState();
    const chId = (channelId === null || channelId === undefined)
      ? this._getCurrentChannelId()
      : this._getChannelLoudnessId(channelId);
    if (!chId || !this._loudnessData || !this._loudnessData.trim) return 0;
    const val = this._loudnessData.trim[chId];
    return typeof val === 'number' && isFinite(val) ? Math.max(-6, Math.min(6, val)) : 0;
  }

  resetLoudnessMemory() {
    this._ensureAvRuntimeState();
    this._loudnessData = { trim: {}, learned: {} };
    this._currentRmsGain = 1.0;
    this._lastSampledDb = null;
    this._lastLoudnessPersistMs = 0;
    this._lastPersistedLoudnessChId = '';
    this._lastPersistedGain = 1.0;
    this._streamStatsCache = null;
    this._saveLoudnessData(true);
    if (this._webAudioGraphReady) {
      this._updateWebAudioParams();
    }
    this.applyEffectiveVolume();
  }

  _getChannelLearnedGain(channelId) {
    this._ensureAvRuntimeState();
    if (!channelId || !this._loudnessData || !this._loudnessData.learned) return 1.0;
    const entry = this._loudnessData.learned[channelId];
    if (entry && typeof entry.gain === 'number' && isFinite(entry.gain)) {
      return Math.max(0.35, Math.min(2.4, entry.gain));
    }
    return 1.0;
  }

  _getAppliedNormGainLinear() {
    this._ensureAvRuntimeState();
    if (this._avPrefs.audioNormMode === 'off') return 1.0;
    if (this._webAudioGraphReady && !(this._webosPerfCfg && this._webosPerfCfg.audioDspBypass)) {
      return Math.max(0.35, Math.min(2.4, this._currentRmsGain));
    }
    return this._getChannelLearnedGain(this._getCurrentChannelId());
  }

  applyEffectiveVolume() {
    this._ensureAvRuntimeState();
    const chId = this._getCurrentChannelId();
    const trimDb = chId ? this.getChannelVolumeTrim(chId) : 0;
    const trimLinear = trimDb === 0 ? 1.0 : Math.pow(10, trimDb / 20);
    const learnedGain = this._avPrefs.audioNormMode !== 'off' ? this._getChannelLearnedGain(chId) : 1.0;
    const fadeFactor = Math.max(0.15, Math.min(1.0, this._zapFadeFactor));
    const dspBypass = Boolean(this._webosPerfCfg && this._webosPerfCfg.audioDspBypass);

    let effectiveGain;
    if (this._webAudioGraphReady && !dspBypass) {
      // Positive trim & RMS normalization live inside Web Audio nodes to prevent double-applying gain
      effectiveGain = trimDb < 0 ? trimLinear : 1.0;
    } else {
      // Direct hardware volume path: applies per-channel trim & learned loudness directly via hardware video.volume
      effectiveGain = trimLinear * learnedGain;
    }

    const targetVol = Math.max(0.05, Math.min(1.0, effectiveGain * fadeFactor));
    if (this.video) {
      try {
        if (typeof this.video.volume !== 'number' || Math.abs(this.video.volume - targetVol) > 0.0005) {
          this.video.volume = targetVol;
        }
      } catch (e) {}
    }
    return targetVol;
  }

  _cancelZapFade() {
    if (this._zapFadeTimer) {
      clearTimeout(this._zapFadeTimer);
      this._zapFadeTimer = null;
    }
    if (this._zapFadeRaf && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      try {
        window.cancelAnimationFrame(this._zapFadeRaf);
      } catch (e) {}
      this._zapFadeRaf = null;
    }
  }

  startSoftZapFade() {
    this._ensureAvRuntimeState();
    this._cancelZapFade();

    if (!this._avPrefs.audioZapFade) {
      this._zapFadeFactor = 1.0;
      this.applyEffectiveVolume();
      return;
    }

    this._isAlreadyClean = false;
    this._zapFadeFactor = PLAYER_ZAP_FADE_START;
    this._zapFadeStartMs = Date.now();
    this.applyEffectiveVolume();

    if (!this._boundZapFadeStep) {
      this._boundZapFadeStep = () => {
        this._zapFadeTimer = null;
        this._zapFadeRaf = null;
        if (this._isCleaningUp || !this._avPrefs || !this._avPrefs.audioZapFade) {
          this._zapFadeFactor = 1.0;
          this.applyEffectiveVolume();
          return;
        }
        const elapsed = Math.max(0, Date.now() - this._zapFadeStartMs);
        const progress = Math.min(1, elapsed / PLAYER_ZAP_FADE_MS);
        this._zapFadeFactor = PLAYER_ZAP_FADE_START + (1.0 - PLAYER_ZAP_FADE_START) * progress;
        this.applyEffectiveVolume();
        if (progress < 1) {
          this._zapFadeTimer = setTimeout(this._boundZapFadeStep, 18);
        }
      };
    }

    this._zapFadeTimer = setTimeout(this._boundZapFadeStep, 18);
  }

  _setAudioParam(param, value, timeConstant) {
    if (!param) return;
    try {
      const ctx = this._audioCtx;
      const now = ctx && typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
      if (timeConstant && timeConstant > 0 && typeof param.setTargetAtTime === 'function') {
        param.setTargetAtTime(value, now, timeConstant);
      } else if (typeof param.setValueAtTime === 'function') {
        param.setValueAtTime(value, now);
      } else {
        param.value = value;
      }
    } catch (e) {
      try {
        param.value = value;
      } catch (e2) {}
    }
  }

  _updateWebAudioParams() {
    if (!this._webAudioGraphReady) return;
    const prefs = this._avPrefs || PLAYER_DEFAULT_AV_PREFS;
    const bypass = Boolean(this._webosPerfCfg && this._webosPerfCfg.audioDspBypass);
    const normMode = bypass ? 'off' : (prefs.audioNormMode || 'off');
    const curve = PLAYER_AUDIO_NORM_CURVES[normMode] || PLAYER_AUDIO_NORM_CURVES.off;
    const voiceBoost = !bypass && Boolean(prefs.audioVoiceBoost);
    const trimDb = bypass ? 0 : this.getChannelVolumeTrim();
    const posTrimGain = trimDb > 0 ? Math.pow(10, trimDb / 20) : 1.0;

    const hpFreq = voiceBoost ? 90 : 20;
    const vbGain = voiceBoost ? 3.5 : 0;
    const rmsGain = normMode === 'off' ? 1.0 : this._currentRmsGain;
    const makeupGain = bypass ? 1.0 : (curve.makeup * posTrimGain);
    const prev = this._lastAppliedAudioSig;

    if (this._highPassFilter && (!prev || Math.abs(prev.hpFreq - hpFreq) > 0.002)) {
      this._setAudioParam(this._highPassFilter.frequency, hpFreq, 0.04);
    }
    if (this._voiceBoostFilter && (!prev || Math.abs(prev.vbGain - vbGain) > 0.002)) {
      this._setAudioParam(this._voiceBoostFilter.gain, vbGain, 0.04);
    }
    if (this._rmsAutoGainNode && (!prev || Math.abs(prev.rmsGain - rmsGain) > 0.002)) {
      this._setAudioParam(this._rmsAutoGainNode.gain, rmsGain, 0.08);
    }
    if (this._compressorNode && (!prev || prev.normMode !== normMode)) {
      this._setAudioParam(this._compressorNode.threshold, curve.threshold, 0);
      this._setAudioParam(this._compressorNode.ratio, curve.ratio, 0);
      this._setAudioParam(this._compressorNode.knee, curve.knee, 0);
      this._setAudioParam(this._compressorNode.attack, curve.attack, 0);
      this._setAudioParam(this._compressorNode.release, curve.release, 0);
    }
    if (this._makeupGainNode && (!prev || Math.abs(prev.makeupGain - makeupGain) > 0.002)) {
      this._setAudioParam(this._makeupGainNode.gain, makeupGain, 0.05);
    }

    this._lastAppliedAudioSig = {
      hpFreq: hpFreq,
      vbGain: vbGain,
      rmsGain: rmsGain,
      normMode: normMode,
      makeupGain: makeupGain
    };
  }

  ensureWebAudioPipeline() {
    this._ensureAvRuntimeState();
    const prefs = this._avPrefs;

    // AUDIO SAFETY: Never touch createMediaElementSource on native/cross-origin streams or when DSP bypass/off
    if (!this.video || !this.hls || this._isNativePlayback) {
      return false;
    }
    if (this._isAudioDspBypassed()) {
      if (this._webAudioGraphReady) {
        this._updateWebAudioParams();
      }
      this._stopLoudnessSampler();
      return false;
    }

    const AudioCtx = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AudioCtx) {
      return false;
    }

    if (!this._audioCtx) {
      try {
        this._audioCtx = new AudioCtx();
      } catch (e) {
        return false;
      }
    }

    // AUDIO SAFETY: Never attach createMediaElementSource while AudioContext is suspended (prevents cold-boot mute)
    if (!this._audioCtx || this._audioCtx.state !== 'running') {
      return false;
    }

    if (this._webAudioGraphReady && this._mediaSourceVideo === this.video) {
      this._updateWebAudioParams();
      this._syncLoudnessSamplerState();
      return true;
    }

    try {
      const ctx = this._audioCtx;
      if (!this._mediaSourceNode || this._mediaSourceVideo !== this.video) {
        this._mediaSourceNode = ctx.createMediaElementSource(this.video);
        this._mediaSourceVideo = this.video;
      }

      this._highPassFilter = ctx.createBiquadFilter();
      this._highPassFilter.type = 'highpass';
      this._setAudioParam(this._highPassFilter.Q, 0.7, 0);

      this._voiceBoostFilter = ctx.createBiquadFilter();
      this._voiceBoostFilter.type = 'peaking';
      this._setAudioParam(this._voiceBoostFilter.frequency, 2400, 0);
      this._setAudioParam(this._voiceBoostFilter.Q, 1.1, 0);

      this._rmsAutoGainNode = ctx.createGain();
      this._compressorNode = ctx.createDynamicsCompressor();
      this._makeupGainNode = ctx.createGain();
      this._analyserNode = ctx.createAnalyser();
      this._analyserNode.fftSize = 512;

      const chId = this._getCurrentChannelId();
      if (prefs.audioNormMode !== 'off' && chId) {
        this._currentRmsGain = this._getChannelLearnedGain(chId);
      } else {
        this._currentRmsGain = 1.0;
      }

      this._mediaSourceNode.connect(this._highPassFilter);
      this._highPassFilter.connect(this._voiceBoostFilter);
      this._voiceBoostFilter.connect(this._rmsAutoGainNode);
      this._rmsAutoGainNode.connect(this._compressorNode);
      this._compressorNode.connect(this._makeupGainNode);
      this._makeupGainNode.connect(this._analyserNode);
      this._analyserNode.connect(ctx.destination);

      this._lastAppliedAudioSig = null;
      this._webAudioGraphReady = true;
      this._updateWebAudioParams();
      this.applyEffectiveVolume();
      this._syncLoudnessSamplerState();
      return true;
    } catch (e) {
      this._webAudioGraphReady = false;
      return false;
    }
  }

  resumeAudioPipeline() {
    this._ensureAvRuntimeState();
    const hasPromise = typeof Promise === 'function';

    if (this._isAudioDspBypassed() && !this._webAudioGraphReady) {
      return hasPromise ? Promise.resolve(false) : false;
    }

    const AudioCtx = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AudioCtx) {
      return hasPromise ? Promise.resolve(false) : false;
    }

    if (!this._audioCtx) {
      try {
        this._audioCtx = new AudioCtx();
      } catch (e) {
        return hasPromise ? Promise.resolve(false) : false;
      }
    }

    if (this._audioCtx.state === 'running') {
      const ok = this.ensureWebAudioPipeline();
      return hasPromise ? Promise.resolve(ok) : ok;
    }

    if (typeof this._audioCtx.resume === 'function') {
      try {
        return this._audioCtx.resume().then(
          () => {
            if (this._audioCtx && this._audioCtx.state === 'running') {
              return this.ensureWebAudioPipeline();
            }
            return false;
          },
          () => false
        );
      } catch (e) {
        return hasPromise ? Promise.resolve(false) : false;
      }
    }

    return hasPromise ? Promise.resolve(false) : false;
  }

  _isPowerSaveActive() {
    if (this._isPowerSaveMode) return true;
    if (typeof window !== 'undefined' && window.app && window.app.isPowerSaveMode) return true;
    if (typeof document !== 'undefined' && document.hidden) return true;
    return false;
  }

  setPowerSaveMode(active) {
    this._ensureAvRuntimeState();
    this._isPowerSaveMode = Boolean(active);
    if (this._isPowerSaveMode) {
      this._stopLoudnessSampler();
      try {
        if (this._audioCtx && this._audioCtx.state === 'running' && typeof this._audioCtx.suspend === 'function') {
          const sp = this._audioCtx.suspend();
          if (sp && typeof sp.catch === 'function') sp.catch(function () {});
        }
      } catch (e) {}
    } else {
      try {
        if (this._audioCtx && this._audioCtx.state === 'suspended' && typeof this._audioCtx.resume === 'function') {
          const rp = this._audioCtx.resume();
          if (rp && typeof rp.catch === 'function') rp.catch(function () {});
        }
      } catch (e) {}
      this._syncLoudnessSamplerState();
    }
  }

  _getLoudnessSampleIntervalMs() {
    return this.isTvPlatform() ? PLAYER_LOUDNESS_SAMPLE_TV_MS : PLAYER_LOUDNESS_SAMPLE_DESKTOP_MS;
  }

  _stopLoudnessSampler() {
    if (this._loudnessSampleTimer) {
      clearInterval(this._loudnessSampleTimer);
      this._loudnessSampleTimer = null;
      this._loudnessSampleIntervalMs = 0;
    }
  }

  _syncLoudnessSamplerState() {
    this._ensureAvRuntimeState();
    const shouldRun = Boolean(
      this._webAudioGraphReady &&
      !this._isAudioDspBypassed() &&
      this._audioCtx &&
      this._audioCtx.state === 'running' &&
      this._analyserNode &&
      this.hls &&
      !this._isNativePlayback &&
      !this._isCleaningUp &&
      !this._isPowerSaveActive() &&
      this.video &&
      !this.video.paused &&
      !this.video.muted &&
      this.video.volume > 0 &&
      !this.userPaused &&
      this._avPrefs.audioNormMode !== 'off'
    );

    if (!shouldRun) {
      this._stopLoudnessSampler();
      return;
    }

    const targetInterval = this._getLoudnessSampleIntervalMs();
    if (this._loudnessSampleTimer && this._loudnessSampleIntervalMs !== targetInterval) {
      this._stopLoudnessSampler();
    }

    if (!this._loudnessSampleTimer) {
      if (!this._boundLoudnessTick) {
        this._boundLoudnessTick = () => {
          this.sampleChannelLoudness();
        };
      }
      this._loudnessSampleIntervalMs = targetInterval;
      this._loudnessSampleTimer = setInterval(this._boundLoudnessTick, targetInterval);
    }
  }

  sampleChannelLoudness() {
    this._ensureAvRuntimeState();
    if (
      !this._webAudioGraphReady ||
      this._isAudioDspBypassed() ||
      !this._audioCtx ||
      this._audioCtx.state !== 'running' ||
      !this._analyserNode ||
      !this.hls ||
      this._isNativePlayback ||
      this._isCleaningUp ||
      this._isPowerSaveActive() ||
      this._avPrefs.audioNormMode === 'off' ||
      (this.video && (this.video.paused || this.video.muted || this.video.volume === 0 || this.userPaused))
    ) {
      this._stopLoudnessSampler();
      return null;
    }

    const analyser = this._analyserNode;
    const len = analyser.fftSize || 512;
    let sumSq = 0;

    try {
      if (typeof analyser.getFloatTimeDomainData === 'function' && typeof Float32Array === 'function') {
        if (!this._analyserFloatBuf || this._analyserFloatBuf.length !== len) {
          this._analyserFloatBuf = new Float32Array(len);
        }
        analyser.getFloatTimeDomainData(this._analyserFloatBuf);
        for (let i = 0; i < len; i++) {
          const s = this._analyserFloatBuf[i];
          sumSq += s * s;
        }
      } else if (typeof analyser.getByteTimeDomainData === 'function' && typeof Uint8Array === 'function') {
        if (!this._analyserByteBuf || this._analyserByteBuf.length !== len) {
          this._analyserByteBuf = new Uint8Array(len);
        }
        analyser.getByteTimeDomainData(this._analyserByteBuf);
        for (let i = 0; i < len; i++) {
          const s = (this._analyserByteBuf[i] - 128) / 128;
          sumSq += s * s;
        }
      } else {
        return null;
      }
    } catch (e) {
      return null;
    }

    const rms = Math.sqrt(sumSq / len);
    const dbfs = rms > 1e-6 ? (20 * Math.log(rms)) / Math.LN10 : -100;

    // Ignore silence / dead air so we never boost background noise during channel loads
    if (dbfs <= -55) {
      return { dbfs: dbfs, rms: rms, gain: this._currentRmsGain, skipped: true };
    }

    const curve = PLAYER_AUDIO_NORM_CURVES[this._avPrefs.audioNormMode] || PLAYER_AUDIO_NORM_CURVES.gentle;
    const targetDb = curve.targetDb;
    const deltaDb = Math.max(-12, Math.min(12, targetDb - dbfs));
    const idealGain = this._currentRmsGain * Math.pow(10, deltaDb / 20);
    const nextGain = Math.max(0.35, Math.min(2.4, this._currentRmsGain + (idealGain - this._currentRmsGain) * 0.25));

    this._currentRmsGain = nextGain;
    this._lastSampledDb = dbfs;

    const prevAppliedGain = this._lastAppliedAudioSig ? this._lastAppliedAudioSig.rmsGain : -1;
    if (this._rmsAutoGainNode && Math.abs(nextGain - prevAppliedGain) > 0.002) {
      this._setAudioParam(this._rmsAutoGainNode.gain, nextGain, 0.12);
      if (this._lastAppliedAudioSig) {
        this._lastAppliedAudioSig.rmsGain = nextGain;
      }
    }

    const chId = this._getCurrentChannelId();
    if (chId) {
      const now = Date.now();
      const roundedDb = Math.round(dbfs * 10) / 10;
      const roundedGain = Math.round(nextGain * 1000) / 1000;
      this._loudnessData.learned[chId] = {
        db: roundedDb,
        gain: roundedGain,
        ts: now
      };
      this._pruneLoudnessLru(this._loudnessData.learned);
      if (
        this._lastPersistedLoudnessChId !== chId ||
        Math.abs(roundedGain - (this._lastPersistedGain || 1.0)) >= 0.03
      ) {
        this._lastPersistedLoudnessChId = chId;
        this._lastPersistedGain = roundedGain;
        this._saveLoudnessData(false);
      }
    }

    return { dbfs: dbfs, rms: rms, gain: nextGain, skipped: false };
  }

  isAndroidTvWebView() {
    if (typeof window === 'undefined') return false;
    try {
      return (
        Boolean(window.__IPTV_ANDROID_TV) ||
        Boolean(window.__IPTV_IS_ANDROID_TV) ||
        (window.location && window.location.hostname === 'appassets.androidplatform.net') ||
        Boolean(window.AndroidTvHost)
      );
    } catch (e) {
      return false;
    }
  }

  isWebOSPlatform() {
    if (typeof window === 'undefined') return false;
    try {
      if (window.__IPTV_IS_WEBOS === true) return true;
      if (typeof document !== 'undefined' && document.documentElement && document.documentElement.classList) {
        const cls = document.documentElement.classList;
        if (cls.contains('webos-device')) return true;
      }
      if (window.webOS || window.webOSSystem || window.PalmSystem) return true;
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      return /Web0S|webOS|LG NetCast/i.test(ua);
    } catch (e) {
      return false;
    }
  }

  isTvPlatform() {
    if (typeof window === 'undefined') return false;
    try {
      if (window.__IPTV_IS_TV === true || window.__IPTV_IS_WEBOS === true) return true;
      if (typeof document !== 'undefined' && document.documentElement && document.documentElement.classList) {
        const cls = document.documentElement.classList;
        if (cls.contains('tv-platform') || cls.contains('webos-device')) return true;
      }
      if (this.isAndroidTvWebView()) return true;
      return this.isWebOSPlatform();
    } catch (e) {
      return false;
    }
  }

  _supportsNativeHls() {
    if (!this.video) return false;
    if (this.isWebOSPlatform()) return true;
    try {
      if (typeof this.video.canPlayType === 'function') {
        const canApple = this.video.canPlayType('application/vnd.apple.mpegurl');
        if (canApple === 'probably' || canApple === 'maybe') return true;
        const canMpegUrl = this.video.canPlayType('application/x-mpegURL');
        if (canMpegUrl === 'probably' || canMpegUrl === 'maybe') return true;
      }
    } catch (e) {}
    return false;
  }

  _shouldUseNativeStarfishHls(isHls, isCatchup) {
    this._ensureAvRuntimeState();
    if (!isHls || isCatchup) return false;
    if (!this._webosPerfCfg || !this._webosPerfCfg.preferNativeHls) return false;
    if (!this._isAudioDspBypassed()) return false;
    return this._supportsNativeHls();
  }

  _shouldEnableHlsWorker() {
    this._ensureAvRuntimeState();
    return Boolean(typeof Worker === 'function' && (!this._webosPerfCfg || this._webosPerfCfg.enableHlsWorker !== false));
  }

  _canReuseHlsInstance(isHls, isCatchup, hasHlsLib, useNativeStarfish) {
    if (!isHls || !hasHlsLib || useNativeStarfish) return false;
    if (!this.hls || this._isNativePlayback) return false;
    if (isCatchup || this._hlsIsCatchup) return false;
    if (Boolean(this._hlsWorkerActive) !== this._shouldEnableHlsWorker()) return false;
    return typeof this.hls.stopLoad === 'function' && typeof this.hls.loadSource === 'function';
  }

  loadBufferMode() {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem(BUFFER_STORAGE_KEY);
        if (saved && BUFFER_PROFILES[saved]) {
          return saved;
        }
      }
    } catch (e) {}
    return 'smart';
  }

  _getEffectiveHlsTuning(isCatchup) {
    this._ensureAvRuntimeState();
    const prof = this.getBufferProfile();
    const av = this._avPrefs;
    const perf = this._webosPerfCfg;
    const isAndroidTv = this.isAndroidTvWebView();
    const isTv = this.isTvPlatform();
    const lowRam = Boolean(perf && perf.lowRamBuffer);

    let maxBufferLength = prof.maxBufferLength;
    let maxMaxBufferLength = prof.maxMaxBufferLength;
    let backBufferLength = prof.backBufferLength;
    let maxBufferSize = 60 * 1000 * 1000;

    if (lowRam) {
      maxBufferLength = Math.min(prof.maxBufferLength, 14);
      maxMaxBufferLength = Math.min(prof.maxMaxBufferLength, 24);
      backBufferLength = Math.min(prof.backBufferLength, 6);
      maxBufferSize = 16 * 1000 * 1000;
    } else if (av.memorySaverMode === 'aggressive') {
      maxBufferLength = Math.min(prof.maxBufferLength, 20);
      maxMaxBufferLength = Math.min(prof.maxMaxBufferLength, 35);
      backBufferLength = Math.min(prof.backBufferLength, 10);
      maxBufferSize = 20 * 1000 * 1000;
    } else if (av.memorySaverMode !== 'off' && isAndroidTv) {
      maxBufferLength = Math.min(prof.maxBufferLength, 24);
      maxMaxBufferLength = Math.min(prof.maxMaxBufferLength, 45);
      backBufferLength = Math.min(prof.backBufferLength, 15);
      maxBufferSize = 30 * 1000 * 1000;
    } else if (av.memorySaverMode !== 'off' && isTv) {
      maxBufferLength = Math.min(prof.maxBufferLength, 24);
      maxMaxBufferLength = Math.min(prof.maxMaxBufferLength, 45);
      backBufferLength = Math.min(prof.backBufferLength, 10);
      maxBufferSize = 24 * 1000 * 1000;
    }

    if (isCatchup && (av.memorySaverMode !== 'off' || isTv || lowRam)) {
      backBufferLength = Math.min(backBufferLength, lowRam ? 6 : 12);
    }

    const isLowLatency = av.streamLatencyMode === 'low';
    const liveSyncDurationCount = isCatchup ? 99999 : (isLowLatency ? 2 : prof.liveSyncDurationCount);
    const liveMaxLatencyDurationCount = isCatchup ? Infinity : (isLowLatency ? 5 : prof.liveMaxLatencyDurationCount);
    const abrEwmaFastLive = isLowLatency ? 1.8 : 2.5;
    const isMaxQuality = av.videoQualityMode === 'max';
    const isSmartQuality = av.videoQualityMode === 'smart';
    const isFastProfile = this.bufferMode === 'fast';
    const startLevel = (isSmartQuality || (isFastProfile && !isMaxQuality)) ? 0 : -1;
    const seededBw = (typeof this._lastBandwidthEst === 'number' && this._lastBandwidthEst >= 400000)
      ? Math.max(500000, Math.round(this._lastBandwidthEst * 0.85))
      : 2500000;
    const abrEwmaDefaultEstimate = isMaxQuality ? 12000000 : seededBw;
    const isPreviewCapped = Boolean(perf && !perf.isFullscreen && perf.previewMaxHeight > 0 && !isMaxQuality);
    const isFastOrTv = Boolean(isTv || isFastProfile || lowRam);

    return {
      enableWorker: this._shouldEnableHlsWorker(),
      capLevelToPlayerSize: isPreviewCapped,
      maxBufferLength: maxBufferLength,
      maxMaxBufferLength: maxMaxBufferLength,
      backBufferLength: backBufferLength,
      maxBufferSize: maxBufferSize,
      liveSyncDurationCount: liveSyncDurationCount,
      liveMaxLatencyDurationCount: liveMaxLatencyDurationCount,
      abrEwmaFastLive: abrEwmaFastLive,
      startLevel: startLevel,
      abrEwmaDefaultEstimate: abrEwmaDefaultEstimate,
      manifestLoadingMaxRetry: isFastOrTv ? 2 : 3,
      levelLoadingMaxRetry: isFastOrTv ? 2 : 3,
      fragLoadingMaxRetry: isFastOrTv ? 2 : 6,
      manifestLoadingTimeOut: isFastOrTv ? 7500 : 10000,
      levelLoadingTimeOut: isFastOrTv ? 7500 : 10000,
      fragLoadingTimeOut: isFastOrTv ? 10000 : 14000
    };
  }

  _applyHlsConfigTuning(isCatchup) {
    if (!this.hls) return;
    const tuning = this._getEffectiveHlsTuning(Boolean(isCatchup));
    if (this.hls.config) {
      this.hls.config.capLevelToPlayerSize = tuning.capLevelToPlayerSize;
      this.hls.config.maxBufferLength = tuning.maxBufferLength;
      this.hls.config.maxMaxBufferLength = tuning.maxMaxBufferLength;
      this.hls.config.backBufferLength = tuning.backBufferLength;
      this.hls.config.maxBufferSize = tuning.maxBufferSize;
      this.hls.config.liveSyncDurationCount = tuning.liveSyncDurationCount;
      this.hls.config.liveMaxLatencyDurationCount = tuning.liveMaxLatencyDurationCount;
      this.hls.config.abrEwmaFastLive = tuning.abrEwmaFastLive;
      this.hls.config.startLevel = tuning.startLevel;
      this.hls.config.abrEwmaDefaultEstimate = tuning.abrEwmaDefaultEstimate;
      this.hls.config.manifestLoadingMaxRetry = tuning.manifestLoadingMaxRetry;
      this.hls.config.levelLoadingMaxRetry = tuning.levelLoadingMaxRetry;
      this.hls.config.fragLoadingMaxRetry = tuning.fragLoadingMaxRetry;
      this.hls.config.manifestLoadingTimeOut = tuning.manifestLoadingTimeOut;
      this.hls.config.levelLoadingTimeOut = tuning.levelLoadingTimeOut;
      this.hls.config.fragLoadingTimeOut = tuning.fragLoadingTimeOut;
      this.hls.config.enableWebVTT = false;
      this.hls.config.enableIMSC1 = false;
      this.hls.config.enableCEA708Captions = false;
    }
    this.hls.startLevel = tuning.startLevel;
  }

  setBufferMode(mode) {
    if (!BUFFER_PROFILES[mode]) return;
    this.bufferMode = mode;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(BUFFER_STORAGE_KEY, mode);
      }
    } catch (e) {}

    if (this.hls) {
      this._applyHlsConfigTuning(this._hlsIsCatchup);
    }
    this.applyVideoQualityMode();
  }

  getBufferProfile() {
    return BUFFER_PROFILES[this.bufferMode] || BUFFER_PROFILES.smart;
  }

  /**
   * Returns how many seconds of video are currently buffered ahead of currentTime
   */
  getForwardBufferSeconds() {
    if (!this.video) return 0;
    try {
      const buffered = this.video.buffered;
      const cur = this.video.currentTime || 0;
      if (!buffered || buffered.length === 0) return 0;
      for (let i = 0; i < buffered.length; i++) {
        const start = buffered.start(i);
        const end = buffered.end(i);
        if (cur >= start - 0.5 && cur <= end + 0.5) {
          return Math.max(0, end - cur);
        }
      }
    } catch (e) {}
    return 0;
  }

  _syncVideoCssFilter() {
    if (!this._hasExplicitPictureCalibration || !this.video || !this.video.style) return;
    const b = this._picBrightness;
    const c = this._picContrast;
    const s = this._picSaturation;
    const filterSig = (b === 100 && c === 100 && s === 100)
      ? ''
      : ('brightness(' + (b / 100) + ') contrast(' + (c / 100) + ') saturate(' + (s / 100) + ')');

    if (this._lastVideoCssFilterSig === filterSig && this.video.style.filter === filterSig) {
      return;
    }
    this._lastVideoCssFilterSig = filterSig;
    if (this.video.style.filter !== filterSig) {
      this.video.style.filter = filterSig;
    }
    if (this.video.style.webkitFilter !== filterSig) {
      this.video.style.webkitFilter = filterSig;
    }
  }

  /**
   * Applies video quality mode ('smart' | 'max' | 'hd1080' | 'hd720') & preview resolution cap to active HLS levels.
   */
  applyVideoQualityMode() {
    this._ensureAvRuntimeState();
    this._syncVideoCssFilter();
    const qMode = this._avPrefs.videoQualityMode || 'smart';

    if (!this.hls) {
      this._previewCapActive = false;
      this.currentQualityTier = qMode === 'smart' ? 'auto' : qMode;
      return;
    }

    const levels = this.hls.levels || [];
    if (levels.length > 0 && this._cachedLevelsRef !== levels) {
      this._buildLevelHeightCache(levels);
    }

    if (qMode === 'max') {
      this._previewCapActive = false;
      this.hls.startLevel = -1;
      if (this.hls.config) {
        this.hls.config.startLevel = -1;
        this.hls.config.abrEwmaDefaultEstimate = 12000000;
      }
      this.hls.autoLevelCapping = -1;
      if (levels.length > 0) {
        const maxIdx = this._maxBitrateLevelIdx >= 0 ? this._maxBitrateLevelIdx : (levels.length - 1);
        this.hls.nextLevel = maxIdx;
      }
      this.currentQualityTier = 'max-hd';
      return;
    }

    if (qMode === 'hd1080' || qMode === 'hd720') {
      this._previewCapActive = false;
      const maxH = qMode === 'hd720' ? 720 : 1080;
      if (levels.length === 0) {
        this.hls.autoLevelCapping = -1;
        this.currentQualityTier = qMode;
        return;
      }
      const capIdx = this._resolveLevelCapForHeight(maxH);
      this.hls.autoLevelCapping = capIdx;
      if (typeof this.hls.nextLevel === 'number' && this.hls.nextLevel > capIdx) {
        this.hls.nextLevel = -1;
      }
      if (typeof this.hls.currentLevel === 'number' && this.hls.currentLevel > capIdx) {
        this.hls.currentLevel = -1;
      }
      this.currentQualityTier = qMode;
      return;
    }

    // 'smart' Progressive Quality Ramp-Up + Preview Window Resolution Capping
    const isPreviewCapDesired = Boolean(!this._webosPerfCfg.isFullscreen && this._webosPerfCfg.previewMaxHeight > 0);
    if (levels.length <= 1) {
      this._previewCapActive = isPreviewCapDesired && levels.length === 1;
      this.hls.autoLevelCapping = isPreviewCapDesired && levels.length === 1 ? 0 : -1;
      this.currentQualityTier = 'full';
      return;
    }

    const totalLevels = levels.length;
    const maxLevelIdx = totalLevels - 1;
    const midLevelIdx = Math.max(1, Math.ceil(maxLevelIdx / 2));
    const forwardSec = this.getForwardBufferSeconds();

    let smartCap;
    if (forwardSec < 3.5) {
      if (this.hls.config) this.hls.config.startLevel = 0;
      this.hls.startLevel = 0;
      smartCap = 0;
      this.currentQualityTier = 'low-fast';
    } else if (forwardSec < 8.5) {
      smartCap = midLevelIdx;
      this.currentQualityTier = 'ramping-up';
    } else {
      smartCap = -1;
      this.currentQualityTier = 'max-hd';
    }

    if (isPreviewCapDesired) {
      const previewCapIdx = this._resolveLevelCapForHeight(this._webosPerfCfg.previewMaxHeight);
      if (previewCapIdx >= 0) {
        this._previewCapActive = true;
        const combinedCap = smartCap >= 0 ? Math.min(smartCap, previewCapIdx) : previewCapIdx;
        if (this.hls.autoLevelCapping !== combinedCap) {
          this.hls.autoLevelCapping = combinedCap;
        }
        if (typeof this.hls.nextLevel === 'number' && this.hls.nextLevel > combinedCap) {
          this.hls.nextLevel = -1;
        }
        return;
      }
    }

    this._previewCapActive = false;
    if (this.hls.autoLevelCapping !== smartCap) {
      this.hls.autoLevelCapping = smartCap;
    }
  }

  updateProgressiveQualityByBuffer() {
    this.applyVideoQualityMode();
  }

  _getCurrentActiveLevel() {
    if (!this.hls || !this.hls.levels || this.hls.levels.length === 0) return null;
    const lvlIdx = typeof this.hls.currentLevel === 'number' && this.hls.currentLevel >= 0
      ? this.hls.currentLevel
      : (typeof this.hls.loadLevel === 'number' && this.hls.loadLevel >= 0
        ? this.hls.loadLevel
        : (typeof this.hls.nextLevel === 'number' && this.hls.nextLevel >= 0 ? this.hls.nextLevel : -1));
    return lvlIdx >= 0 && lvlIdx < this.hls.levels.length ? this.hls.levels[lvlIdx] : null;
  }

  getStreamStats(forceRefresh) {
    this._ensureAvRuntimeState();
    const now = Date.now();
    if (!forceRefresh && this._streamStatsCache && (now - this._streamStatsCacheMs) < PLAYER_STREAM_STATS_TTL_MS) {
      return this._streamStatsCache;
    }

    let width = 0;
    let height = 0;
    let bitrateKbps = 0;

    if (this.video) {
      if (typeof this.video.videoWidth === 'number' && this.video.videoWidth > 0) {
        width = this.video.videoWidth;
      }
      if (typeof this.video.videoHeight === 'number' && this.video.videoHeight > 0) {
        height = this.video.videoHeight;
      }
    }

    const lvl = this._getCurrentActiveLevel();
    if (lvl) {
      if (!width && typeof lvl.width === 'number' && lvl.width > 0) width = lvl.width;
      if (!height && typeof lvl.height === 'number' && lvl.height > 0) height = lvl.height;
      if (typeof lvl.bitrate === 'number' && lvl.bitrate > 0) {
        bitrateKbps = Math.round(lvl.bitrate / 1000);
      }
    }

    const bufferSec = Math.round(this.getForwardBufferSeconds() * 10) / 10;
    const normGain = this._getAppliedNormGainLinear();
    let appliedGainDb = Math.round(((20 * Math.log(Math.max(0.01, normGain))) / Math.LN10) * 10) / 10;
    if (appliedGainDb === 0) appliedGainDb = 0;

    const snapshot = {
      width: width,
      height: height,
      bitrateKbps: bitrateKbps,
      bufferSec: bufferSec,
      qualityTier: this.currentQualityTier || 'auto',
      audioNormMode: this._avPrefs.audioNormMode || 'off',
      appliedGainDb: appliedGainDb,
      channelTrimDb: this.getChannelVolumeTrim(),
      isNative: Boolean(this._isNativePlayback),
      isPaused: this.isPaused()
    };

    this._streamStatsCache = snapshot;
    this._streamStatsCacheMs = now;
    return snapshot;
  }

  getPlayerPerfDiagnostics() {
    this._ensureAvRuntimeState();
    let playbackEngine = 'idle';
    if (this._isNativePlayback) {
      playbackEngine = 'native-hls';
    } else if (this.hls) {
      playbackEngine = 'hls-js';
    }

    let currentLevelHeight = 0;
    const lvl = this._getCurrentActiveLevel();
    if (lvl && typeof lvl.height === 'number' && lvl.height > 0) {
      currentLevelHeight = lvl.height;
    } else if (this.video && typeof this.video.videoHeight === 'number' && this.video.videoHeight > 0) {
      currentLevelHeight = this.video.videoHeight;
    }

    const previewCapped = Boolean(
      !this._webosPerfCfg.isFullscreen &&
      this._webosPerfCfg.previewMaxHeight > 0 &&
      (this._previewCapActive || (this.hls && typeof this.hls.autoLevelCapping === 'number' && this.hls.autoLevelCapping >= 0))
    );

    return {
      playbackEngine: playbackEngine,
      webAudioAttached: Boolean(this._webAudioGraphReady && this._mediaSourceNode),
      hlsWorker: Boolean(this.hls && !this._isNativePlayback && this._hlsWorkerActive),
      currentLevelHeight: currentLevelHeight,
      previewCapped: previewCapped,
      bufferedSec: Math.round(this.getForwardBufferSeconds() * 10) / 10
    };
  }

  trimPlaybackBuffersNow() {
    this._ensureAvRuntimeState();
    this._streamStatsCache = null;
    this._streamStatsCacheMs = 0;

    if (this._loudnessData && this._loudnessData.learned) {
      this._pruneLoudnessLru(this._loudnessData.learned);
    }
    if (this._loudnessDirty || this._loudnessSaveTimer) {
      this._saveLoudnessData(true);
    }
    if (this._bandwidthDirty) {
      this._recordBandwidthSample(null, true);
    }

    let backBuf = 0;
    if (this.hls && this.hls.config) {
      const targetBack = (this._webosPerfCfg && this._webosPerfCfg.lowRamBuffer) ? 4 : 6;
      this.hls.config.backBufferLength = Math.min(this.hls.config.backBufferLength || targetBack, targetBack);
      if (this._avPrefs.memorySaverMode !== 'off') {
        this.hls.config.maxBufferSize = Math.min(this.hls.config.maxBufferSize || 20000000, 20000000);
      }
      backBuf = this.hls.config.backBufferLength;
    }

    return {
      trimmed: true,
      backBufferLength: backBuf,
      learnedEntries: this._loudnessData && this._loudnessData.learned ? Object.keys(this._loudnessData.learned).length : 0,
      bufferedSec: Math.round(this.getForwardBufferSeconds() * 10) / 10
    };
  }

  initListeners() {
    if (this._boundVideoListeners || !this.video || typeof this.video.addEventListener !== 'function') return;

    this._boundVideoListeners = {
      loadstart: () => {
        this._isPlaying = false;
        this.triggerState('loading');
      },
      waiting: () => {
        this._isPlaying = false;
        this.triggerState('buffering');
        this.updateProgressiveQualityByBuffer();
      },
      playing: () => {
        this.retryCount = 0;
        this._mediaRecoveryAttempts = 0;
        this._stallRecoveryAttempts = 0;
        this.stallTicks = 0;
        this.userPaused = false;
        this._isPlaying = true;
        this._inFlightLoad = false;
        this._streamStatsCache = null;
        this.applyEffectiveVolume();
        this._syncLoudnessSamplerState();
        this.triggerState('playing');
      },
      timeupdate: () => {
        if (this.video && this.video.currentTime > 0 && !this.video.paused) {
          this._stallRecoveryAttempts = 0;
          if (!this._isPlaying) {
            this.retryCount = 0;
            this._mediaRecoveryAttempts = 0;
            this.stallTicks = 0;
            this.userPaused = false;
            this._isPlaying = true;
            this._inFlightLoad = false;
            this._syncLoudnessSamplerState();
            this.triggerState('playing');
          }
        }
      },
      volumechange: () => {
        if (!this.video) return;
        if (this.video.muted || this.video.volume === 0) {
          this._stopLoudnessSampler();
        } else {
          this._syncLoudnessSamplerState();
        }
      },
      pause: () => {
        this._isPlaying = false;
        this._stopLoudnessSampler();
        if (this.userPaused) {
          this.triggerState('paused');
        }
      },
      stalled: () => {
        this.updateProgressiveQualityByBuffer();
        this.nudgeIfBufferedAhead();
      },
      ended: () => {
        this._stopLoudnessSampler();
        if (this.currentProgramme) {
          this.handleCatchupStreamBoundary(true);
        }
      },
      error: () => {
        this._stopLoudnessSampler();
        if (this._isCleaningUp || !this.currentChannel) return;
        this._isPlaying = false;
        this._inFlightLoad = false;

        // If native Starfish HLS failed on a non-native stream/browser, fall back once to Hls.js
        if (this._nativeStarfishActive && !this.usedNativeFallback) {
          const fallbackUrl = (this._currentUrl || (this.currentChannel && this.currentChannel.url) || '').trim();
          const hasHlsLib = typeof window !== 'undefined' && Boolean(window.Hls && window.Hls.isSupported());
          if (fallbackUrl && hasHlsLib) {
            this._nativeStarfishActive = false;
            this.cleanUp();
            this._isAlreadyClean = false;
            this.playHls(fallbackUrl, false);
            return;
          }
        }

        if (this.currentProgramme && this.currentChannel) {
          this.currentProgramme = null;
          this.catchupOriginStartMs = 0;
          this._streamCatchupOriginMs = 0;
          this._pendingCatchupTargetMs = 0;
          this.play(this.currentChannel);
          return;
        }
        this.handlePlaybackError('השידור אינו זמין כעת בערוץ זה');
      }
    };

    const eventNames = Object.keys(this._boundVideoListeners);
    for (let i = 0; i < eventNames.length; i++) {
      const evt = eventNames[i];
      this.video.addEventListener(evt, this._boundVideoListeners[evt]);
    }
  }

  _removeVideoListeners() {
    if (!this._boundVideoListeners || !this.video || typeof this.video.removeEventListener !== 'function') {
      this._boundVideoListeners = null;
      return;
    }
    const eventNames = Object.keys(this._boundVideoListeners);
    for (let i = 0; i < eventNames.length; i++) {
      const evt = eventNames[i];
      this.video.removeEventListener(evt, this._boundVideoListeners[evt]);
    }
    this._boundVideoListeners = null;
  }

  isCatchupActive() {
    return Boolean(this.currentProgramme);
  }

  getCurrentCatchupBroadcastMs() {
    if (this._catchupSeekDebounceTimer && this._pendingCatchupTargetMs > 0) {
      return this._pendingCatchupTargetMs;
    }
    const origin =
      this._streamCatchupOriginMs ||
      this.catchupOriginStartMs ||
      (this.currentProgramme && this.currentProgramme.startMs) ||
      Date.now();
    const curSec = this.video && isFinite(this.video.currentTime) ? this.video.currentTime : 0;
    return origin + Math.max(0, Math.floor(curSec * 1000));
  }

  _getCatchupKnownDurationSec() {
    if (this.video && isFinite(this.video.duration) && this.video.duration > 10) {
      return this.video.duration;
    }
    if (typeof this._catchupLevelDuration === 'number' && isFinite(this._catchupLevelDuration) && this._catchupLevelDuration > 10) {
      return this._catchupLevelDuration;
    }
    return 0;
  }

  _continueCatchupStream(reachedMs) {
    if (!this.currentChannel || !this.currentProgramme) return false;
    const now = Date.now();
    const nextOriginMs = Math.floor(reachedMs / 1000) * 1000;
    const nextUrl = this.buildCatchupUrl(this.currentChannel, this.currentProgramme, nextOriginMs);

    if (!nextUrl || nextUrl === this.currentChannel.url || nextUrl === this._currentUrl) {
      if (reachedMs >= now - 15000) {
        this.exitStartOverToLive();
        if (this.callbacks.onProgrammeChanged) {
          this.callbacks.onProgrammeChanged(this.currentChannel, null);
        }
        return true;
      }
      return false;
    }

    this._catchupContinuationInFlight = true;
    this._lastCatchupContinuationMs = now;
    this._catchupContinuationCount = (this._catchupContinuationCount || 0) + 1;
    this.catchupOriginStartMs = nextOriginMs;
    this._streamCatchupOriginMs = nextOriginMs;
    this._pendingCatchupTargetMs = 0;
    this._catchupLevelLive = null;
    this._catchupLevelDuration = 0;
    this.stallTicks = 0;
    this._stallRecoveryAttempts = 0;
    this._currentUrl = nextUrl;

    // Seamless HLS continuation on the existing Hls instance: avoids cleanUp/destroy/audio drop
    if (
      this.hls &&
      !this._isNativePlayback &&
      typeof this.hls.stopLoad === 'function' &&
      typeof this.hls.loadSource === 'function'
    ) {
      try {
        this._inFlightLoad = true;
        this.hls.stopLoad();
        this.hls.loadSource(nextUrl);
        if (typeof this.hls.startLoad === 'function') {
          this.hls.startLoad(0);
        }
        return true;
      } catch (e) {
        this._catchupContinuationInFlight = false;
      }
    }

    this.playProgrammeStartOver(this.currentChannel, this.currentProgramme, nextOriginMs);
    return true;
  }

  /**
   * Handles catchup stream termination or programme boundary crossing
   */
  handleCatchupStreamBoundary(streamEnded) {
    if (!this.currentProgramme || !this.currentChannel) return;
    if (this._catchupContinuationInFlight) return;
    const now = Date.now();
    if (!streamEnded && now - (this._lastBoundaryCheckMs || 0) < 2500) return;
    if (streamEnded && now - (this._lastBoundaryCheckMs || 0) < 800) return;
    this._lastBoundaryCheckMs = now;

    const reachedMs = this.getCurrentCatchupBroadcastMs();
    const progStartMs = this._resolveProgrammeEpochMs(this.currentProgramme, 'startMs', 'start', '_cachedStartMs');
    const progStopMs = this._resolveProgrammeEpochMs(this.currentProgramme, 'stopMs', 'stop', '_cachedStopMs');

    const recentContinuation = Boolean(this._lastCatchupContinuationMs && now - this._lastCatchupContinuationMs < 15000);
    const shortClip = Boolean(this._catchupLevelDuration > 0 && this._catchupLevelDuration < 12);
    const liveEdgeMarginMs = (recentContinuation || shortClip) ? 15000 : 4000;

    // Case A: Mid-programme live archive continuation (server truncated playlist at time of request)
    if (streamEnded && (progStopMs === 0 || reachedMs < progStopMs - 4000)) {
      if (reachedMs >= now - liveEdgeMarginMs) {
        this.exitStartOverToLive();
        if (this.callbacks.onProgrammeChanged) {
          this.callbacks.onProgrammeChanged(this.currentChannel, null);
        }
        return;
      }
      if (this._continueCatchupStream(reachedMs)) {
        return;
      }
    }

    // Case B: Transition to Next Programme when current programme finishes
    const afterMs = Math.max(reachedMs, progStopMs || reachedMs);
    const nextProg = this.callbacks.getNextProgramme
      ? this.callbacks.getNextProgramme(this.currentChannel, this.currentProgramme, afterMs)
      : null;

    const nextStartMs = this._resolveProgrammeEpochMs(nextProg, 'startMs', 'start', '_cachedStartMs');
    const isDifferentProg = Boolean(
      nextProg &&
        (nextProg.id && this.currentProgramme.id
          ? nextProg.id !== this.currentProgramme.id
          : nextStartMs !== progStartMs)
    );

    if (isDifferentProg && nextStartMs > 0 && nextStartMs <= now - 2000) {
      const knownDur = this._getCatchupKnownDurationSec();
      const nearEnd = Boolean(
        streamEnded ||
          (this.video &&
            (this.video.ended ||
              (knownDur > 0 && knownDur - (this.video.currentTime || 0) <= 2.5)))
      );
      if (nearEnd && nextStartMs >= now - 8000) {
        this.exitStartOverToLive();
        if (this.callbacks.onProgrammeChanged) {
          this.callbacks.onProgrammeChanged(this.currentChannel, null);
        }
        return;
      }
      this.currentProgramme = nextProg;
      if (nearEnd) {
        this.playProgrammeStartOver(this.currentChannel, nextProg, nextStartMs);
      }
      if (this.callbacks.onProgrammeChanged) {
        this.callbacks.onProgrammeChanged(this.currentChannel, nextProg);
      }
    } else if (reachedMs >= now - liveEdgeMarginMs || (streamEnded && !isDifferentProg && reachedMs >= now - 15000)) {
      this.exitStartOverToLive();
      if (this.callbacks.onProgrammeChanged) {
        this.callbacks.onProgrammeChanged(this.currentChannel, null);
      }
    }
  }

  /**
   * Periodic loop (every 2s):
   * Fast-pauses immediately when !this._isPlaying || this.userPaused || this._isPowerSaveActive()
   */
  startWatchdogAndQualityRamp() {
    clearInterval(this.watchdogInterval);
    if (!this._boundWatchdogTick) {
      this._boundWatchdogTick = () => {
        if (!this._isPlaying || this.userPaused || this._isPowerSaveActive() || !this.video || !this.currentChannel) {
          this.stallTicks = 0;
          this._stopLoudnessSampler();
          return;
        }

        if (this.video.paused) {
          if (this.currentProgramme && this.video.ended) {
            this.handleCatchupStreamBoundary(true);
          }
          this.stallTicks = 0;
          this._stopLoudnessSampler();
          return;
        }

        // Smoothly ramp quality up/down as buffer accumulates
        this.updateProgressiveQualityByBuffer();

        // Hardware Audio Watchdog: prevent silent muted drop without clobbering trim or zap fade
        if (this.video && !this.userPaused) {
          if (this.video.muted) {
            this.video.muted = false;
          }
          this.applyEffectiveVolume();
        }

        const ct = this.video.currentTime || 0;
        if (Math.abs(ct - this.lastWatchdogTime) < 0.01) {
          this.stallTicks++;
        } else {
          this.stallTicks = 0;
          this._stallRecoveryAttempts = 0;
        }
        this.lastWatchdogTime = ct;

        if (this.currentProgramme && !this.userPaused && !this._catchupContinuationInFlight) {
          const broadcastMs = this.getCurrentCatchupBroadcastMs();
          const progStopMs = this._resolveProgrammeEpochMs(this.currentProgramme, 'stopMs', 'stop', '_cachedStopMs');
          const knownDur = this._getCatchupKnownDurationSec();
          const forwardBuf = this.getForwardBufferSeconds();

          if (progStopMs > 0 && broadcastMs >= progStopMs) {
            this.handleCatchupStreamBoundary(false);
          } else if (this._catchupLevelLive === false && knownDur > 10 && knownDur - ct <= 2.5) {
            // Proactive continuation before VOD #EXT-X-ENDLIST playlist hits EOF and stalls
            this.handleCatchupStreamBoundary(true);
            if (this._catchupContinuationInFlight || !this.currentProgramme) return;
          } else if (
            this.stallTicks >= 1 &&
            ((knownDur > 10 && knownDur - ct <= 4.5) ||
              (this._catchupLevelLive !== false && ct > 5 && forwardBuf <= 0.5 && this.stallTicks >= 2))
          ) {
            this.handleCatchupStreamBoundary(true);
            if (this._catchupContinuationInFlight || !this.currentProgramme) return;
          }
        }

        if (this.stallTicks === 2) {
          this.nudgeIfBufferedAhead(true);
        } else if (this.stallTicks >= 3) {
          const nudged = this.nudgeIfBufferedAhead(true);
          if (this.hls) {
            const now = Date.now();
            const attempt = this._stallRecoveryAttempts || 0;
            const backoffMs = Math.min(12000, 1500 * Math.pow(2, attempt));
            if (!nudged && now - (this._lastStallRecoveryMs || 0) >= backoffMs) {
              this._lastStallRecoveryMs = now;
              if (attempt < 2) {
                this._stallRecoveryAttempts = attempt + 1;
                try {
                  if (attempt === 1 && typeof this.hls.swapAudioCodec === 'function') {
                    this.hls.swapAudioCodec();
                  }
                  this.hls.recoverMediaError();
                  this.hls.startLoad();
                } catch (e) {}
              } else {
                this._stallRecoveryAttempts = 0;
                const activeUrl = (this._currentUrl || (this.currentChannel && this.currentChannel.url) || '').trim();
                if (activeUrl && !this._isNativePlayback) {
                  this.cleanUp();
                  this._isAlreadyClean = false;
                  this.playHls(activeUrl, false);
                }
              }
            } else {
              try {
                this.hls.startLoad();
              } catch (e) {}
            }
          }
          this.stallTicks = 0;
        }
      };
    }
    this.watchdogInterval = setInterval(this._boundWatchdogTick, 2000);
  }

  nudgeIfBufferedAhead(allowIntraRangeNudge) {
    if (!this.video || this.userPaused) return false;
    try {
      const buffered = this.video.buffered;
      const cur = this.video.currentTime || 0;
      if (buffered && buffered.length > 0) {
        for (let i = 0; i < buffered.length; i++) {
          const start = buffered.start(i);
          const end = buffered.end(i);
          if (start > cur + 0.1 && start - cur < 4.5 && end > start + 0.5) {
            this.video.currentTime = start + 0.15;
            this.video.muted = false;
            this.applyEffectiveVolume();
            const p = this.video.play();
            if (p && typeof p.catch === 'function') p.catch(function () {});
            return true;
          }
          if (allowIntraRangeNudge && cur >= start - 0.1 && end - cur >= 0.75) {
            this.video.currentTime = cur + 0.25;
            const p2 = this.video.play();
            if (p2 && typeof p2.catch === 'function') p2.catch(function () {});
            return true;
          }
        }
      }
    } catch (e) {}
    return false;
  }

  triggerState(state) {
    if (this.callbacks.onStateChange) {
      this.callbacks.onStateChange(state, this.currentChannel);
    }
  }

  clearTimers() {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    clearTimeout(this._networkRetryTimer);
    this._networkRetryTimer = null;
    clearTimeout(this._unmuteTimer);
    this._unmuteTimer = null;
    clearTimeout(this._catchupSeekDebounceTimer);
    this._catchupSeekDebounceTimer = null;
    clearTimeout(this._zapCoalesceTimer);
    this._zapCoalesceTimer = null;
    this._pendingCatchupTargetMs = 0;
    this._cancelZapFade();
    this._zapFadeFactor = 1.0;
  }

  safePlayWithUnmute() {
    if (!this.video) return;
    const playPromise = this.video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (!this.video || this.userPaused) return;
        this.video.muted = true;
        this.video
          .play()
          .then(() => {
            clearTimeout(this._unmuteTimer);
            this._unmuteTimer = setTimeout(() => {
              this._unmuteTimer = null;
              if (this.video && !this.userPaused) {
                this.video.muted = false;
                this.applyEffectiveVolume();
              }
            }, 100);
          })
          .catch(() => {
            if (this.video && !this.userPaused) {
              this.video.muted = false;
              this.applyEffectiveVolume();
            }
          });
      });
    }
  }

  /**
   * 4-slot LRU <link rel="preconnect"> pool so bouncing between favorite channels
   * keeps up to 4 warm TCP/TLS origins without unbounded DOM accumulation.
   */
  preconnectStreamOrigin(streamUrl) {
    if (typeof document === 'undefined' || !document.head || !streamUrl || typeof streamUrl !== 'string') {
      return '';
    }
    const schemeIdx = streamUrl.indexOf('://');
    if (schemeIdx <= 0) return '';
    const proto = streamUrl.slice(0, schemeIdx).toLowerCase();
    if (proto !== 'http' && proto !== 'https') return '';
    const hostStart = schemeIdx + 3;
    let hostEnd = streamUrl.length;
    for (let i = hostStart; i < streamUrl.length; i++) {
      const code = streamUrl.charCodeAt(i);
      if (code === 47 || code === 63 || code === 35) {
        hostEnd = i;
        break;
      }
    }
    if (hostEnd <= hostStart) return '';
    const origin = proto + '://' + streamUrl.slice(hostStart, hostEnd);
    if (origin.indexOf('appassets.androidplatform.net') !== -1) return '';
    if (this._lastPreconnectOrigin === origin) return origin;
    this._lastPreconnectOrigin = origin;

    if (!Array.isArray(this._preconnectLru)) {
      this._preconnectLru = [];
    }

    for (let i = 0; i < this._preconnectLru.length; i++) {
      if (this._preconnectLru[i].origin === origin) {
        const hit = this._preconnectLru.splice(i, 1)[0];
        this._preconnectLru.push(hit);
        this._preconnectLinkEl = hit.el;
        return origin;
      }
    }

    try {
      if (this._preconnectLru.length < PLAYER_MAX_PRECONNECT_LINKS) {
        const link = document.createElement('link');
        link.rel = 'preconnect';
        link.crossOrigin = 'anonymous';
        link.setAttribute('data-zenplay-preconnect', String(this._preconnectLru.length + 1));
        link.href = origin;
        document.head.appendChild(link);
        this._preconnectLru.push({ origin: origin, el: link });
        this._preconnectLinkEl = link;
      } else {
        const oldest = this._preconnectLru.shift();
        oldest.origin = origin;
        if (oldest.el && oldest.el.href !== origin) {
          oldest.el.href = origin;
        }
        this._preconnectLru.push(oldest);
        this._preconnectLinkEl = oldest.el;
      }
    } catch (e) {}

    return origin;
  }

  play(channel, customStreamUrl) {
    if (!channel || !channel.url) return;
    this._ensureAvRuntimeState();
    this._stopLoudnessSampler();

    const now = Date.now();
    const prevPlayMs = this._lastPlayCallMs || 0;
    this._lastPlayCallMs = now;
    const seq = ++this._playSeq;

    // Defer pending loudness flash save during active zapping
    if (this._loudnessSaveTimer) {
      clearTimeout(this._loudnessSaveTimer);
      this._loudnessSaveTimer = null;
      this._saveLoudnessData(false);
    }

    // Abort any pending coalesced zap timer & in-flight HLS network requests immediately
    if (this._zapCoalesceTimer) {
      clearTimeout(this._zapCoalesceTimer);
      this._zapCoalesceTimer = null;
    }
    if (this.hls && this._inFlightLoad && typeof this.hls.stopLoad === 'function') {
      try {
        this.hls.stopLoad();
      } catch (e) {}
    }

    this.currentChannel = channel;
    if (!customStreamUrl) {
      this.currentProgramme = null;
      this.catchupOriginStartMs = 0;
      this._streamCatchupOriginMs = 0;
      this._pendingCatchupTargetMs = 0;
      this._catchupLevelLive = null;
      this._catchupLevelDuration = 0;
      this._catchupContinuationInFlight = false;
      this._catchupContinuationCount = 0;
      this._lastCatchupContinuationMs = 0;
    }
    this.usedNativeFallback = false;
    this._isPlaying = false;
    this.userPaused = false;
    this.retryCount = 0;
    this._mediaRecoveryAttempts = 0;
    this._stallRecoveryAttempts = 0;
    this._lastStallRecoveryMs = 0;
    this.stallTicks = 0;
    this.lastWatchdogTime = -1;
    this._streamStatsCache = null;

    const chId = this._getChannelLoudnessId(channel);
    if (this._avPrefs.audioNormMode !== 'off' && chId) {
      this._currentRmsGain = this._getChannelLearnedGain(chId);
      const learnedEntry = this._loudnessData && this._loudnessData.learned ? this._loudnessData.learned[chId] : null;
      if (learnedEntry) {
        learnedEntry.ts = now;
      }
    } else {
      this._currentRmsGain = 1.0;
    }

    const url = (customStreamUrl || channel.url).trim();
    this._currentUrl = url;
    this.preconnectStreamOrigin(url);

    const isHls = url.indexOf('.m3u8') !== -1 || url.indexOf('m3u8') !== -1;
    const isCatchup = Boolean(customStreamUrl && this.currentProgramme) || url.indexOf('utc=') !== -1;
    const useNativeStarfish = this._shouldUseNativeStarfishHls(isHls, isCatchup);
    const hasHlsLib = typeof window !== 'undefined' && Boolean(window.Hls && window.Hls.isSupported());
    const canReuseHls = this._canReuseHlsInstance(isHls, isCatchup, hasHlsLib, useNativeStarfish);

    const cfgCoalesceMs = this._webosPerfCfg && this._webosPerfCfg.zapCoalesceMs > 0 ? this._webosPerfCfg.zapCoalesceMs : 0;
    const isRapidBackToBack = prevPlayMs > 0 && (now - prevPlayMs) < PLAYER_RAPID_ZAP_WINDOW_MS;
    const coalesceDelayMs = cfgCoalesceMs > 0
      ? cfgCoalesceMs
      : (isRapidBackToBack && (canReuseHls || this._isNativePlayback) ? PLAYER_RAPID_ZAP_WINDOW_MS : 0);

    if (canReuseHls) {
      this.clearTimers();
      this._isNativePlayback = false;
      this._nativeStarfishActive = false;
    } else {
      this.cleanUp();
      if (useNativeStarfish || !hasHlsLib || !isHls) {
        this._isNativePlayback = true;
        this._nativeStarfishActive = Boolean(useNativeStarfish);
      }
    }

    this._isAlreadyClean = false;

    if (this._webAudioGraphReady) {
      this._updateWebAudioParams();
    }

    if (this.video) {
      this.video.muted = false;
    }
    this.startSoftZapFade();
    this.triggerState('loading');

    const attachNow = () => {
      if (seq !== this._playSeq || this._isCleaningUp || !this.currentChannel) return;
      this._inFlightLoad = true;
      if (hasHlsLib && isHls && !useNativeStarfish) {
        this._nativeStarfishActive = false;
        this.playHls(url, Boolean(this.hls && !this._isNativePlayback && !isCatchup && !this._hlsIsCatchup));
      } else {
        this._nativeStarfishActive = Boolean(useNativeStarfish);
        this.playNative(url);
      }
    };

    if (coalesceDelayMs > 0) {
      this._zapCoalesceTimer = setTimeout(() => {
        this._zapCoalesceTimer = null;
        attachNow();
      }, coalesceDelayMs);
    } else {
      attachNow();
    }

    if (this.callbacks.onChannelLoaded) {
      this.callbacks.onChannelLoaded(channel);
    }
  }

  playProgrammeStartOver(channel, programme, customStartMs) {
    if (!channel) return;
    if (!programme) {
      this.startOver();
      return;
    }

    const progStartMs = this._resolveProgrammeEpochMs(programme, 'startMs', 'start', '_cachedStartMs');
    const rawOriginMs =
      typeof customStartMs === 'number' && customStartMs > 0
        ? customStartMs
        : progStartMs || Date.now();
    const originStartMs = Math.floor(rawOriginMs / 1000) * 1000;

    this.currentProgramme = programme;
    this.catchupOriginStartMs = originStartMs;
    this._streamCatchupOriginMs = originStartMs;
    this._pendingCatchupTargetMs = 0;
    this._catchupLevelLive = null;
    this._catchupLevelDuration = 0;
    this._catchupContinuationInFlight = false;
    if (!(typeof customStartMs === 'number' && customStartMs > 0)) {
      this._catchupContinuationCount = 0;
      this._lastCatchupContinuationMs = 0;
    }

    const catchupUrl = this.buildCatchupUrl(channel, programme, originStartMs);

    if (catchupUrl && catchupUrl !== channel.url) {
      this.play(channel, catchupUrl);
    } else {
      if (this.currentChannel && this.currentChannel.id === channel.id && this.video) {
        this.startOver();
      } else {
        this.play(channel);
      }
    }
  }

  buildCatchupUrl(channel, programme, customStartMs) {
    if (!channel || !channel.url || !programme) {
      return channel ? channel.url : '';
    }
    const progStartMs = this._resolveProgrammeEpochMs(programme, 'startMs', 'start', '_cachedStartMs');
    const progStopMs = this._resolveProgrammeEpochMs(programme, 'stopMs', 'stop', '_cachedStopMs');
    const effectiveStartMs =
      typeof customStartMs === 'number' && customStartMs > 0 ? customStartMs : progStartMs;
    if (!effectiveStartMs) {
      return channel.url;
    }

    const startUnix = Math.floor(effectiveStartMs / 1000);
    const nowUnix = Math.floor(Date.now() / 1000);
    const progStopUnix = progStopMs > 0 ? Math.floor(progStopMs / 1000) : startUnix + 7200;
    const stopUnix = Math.max(startUnix + 60, progStopUnix);
    // Live UTC (lutc) is current wall-clock time; avoids passing a future timestamp when programme is still airing
    const lutcUnix = nowUnix;
    const durationSec = Math.max(60, stopUnix - startUnix);
    const offsetSec = Math.max(0, nowUnix - startUnix);

    if (channel.catchupSource) {
      const tpl = channel.catchupSource;
      if (tpl.indexOf('{') === -1) return tpl;
      return tpl
        .replace(RE_CATCHUP_START, String(startUnix))
        .replace(RE_CATCHUP_STOP, String(stopUnix))
        .replace(RE_CATCHUP_LUTC, String(lutcUnix))
        .replace(RE_CATCHUP_NOW, String(nowUnix))
        .replace(RE_CATCHUP_DURATION, String(durationSec))
        .replace(RE_CATCHUP_OFFSET, String(offsetSec));
    }

    const sep = channel.url.indexOf('?') === -1 ? '?' : '&';
    return channel.url + sep + 'utc=' + startUnix + '&lutc=' + lutcUnix;
  }

  playHls(url, reuseExisting) {
    try {
      this._ensureAvRuntimeState();
      this._isAlreadyClean = false;
      this._isNativePlayback = false;
      const isCatchup = Boolean(this.currentProgramme || (url && url.indexOf('utc=') !== -1));
      this._hlsIsCatchup = isCatchup;
      this._sortedLevelHeights = null;
      this._cachedLevelsRef = null;
      this._levelCapByHeight = null;

      if (reuseExisting && this.hls) {
        this._hlsReused = true;
        this.hls.stopLoad();
        this._applyHlsConfigTuning(isCatchup);
        this.applyVideoQualityMode();
        if (this._audioCtx && this._audioCtx.state === 'running' && !this._isAudioDspBypassed()) {
          this.ensureWebAudioPipeline();
        }
        this.hls.loadSource(url);
        if (typeof this.hls.startLoad === 'function') {
          this.hls.startLoad(-1);
        }
        return;
      }

      this._hlsReused = false;
      const tuning = this._getEffectiveHlsTuning(isCatchup);
      this._hlsWorkerActive = Boolean(tuning.enableWorker);

      const hlsConfig = {
        enableWorker: tuning.enableWorker,
        // Disable unused text/subtitle PES scanners on TV to save per-fragment CPU
        enableWebVTT: false,
        enableIMSC1: false,
        enableCEA708Captions: false,
        // For Start-Over / Catch-up, begin playback from the start of the event
        startPosition: isCatchup ? 0 : -1,
        // Instant first-frame start & preview player-size cap
        startLevel: tuning.startLevel,
        capLevelToPlayerSize: tuning.capLevelToPlayerSize,
        // Audio Synchronization & Codec Support
        maxAudioFramesDrift: 1,
        forceKeyFrameOnDiscontinuity: true,
        // Buffer & Memory Configuration
        maxBufferLength: tuning.maxBufferLength,
        maxMaxBufferLength: tuning.maxMaxBufferLength,
        backBufferLength: tuning.backBufferLength,
        maxBufferSize: tuning.maxBufferSize,
        liveSyncDurationCount: tuning.liveSyncDurationCount,
        liveMaxLatencyDurationCount: tuning.liveMaxLatencyDurationCount,
        lowLatencyMode: false,
        // Discontinuity & Hole Healing
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 10,
        maxFragLookUpTolerance: 0.5,
        // Progressive ABR Tuning + Persisted Bandwidth Seed
        abrEwmaFastLive: tuning.abrEwmaFastLive,
        abrEwmaSlowLive: 6.0,
        abrEwmaDefaultEstimate: tuning.abrEwmaDefaultEstimate,
        abrBandWidthFactor: 0.85,
        abrBandWidthUpFactor: 0.7,
        // Fail-fast / resilient network retries
        manifestLoadingTimeOut: tuning.manifestLoadingTimeOut,
        manifestLoadingMaxRetry: tuning.manifestLoadingMaxRetry,
        manifestLoadingRetryDelay: 700,
        levelLoadingTimeOut: tuning.levelLoadingTimeOut,
        levelLoadingMaxRetry: tuning.levelLoadingMaxRetry,
        fragLoadingTimeOut: tuning.fragLoadingTimeOut,
        fragLoadingMaxRetry: tuning.fragLoadingMaxRetry,
        fragLoadingRetryDelay: 700
      };

      this.hls = new window.Hls(hlsConfig);

      const hlsInstance = this.hls;
      hlsInstance.attachMedia(this.video);
      hlsInstance.on(window.Hls.Events.MEDIA_ATTACHED, () => {
        if (this.hls === hlsInstance && this._currentUrl) {
          hlsInstance.loadSource(this._currentUrl);
        }
      });

      hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (this.hls !== hlsInstance) return;
        this._inFlightLoad = false;
        this._catchupContinuationInFlight = false;
        this._buildLevelHeightCache(hlsInstance.levels || []);
        if (this._hlsIsCatchup && this.video) {
          try {
            this.video.currentTime = 0;
          } catch (e) {}
        }
        this.applyVideoQualityMode();
        if (this._audioCtx && this._audioCtx.state === 'running' && !this._isAudioDspBypassed()) {
          this.ensureWebAudioPipeline();
        }
        this.safePlayWithUnmute();
      });

      hlsInstance.on(window.Hls.Events.LEVEL_LOADED, (event, data) => {
        if (this.hls !== hlsInstance) return;
        if (data && data.details) {
          this._catchupLevelLive = Boolean(data.details.live);
          this._catchupLevelDuration =
            typeof data.details.totalduration === 'number' && isFinite(data.details.totalduration)
              ? data.details.totalduration
              : 0;
        }
      });

      hlsInstance.on(window.Hls.Events.AUDIO_TRACK_LOADED, () => {
        if (this.hls !== hlsInstance) return;
        if (this.video && !this.userPaused) {
          this.video.muted = false;
          this.applyEffectiveVolume();
        }
      });

      hlsInstance.on(window.Hls.Events.AUDIO_TRACK_SWITCHED, () => {
        if (this.hls !== hlsInstance) return;
        if (this.video && !this.userPaused) {
          this.video.muted = false;
          this.applyEffectiveVolume();
        }
      });

      hlsInstance.on(window.Hls.Events.FRAG_BUFFERED, () => {
        if (this.hls !== hlsInstance) return;
        this.retryCount = 0;
        this._inFlightLoad = false;
        if (typeof hlsInstance.bandwidthEstimate === 'number' && isFinite(hlsInstance.bandwidthEstimate)) {
          this._recordBandwidthSample(hlsInstance.bandwidthEstimate, false);
        }
        this.updateProgressiveQualityByBuffer();
      });

      hlsInstance.on(window.Hls.Events.ERROR, (event, data) => {
        if (!data || this.hls !== hlsInstance) return;

        if (!data.fatal) {
          if (data.details === window.Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
            if (this.currentProgramme && !this.userPaused && !this._catchupContinuationInFlight) {
              const knownDur = this._getCatchupKnownDurationSec();
              const ct = this.video && isFinite(this.video.currentTime) ? this.video.currentTime : 0;
              if (this._catchupLevelLive === false && knownDur > 10 && ct >= knownDur - 3.5) {
                this.handleCatchupStreamBoundary(true);
                return;
              }
            }
            this.updateProgressiveQualityByBuffer();
            this.nudgeIfBufferedAhead(true);
          } else if (data.details === window.Hls.ErrorDetails.BUFFER_SEEK_OVER_HOLE) {
            this.nudgeIfBufferedAhead(false);
          } else if (
            data.details === window.Hls.ErrorDetails.AUDIO_TRACK_LOAD_ERROR ||
            data.details === window.Hls.ErrorDetails.AUDIO_TRACK_LOAD_TIMEOUT
          ) {
            console.warn('Audio track load error, falling back to primary audio track...');
            if (this.hls && this.hls.audioTracks && this.hls.audioTracks.length > 0) {
              this.hls.audioTrack = 0;
            }
          }
          return;
        }

        const activeUrl = this._currentUrl || url;
        this._catchupContinuationInFlight = false;

        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
          if (this.retryCount < this.maxRetries && this.hls) {
            const attempt = this.retryCount++;
            const delay = attempt === 0 ? 0 : Math.min(4800, 600 * Math.pow(2, attempt - 1));
            clearTimeout(this._networkRetryTimer);
            if (delay === 0) {
              this.hls.startLoad();
            } else {
              this._networkRetryTimer = setTimeout(() => {
                if (this.hls === hlsInstance) this.hls.startLoad();
              }, delay);
            }
            return;
          }
        } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          const now = Date.now();
          if (this.hls && this._mediaRecoveryAttempts < 2) {
            const mediaBackoffMs = 1500 * Math.pow(2, this._mediaRecoveryAttempts);
            if (now - this.lastMediaRecoveryMs < mediaBackoffMs) {
              return;
            }
            this.lastMediaRecoveryMs = now;
            this._mediaRecoveryAttempts++;
            console.warn('Media/Audio decode error, recovering media pipeline (attempt ' + this._mediaRecoveryAttempts + ')...');
            if (this._mediaRecoveryAttempts === 2 && typeof this.hls.swapAudioCodec === 'function') {
              this.hls.swapAudioCodec();
            }
            this.hls.recoverMediaError();
            if (this.video && !this.userPaused) {
              this.video.muted = false;
              this.applyEffectiveVolume();
            }
            return;
          }
        }

        if (this._hlsReused && !this.usedNativeFallback && !this._isNativePlayback) {
          this._hlsReused = false;
          this.retryCount = 0;
          this._mediaRecoveryAttempts = 0;
          this.cleanUp();
          this._isAlreadyClean = false;
          this.playHls(activeUrl, false);
          return;
        }

        if (!this.usedNativeFallback && !this._isNativePlayback) {
          this.usedNativeFallback = true;
          this.cleanUp();
          this._isAlreadyClean = false;
          this.playNative(activeUrl);
        } else {
          this.handlePlaybackError('שגיאה בטעינת השידור');
        }
      });
    } catch (err) {
      if (!this.usedNativeFallback && !this._isNativePlayback) {
        this.usedNativeFallback = true;
        this.cleanUp();
        this._isAlreadyClean = false;
        this.playNative(this._currentUrl || url);
      } else {
        this.handlePlaybackError('שגיאה בטעינת השידור');
      }
    }
  }

  playNative(url) {
    if (this._enteringNative) return;
    if (!url) {
      this.handlePlaybackError('שגיאה בהפעלת הנגן');
      return;
    }
    this._enteringNative = true;
    try {
      this._isAlreadyClean = false;
      this._isNativePlayback = true;
      this._hlsWorkerActive = false;
      this._isPlaying = false;
      this._stopLoudnessSampler();
      this.video.src = url;
      this._nativeSrcAttached = true;
      this.video.load();
      this.video.muted = false;
      this.applyEffectiveVolume();
      this.safePlayWithUnmute();
    } catch (e) {
      this.handlePlaybackError('שגיאה בהפעלת הנגן');
    } finally {
      this._enteringNative = false;
    }
  }

  handlePlaybackError() {
    if (this.retryCount < this.maxRetries) {
      this.retryCount++;
      this.triggerState('retrying');
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => {
        if (this.currentChannel) {
          const targetUrl = (this._currentUrl || this.currentChannel.url || '').trim();
          const isHls = targetUrl.indexOf('.m3u8') !== -1 || targetUrl.indexOf('m3u8') !== -1;
          const isCatchup = Boolean(this.currentProgramme) || targetUrl.indexOf('utc=') !== -1;
          const useNativeStarfish = this._shouldUseNativeStarfishHls(isHls, isCatchup);
          const hasHlsLib = typeof window !== 'undefined' && Boolean(window.Hls && window.Hls.isSupported());
          if (isHls && hasHlsLib && (!this.usedNativeFallback || this._nativeStarfishActive)) {
            this.usedNativeFallback = true;
            this.cleanUp();
            this._isAlreadyClean = false;
            this.playHls(targetUrl, false);
          } else {
            this.playNative(targetUrl);
          }
        }
      }, 1500);
    } else {
      this.triggerState('error');
    }
  }

  togglePlayPause() {
    if (!this.video) return false;
    this._streamStatsCache = null;
    if (this.video.paused) {
      this.userPaused = false;
      this.applyEffectiveVolume();
      this.resumeAudioPipeline();
      const p = this.video.play();
      if (p && typeof p.catch === 'function') p.catch(function () {});
      this._syncLoudnessSamplerState();
      this.triggerState('playing');
      return false;
    } else {
      this.userPaused = true;
      this._stopLoudnessSampler();
      this.video.pause();
      this.triggerState('paused');
      return true;
    }
  }

  isPaused() {
    return this.video ? Boolean(this.video.paused) : false;
  }

  seekCatchup(deltaSeconds) {
    if (!this.currentProgramme || !this.currentChannel) return 0;
    const streamOrigin =
      this._streamCatchupOriginMs ||
      this.catchupOriginStartMs ||
      this.currentProgramme.startMs ||
      Date.now();
    if (!this._streamCatchupOriginMs) {
      this._streamCatchupOriginMs = streamOrigin;
    }

    const nowMs = Date.now();
    const curBroadcastMs = this.getCurrentCatchupBroadcastMs();
    const minMs = this.currentProgramme.startMs || streamOrigin;
    const maxMs = Math.max(
      minMs,
      Math.min(this.currentProgramme.stopMs || nowMs, nowMs - 3000)
    );
    const targetBroadcastMs = Math.max(
      minMs,
      Math.min(maxMs, curBroadcastMs + deltaSeconds * 1000)
    );
    const targetOffsetSec = (targetBroadcastMs - streamOrigin) / 1000;

    let maxSeek = 0;
    try {
      if (this.video && this.video.seekable && this.video.seekable.length > 0) {
        const end = this.video.seekable.end(this.video.seekable.length - 1);
        if (isFinite(end) && end > 0) {
          maxSeek = end;
        }
      }
    } catch (e) {}

    if (targetOffsetSec >= 0 && (maxSeek <= 0 || targetOffsetSec <= maxSeek - 0.5)) {
      clearTimeout(this._catchupSeekDebounceTimer);
      this._catchupSeekDebounceTimer = null;
      this._pendingCatchupTargetMs = 0;
      this.catchupOriginStartMs = streamOrigin;
      if (this.video) {
        this.video.currentTime = targetOffsetSec;
      }
      return targetOffsetSec;
    }

    this.catchupOriginStartMs = targetBroadcastMs;
    this._pendingCatchupTargetMs = targetBroadcastMs;
    this._isAlreadyClean = false;
    clearTimeout(this._catchupSeekDebounceTimer);
    this._catchupSeekDebounceTimer = setTimeout(() => {
      this._catchupSeekDebounceTimer = null;
      this._pendingCatchupTargetMs = 0;
      if (this.currentChannel && this.currentProgramme) {
        this.playProgrammeStartOver(this.currentChannel, this.currentProgramme, targetBroadcastMs);
      }
    }, 220);

    return targetOffsetSec;
  }

  rewind(seconds) {
    const sec = Math.abs(seconds || 30);
    if (!this.video) return 0;
    try {
      if (this.currentProgramme) {
        return this.seekCatchup(-sec);
      }
      const target = Math.max(0, (this.video.currentTime || 0) - sec);
      this.video.currentTime = target;
      return target;
    } catch (e) {
      return 0;
    }
  }

  fastForward(seconds) {
    const sec = Math.abs(seconds || 30);
    if (!this.video) return 0;
    try {
      if (this.currentProgramme) {
        return this.seekCatchup(sec);
      }
      let target = (this.video.currentTime || 0) + sec;
      if (this.video.seekable && this.video.seekable.length > 0) {
        const maxSeek = this.video.seekable.end(this.video.seekable.length - 1);
        if (isFinite(maxSeek) && maxSeek > 0) {
          target = Math.min(target, Math.max(0, maxSeek - 1));
        }
      }
      this.video.currentTime = target;
      return target;
    } catch (e) {
      return 0;
    }
  }

  _resolveProgrammeEpochMs(prog, msKey, rawKey, cacheKey) {
    if (!prog) return 0;
    const directMs = prog[msKey];
    if (typeof directMs === 'number' && directMs > 0) return directMs;
    const cachedMs = prog[cacheKey];
    if (typeof cachedMs === 'number' && cachedMs > 0) return cachedMs;
    const raw = prog[rawKey];
    if (!raw) return 0;
    let resolved = 0;
    if (typeof raw === 'number' && raw > 0) {
      resolved = raw;
    } else if (typeof raw.getTime === 'function') {
      resolved = raw.getTime();
    } else if (typeof raw === 'string') {
      const parsed = Date.parse(raw);
      if (!isNaN(parsed) && parsed > 0) resolved = parsed;
    }
    if (resolved > 0) {
      prog[cacheKey] = resolved;
    }
    return resolved;
  }

  getPlaybackTimingInfo() {
    if (this.currentProgramme) {
      const broadcastMs = this.getCurrentCatchupBroadcastMs();
      const startMs =
        this._resolveProgrammeEpochMs(this.currentProgramme, 'startMs', 'start', '_cachedStartMs') ||
        this.catchupOriginStartMs ||
        0;
      const stopMs =
        this._resolveProgrammeEpochMs(this.currentProgramme, 'stopMs', 'stop', '_cachedStopMs') ||
        (startMs + 3600000);
      const currentTime = Math.max(0, (broadcastMs - startMs) / 1000);
      const duration = Math.max(1, (stopMs - startMs) / 1000);
      return {
        currentTime: currentTime,
        duration: duration,
        broadcastMs: broadcastMs,
        isCatchup: true,
        programme: this.currentProgramme,
        isPaused: Boolean(this.video && this.video.paused)
      };
    }

    const currentTime = this.video && isFinite(this.video.currentTime) ? this.video.currentTime : 0;
    let duration = 0;
    if (this.video && isFinite(this.video.duration) && this.video.duration > 0) {
      duration = this.video.duration;
    }
    return {
      currentTime: currentTime,
      duration: duration,
      broadcastMs: Date.now(),
      isCatchup: false,
      programme: null,
      isPaused: Boolean(this.video && this.video.paused)
    };
  }

  getPlaybackInfo() {
    return this.getPlaybackTimingInfo();
  }

  exitStartOverToLive() {
    if (!this.currentChannel) return false;
    this.currentProgramme = null;
    this.catchupOriginStartMs = 0;
    this._streamCatchupOriginMs = 0;
    this._pendingCatchupTargetMs = 0;
    this._catchupLevelLive = null;
    this._catchupLevelDuration = 0;
    this._catchupContinuationInFlight = false;
    this._catchupContinuationCount = 0;
    this._lastCatchupContinuationMs = 0;
    this.play(this.currentChannel);
    return true;
  }

  startOver() {
    if (!this.video) return;
    try {
      if (this.video.seekable && this.video.seekable.length > 0) {
        this.video.currentTime = this.video.seekable.start(0);
        if (this.video.paused) {
          this.userPaused = false;
          const p = this.video.play();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        }
      } else if (this.currentChannel) {
        this.play(this.currentChannel);
      }
    } catch (e) {
      if (this.currentChannel) this.play(this.currentChannel);
    }
  }

  stop() {
    this.cleanUp();
  }

  cleanUp() {
    const hasActiveTimers = Boolean(
      this.retryTimer ||
      this._networkRetryTimer ||
      this._unmuteTimer ||
      this._catchupSeekDebounceTimer ||
      this._zapFadeTimer ||
      this._zapCoalesceTimer ||
      this._loudnessSampleTimer
    );
    const rawAttrSrc = this.video && typeof this.video.getAttribute === 'function' ? this.video.getAttribute('src') : '';
    const hasNativeAttr = Boolean(
      this._nativeSrcAttached ||
      (this.video && this.video.srcObject) ||
      (rawAttrSrc && rawAttrSrc.indexOf('blob:') !== 0)
    );

    if (
      this._isAlreadyClean &&
      !this.hls &&
      !hasActiveTimers &&
      !hasNativeAttr &&
      !this._isNativePlayback &&
      !this._isPlaying
    ) {
      return;
    }

    this._isCleaningUp = true;
    try {
      this._stopLoudnessSampler();
      this.clearTimers();
      this._hlsReused = false;
      this._hlsIsCatchup = false;
      this._hlsWorkerActive = false;
      this._isNativePlayback = false;
      this._nativeStarfishActive = false;
      this._isPlaying = false;
      this._inFlightLoad = false;
      this._catchupLevelLive = null;
      this._catchupLevelDuration = 0;
      this._catchupContinuationInFlight = false;
      this._previewCapActive = false;
      this._sortedLevelHeights = null;
      this._cachedLevelsRef = null;
      this._levelCapByHeight = null;
      this._streamStatsCache = null;

      const hadHls = Boolean(this.hls);
      if (this.hls) {
        if (typeof this.hls.bandwidthEstimate === 'number' && isFinite(this.hls.bandwidthEstimate)) {
          this._recordBandwidthSample(this.hls.bandwidthEstimate, false);
        }
        try {
          this.hls.stopLoad();
          this.hls.detachMedia();
          this.hls.destroy();
        } catch (e) {}
        this.hls = null;
      }

      if (this.video) {
        try {
          const hadNativeSrc = Boolean(
            this._nativeSrcAttached ||
            (rawAttrSrc && rawAttrSrc.indexOf('blob:') !== 0) ||
            this.video.srcObject
          );
          this._nativeSrcAttached = false;

          if (hadHls || hadNativeSrc || !this.video.paused) {
            this.video.pause();
          }
          if (rawAttrSrc) {
            this.video.removeAttribute('src');
          }
          if (this.video.srcObject) {
            this.video.srcObject = null;
          }
          // Skip expensive hardware decoder reset via video.load() when only MSE/Hls was attached
          if (hadNativeSrc) {
            this.video.load();
          }
          this.video.muted = false;
          this.applyEffectiveVolume();
        } catch (e) {}
      }
      this._isAlreadyClean = true;
    } finally {
      this._isCleaningUp = false;
    }
  }

  destroy() {
    clearInterval(this.watchdogInterval);
    this.watchdogInterval = null;
    this._stopLoudnessSampler();
    if (this._loudnessDirty || this._loudnessSaveTimer) {
      this._saveLoudnessData(true);
    }
    if (this._bandwidthDirty) {
      this._recordBandwidthSample(null, true);
    }
    this.cleanUp();
    this._removeVideoListeners();
    if (this._audioCtx) {
      try {
        if (typeof this._audioCtx.close === 'function' && this._audioCtx.state !== 'closed') {
          const p = this._audioCtx.close();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        }
      } catch (e) {}
    }
    this._audioCtx = null;
    this._mediaSourceNode = null;
    this._mediaSourceVideo = null;
    this._highPassFilter = null;
    this._voiceBoostFilter = null;
    this._rmsAutoGainNode = null;
    this._compressorNode = null;
    this._makeupGainNode = null;
    this._analyserNode = null;
    this._analyserFloatBuf = null;
    this._analyserByteBuf = null;
    this._webAudioGraphReady = false;
    this._lastAppliedAudioSig = null;
    this.currentChannel = null;
    this.currentProgramme = null;
    this.catchupOriginStartMs = 0;
    this._streamCatchupOriginMs = 0;
    this._pendingCatchupTargetMs = 0;
    this._catchupLevelLive = null;
    this._catchupLevelDuration = 0;
    this._catchupContinuationInFlight = false;
    this._catchupContinuationCount = 0;
    this._lastCatchupContinuationMs = 0;
    if (Array.isArray(this._preconnectLru)) {
      for (let i = 0; i < this._preconnectLru.length; i++) {
        const entry = this._preconnectLru[i];
        if (entry && entry.el && entry.el.parentNode) {
          try {
            entry.el.parentNode.removeChild(entry.el);
          } catch (e) {}
        }
      }
      this._preconnectLru = [];
      this._preconnectLinkEl = null;
      this._lastPreconnectOrigin = '';
    }
  }

  /**
   * Recovers audio pipeline on webOS if audio was dropped by sleep, standby,
   * HDMI input switch, or browser autoplay policy lock.
   */
  recoverAudioSink() {
    if (!this.video) return;
    try {
      this.video.muted = false;
      this.applyEffectiveVolume();
      if (this._audioCtx && this._audioCtx.state === 'suspended' && !this._isAudioDspBypassed()) {
        this.resumeAudioPipeline();
      }
      if (this.hls && (this.video.error || this.video.readyState < 2 || this.stallTicks >= 2)) {
        try {
          this.hls.recoverMediaError();
        } catch (e) {}
      }
      if (!this.userPaused && this.currentChannel && this.video.paused) {
        const p = this.video.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            if (!this.video || this.userPaused) return;
            this.video.muted = false;
            this.applyEffectiveVolume();
            this.video.play().catch(function () {});
          });
        }
      }
      this._syncLoudnessSamplerState();
    } catch (e) {
      console.warn('recoverAudioSink notice:', e);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = VideoPlayer;
}
