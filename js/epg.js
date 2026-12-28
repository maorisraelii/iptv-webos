/**
 * High-Performance 7-Day EPG (Electronic Program Guide) & Catch-Up Engine
 * Optimized for LG webOS 4.64 & 5.0+
 * - Extracts & merges XMLTV from M3U headers (url-tvg / x-tvg-url / tvg-url), Xtream xmltv.php, and manual EPG URLs
 * - Supports both plain .xml and GZIP-compressed .xml.gz EPG feeds (DecompressionStream + pure-JS inflate fallback)
 * - Fault-tolerant XMLTV scanner (never aborts on unescaped '&' entities in IPTV provider feeds)
 * - Multi-alias channel matcher: matches by tvg-id, tvg-name, XMLTV <channel id>, <display-name>, and normalized Hebrew/English synonyms
 * - Strictly bounds history to 7 days back + today + 1 day ahead
 */
const NORM_BRACKETS_RE = /\[[^\]]*\]/g;
const NORM_PARENS_RE = /\([^)]*\)/g;
const NORM_PLUS_RE = /(\d)\s*\+/g;
const NORM_NOISE_RE = /\b(?:1080p|720p|576p|480p|4k|uhd|fhd|hd|sd|hevc|h265|h264|israel|il|tv|channel|ch)\b/gi;
const NORM_HE_LIVE_RE = /(?:בשידור\s*חי|שידור\s*חי)/g;
const NORM_HE_CH_RE = /ערוץ/g;
const NORM_STRIP_RE = /[^a-z0-9\u0590-\u05fe]+/g;
const VOD_NIQQUD_RE = /[\u0591-\u05C7]/g;
const VOD_QUOTES_RE = /["'\u05F3\u05F4\u2018\u2019\u201C\u201D׳״]/g;
const VOD_SEP_RE = /[^a-z0-9\u0590-\u05fe\s]+/g;
const VOD_WS_RE = /\s+/g;
const CDATA_RE = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
const XML_ENTITY_RE = /&(?:(quot|apos|lt|gt|amp|#39|nbsp|mdash|ndash|hellip)|#(\d+)|#x([0-9a-fA-F]+));/g;
const XML_ENTITY_MAP = {
  quot: '"',
  apos: "'",
  '#39': "'",
  lt: '<',
  gt: '>',
  amp: '&',
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…'
};
const XML_BR_RE = /<br\s*\/?>|<\/p>/gi;
const XML_TAG_RE = /<[^>]+>/g;
const XML_WS_RE = /[\r\n\t]+|\s{2,}/g;

const CHANNEL_SYNONYMS = {
  'כאן11': 'kan11',
  'kan11': 'kan11',
  'channel11': 'kan11',
  '11כאןשידורחי': 'kan11',
  'כאן11שידורחי': 'kan11',
  '11': 'kan11',
  'קשת12': 'keshet12',
  'קשת': 'keshet12',
  'keshet12': 'keshet12',
  'channel12': 'keshet12',
  '12שידורחי': 'keshet12',
  'קשת12שידורחי': 'keshet12',
  '12': 'keshet12',
  'רשת13': 'reshet13',
  'רשת': 'reshet13',
  'reshet13': 'reshet13',
  'channel13': 'reshet13',
  '13שידורחי': 'reshet13',
  'רשת13שידורחי': 'reshet13',
  '13': 'reshet13',
  'עכשיו14': 'now14',
  'now14': 'now14',
  'channel14': 'now14',
  '14שידורחי': 'now14',
  'עכשיו14שידורחי': 'now14',
  '14': 'now14',
  'kanchinuchit23': 'kanchinuchit',
  'kanchinuchit': 'kanchinuchit',
  'חינוכית': 'kanchinuchit',
  'כאןחינוכית': 'kanchinuchit',
  '23': 'kanchinuchit',
  'i24': 'i24news',
  'i24news': 'i24news',
  'עבריתi24': 'i24news',
  'hot3': 'hot3',
  'הוט3': 'hot3',
  '3': 'hot3',
  'one': 'oneil',
  'onehd': 'oneil',
  'one1': 'oneil',
  'one1hd': 'oneil',
  'oneשידורחי': 'oneil',
  'one2': 'one2il',
  'one2hd': 'one2il',
  '9': 'channel9il',
  '9שידורחי': 'channel9il',
  'ישראלפלוס': 'channel9il',
  '24': 'channel24il',
  '24בשידורחי': 'channel24il',
  'מוזיקה24': 'channel24il',
  'מכאן33': 'makan33',
  'makan33': 'makan33',
  '33': 'makan33',
  'ספורט5': 'sport5',
  'ספורט5שידורחי': 'sport5',
  '5sport': 'sport5',
  'sport5': 'sport5',
  '5plus': 'sport5plus',
  'ספורט5plus': 'sport5plus',
  'ספורט5פלוס': 'sport5plus',
  '5stars': 'sport5stars',
  'ספורט5סטארס': 'sport5stars',
  '5live': 'sport5live',
  'sport5liv': 'sport5live',
  'ספורט5לייב': 'sport5live',
  'ספורט5פלוסלייב': 'sport5live',
  '5gold': 'sport5gold',
  'ספורט5גולד': 'sport5gold',
  'ספורט1': 'sport1il',
  'sport1': 'sport1il',
  'ספורט2': 'sport2il',
  'sport2': 'sport2il',
  'ספורט3': 'sport3il',
  'sport3': 'sport3il',
  'ספורט4': 'sport4il',
  'sport4': 'sport4il',
  'החייםהטובים': 'goodlife',
  'goodlife': 'goodlife',
  'הקומדיה': 'comedychannel',
  'comedychannel': 'comedychannel',
  'comedy': 'comedychannel',
  'הלא': 'halatv',
  'הלאtv': 'halatv',
  'hala': 'halatv',
  'halatv': 'halatv',
  'כנסת': 'knesset',
  'הכנסת': 'knesset',
  'knesset': 'knesset'
};

class EPGService {
  constructor() {
    this.programmesByChannel = new Map();
    this.programmes = this.programmesByChannel;
    this.channelAliasMap = new Map(); // normalizedKey -> xmltvChannelId
    this.channelAliasCandidates = new Map(); // aliasKey -> Array of xmltvChannelIds
    this.dayBucketsCache = new Map();
    this._channelMatchCache = new Map(); // Bounded LRU (max 512 entries)
    this._normCache = new Map();
    this._formatTimeCache = new Map(); // Pre-formatted HH:MM cache keyed by minute bucket
    this._nowNextCache = new Map(); // 15-second memoized getNowNext cache
    this._guideByDaysCache = new Map(); // Bounded LRU for getChannelGuideByDays
    this._seriesBaseTitleCache = new Map(); // Bounded 1024-entry cache for extractSeriesBaseTitle
    this._titleInternMap = new Map(); // Bounded 4096-entry title interning pool
    this._epgCacheEpoch = 0;
    this._syntheticScheduleCache = new Map(); // Bounded LRU (max 5 channels) for 7-day guide modal only
    this._lastParseHasLiveCoverage = false;
    this._skippedProgrammes = 0;
    this._lastParseMs = 0;
    this._perfConfig = {
      horizonDays: 7,
      frameBudgetMs: 6,
      strictChannelFilter: true
    };
    this.epgUrl = '';
    this.loadedUrls = [];
    this.isLoading = false;
    this.lastUpdatedMs = 0;
    this._loadSeq = 0;
    this._activeCacheKeyUrl = '';
    this._pendingCallbacks = [];
    this._activeAbortController = null;
    this._updateListeners = new Set();
    this._retryTimer = null;
    this._retryAttempt = 0;
    this._watchdogTimer = null;
    this._lastDayKey = this._getLocalDayKey(Date.now());
    this._lastWatchdogCheckMs = Date.now();
    this._lastAutoHealTriggerMs = 0;
    this._lastLoadParams = null;
    this._onlineListenerBound = null;
    this._visibilityListenerBound = null;
    this._pageshowListenerBound = null;
    this.FETCH_TIMEOUT_MS = 20000;
    this.RETRY_BACKOFF_MS = [15000, 30000, 60000, 120000, 300000];
    this.MAX_RETRY_BACKOFF_MS = 600000;
    this.MAX_PAST_DAYS = 7;
    this.MAX_PARSE_PAST_DAYS = 8;
    this.MAX_PARSE_FUTURE_DAYS = 4;
    this.MAX_ALIAS_CACHE_SIZE = 512;
    this.DAY_MS = 86400000;
    this.EPG_CACHE_KEY = 'zenplay_iptv_epg_cache_v491';
    this.TTL_STORAGE_KEY = 'zenplay_iptv_cache_ttl_hours';
    this.DEFAULT_LIVE_EPG_URLS = [
      'https://raw.githubusercontent.com/maorisraelii/iptv-webos/main/epg-il.xml',
      'https://maorisraelii.github.io/iptv-webos/epg-il.xml',
      'https://gist.githubusercontent.com/maorisraelii/b4408ca1c31143ed2f50164629f53f1c/raw/epg-il.xml',
      'epg-il.xml'
    ];
    this.DEFAULT_LIVE_EPG_URL = this.DEFAULT_LIVE_EPG_URLS[0];
  }

  _ensureRuntimeCaches() {
    if (!this.programmesByChannel) this.programmesByChannel = new Map();
    if (!this.programmes) this.programmes = this.programmesByChannel;
    if (!this.channelAliasMap) this.channelAliasMap = new Map();
    if (!this.channelAliasCandidates) this.channelAliasCandidates = new Map();
    if (!this.dayBucketsCache) this.dayBucketsCache = new Map();
    if (!this._channelMatchCache) this._channelMatchCache = new Map();
    if (!this._normCache) this._normCache = new Map();
    if (!this._formatTimeCache) this._formatTimeCache = new Map();
    if (!this._nowNextCache) this._nowNextCache = new Map();
    if (!this._guideByDaysCache) this._guideByDaysCache = new Map();
    if (!this._seriesBaseTitleCache) this._seriesBaseTitleCache = new Map();
    if (!this._titleInternMap) this._titleInternMap = new Map();
    if (!this._updateListeners) this._updateListeners = new Set();
    if (!Array.isArray(this._pendingCallbacks)) this._pendingCallbacks = [];
    if (typeof this._loadSeq !== 'number') this._loadSeq = 0;
    if (typeof this._retryAttempt !== 'number') this._retryAttempt = 0;
    if (typeof this._lastAutoHealTriggerMs !== 'number') this._lastAutoHealTriggerMs = 0;
    if (!this._lastDayKey) this._lastDayKey = this._getLocalDayKey(Date.now());
    if (typeof this._epgCacheEpoch !== 'number') this._epgCacheEpoch = 0;
    if (typeof this._skippedProgrammes !== 'number') this._skippedProgrammes = 0;
    if (typeof this._lastParseMs !== 'number') this._lastParseMs = 0;
    if (!this._perfConfig || typeof this._perfConfig !== 'object') {
      this._perfConfig = { horizonDays: 7, frameBudgetMs: 6, strictChannelFilter: true };
    }
    if (typeof this.MAX_PARSE_PAST_DAYS !== 'number') this.MAX_PARSE_PAST_DAYS = 8;
    if (typeof this.MAX_PARSE_FUTURE_DAYS !== 'number') this.MAX_PARSE_FUTURE_DAYS = 4;
    if (typeof this.MAX_ALIAS_CACHE_SIZE !== 'number') this.MAX_ALIAS_CACHE_SIZE = 512;
  }

  _invalidateQueryCaches() {
    this._ensureRuntimeCaches();
    this._epgCacheEpoch++;
    this._nowNextCache.clear();
    this._channelMatchCache.clear();
    this.dayBucketsCache.clear();
    this._guideByDaysCache.clear();
  }

  setPerfConfig(cfg) {
    this._ensureRuntimeCaches();
    if (cfg && typeof cfg === 'object') {
      if (typeof cfg.horizonDays === 'number' && isFinite(cfg.horizonDays)) {
        const hd = Math.max(1, Math.min(7, Math.round(cfg.horizonDays)));
        this._perfConfig.horizonDays = hd;
        this.MAX_PAST_DAYS = hd;
        this.MAX_PARSE_PAST_DAYS = hd === 7 ? 8 : hd;
      }
      if (typeof cfg.frameBudgetMs === 'number' && isFinite(cfg.frameBudgetMs)) {
        this._perfConfig.frameBudgetMs = Math.max(2, Math.min(20, Math.round(cfg.frameBudgetMs)));
      }
      if (typeof cfg.strictChannelFilter === 'boolean') {
        this._perfConfig.strictChannelFilter = cfg.strictChannelFilter;
      }
    }
    return this.getPerfConfig();
  }

  getPerfConfig() {
    this._ensureRuntimeCaches();
    return {
      horizonDays: this._perfConfig.horizonDays,
      frameBudgetMs: this._perfConfig.frameBudgetMs,
      strictChannelFilter: this._perfConfig.strictChannelFilter
    };
  }

  getPerfStats() {
    this._ensureRuntimeCaches();
    let programmeCount = 0;
    this.programmesByChannel.forEach((list, chId) => {
      if (chId && typeof chId === 'string' && chId.indexOf('gen_') === 0) return;
      if (Array.isArray(list)) programmeCount += list.length;
    });
    return {
      channelCount: this.programmesByChannel.size,
      programmeCount: programmeCount,
      horizonDays: this._perfConfig.horizonDays,
      skippedProgrammes: this._skippedProgrammes || 0,
      lastParseMs: this._lastParseMs || 0
    };
  }

  trimMemoryNow() {
    this._ensureRuntimeCaches();
    this._formatTimeCache.clear();
    this._nowNextCache.clear();
    this._channelMatchCache.clear();
    this._guideByDaysCache.clear();
    this._seriesBaseTitleCache.clear();
    this._normCache.clear();
    this.dayBucketsCache.clear();
    if (this._syntheticScheduleCache) this._syntheticScheduleCache.clear();
    if (this._titleInternMap && this._titleInternMap.size > 1024) {
      this._titleInternMap.clear();
    }

    const horizonDays = this._perfConfig.horizonDays || 7;
    const minMs = Date.now() - (horizonDays * this.DAY_MS);
    let prunedProgrammes = 0;

    this.programmesByChannel.forEach((list, chId) => {
      if (!Array.isArray(list) || list.length === 0) return;
      const startIdx = this._findLowerBoundStartMs(list, minMs);
      let keepFrom = startIdx > 0 ? startIdx - 1 : 0;
      while (keepFrom < list.length && list[keepFrom] && list[keepFrom].stopMs < minMs) {
        keepFrom++;
      }
      if (keepFrom > 0) {
        prunedProgrammes += keepFrom;
        if (keepFrom >= list.length) {
          this.programmesByChannel.delete(chId);
        } else {
          this.programmesByChannel.set(chId, list.slice(keepFrom));
        }
      }
    });

    this._epgCacheEpoch++;
    return { prunedProgrammes: prunedProgrammes };
  }

  _internTitle(title) {
    if (!title) return 'שידור חי';
    const cached = this._titleInternMap.get(title);
    if (cached !== undefined) return cached;
    if (this._titleInternMap.size >= 4096) {
      this._titleInternMap.clear();
    }
    this._titleInternMap.set(title, title);
    return title;
  }

  getCacheTtlHours() {
    try {
      const val = parseInt(localStorage.getItem(this.TTL_STORAGE_KEY), 10);
      if (!isNaN(val) && val >= 0) return val;
    } catch (e) {}
    return 24;
  }

  setCacheTtlHours(hours) {
    try {
      localStorage.setItem(this.TTL_STORAGE_KEY, String(hours));
    } catch (e) {}
  }

  /**
   * Normalizes a channel ID or display name for fuzzy matching between M3U and XMLTV
   */
  normalizeChannelKey(str) {
    if (!str || typeof str !== 'string') return '';
    if (!this._normCache) this._normCache = new Map();
    const cached = this._normCache.get(str);
    if (cached !== undefined) return cached;

    const s = str
      .toLowerCase()
      .replace(NORM_BRACKETS_RE, ' ')
      .replace(NORM_PARENS_RE, ' ')
      .replace(NORM_PLUS_RE, '$1plus')
      .replace(/_/g, ' ')
      .replace(NORM_NOISE_RE, ' ')
      .replace(NORM_HE_LIVE_RE, ' ')
      .replace(NORM_HE_CH_RE, ' ')
      .replace(NORM_STRIP_RE, '')
      .trim();

    const result = CHANNEL_SYNONYMS[s] || s;
    if (this._normCache.size >= 2000) {
      this._normCache.clear();
    }
    this._normCache.set(str, result);
    return result;
  }

  _addAliasCandidate(candMap, key, targetChannelId) {
    if (!candMap || !key || !targetChannelId) return;
    let arr = candMap.get(key);
    if (!arr) {
      candMap.set(key, [targetChannelId]);
    } else if (arr.indexOf(targetChannelId) === -1) {
      arr.push(targetChannelId);
    }
  }

  registerChannelAlias(rawAlias, targetChannelId, targetMap, targetCandidatesMap) {
    if (!rawAlias || !targetChannelId) return;
    const trimmed = rawAlias.trim();
    if (!trimmed) return;
    const map = targetMap || this.channelAliasMap;
    if (!targetMap && !this.channelAliasCandidates) {
      this.channelAliasCandidates = new Map();
    }
    const candMap = targetCandidatesMap || (targetMap ? null : this.channelAliasCandidates);
    const lower = trimmed.toLowerCase();
    const norm = this.normalizeChannelKey(trimmed);

    map.set(trimmed, targetChannelId);
    map.set(lower, targetChannelId);
    if (norm) {
      map.set(norm, targetChannelId);
    }
    if (candMap) {
      this._addAliasCandidate(candMap, trimmed, targetChannelId);
      this._addAliasCandidate(candMap, lower, targetChannelId);
      if (norm) {
        this._addAliasCandidate(candMap, norm, targetChannelId);
      }
    }
  }

  _purgeSyntheticChannels() {
    this.programmesByChannel.forEach((_val, chId) => {
      if (typeof chId === 'string' && chId.indexOf('gen_') === 0) {
        this.programmesByChannel.delete(chId);
      }
    });
    if (this._syntheticScheduleCache) {
      this._syntheticScheduleCache.clear();
    }
  }

  rebuildAliasesFromLoadedChannels() {
    this.programmesByChannel.forEach((_list, chId) => {
      if (chId.indexOf('gen_') === 0) return;
      this.registerChannelAlias(chId, chId);
    });
  }

  _isDefaultLiveEpgUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const clean = url.split('?')[0].trim();
    const defaults = Array.isArray(this.DEFAULT_LIVE_EPG_URLS)
      ? this.DEFAULT_LIVE_EPG_URLS
      : [this.DEFAULT_LIVE_EPG_URL];
    for (let i = 0; i < defaults.length; i++) {
      if (clean === defaults[i]) return true;
    }
    return false;
  }

  _withDefaultCacheBuster(url) {
    if (!url || !/^https?:\/\//i.test(url)) return url;
    if (!this._isDefaultLiveEpgUrl(url)) return url;
    if (/[?&]v=\d+/.test(url)) return url;
    const sep = url.indexOf('?') === -1 ? '?' : '&';
    return url + sep + 'v=' + Math.floor(Date.now() / 600000);
  }

  _getLocalDayKey(ms) {
    const d = new Date(typeof ms === 'number' && isFinite(ms) ? ms : Date.now());
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  onUpdate(fn) {
    if (typeof fn !== 'function') return () => {};
    this._ensureRuntimeCaches();
    this._updateListeners.add(fn);
    return () => this.offUpdate(fn);
  }

  offUpdate(fn) {
    if (this._updateListeners && typeof fn === 'function') {
      this._updateListeners.delete(fn);
    }
  }

  _notifyUpdate(detail) {
    const payload = detail && typeof detail === 'object' ? Object.assign({}, detail) : {};
    if (payload.channelCount === undefined) payload.channelCount = this.programmesByChannel.size;
    if (payload.updatedAt === undefined) payload.updatedAt = this.lastUpdatedMs || 0;
    if (payload.hasLiveCoverage === undefined) payload.hasLiveCoverage = this.hasLiveCoverage(Date.now());

    if (this._updateListeners && this._updateListeners.size > 0) {
      this._updateListeners.forEach((fn) => {
        try {
          fn(payload);
        } catch (e) {
          console.warn('EPG onUpdate listener error:', e);
        }
      });
    }

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        let evt = null;
        if (typeof CustomEvent === 'function') {
          evt = new CustomEvent('epg:updated', { detail: payload });
        } else if (typeof document !== 'undefined' && typeof document.createEvent === 'function') {
          evt = document.createEvent('CustomEvent');
          evt.initCustomEvent('epg:updated', false, false, payload);
        }
        if (evt) window.dispatchEvent(evt);
      } catch (e) {}
    }
  }

  _clearRetryTimer() {
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
  }

  _scheduleRetryRefresh(reason) {
    this._clearRetryTimer();
    if (!this._lastLoadParams || !this._lastLoadParams.urls || this._lastLoadParams.urls.length === 0) {
      return;
    }
    const schedule = Array.isArray(this.RETRY_BACKOFF_MS) && this.RETRY_BACKOFF_MS.length > 0
      ? this.RETRY_BACKOFF_MS
      : [15000, 30000, 60000, 120000, 300000];
    const idx = Math.min(this._retryAttempt, schedule.length - 1);
    const delayMs = this._retryAttempt >= schedule.length
      ? (this.MAX_RETRY_BACKOFF_MS || 600000)
      : schedule[idx];
    this._retryAttempt++;
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      if (this.isLoading || !this._lastLoadParams) return;
      this.loadEPG(this._lastLoadParams.urls, null, true, null);
    }, delayMs);
  }

  _ensureWatchdog() {
    if (typeof window === 'undefined') return;
    if (!this._onlineListenerBound && typeof window.addEventListener === 'function') {
      this._onlineListenerBound = () => {
        if (!this.isLoading && this._lastLoadParams && (!this.lastUpdatedMs || !this.hasLiveCoverage(Date.now()))) {
          this._retryAttempt = 0;
          this.loadEPG(this._lastLoadParams.urls, null, true, null);
        }
      };
      window.addEventListener('online', this._onlineListenerBound);
    }
    if (!this._visibilityListenerBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this._visibilityListenerBound = () => {
        if (document.visibilityState === 'visible') {
          this._checkFreshnessAndRollover();
        }
      };
      document.addEventListener('visibilitychange', this._visibilityListenerBound);
    }
    if (!this._pageshowListenerBound && typeof window.addEventListener === 'function') {
      this._pageshowListenerBound = () => {
        this._checkFreshnessAndRollover();
      };
      window.addEventListener('pageshow', this._pageshowListenerBound);
    }
    if (this._watchdogTimer) return;
    this._watchdogTimer = setInterval(() => {
      this._checkFreshnessAndRollover();
    }, 60000);
  }

  _checkFreshnessAndRollover() {
    const nowMs = Date.now();
    const prevCheckMs = typeof this._lastWatchdogCheckMs === 'number' ? this._lastWatchdogCheckMs : nowMs;
    this._lastWatchdogCheckMs = nowMs;
    const clockJumped = nowMs - prevCheckMs > 180000 || nowMs < prevCheckMs - 30000;

    const curDayKey = this._getLocalDayKey(nowMs);
    const dayRolledOver = this._lastDayKey && curDayKey !== this._lastDayKey;
    if (dayRolledOver || clockJumped) {
      this._lastDayKey = curDayKey;
      this._ensureRuntimeCaches();
      this._invalidateQueryCaches();
      if (this._syntheticScheduleCache) this._syntheticScheduleCache.clear();
      this._notifyUpdate({ reason: dayRolledOver ? 'day-rollover' : 'wake-recovery' });
    }

    if (this.isLoading || !this._lastLoadParams) return;

    const ttlHours = this.getCacheTtlHours();
    const refreshHours = ttlHours > 0 ? Math.min(ttlHours, 6) : 1;
    const ageMs = this.lastUpdatedMs > 0 ? nowMs - this.lastUpdatedMs : Infinity;
    const isStale = ageMs < 0 || ageMs >= refreshHours * 3600000 || !this.hasLiveCoverage(nowMs);

    if ((dayRolledOver || clockJumped || isStale) && nowMs - (this._lastAutoHealTriggerMs || 0) >= 60000) {
      this._triggerAutoHeal(dayRolledOver ? 'day-rollover' : (clockJumped ? 'wake-recovery' : 'ttl-stale'));
    }
  }

  _triggerAutoHeal(reason) {
    const nowMs = Date.now();
    if (this.isLoading || !this._lastLoadParams) return;
    if (nowMs - (this._lastAutoHealTriggerMs || 0) < 60000) return;
    this._lastAutoHealTriggerMs = nowMs;
    this.loadEPG(this._lastLoadParams.urls, null, true, null);
  }

  destroy() {
    this._clearRetryTimer();
    if (this._watchdogTimer) {
      clearInterval(this._watchdogTimer);
      this._watchdogTimer = null;
    }
    if (typeof window !== 'undefined' && this._onlineListenerBound && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', this._onlineListenerBound);
      this._onlineListenerBound = null;
    }
    if (typeof document !== 'undefined' && this._visibilityListenerBound && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._visibilityListenerBound);
      this._visibilityListenerBound = null;
    }
    if (typeof window !== 'undefined' && this._pageshowListenerBound && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pageshow', this._pageshowListenerBound);
      this._pageshowListenerBound = null;
    }
    this._abortActiveFetch();
    if (this._updateListeners) this._updateListeners.clear();
  }

  hasLiveCoverage(nowMs) {
    const refMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
    const maxStartMs = refMs + 6 * 3600000;
    const minSearchMs = refMs - 6 * 3600000;
    let found = false;
    this.programmesByChannel.forEach((list, chId) => {
      if (found || !chId || chId.indexOf('gen_') === 0 || !Array.isArray(list) || list.length === 0) return;
      const lb = this._findLowerBoundStartMs(list, minSearchMs);
      const startIdx = lb > 0 ? lb - 1 : 0;
      for (let i = startIdx; i < list.length; i++) {
        const p = list[i];
        if (!p) continue;
        if (p.startMs > maxStartMs) break;
        if (p.stopMs > refMs) {
          found = true;
          return;
        }
      }
    });
    return found;
  }

  loadFromLocalCache(cacheKeyUrl) {
    try {
      const raw = localStorage.getItem(this.EPG_CACHE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.entries) || data.entries.length === 0) {
        return false;
      }

      const defaultJoinKey = Array.isArray(this.DEFAULT_LIVE_EPG_URLS)
        ? this.DEFAULT_LIVE_EPG_URLS.join('|')
        : this.DEFAULT_LIVE_EPG_URL;
      const isDefaultCacheReq =
        cacheKeyUrl === defaultJoinKey || this._isDefaultLiveEpgUrl(cacheKeyUrl);
      const urlMatches =
        data.url === cacheKeyUrl ||
        (isDefaultCacheReq &&
          (data.url === defaultJoinKey || this._isDefaultLiveEpgUrl(data.url)));
      if (!urlMatches) {
        return false;
      }

      const nowMs = Date.now();
      const ttlHours = this.getCacheTtlHours();
      const rawUpdatedAt = typeof data.updatedAt === 'number' && isFinite(data.updatedAt) ? data.updatedAt : 0;
      const ageMs = nowMs - rawUpdatedAt;
      // Treat clock skew (updatedAt > 5 min in future), ttlHours === 0, or exceeded TTL as expired
      const isExpired = rawUpdatedAt <= 0 || ageMs < -300000 || ttlHours === 0 || ageMs > ttlHours * 3600000;

      // Stale data is infinitely better than an empty screen.
      // Load into memory regardless of expiration, but trigger immediate background refresh if expired.
      this.lastUpdatedMs = isExpired ? 0 : rawUpdatedAt;

      this._ensureRuntimeCaches();
      this.programmesByChannel.clear();
      this.programmes = this.programmesByChannel;
      this.channelAliasMap.clear();
      this.channelAliasCandidates.clear();
      this._invalidateQueryCaches();

      let latestStopMs = 0;
      let matchedTargetCount = 0;
      let hasTruncatedLegacyDesc = false;
      const hasTargetFilter = Boolean(this.targetChannelKeys && this.targetChannelKeys.size > 0);
      for (let i = 0; i < data.entries.length; i++) {
        const entry = data.entries[i];
        if (!Array.isArray(entry)) continue;
        const chId = entry[0];
        const rawList = entry[1];
        if (!chId || typeof chId !== 'string' || chId.indexOf('gen_') === 0 || !Array.isArray(rawList)) continue;
        const progs = [];
        for (let j = 0; j < rawList.length; j++) {
          const p = rawList[j];
          if (!p || typeof p.s !== 'number' || typeof p.e !== 'number' || !isFinite(p.s) || !isFinite(p.e) || p.e <= p.s) {
            continue;
          }
          if (p.e > latestStopMs) latestStopMs = p.e;
          if (
            !hasTruncatedLegacyDesc &&
            data.descVer !== 2 &&
            typeof p.d === 'string' &&
            ((p.d.length >= 96 && p.d.length <= 104 && !/[.!?…"'״׳]$/.test(p.d)) ||
              /&(?:amp;)?(?:#x?[0-9a-fA-F]*|[a-zA-Z]{1,10})$/.test(p.d))
          ) {
            hasTruncatedLegacyDesc = true;
          }
          progs.push({
            id: chId + '_' + p.s,
            title: this._internTitle(this.decodeXmlEntities(p.t || '')),
            desc: p.d ? this.decodeXmlEntities(p.d) : '',
            startMs: p.s,
            stopMs: p.e,
            startStr: this.formatTimeCached(p.s),
            stopStr: this.formatTimeCached(p.e)
          });
        }
        if (progs.length === 0) continue;
        this.programmesByChannel.set(chId, this._sortDedupeProgrammes(progs));
        this.registerChannelAlias(chId, chId);
        if (hasTargetFilter) {
          const lowerId = chId.toLowerCase();
          const normId = this.normalizeChannelKey(chId);
          if (this.targetChannelKeys.has(lowerId) || (normId && this.targetChannelKeys.has(normId))) {
            matchedTargetCount++;
          }
        }
      }

      if (Array.isArray(data.aliases)) {
        for (let i = 0; i < data.aliases.length; i++) {
          const pair = data.aliases[i];
          if (pair && pair[0] && pair[1]) {
            this.registerChannelAlias(pair[0], pair[1]);
            if (hasTargetFilter && matchedTargetCount === 0) {
              const lowerA = String(pair[0]).toLowerCase();
              const normA = this.normalizeChannelKey(String(pair[0]));
              if (this.targetChannelKeys.has(lowerA) || (normA && this.targetChannelKeys.has(normA))) {
                matchedTargetCount++;
              }
            }
          }
        }
      }

      // If cached data has NO live coverage, NO valid programmes, 0 target-channel matches,
      // was saved in minimal (description-stripped) mode, or contains legacy 100-char truncated synopses,
      // force immediate background network refresh while still rendering cached data at 0ms.
      if (
        this.programmesByChannel.size === 0 ||
        latestStopMs < nowMs ||
        !this.hasLiveCoverage(nowMs) ||
        (hasTargetFilter && matchedTargetCount === 0) ||
        data.minimal === true ||
        (isDefaultCacheReq && hasTruncatedLegacyDesc)
      ) {
        this.lastUpdatedMs = 0;
      }

      this._purgeSyntheticChannels();
      if (this._channelMatchCache) this._channelMatchCache.clear();

      return true;
    } catch (e) {
      return false;
    }
  }

  saveToLocalCache(cacheKeyUrl) {
    try {
      const now = Date.now();
      // Active viewing window: from 6 hours ago to 24 hours ahead
      const minMs = now - 6 * 3600000;
      const maxMs = now + 24 * 3600000;

      const entries = [];
      const savedChannelIds = new Set();
      this.programmesByChannel.forEach((list, chId) => {
        if (!chId || chId.indexOf('gen_') === 0 || !Array.isArray(list)) return;
        // Keep shows in current active viewing window, up to 25 shows per channel
        const compactList = [];
        for (let i = 0; i < list.length && compactList.length < 25; i++) {
          const p = list[i];
          if (p.stopMs >= minMs && p.startMs <= maxMs) {
            compactList.push({
              t: p.title,
              d: p.desc ? (p.desc.length > 1200 ? p.desc.substring(0, 1200).replace(/\s+\S*$/, '') + '…' : p.desc) : '',
              s: p.startMs,
              e: p.stopMs
            });
          }
        }
        if (compactList.length > 0) {
          entries.push([chId, compactList]);
          savedChannelIds.add(chId);
        }
      });

      const aliases = [];
      if (this.channelAliasCandidates && this.channelAliasCandidates.size > 0) {
        this.channelAliasCandidates.forEach((candList, aliasKey) => {
          if (!aliasKey || !Array.isArray(candList)) return;
          for (let i = 0; i < candList.length; i++) {
            const targetId = candList[i];
            if (targetId && aliasKey !== targetId && savedChannelIds.has(targetId)) {
              aliases.push([aliasKey, targetId]);
            }
          }
        });
      } else {
        this.channelAliasMap.forEach((targetId, aliasKey) => {
          if (aliasKey && targetId && aliasKey !== targetId && savedChannelIds.has(targetId)) {
            aliases.push([aliasKey, targetId]);
          }
        });
      }

      this.lastUpdatedMs = Date.now();
      const payload = JSON.stringify({
        url: cacheKeyUrl,
        updatedAt: this.lastUpdatedMs,
        descVer: 2,
        entries: entries,
        aliases: aliases
      });

      localStorage.setItem(this.EPG_CACHE_KEY, payload);
    } catch (e) {
      console.warn('saveToLocalCache storage error, attempting minimal compaction:', e);
      try {
        const nowMin = Date.now() - 2 * 3600000;
        const compactEntries = [];
        this.programmesByChannel.forEach((list, chId) => {
          if (!chId || chId.indexOf('gen_') === 0 || !Array.isArray(list) || list.length === 0) return;
          const startIdx = this._findLowerBoundStartMs(list, nowMin);
          const fromIdx = startIdx > 0 ? startIdx - 1 : 0;
          const active = list.slice(fromIdx, fromIdx + 8);
          if (active.length > 0) {
            compactEntries.push([
              chId,
              active.map((p) => ({
                t: p.title,
                d: p.desc ? (p.desc.length > 360 ? p.desc.substring(0, 360).replace(/\s+\S*$/, '') + '…' : p.desc) : '',
                s: p.startMs,
                e: p.stopMs
              }))
            ]);
          }
        });
        try {
          localStorage.setItem(
            this.EPG_CACHE_KEY,
            JSON.stringify({
              url: cacheKeyUrl,
              updatedAt: Date.now(),
              descVer: 2,
              entries: compactEntries,
              aliases: []
            })
          );
        } catch (compactErr) {
          const minimalEntries = [];
          this.programmesByChannel.forEach((list, chId) => {
            if (!chId || chId.indexOf('gen_') === 0 || !Array.isArray(list) || list.length === 0) return;
            const startIdx = this._findLowerBoundStartMs(list, nowMin);
            const fromIdx = startIdx > 0 ? startIdx - 1 : 0;
            const active = list.slice(fromIdx, fromIdx + 12);
            if (active.length > 0) {
              minimalEntries.push([
                chId,
                active.map((p) => ({ t: p.title, d: '', s: p.startMs, e: p.stopMs }))
              ]);
            }
          });
          localStorage.setItem(
            this.EPG_CACHE_KEY,
            JSON.stringify({
              url: cacheKeyUrl,
              updatedAt: Date.now(),
              minimal: true,
              entries: minimalEntries,
              aliases: []
            })
          );
        }
      } catch (inner) {}
    }
  }

  clearCache() {
    try {
      this._ensureRuntimeCaches();
      this._clearRetryTimer();
      this._retryAttempt = 0;
      localStorage.removeItem(this.EPG_CACHE_KEY);
      this.programmesByChannel.clear();
      this.programmes = this.programmesByChannel;
      this.channelAliasMap.clear();
      if (this.channelAliasCandidates) this.channelAliasCandidates.clear();
      this._invalidateQueryCaches();
      if (this._normCache) this._normCache.clear();
      if (this._formatTimeCache) this._formatTimeCache.clear();
      if (this._syntheticScheduleCache) this._syntheticScheduleCache.clear();
      this.lastUpdatedMs = 0;
    } catch (e) {}
  }

  setTargetChannels(channels) {
    if (!Array.isArray(channels) || channels.length === 0) {
      this.targetChannelKeys = null;
      return;
    }
    this.targetChannelKeys = new Set();
    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i];
      if (!ch) continue;
      const fields = [ch.epgId, ch.tvgId, ch.tvgName, ch.rawName, ch.name];
      for (let f = 0; f < fields.length; f++) {
        const val = fields[f];
        if (!val || typeof val !== 'string') continue;
        const trimmed = val.trim();
        if (!trimmed) continue;
        this.targetChannelKeys.add(trimmed.toLowerCase());
        const norm = this.normalizeChannelKey(trimmed);
        if (norm) this.targetChannelKeys.add(norm);
      }
    }
  }

  _abortActiveFetch() {
    if (this._activeAbortController) {
      try {
        this._activeAbortController.abort();
      } catch (e) {}
      this._activeAbortController = null;
    }
  }

  _flushPendingCallbacks(ok) {
    if (!Array.isArray(this._pendingCallbacks) || this._pendingCallbacks.length === 0) return;
    const cbs = this._pendingCallbacks.slice();
    this._pendingCallbacks.length = 0;
    for (let i = 0; i < cbs.length; i++) {
      try {
        cbs[i](ok);
      } catch (e) {}
    }
  }

  /**
   * Loads one or more XMLTV URLs (supports comma-separated strings, arrays, .xml and .xml.gz).
   * Implements Stale-While-Revalidate: serves instant cached schedule for 0-ms cold boot,
   * while continuing background network fetch to guarantee 100% freshness across all channels.
   */
  loadEPG(urlOrUrls, onComplete, forceRefresh, activeChannels) {
    this._ensureRuntimeCaches();
    this._ensureWatchdog();

    const hadTargetFilter = Boolean(this.targetChannelKeys && this.targetChannelKeys.size > 0);
    if (activeChannels) {
      this.setTargetChannels(activeChannels);
    }
    const hasTargetFilterNow = Boolean(this.targetChannelKeys && this.targetChannelKeys.size > 0);
    const targetFilterAdded = !hadTargetFilter && hasTargetFilterNow;

    let urls = [];
    if (Array.isArray(urlOrUrls)) {
      for (let i = 0; i < urlOrUrls.length; i++) {
        if (urlOrUrls[i] && typeof urlOrUrls[i] === 'string') {
          const parts = urlOrUrls[i].split(',');
          for (let p = 0; p < parts.length; p++) {
            const u = parts[p].trim();
            if (u) urls.push(u);
          }
        }
      }
    } else if (typeof urlOrUrls === 'string' && urlOrUrls.trim()) {
      const parts = urlOrUrls.split(',');
      for (let p = 0; p < parts.length; p++) {
        const u = parts[p].trim();
        if (u) urls.push(u);
      }
    }

    // Safety guard for TV hardware: monolithic global XML feeds (like epg.team/3.1.xml which is 307MB)
    // will crash webOS WebKit memory. Redirect them to our optimized, pre-filtered Israeli feed!
    urls = urls.map((u) => {
      if (u && (u.indexOf('epg.team') !== -1 || u.indexOf('epg_ripper_ALL') !== -1)) {
        return this.DEFAULT_LIVE_EPG_URL;
      }
      return u;
    });

    // Deduplicate URLs
    urls = Array.from(new Set(urls));
    if (urls.length === 0) {
      if (onComplete) onComplete(false);
      return;
    }

    const customUrls = [];
    let hasDefaultUrl = false;
    for (let i = 0; i < urls.length; i++) {
      if (this._isDefaultLiveEpgUrl(urls[i])) {
        hasDefaultUrl = true;
      } else {
        customUrls.push(urls[i]);
      }
    }

    const defaultCandidates =
      Array.isArray(this.DEFAULT_LIVE_EPG_URLS) && this.DEFAULT_LIVE_EPG_URLS.length > 0
        ? this.DEFAULT_LIVE_EPG_URLS.slice()
        : [this.DEFAULT_LIVE_EPG_URL];
    const cacheKeyUrl =
      hasDefaultUrl && customUrls.length === 0 ? defaultCandidates.join('|') : urls.join('|');

    // Coalesce concurrent requests instead of silently dropping callers or bricking forceRefresh
    if (this.isLoading) {
      if (!forceRefresh && !targetFilterAdded && this._activeCacheKeyUrl === cacheKeyUrl) {
        if (typeof onComplete === 'function') {
          this._pendingCallbacks.push(onComplete);
        }
        return;
      }
      this._abortActiveFetch();
      this._loadSeq++;
      this.isLoading = false;
      if (this._activeCacheKeyUrl !== cacheKeyUrl) {
        this._flushPendingCallbacks(false);
      }
    }

    this._lastLoadParams = { urls: urls.slice(), cacheKeyUrl: cacheKeyUrl };
    this.epgUrl = customUrls.length > 0 ? customUrls[0] : defaultCandidates[0];
    this.loadedUrls = customUrls.length === 0 && hasDefaultUrl ? defaultCandidates.slice() : urls;

    // Stale-While-Revalidate: render immediately from local cache if available (< 15ms)
    const hasCachedData = !forceRefresh && this.loadFromLocalCache(cacheKeyUrl);
    if (hasCachedData) {
      if (onComplete) onComplete(true);
      const ageMs = this.lastUpdatedMs > 0 ? Date.now() - this.lastUpdatedMs : Infinity;
      // If cache was refreshed within last 20 minutes and has live coverage, don't spam network fetch
      if (ageMs >= 0 && ageMs < 20 * 60 * 1000 && this.hasLiveCoverage(Date.now())) {
        return;
      }
    }

    this._clearRetryTimer();
    const mySeq = ++this._loadSeq;
    this._activeCacheKeyUrl = cacheKeyUrl;
    this.isLoading = true;
    if (typeof onComplete === 'function' && !hasCachedData) {
      this._pendingCallbacks.push(onComplete);
    } else if (typeof onComplete === 'function' && hasCachedData) {
      // Cache already invoked onComplete(true); subsequent network completion will notify via onUpdate / epg:updated
    }

    // Stream-parse custom EPG URLs first, then priority-ordered default live EPG fallback candidates
    let customIdx = 0;
    let defaultIdx = 0;
    let hasCustomParsed = false;
    let parsedAny = false;

    const finishLoad = () => {
      if (mySeq !== this._loadSeq) return;
      const anySuccess = parsedAny && this.programmesByChannel.size > 0;
      const hasLive = anySuccess && this.hasLiveCoverage(Date.now());
      if (anySuccess) {
        this.saveToLocalCache(cacheKeyUrl);
        this.dayBucketsCache.clear();
        if (!hasLive) {
          this.lastUpdatedMs = 0;
        }
      }
      this.isLoading = false;
      this._activeAbortController = null;
      this._flushPendingCallbacks(anySuccess);

      if (anySuccess && hasLive) {
        this._retryAttempt = 0;
        this._notifyUpdate({
          reason: forceRefresh ? 'force-refresh' : 'network-refresh',
          sourceUrl: this.epgUrl
        });
      } else {
        if (anySuccess) {
          this._notifyUpdate({
            reason: 'network-partial',
            sourceUrl: this.epgUrl
          });
        }
        this._scheduleRetryRefresh(anySuccess ? 'no-live-coverage' : 'fetch-failed');
      }
    };

    const processNextDefault = () => {
      if (mySeq !== this._loadSeq) return;
      if (!hasDefaultUrl || defaultIdx >= defaultCandidates.length) {
        finishLoad();
        return;
      }
      const rawCandidate = defaultCandidates[defaultIdx++];
      const fetchUrl = this._withDefaultCacheBuster(rawCandidate);
      const isAppend = hasCustomParsed;
      this.fetchAndStreamParseXMLTV(fetchUrl, isAppend, true)
        .then((ok) => {
          if (mySeq !== this._loadSeq) return;
          if (ok) {
            parsedAny = true;
            if (!hasCustomParsed) {
              this.epgUrl = rawCandidate;
            }
            const hasLive = isAppend
              ? this._lastParseHasLiveCoverage
              : this.hasLiveCoverage(Date.now());
            if (hasLive) {
              finishLoad();
              return;
            }
            console.warn(
              'EPG default source stale or lacks live coverage (' + rawCandidate + '), trying fallback...'
            );
          } else {
            console.warn('EPG default source empty (' + rawCandidate + '), trying fallback...');
          }
          processNextDefault();
        })
        .catch((err) => {
          if (mySeq !== this._loadSeq) return;
          console.warn('EPG source warning (' + rawCandidate + '):', err);
          processNextDefault();
        });
    };

    const processNextCustom = () => {
      if (mySeq !== this._loadSeq) return;
      if (customIdx >= customUrls.length) {
        processNextDefault();
        return;
      }
      const u = customUrls[customIdx++];
      const isAppend = hasCustomParsed;
      this.fetchAndStreamParseXMLTV(u, isAppend, false)
        .then((ok) => {
          if (mySeq !== this._loadSeq) return;
          if (ok) {
            hasCustomParsed = true;
            parsedAny = true;
          }
          processNextCustom();
        })
        .catch((err) => {
          if (mySeq !== this._loadSeq) return;
          console.warn('EPG source warning (' + u + '):', err);
          processNextCustom();
        });
    };

    processNextCustom();
  }

  shouldUseAndroidProxy(url) {
    if (
      typeof window === 'undefined' ||
      !window.location ||
      window.location.hostname !== 'appassets.androidplatform.net'
    ) {
      return false;
    }
    if (!url || typeof url !== 'string') return false;
    if (!/^https?:\/\//i.test(url)) return false;
    if (/^https?:\/\/appassets\.androidplatform\.net(?:[:\/?#]|$)/i.test(url)) return false;
    return true;
  }

  _fetchWithTimeout(targetUrl, timeoutMs) {
    const ms = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : (this.FETCH_TIMEOUT_MS || 20000);
    let controller = null;
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      this._activeAbortController = controller;
    }
    let timerId = null;
    const timeoutPromise = new Promise((_resolve, reject) => {
      timerId = setTimeout(() => {
        if (controller) {
          try {
            controller.abort();
          } catch (e) {}
        }
        reject(new Error('EPG fetch timeout after ' + ms + 'ms'));
      }, ms);
    });
    const fetchOpts = controller ? { signal: controller.signal } : undefined;
    const fetchPromise = fetch(targetUrl, fetchOpts).then((res) => {
      if (timerId) clearTimeout(timerId);
      if (res && res.ok) return res;
      throw new Error('EPG HTTP ' + (res ? res.status : 0));
    }, (err) => {
      if (timerId) clearTimeout(timerId);
      throw err;
    });
    return Promise.race([fetchPromise, timeoutPromise]);
  }

  fetchWithProxyFallback(url) {
    return this._fetchWithTimeout(url, this.FETCH_TIMEOUT_MS)
      .catch((err) => {
        if (err && err.name === 'AbortError') {
          throw err;
        }
        if (!this.shouldUseAndroidProxy(url)) {
          throw err;
        }
        const proxyUrl = 'https://appassets.androidplatform.net/__proxy__?url=' + encodeURIComponent(url);
        return this._fetchWithTimeout(proxyUrl, this.FETCH_TIMEOUT_MS);
      });
  }

  _fetchXmltvResponse(url, skipLocalFallback) {
    if (!url) return Promise.resolve(null);
    if (url.indexOf('epg.team') !== -1 || url.indexOf('epg_ripper_ALL') !== -1) {
      url = this.DEFAULT_LIVE_EPG_URL;
    }
    return this.fetchWithProxyFallback(url).catch((err) => {
      if (!skipLocalFallback && (url === this.DEFAULT_LIVE_EPG_URL || url.indexOf('epg-il.xml') !== -1)) {
        const cleanUrl = url.split('?')[0];
        if (cleanUrl !== 'epg-il.xml') {
          console.warn('Remote EPG unavailable, falling back to bundled epg-il.xml:', err);
          return fetch('epg-il.xml').then((localRes) => {
            if (!localRes || !localRes.ok) throw err;
            return localRes;
          });
        }
      }
      throw err;
    });
  }

  _decodeArrayBufferToXml(buffer, maxSafeBytes, url) {
    if (!buffer) return Promise.resolve('');
    if (buffer.byteLength > maxSafeBytes) {
      console.warn('EPG feed buffer exceeded 35MB safe limit, skipped:', url);
      return Promise.resolve('');
    }
    let bytes = new Uint8Array(buffer);
    buffer = null;
    // Check GZIP magic header (0x1f 0x8b)
    if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      if (typeof DecompressionStream !== 'undefined') {
        try {
          const ds = new DecompressionStream('gzip');
          const blob = new Blob([bytes]);
          bytes = null;
          const decompressedStream = blob.stream().pipeThrough(ds);
          return new Response(decompressedStream).text();
        } catch (e) {
          console.warn('EPG gzip decompression failed:', e);
          return Promise.resolve('');
        }
      }
      console.warn('EPG gzip feed unsupported on this runtime without DecompressionStream:', url);
      return Promise.resolve('');
    }
    if (typeof TextDecoder !== 'undefined') {
      const decoded = new TextDecoder('utf-8').decode(bytes);
      bytes = null;
      return Promise.resolve(decoded);
    }
    // Fallback for very old engines (webOS Chromium 53)
    let str = '';
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      str += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    bytes = null;
    try {
      return Promise.resolve(decodeURIComponent(escape(str)));
    } catch (e) {
      return Promise.resolve(str);
    }
  }

  /**
   * Streaming XMLTV fetch + incremental chunked parser.
   * Uses ReadableStream + TextDecoder({ stream: true }) when available so 10MB+ feeds
   * peak at ~2-3 MB RAM with a rolling tail buffer < 64 KB; falls back cleanly to
   * ArrayBuffer + parseXMLTVAsync on older LG webOS Chromium 53 browsers.
   */
  fetchAndStreamParseXMLTV(url, appendMode, skipLocalFallback) {
    if (!url) return Promise.resolve(false);
    const MAX_SAFE_EPG_BYTES = 35 * 1024 * 1024;

    return this._fetchXmltvResponse(url, skipLocalFallback).then((res) => {
      if (!res) return false;
      const cl = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : null;
      if (cl && parseInt(cl, 10) > MAX_SAFE_EPG_BYTES) {
        console.warn('EPG feed exceeds TV memory safety limit (>35MB), aborting:', url);
        return false;
      }

      if (res.body && typeof res.body.getReader === 'function' && typeof TextDecoder !== 'undefined') {
        return this._parseXMLTVResponseStream(res, appendMode, MAX_SAFE_EPG_BYTES, url);
      }

      // Fallback for webOS Chromium 53 without ReadableStream
      return res
        .arrayBuffer()
        .then((buf) => this._decodeArrayBufferToXml(buf, MAX_SAFE_EPG_BYTES, url))
        .then((xmlText) => {
          if (!xmlText || xmlText.length <= 50) return false;
          return this.parseXMLTVAsync(xmlText, null, appendMode);
        });
    });
  }

  _parseXMLTVResponseStream(res, appendMode, maxSafeBytes, url) {
    const reader = res.body.getReader();
    return reader.read().then((first) => {
      if (!first || first.done || !first.value || first.value.byteLength === 0) {
        return false;
      }
      const firstChunk = first.value;
      const isGzip = firstChunk.byteLength >= 2 && firstChunk[0] === 0x1f && firstChunk[1] === 0x8b;

      if (isGzip) {
        if (typeof DecompressionStream !== 'undefined' && typeof ReadableStream !== 'undefined') {
          let sentFirst = false;
          const compressedStream = new ReadableStream({
            pull: (controller) => {
              if (!sentFirst) {
                sentFirst = true;
                controller.enqueue(firstChunk);
                return;
              }
              return reader.read().then((next) => {
                if (next.done) {
                  controller.close();
                } else {
                  controller.enqueue(next.value);
                }
              });
            },
            cancel: () => {
              try {
                reader.cancel();
              } catch (e) {}
            }
          });
          const gunzipReader = compressedStream.pipeThrough(new DecompressionStream('gzip')).getReader();
          return this._consumeUtf8XmlReader(gunzipReader, null, appendMode, maxSafeBytes);
        }

        // GZIP without DecompressionStream: collect chunks up to safe limit and decode via fallback
        const chunks = [firstChunk];
        let totalLen = firstChunk.byteLength;
        const readAll = () =>
          reader.read().then((next) => {
            if (next.done) {
              const merged = new Uint8Array(totalLen);
              let off = 0;
              for (let i = 0; i < chunks.length; i++) {
                merged.set(chunks[i], off);
                off += chunks[i].byteLength;
              }
              return this._decodeArrayBufferToXml(merged.buffer, maxSafeBytes, url).then((xmlText) =>
                xmlText && xmlText.length > 50 ? this.parseXMLTVAsync(xmlText, null, appendMode) : false
              );
            }
            if (next.value && next.value.byteLength) {
              totalLen += next.value.byteLength;
              if (totalLen > maxSafeBytes) {
                try {
                  reader.cancel();
                } catch (e) {}
                return false;
              }
              chunks.push(next.value);
            }
            return readAll();
          });
        return readAll();
      }

      return this._consumeUtf8XmlReader(reader, firstChunk, appendMode, maxSafeBytes);
    });
  }

  _consumeUtf8XmlReader(reader, initialChunk, appendMode, maxSafeBytes) {
    const ctx = this._xmltvStreamBegin(appendMode);
    const decoder = new TextDecoder('utf-8');
    let totalBytes = 0;
    let sliceStartMs = Date.now();
    let pendingFirst = initialChunk;

    return new Promise((resolve) => {
      const finish = () => {
        try {
          if (!ctx.failed && !ctx.zeroMatch) {
            const finalText = decoder.decode();
            if (finalText) {
              this._xmltvStreamFeed(ctx, finalText, true);
            } else if (ctx.buffer) {
              this._xmltvStreamFeed(ctx, '', true);
            }
          }
        } catch (e) {
          console.warn('XMLTV stream finish error:', e);
          ctx.failed = true;
        }
        ctx.buffer = '';
        resolve(this._xmltvFinish(ctx));
      };

      const cancelAndFinish = () => {
        try {
          const p = reader.cancel();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (e) {}
        finish();
      };

      const handleChunk = (chunkBytes) => {
        if (!chunkBytes || chunkBytes.byteLength === 0) return true;
        totalBytes += chunkBytes.byteLength;
        if (totalBytes > maxSafeBytes) {
          console.warn('EPG stream exceeded 35MB safe limit, stopping.');
          ctx.failed = true;
          return false;
        }
        const text = decoder.decode(chunkBytes, { stream: true });
        if (text) {
          this._xmltvStreamFeed(ctx, text, false);
        }
        return !ctx.zeroMatch && !ctx.failed;
      };

      const pump = () => {
        if (pendingFirst) {
          const chunk = pendingFirst;
          pendingFirst = null;
          let keepGoing = true;
          try {
            keepGoing = handleChunk(chunk);
          } catch (e) {
            console.warn('XMLTV stream chunk error:', e);
            ctx.failed = true;
            keepGoing = false;
          }
          if (!keepGoing) {
            cancelAndFinish();
            return;
          }
        }

        reader
          .read()
          .then((res) => {
            if (!res || res.done) {
              finish();
              return;
            }
            let keepGoing = true;
            try {
              keepGoing = handleChunk(res.value);
            } catch (e) {
              console.warn('XMLTV stream chunk error:', e);
              ctx.failed = true;
              keepGoing = false;
            }
            if (!keepGoing) {
              cancelAndFinish();
              return;
            }
            const budgetMs = (this._perfConfig && typeof this._perfConfig.frameBudgetMs === 'number')
              ? this._perfConfig.frameBudgetMs
              : 6;
            if (Date.now() - sliceStartMs >= budgetMs) {
              sliceStartMs = Date.now();
              setTimeout(pump, 16);
            } else {
              pump();
            }
          })
          .catch((err) => {
            console.warn('XMLTV stream read error:', err);
            ctx.failed = true;
            finish();
          });
      };

      pump();
    });
  }

  /**
   * Fetches XMLTV from URL with hardware memory protection guards,
   * automatically decompresses if it is GZIP (.xml.gz).
   */
  fetchAndDecodeXMLTV(url) {
    if (!url) return Promise.resolve('');
    const MAX_SAFE_EPG_BYTES = 35 * 1024 * 1024;
    return this._fetchXmltvResponse(url)
      .then((res) => {
        if (!res) return null;
        const cl = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : null;
        if (cl && parseInt(cl, 10) > MAX_SAFE_EPG_BYTES) {
          console.warn('EPG feed exceeds TV memory safety limit (>35MB), aborting:', url);
          return null;
        }
        return res.arrayBuffer();
      })
      .then((buffer) => this._decodeArrayBufferToXml(buffer, MAX_SAFE_EPG_BYTES, url));
  }

  decodeXmlEntities(str) {
    if (!str || typeof str !== 'string') return '';
    let s = 0;
    let e = str.length;
    while (s < e && str.charCodeAt(s) <= 32) s++;
    while (e > s && str.charCodeAt(e - 1) <= 32) e--;
    if (s >= e) return '';
    const trimmed = (s === 0 && e === str.length) ? str : str.slice(s, e);
    const hasAmp = trimmed.indexOf('&') !== -1;
    const hasLt = trimmed.indexOf('<') !== -1;
    if (!hasAmp && !hasLt) {
      return trimmed.indexOf('\n') === -1 && trimmed.indexOf('\r') === -1 && trimmed.indexOf('  ') === -1
        ? trimmed
        : trimmed.replace(XML_WS_RE, ' ').trim();
    }
    let out = trimmed;
    if (out.indexOf('<![CDATA[') !== -1) {
      out = out.replace(CDATA_RE, '$1');
    }
    if (out.indexOf('<') !== -1) {
      out = out.replace(XML_BR_RE, ' ').replace(XML_TAG_RE, ' ');
    }
    const decodePass = (txt) => txt.replace(XML_ENTITY_RE, (m, named, dec, hex) => {
      if (named) return XML_ENTITY_MAP[named] || m;
      const cp = dec ? parseInt(dec, 10) : (hex ? parseInt(hex, 16) : NaN);
      if (!isFinite(cp) || cp <= 0 || cp > 0x10FFFF) return m;
      if (cp > 0xFFFF && typeof String.fromCodePoint === 'function') {
        return String.fromCodePoint(cp);
      }
      return String.fromCharCode(cp);
    });
    if (out.indexOf('&') !== -1) {
      for (let pass = 0; pass < 3 && out.indexOf('&') !== -1; pass++) {
        const next = decodePass(out);
        if (next === out) break;
        out = next;
      }
      // Strip HTML tags that were entity-encoded (e.g. &lt;br/&gt;)
      if (out.indexOf('<') !== -1) {
        out = out.replace(XML_BR_RE, ' ').replace(XML_TAG_RE, ' ');
      }
      // Strip any dangling truncated entity fragment left by upstream feeds (e.g. "&#3", "&quot")
      if (out.indexOf('&') !== -1) {
        out = out.replace(/&(?:#x?[0-9a-fA-F]*|[a-zA-Z]{1,10})$/, '');
      }
    }
    return out.replace(XML_WS_RE, ' ').trim();
  }

  extractXmlAttr(attrs, attrName) {
    const nameLen = attrName.length;
    const len = attrs.length;
    let idx = attrs.indexOf(attrName);
    while (idx !== -1) {
      const prev = idx > 0 ? attrs.charCodeAt(idx - 1) : 32;
      if (prev <= 32) {
        let p = idx + nameLen;
        while (p < len && attrs.charCodeAt(p) <= 32) p++;
        if (p < len && attrs.charCodeAt(p) === 61) { // '='
          p++;
          while (p < len && attrs.charCodeAt(p) <= 32) p++;
          if (p < len) {
            const q = attrs.charCodeAt(p);
            if (q === 34 || q === 39) { // '"' or "'"
              const end = attrs.indexOf(q === 34 ? '"' : "'", p + 1);
              return end !== -1 ? attrs.slice(p + 1, end) : '';
            }
          }
        }
      }
      idx = attrs.indexOf(attrName, idx + 1);
    }
    return '';
  }

  extractXmlTagText(body, tagName) {
    const open = '<' + tagName;
    const openLen = open.length;
    let pos = body.indexOf(open);
    while (pos !== -1) {
      const nextChar = body.charCodeAt(pos + openLen);
      if (nextChar === 62 || nextChar <= 32) { // '>' or whitespace
        const gtIdx = body.indexOf('>', pos + openLen);
        if (gtIdx === -1) return '';
        if (gtIdx > 0 && body.charCodeAt(gtIdx - 1) === 47) { // self-closing <tag .../>
          pos = body.indexOf(open, gtIdx + 1);
          continue;
        }
        const closeIdx = body.indexOf('</' + tagName + '>', gtIdx + 1);
        if (closeIdx === -1) return '';
        return body.slice(gtIdx + 1, closeIdx);
      }
      pos = body.indexOf(open, pos + openLen);
    }
    return '';
  }

  /**
   * High-speed, fault-tolerant XMLTV parser that extracts <channel> display-names and <programme> schedules.
   * Uses native indexOf scanning instead of backtracking regexes for minimal CPU & memory on webOS & Android TVs.
   *
   * Implemented as a resumable state machine (_xmltvBegin / _xmltvStep / _xmltvFinish) powering both:
   *  - parseXMLTV(xmlString, appendMode)                    : synchronous single-pass
   *  - parseXMLTVAsync(xmlText, filterChannels, appendMode) : yields every ~2000 <programme> blocks via setTimeout(..., 0)
   */
  parseXMLTV(xmlString, appendMode) {
    if (!xmlString || typeof xmlString !== 'string') return;
    let ctx = null;
    try {
      ctx = this._xmltvBegin(xmlString, appendMode);
      while (!this._xmltvStep(ctx, Infinity)) {
        // single synchronous pass
      }
    } catch (e) {
      console.warn('XMLTV parse error:', e);
      if (ctx) ctx.failed = true;
    }
    if (ctx) this._xmltvFinish(ctx);
  }

  parseXMLTVStream(xmlText, filterChannelsOrAppend, appendModeArg) {
    return this.parseXMLTVAsync(xmlText, filterChannelsOrAppend, appendModeArg);
  }

  /**
   * Async frame-budgeted XMLTV parser yielding between slices via setTimeout(..., 16)
   * so 10MB XML feeds keep webOS D-pad at 60fps.
   */
  parseXMLTVAsync(xmlText, filterChannelsOrAppend, appendModeArg) {
    if (!xmlText || typeof xmlText !== 'string') return Promise.resolve(false);
    let appendMode = Boolean(appendModeArg);
    if (Array.isArray(filterChannelsOrAppend)) {
      if (filterChannelsOrAppend.length > 0) {
        this.setTargetChannels(filterChannelsOrAppend);
      }
    } else if (typeof filterChannelsOrAppend === 'boolean') {
      appendMode = filterChannelsOrAppend;
    }

    let ctx = null;
    try {
      ctx = this._xmltvBegin(xmlText, appendMode);
    } catch (e) {
      console.warn('XMLTV parse error:', e);
      return Promise.resolve(false);
    }
    // Promptly drop caller parameter reference (ctx.xml is cleared in _xmltvFinish)
    xmlText = null;

    const frameBudgetMs = (this._perfConfig && typeof this._perfConfig.frameBudgetMs === 'number')
      ? this._perfConfig.frameBudgetMs
      : 6;

    return new Promise((resolve) => {
      const SLICE_BLOCKS = 250;
      const run = () => {
        const sliceStart = Date.now();
        let done = false;
        try {
          do {
            done = this._xmltvStep(ctx, SLICE_BLOCKS);
          } while (!done && (Date.now() - sliceStart) < frameBudgetMs);
        } catch (e) {
          console.warn('XMLTV parse error:', e);
          ctx.failed = true;
          done = true;
        }
        if (!done) {
          setTimeout(run, 16);
          return;
        }
        resolve(this._xmltvFinish(ctx));
      };
      setTimeout(run, 0);
    });
  }

  _detachString(str) {
    if (!str || str.length === 0) return '';
    const len = str.length;
    if (len <= 1024) {
      const codes = new Array(len);
      for (let i = 0; i < len; i++) {
        codes[i] = str.charCodeAt(i);
      }
      return String.fromCharCode.apply(null, codes);
    }
    let out = '';
    for (let i = 0; i < len; i += 1024) {
      const end = i + 1024 < len ? i + 1024 : len;
      const codes = new Array(end - i);
      for (let j = i; j < end; j++) {
        codes[j - i] = str.charCodeAt(j);
      }
      out += String.fromCharCode.apply(null, codes);
    }
    return out;
  }

  _xmltvStreamBegin(appendMode) {
    this._ensureRuntimeCaches();
    const now = Date.now();
    const horizonDays = (this._perfConfig && typeof this._perfConfig.horizonDays === 'number') ? this._perfConfig.horizonDays : 7;
    const pastDays = horizonDays === 7 ? (typeof this.MAX_PARSE_PAST_DAYS === 'number' ? this.MAX_PARSE_PAST_DAYS : 8) : horizonDays;
    const futureDays = typeof this.MAX_PARSE_FUTURE_DAYS === 'number' ? this.MAX_PARSE_FUTURE_DAYS : 4;
    const strictFilter = !this._perfConfig || this._perfConfig.strictChannelFilter !== false;
    return {
      xml: null,
      xmlLen: 0,
      buffer: '',
      blocksInChunk: 0,
      append: Boolean(appendMode),
      parseStartMs: now,
      minAllowedTime: now - (pastDays * this.DAY_MS),
      maxAllowedTime: now + (futureDays * this.DAY_MS),
      hasFilter: Boolean(strictFilter && this.targetChannelKeys && this.targetChannelKeys.size > 0),
      matchedChannelIds: new Set(),
      matchedChannelIdsLower: new Map(),
      progs: new Map(),
      aliasMap: new Map(),
      aliasCandidates: new Map(),
      phase: 'stream',
      chPos: -1,
      pPos: -1,
      channelBlocks: 0,
      programmeBlocks: 0,
      skippedProgrammes: 0,
      accepted: 0,
      zeroMatch: false,
      failed: false
    };
  }

  _xmltvProcessChannelBlock(ctx, chAttrs, chBody) {
    ctx.channelBlocks++;
    const rawId = this.extractXmlAttr(chAttrs, 'id');
    if (!rawId) return;
    const chId = this.decodeXmlEntities(rawId);
    if (!chId) return;
    const hasFilter = ctx.hasFilter;
    const lowerId = chId.toLowerCase();
    let isMatch = !hasFilter || this.targetChannelKeys.has(lowerId);
    if (!isMatch && hasFilter) {
      const normId = this.normalizeChannelKey(chId);
      if (normId && this.targetChannelKeys.has(normId)) {
        isMatch = true;
      }
    }

    const displayNames = [];
    if (chBody) {
      let dnPos = chBody.indexOf('<display-name');
      while (dnPos !== -1) {
        const dnNext = chBody.charCodeAt(dnPos + 13);
        if (dnNext === 62 || dnNext <= 32) {
          const dnGt = chBody.indexOf('>', dnPos + 13);
          if (dnGt === -1) break;
          const dnClose = chBody.indexOf('</display-name>', dnGt + 1);
          if (dnClose === -1) break;
          const dispName = this.decodeXmlEntities(chBody.slice(dnGt + 1, dnClose));
          if (dispName) {
            displayNames.push(dispName);
            if (!isMatch && hasFilter) {
              const lowerDisp = dispName.toLowerCase();
              if (this.targetChannelKeys.has(lowerDisp)) {
                isMatch = true;
              } else {
                const normDisp = this.normalizeChannelKey(dispName);
                if (normDisp && this.targetChannelKeys.has(normDisp)) {
                  isMatch = true;
                }
              }
            }
          }
          dnPos = chBody.indexOf('<display-name', dnClose + 15);
        } else {
          dnPos = chBody.indexOf('<display-name', dnPos + 13);
        }
      }
    }

    if (isMatch) {
      ctx.matchedChannelIds.add(chId);
      if (ctx.matchedChannelIdsLower) ctx.matchedChannelIdsLower.set(lowerId, chId);
      this.registerChannelAlias(chId, chId, ctx.aliasMap, ctx.aliasCandidates);
      for (let d = 0; d < displayNames.length; d++) {
        this.registerChannelAlias(displayNames[d], chId, ctx.aliasMap, ctx.aliasCandidates);
      }
    }
  }

  _isTargetChannelMatch(ctx, rawChannel) {
    if (!rawChannel) return '';
    const decodedCh = this.decodeXmlEntities(rawChannel);
    if (!decodedCh) return '';
    if (ctx.matchedChannelIds.has(decodedCh)) {
      return decodedCh;
    }
    const lowerChId = decodedCh.toLowerCase();
    if (ctx.matchedChannelIdsLower && ctx.matchedChannelIdsLower.has(lowerChId)) {
      return ctx.matchedChannelIdsLower.get(lowerChId);
    }
    if (ctx.hasFilter) {
      if (!this.targetChannelKeys.has(lowerChId)) {
        const normChId = this.normalizeChannelKey(decodedCh);
        if (!(normChId && this.targetChannelKeys.has(normChId))) {
          return '';
        }
      }
    }
    return decodedCh;
  }

  _xmltvProcessProgrammeBlock(ctx, attrs, body) {
    ctx.programmeBlocks++;
    const rawChannel = this.extractXmlAttr(attrs, 'channel');
    if (!rawChannel) {
      ctx.skippedProgrammes++;
      return;
    }

    const channelId = this._isTargetChannelMatch(ctx, rawChannel);
    if (!channelId) {
      ctx.skippedProgrammes++;
      return;
    }

    const startStr = this.extractXmlAttr(attrs, 'start');
    if (!startStr) {
      ctx.skippedProgrammes++;
      return;
    }

    const startMs = this.parseDateMs(startStr);
    if (isNaN(startMs) || startMs < ctx.minAllowedTime || startMs > ctx.maxAllowedTime) {
      ctx.skippedProgrammes++;
      return;
    }

    const stopStr = this.extractXmlAttr(attrs, 'stop');
    const rawStopMs = stopStr ? this.parseDateMs(stopStr) : NaN;
    const stopMs = !isNaN(rawStopMs) && rawStopMs > startMs ? rawStopMs : startMs + 3600000;

    const rawTitle = body ? this.extractXmlTagText(body, 'title') : '';
    const title = this._internTitle(rawTitle ? this.decodeXmlEntities(rawTitle) : 'שידור חי');
    const rawDesc = body ? this.extractXmlTagText(body, 'desc') : '';
    let desc = rawDesc ? this.decodeXmlEntities(rawDesc) : '';
    if (!desc && body) {
      const rawSub = this.extractXmlTagText(body, 'sub-title');
      if (rawSub) desc = this.decodeXmlEntities(rawSub);
    }

    let list = ctx.progs.get(channelId);
    if (!list) {
      list = [];
      ctx.progs.set(channelId, list);
      this.registerChannelAlias(channelId, channelId, ctx.aliasMap, ctx.aliasCandidates);
    }

    const rec = {
      id: channelId + '_' + startMs,
      title: title,
      startMs: startMs,
      stopMs: stopMs,
      startStr: this.formatTimeCached(startMs),
      stopStr: this.formatTimeCached(stopMs)
    };
    if (desc) {
      rec.desc = desc;
    }
    list.push(rec);
    ctx.accepted++;
  }

  _xmltvStreamFeed(ctx, chunkText, isFinal) {
    const MAX_TAIL_CHARS = 65536;
    const buf = ctx.buffer ? ctx.buffer + chunkText : chunkText;
    ctx.buffer = '';
    ctx.blocksInChunk = 0;

    let pos = 0;
    const len = buf.length;
    let nextCh = buf.indexOf('<channel', pos);
    let nextPr = buf.indexOf('<programme', pos);

    while (pos < len) {
      if (nextCh !== -1 && nextCh < pos) nextCh = buf.indexOf('<channel', pos);
      if (nextPr !== -1 && nextPr < pos) nextPr = buf.indexOf('<programme', pos);

      if (nextCh === -1 && nextPr === -1) {
        if (!isFinal) {
          const keepFrom = len - 16 > pos ? len - 16 : pos;
          ctx.buffer = this._detachString(buf.slice(keepFrom));
        }
        break;
      }

      const isChannel = nextCh !== -1 && (nextPr === -1 || nextCh < nextPr);
      const tagPos = isChannel ? nextCh : nextPr;
      const tagLen = isChannel ? 8 : 10;

      if (tagPos + tagLen >= len) {
        if (!isFinal) {
          ctx.buffer = this._detachString(buf.slice(tagPos));
        }
        break;
      }

      const afterTag = buf.charCodeAt(tagPos + tagLen);
      if (afterTag !== 62 && afterTag > 32) {
        pos = tagPos + tagLen;
        continue;
      }

      if (!isChannel && ctx.hasFilter && ctx.channelBlocks > 0 && ctx.matchedChannelIds.size === 0) {
        ctx.zeroMatch = true;
        ctx.buffer = '';
        return;
      }

      const openEnd = buf.indexOf('>', tagPos + tagLen);
      if (openEnd === -1) {
        if (!isFinal) {
          if (len - tagPos <= MAX_TAIL_CHARS) {
            ctx.buffer = this._detachString(buf.slice(tagPos));
          } else {
            ctx.buffer = this._detachString(buf.slice(len - 4096));
          }
        }
        break;
      }

      // Self-closing tag (e.g., <channel id="foo"/>)
      if (buf.charCodeAt(openEnd - 1) === 47) {
        const attrs = buf.slice(tagPos + tagLen, openEnd - 1);
        if (isChannel) {
          this._xmltvProcessChannelBlock(ctx, attrs, '');
        }
        ctx.blocksInChunk++;
        pos = openEnd + 1;
        continue;
      }

      const closeTag = isChannel ? '</channel>' : '</programme>';
      const closeIdx = buf.indexOf(closeTag, openEnd + 1);
      if (closeIdx === -1) {
        if (!isFinal) {
          if (len - tagPos > MAX_TAIL_CHARS) {
            // Malformed unclosed tag exceeding 64KB cap: skip past opening tag to bound RAM
            pos = openEnd + 1;
            continue;
          }
          ctx.buffer = this._detachString(buf.slice(tagPos));
        }
        break;
      }

      const attrs = buf.slice(tagPos + tagLen, openEnd);
      const body = buf.slice(openEnd + 1, closeIdx);
      if (isChannel) {
        this._xmltvProcessChannelBlock(ctx, attrs, body);
      } else {
        this._xmltvProcessProgrammeBlock(ctx, attrs, body);
      }
      ctx.blocksInChunk++;
      pos = closeIdx + closeTag.length;
    }
  }

  _xmltvBegin(xmlString, appendMode) {
    this._ensureRuntimeCaches();
    const now = Date.now();
    const horizonDays = (this._perfConfig && typeof this._perfConfig.horizonDays === 'number') ? this._perfConfig.horizonDays : 7;
    const pastDays = horizonDays === 7 ? (typeof this.MAX_PARSE_PAST_DAYS === 'number' ? this.MAX_PARSE_PAST_DAYS : 8) : horizonDays;
    const futureDays = typeof this.MAX_PARSE_FUTURE_DAYS === 'number' ? this.MAX_PARSE_FUTURE_DAYS : 4;
    const strictFilter = !this._perfConfig || this._perfConfig.strictChannelFilter !== false;
    return {
      xml: xmlString,
      xmlLen: xmlString.length,
      append: Boolean(appendMode),
      parseStartMs: now,
      minAllowedTime: now - (pastDays * this.DAY_MS),
      maxAllowedTime: now + (futureDays * this.DAY_MS),
      hasFilter: Boolean(strictFilter && this.targetChannelKeys && this.targetChannelKeys.size > 0),
      matchedChannelIds: new Set(),
      matchedChannelIdsLower: new Map(),
      progs: new Map(),
      aliasMap: new Map(),
      aliasCandidates: new Map(),
      phase: 'channels',
      chPos: xmlString.indexOf('<channel'),
      pPos: -1,
      channelBlocks: 0,
      programmeBlocks: 0,
      skippedProgrammes: 0,
      accepted: 0,
      zeroMatch: false,
      failed: false
    };
  }

  _xmltvStep(ctx, budget) {
    const xmlString = ctx.xml;
    const hasFilter = ctx.hasFilter;
    let remaining = budget;

    // 1. Scan <channel id="..."> blocks and their <display-name> tags
    if (ctx.phase === 'channels') {
      let chPos = ctx.chPos;
      while (chPos !== -1) {
        if (remaining <= 0) {
          ctx.chPos = chPos;
          return false;
        }
        const afterTag = xmlString.charCodeAt(chPos + 8);
        if (afterTag === 62 || afterTag <= 32) {
          remaining--;
          const openEnd = xmlString.indexOf('>', chPos + 8);
          if (openEnd === -1) break;
          const closeIdx = xmlString.indexOf('</channel>', openEnd + 1);
          if (closeIdx === -1) break;
          ctx.channelBlocks++;

          const chAttrs = xmlString.slice(chPos + 8, openEnd);
          const rawId = this.extractXmlAttr(chAttrs, 'id');
          if (rawId) {
            const chId = this.decodeXmlEntities(rawId);
            if (chId) {
              const lowerId = chId.toLowerCase();
              let isMatch = !hasFilter || this.targetChannelKeys.has(lowerId);
              if (!isMatch && hasFilter) {
                const normId = this.normalizeChannelKey(chId);
                if (normId && this.targetChannelKeys.has(normId)) {
                  isMatch = true;
                }
              }

              const chBody = xmlString.slice(openEnd + 1, closeIdx);
              const displayNames = [];
              let dnPos = chBody.indexOf('<display-name');
              while (dnPos !== -1) {
                const dnNext = chBody.charCodeAt(dnPos + 13);
                if (dnNext === 62 || dnNext <= 32) {
                  const dnGt = chBody.indexOf('>', dnPos + 13);
                  if (dnGt === -1) break;
                  const dnClose = chBody.indexOf('</display-name>', dnGt + 1);
                  if (dnClose === -1) break;
                  const dispName = this.decodeXmlEntities(chBody.slice(dnGt + 1, dnClose));
                  if (dispName) {
                    displayNames.push(dispName);
                    if (!isMatch && hasFilter) {
                      const lowerDisp = dispName.toLowerCase();
                      if (this.targetChannelKeys.has(lowerDisp)) {
                        isMatch = true;
                      } else {
                        const normDisp = this.normalizeChannelKey(dispName);
                        if (normDisp && this.targetChannelKeys.has(normDisp)) {
                          isMatch = true;
                        }
                      }
                    }
                  }
                  dnPos = chBody.indexOf('<display-name', dnClose + 15);
                } else {
                  dnPos = chBody.indexOf('<display-name', dnPos + 13);
                }
              }

              if (isMatch) {
                ctx.matchedChannelIds.add(chId);
                if (ctx.matchedChannelIdsLower) ctx.matchedChannelIdsLower.set(lowerId, chId);
                this.registerChannelAlias(chId, chId, ctx.aliasMap, ctx.aliasCandidates);
                for (let d = 0; d < displayNames.length; d++) {
                  this.registerChannelAlias(displayNames[d], chId, ctx.aliasMap, ctx.aliasCandidates);
                }
              }
            }
          }
          chPos = xmlString.indexOf('<channel', closeIdx + 10);
        } else {
          chPos = xmlString.indexOf('<channel', chPos + 8);
        }
      }

      // Filter guard: when active channels filter is enabled and 0 <channel> tags matched,
      // return early instead of parsing all 30,816 programmes from all 263 channels into RAM!
      if (hasFilter && ctx.matchedChannelIds.size === 0 && ctx.channelBlocks > 0) {
        ctx.zeroMatch = true;
        ctx.phase = 'done';
        return true;
      }
      ctx.phase = 'programmes';
      ctx.pPos = xmlString.indexOf('<programme');
    }

    // 2. Scan <programme ...> blocks
    if (ctx.phase === 'programmes') {
      const matchedChannelIds = ctx.matchedChannelIds;
      const xmlLen = ctx.xmlLen;
      let pPos = ctx.pPos;
      while (pPos !== -1 && pPos < xmlLen) {
        if (remaining <= 0) {
          ctx.pPos = pPos;
          return false;
        }
        const afterTag = xmlString.charCodeAt(pPos + 10);
        if (afterTag === 62 || afterTag <= 32) {
          remaining--;
          ctx.programmeBlocks++;
          const openEnd = xmlString.indexOf('>', pPos + 10);
          if (openEnd === -1) break;
          const closeIdx = xmlString.indexOf('</programme>', openEnd + 1);
          if (closeIdx === -1) break;

          const attrs = xmlString.slice(pPos + 10, openEnd);
          const rawChannel = this.extractXmlAttr(attrs, 'channel');
          const channelId = rawChannel ? this._isTargetChannelMatch(ctx, rawChannel) : '';

          if (!channelId) {
            ctx.skippedProgrammes++;
          } else {
            const startStr = this.extractXmlAttr(attrs, 'start');
            const startMs = startStr ? this.parseDateMs(startStr) : NaN;
            if (isNaN(startMs) || startMs < ctx.minAllowedTime || startMs > ctx.maxAllowedTime) {
              ctx.skippedProgrammes++;
            } else {
              const stopStr = this.extractXmlAttr(attrs, 'stop');
              const rawStopMs = stopStr ? this.parseDateMs(stopStr) : NaN;
              const stopMs = (!isNaN(rawStopMs) && rawStopMs > startMs) ? rawStopMs : startMs + 3600000;

              const body = xmlString.slice(openEnd + 1, closeIdx);
              const rawTitle = this.extractXmlTagText(body, 'title');
              const title = this._internTitle(rawTitle ? this.decodeXmlEntities(rawTitle) : 'שידור חי');
              const rawDesc = this.extractXmlTagText(body, 'desc');
              let desc = rawDesc ? this.decodeXmlEntities(rawDesc) : '';
              if (!desc) {
                const rawSub = this.extractXmlTagText(body, 'sub-title');
                if (rawSub) desc = this.decodeXmlEntities(rawSub);
              }

              let list = ctx.progs.get(channelId);
              if (!list) {
                list = [];
                ctx.progs.set(channelId, list);
                this.registerChannelAlias(channelId, channelId, ctx.aliasMap, ctx.aliasCandidates);
              }

              const rec = {
                id: channelId + '_' + startMs,
                title: title,
                startMs: startMs,
                stopMs: stopMs,
                startStr: this.formatTimeCached(startMs),
                stopStr: this.formatTimeCached(stopMs)
              };
              if (desc) {
                rec.desc = desc;
              }
              list.push(rec);
              ctx.accepted++;
            }
          }
          pPos = xmlString.indexOf('<programme', closeIdx + 12);
        } else {
          pPos = xmlString.indexOf('<programme', pPos + 10);
        }
      }
      ctx.phase = 'done';
    }

    return true;
  }

  _sortDedupeProgrammes(list) {
    if (!list || list.length <= 1) return list;
    let isSorted = true;
    let hasDupes = false;
    let prevStart = list[0].startMs;
    for (let i = 1; i < list.length; i++) {
      const curStart = list[i].startMs;
      if (curStart < prevStart) {
        isSorted = false;
        break;
      }
      if (curStart === prevStart) {
        hasDupes = true;
      }
      prevStart = curStart;
    }
    if (isSorted && !hasDupes) {
      return list;
    }
    if (!isSorted) {
      list.sort((a, b) => a.startMs - b.startMs);
    }
    const deduped = [list[0]];
    for (let i = 1; i < list.length; i++) {
      if (list[i].startMs !== list[i - 1].startMs) {
        deduped.push(list[i]);
      } else {
        const prev = deduped[deduped.length - 1];
        if ((list[i].desc || '').length > (prev.desc || '').length) {
          deduped[deduped.length - 1] = list[i];
        }
      }
    }
    return deduped;
  }

  _xmltvFinish(ctx) {
    ctx.xml = null; // Promptly release large temporary XML string reference
    try {
      this._ensureRuntimeCaches();
      this._lastParseHasLiveCoverage = false;
      if (ctx.accepted === 0 || ctx.progs.size === 0) {
        return false;
      }

      if (!this.channelAliasCandidates) this.channelAliasCandidates = new Map();

      if (!ctx.append) {
        this.programmesByChannel.clear();
        this.programmes = this.programmesByChannel;
        this.channelAliasMap.clear();
        this.channelAliasCandidates.clear();
      } else {
        this._purgeSyntheticChannels();
      }

      const nowMs = Date.now();
      const minStopMs = nowMs - 3600000;
      const maxStartMs = nowMs + 6 * 3600000;
      const pastDays = typeof this.MAX_PARSE_PAST_DAYS === 'number' ? this.MAX_PARSE_PAST_DAYS : 8;
      const futureDays = typeof this.MAX_PARSE_FUTURE_DAYS === 'number' ? this.MAX_PARSE_FUTURE_DAYS : 4;
      const pruneMinMs = nowMs - (pastDays * this.DAY_MS);
      const pruneMaxMs = nowMs + (futureDays * this.DAY_MS);
      let parsedHasLive = false;

      ctx.progs.forEach((list, chKey) => {
        const existing = ctx.append ? this.programmesByChannel.get(chKey) : null;
        let merged = existing && existing.length > 0 ? existing.concat(list) : list;
        if (ctx.append && merged.length > 0) {
          const pruned = [];
          for (let i = 0; i < merged.length; i++) {
            const p = merged[i];
            if (p && p.startMs >= pruneMinMs && p.startMs <= pruneMaxMs) {
              pruned.push(p);
            }
          }
          merged = pruned;
        }
        if (merged.length > 0) {
          this.programmesByChannel.set(chKey, this._sortDedupeProgrammes(merged));
        }
        if (!parsedHasLive) {
          for (let i = 0; i < list.length; i++) {
            const p = list[i];
            if (p && p.startMs <= maxStartMs && p.stopMs > minStopMs) {
              parsedHasLive = true;
              break;
            }
          }
        }
      });
      this._lastParseHasLiveCoverage = parsedHasLive;

      ctx.aliasMap.forEach((target, alias) => {
        this.channelAliasMap.set(alias, target);
      });
      if (ctx.aliasCandidates) {
        ctx.aliasCandidates.forEach((candList, alias) => {
          if (!Array.isArray(candList)) return;
          for (let i = 0; i < candList.length; i++) {
            this._addAliasCandidate(this.channelAliasCandidates, alias, candList[i]);
          }
        });
      }

      this._invalidateQueryCaches();
      this._purgeSyntheticChannels();
      this._skippedProgrammes = ctx.skippedProgrammes || 0;
      this._lastParseMs = Math.max(0, Date.now() - (ctx.parseStartMs || Date.now()));
      return ctx.accepted > 0;
    } catch (e) {
      console.warn('XMLTV parse error:', e);
      return false;
    } finally {
      ctx.progs = null;
      ctx.aliasMap = null;
      ctx.aliasCandidates = null;
      ctx.matchedChannelIds = null;
      ctx.matchedChannelIdsLower = null;
    }
  }

  /**
   * Fast zero-regex XMLTV & ISO-8601 date parser returning epoch milliseconds.
   * Supports "YYYYMMDDHHMMSS +HHMM", "YYYYMMDDHHMM +HH:MM", "YYYYMMDDHHMMSSZ",
   * "YYYY-MM-DDTHH:MM:SS+02:00", or without timezone (local time).
   */
  parseDateMs(str) {
    if (!str || typeof str !== 'string') return NaN;
    let sIdx = 0;
    let eIdx = str.length;
    while (sIdx < eIdx && str.charCodeAt(sIdx) <= 32) sIdx++;
    while (eIdx > sIdx && str.charCodeAt(eIdx - 1) <= 32) eIdx--;
    const len = eIdx - sIdx;
    if (len < 12) return NaN;

    const d2 = (pos) => {
      if (pos + 1 >= eIdx) return NaN;
      const a = str.charCodeAt(pos) - 48;
      const b = str.charCodeAt(pos + 1) - 48;
      return (a >= 0 && a <= 9 && b >= 0 && b <= 9) ? (a * 10 + b) : NaN;
    };

    const isIso = len >= 16 && str.charCodeAt(sIdx + 4) === 45 && str.charCodeAt(sIdx + 7) === 45;
    let y, mo, d, h, min, sec = 0, idx;
    if (isIso) {
      const yHi = d2(sIdx);
      const yLo = d2(sIdx + 2);
      y = yHi * 100 + yLo;
      mo = d2(sIdx + 5) - 1;
      d = d2(sIdx + 8);
      const sep = str.charCodeAt(sIdx + 10);
      if (sep !== 84 && sep !== 116 && sep !== 32) return NaN; // 'T', 't', ' '
      h = d2(sIdx + 11);
      if (str.charCodeAt(sIdx + 13) !== 58) return NaN; // ':'
      min = d2(sIdx + 14);
      idx = sIdx + 16;
      if (idx + 2 < eIdx && str.charCodeAt(idx) === 58) {
        const sVal = d2(idx + 1);
        if (isNaN(sVal)) return NaN;
        sec = sVal;
        idx += 3;
      }
    } else {
      const yHi = d2(sIdx);
      const yLo = d2(sIdx + 2);
      y = yHi * 100 + yLo;
      mo = d2(sIdx + 4) - 1;
      d = d2(sIdx + 6);
      h = d2(sIdx + 8);
      min = d2(sIdx + 10);
      idx = sIdx + 12;
      if (idx + 1 < eIdx) {
        const c0 = str.charCodeAt(idx);
        const c1 = str.charCodeAt(idx + 1);
        if (c0 >= 48 && c0 <= 57 && c1 >= 48 && c1 <= 57) {
          sec = (c0 - 48) * 10 + (c1 - 48);
          idx += 2;
        }
      }
    }

    if (isNaN(y) || isNaN(mo) || isNaN(d) || isNaN(h) || isNaN(min) ||
        mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || min > 59 || sec > 59) {
      return NaN;
    }

    while (idx < eIdx && str.charCodeAt(idx) <= 32) idx++;
    if (idx < eIdx) {
      const tzChar = str.charCodeAt(idx);
      if (tzChar === 90 || tzChar === 122) { // 'Z' or 'z'
        return Date.UTC(y, mo, d, h, min, sec);
      }
      if (idx + 2 < eIdx) {
        const upper3 = str.slice(idx, idx + 3).toUpperCase();
        if (upper3 === 'UTC' || upper3 === 'GMT') {
          return Date.UTC(y, mo, d, h, min, sec);
        }
      }
      if (tzChar === 43 || tzChar === 45) { // '+' or '-'
        const sign = tzChar === 45 ? -1 : 1;
        const tzH = d2(idx + 1);
        if (!isNaN(tzH) && tzH <= 23) {
          let tzM = 0;
          let mIdx = idx + 3;
          if (mIdx < eIdx && str.charCodeAt(mIdx) === 58) mIdx++; // optional ':'
          if (mIdx + 1 < eIdx) {
            const parsedM = d2(mIdx);
            if (!isNaN(parsedM) && parsedM <= 59) tzM = parsedM;
          }
          const offsetMs = sign * ((tzH * 60) + tzM) * 60000;
          return Date.UTC(y, mo, d, h, min, sec) - offsetMs;
        }
      }
    }

    return new Date(y, mo, d, h, min, sec).getTime();
  }

  /**
   * Parses XMLTV date string: "20261109143000 +0200" or "20261109123000 +0000" or "20261109143000"
   * Respects timezone offset when provided so programmes align with the TV's local clock!
   */
  parseDate(str) {
    const ms = this.parseDateMs(str);
    return isNaN(ms) ? new Date() : new Date(ms);
  }

  _getChannelMatchLru(cacheKey) {
    if (!cacheKey || !this._channelMatchCache || !this._channelMatchCache.has(cacheKey)) {
      return undefined;
    }
    const val = this._channelMatchCache.get(cacheKey);
    // Refresh MRU order
    this._channelMatchCache.delete(cacheKey);
    this._channelMatchCache.set(cacheKey, val);
    return val;
  }

  _setChannelMatchLru(cacheKey, targetId) {
    if (!cacheKey) return;
    this._ensureRuntimeCaches();
    const maxEntries = typeof this.MAX_ALIAS_CACHE_SIZE === 'number' ? this.MAX_ALIAS_CACHE_SIZE : 512;
    if (this._channelMatchCache.has(cacheKey)) {
      this._channelMatchCache.delete(cacheKey);
    } else if (this._channelMatchCache.size >= maxEntries) {
      const oldestKey = this._channelMatchCache.keys().next().value;
      if (oldestKey !== undefined) {
        this._channelMatchCache.delete(oldestKey);
      }
    }
    this._channelMatchCache.set(cacheKey, targetId);
  }

  /**
   * Resolves a channel object to its XMLTV programme list by inspecting all candidate XMLTV IDs
   * across exact IDs, display-names, and normalized/synonym keys, preferring live coverage.
   */
  findXmlProgrammesForChannel(channel) {
    if (!channel || this.programmesByChannel.size === 0) return null;
    this._ensureRuntimeCaches();

    const nowMs = Date.now();
    const baseKey = channel.id || channel.uid || '';
    const cacheKey = baseKey ? baseKey + '|' + (channel.epgId || channel.tvgId || '') : '';
    const cachedTarget = cacheKey ? this._getChannelMatchLru(cacheKey) : undefined;
    if (cachedTarget !== undefined) {
      if (!cachedTarget) return null;
      const cachedList = this.programmesByChannel.get(cachedTarget) || null;
      if (cachedList && cachedList.length > 0) {
        const lastP = cachedList[cachedList.length - 1];
        if (lastP && lastP.stopMs > nowMs) {
          return cachedList;
        }
      }
    }

    const candidates = [
      channel.epgId,
      channel.tvgId,
      channel.tvgName,
      channel.rawName,
      channel.name,
      channel.id
    ];

    const seenIds = new Set();
    let bestId = '';
    let bestList = null;
    let bestHasLive = false;
    let bestExactTier = 999;
    let bestLastStop = -1;
    let bestLen = -1;

    const considerCandidate = (xmlId, exactTier) => {
      if (!xmlId || seenIds.has(xmlId)) return;
      seenIds.add(xmlId);
      const list = this.programmesByChannel.get(xmlId);
      if (!list || list.length === 0) return;

      const hasLive = this.findCurrentProgrammeIndex(list, nowMs) !== -1;
      const lastP = list[list.length - 1];
      const lastStop = lastP && typeof lastP.stopMs === 'number' ? lastP.stopMs : 0;
      const len = list.length;

      if (!bestList) {
        bestId = xmlId;
        bestList = list;
        bestHasLive = hasLive;
        bestExactTier = exactTier;
        bestLastStop = lastStop;
        bestLen = len;
        return;
      }

      if (hasLive !== bestHasLive) {
        if (hasLive) {
          bestId = xmlId;
          bestList = list;
          bestHasLive = hasLive;
          bestExactTier = exactTier;
          bestLastStop = lastStop;
          bestLen = len;
        }
        return;
      }

      if (exactTier !== bestExactTier) {
        if (exactTier < bestExactTier) {
          bestId = xmlId;
          bestList = list;
          bestHasLive = hasLive;
          bestExactTier = exactTier;
          bestLastStop = lastStop;
          bestLen = len;
        }
        return;
      }

      if (lastStop > bestLastStop || (lastStop === bestLastStop && len > bestLen)) {
        bestId = xmlId;
        bestList = list;
        bestHasLive = hasLive;
        bestExactTier = exactTier;
        bestLastStop = lastStop;
        bestLen = len;
      }
    };

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c || typeof c !== 'string') continue;
      const trimmed = c.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();

      // 1. Direct match
      if (this.programmesByChannel.has(trimmed)) {
        considerCandidate(trimmed, i);
      }

      // 2. Alias candidates (exact or lowercase)
      const exactCands = this.channelAliasCandidates.get(trimmed);
      if (exactCands) {
        for (let k = 0; k < exactCands.length; k++) {
          considerCandidate(exactCands[k], exactCands[k] === trimmed ? i : 50 + i);
        }
      }
      const lowerCands = this.channelAliasCandidates.get(lower);
      if (lowerCands) {
        for (let k = 0; k < lowerCands.length; k++) {
          considerCandidate(lowerCands[k], lowerCands[k].toLowerCase() === lower ? i : 50 + i);
        }
      }
      const aliasTarget = this.channelAliasMap.get(trimmed) || this.channelAliasMap.get(lower);
      if (aliasTarget) {
        considerCandidate(aliasTarget, 50 + i);
      }

      // 3. Normalized fuzzy / synonym alias candidates
      const norm = this.normalizeChannelKey(trimmed);
      if (norm) {
        if (this.programmesByChannel.has(norm)) {
          considerCandidate(norm, 100 + i);
        }
        const normCands = this.channelAliasCandidates.get(norm);
        if (normCands) {
          for (let k = 0; k < normCands.length; k++) {
            considerCandidate(normCands[k], 100 + i);
          }
        }
        const normTarget = this.channelAliasMap.get(norm);
        if (normTarget) {
          considerCandidate(normTarget, 100 + i);
        }
      }
    }

    if (cacheKey) this._setChannelMatchLru(cacheKey, bestId);
    return bestList;
  }

  _getCachedSyntheticSevenDaySchedule(channel) {
    if (!channel) return [];
    const cacheKey = 'gen_' + (channel.id || channel.name || 'tv');
    if (!this._syntheticScheduleCache) this._syntheticScheduleCache = new Map();
    if (this._syntheticScheduleCache.has(cacheKey)) {
      return this._syntheticScheduleCache.get(cacheKey);
    }
    const generated = this.generateSevenDaySchedule(channel);
    // Strict LRU/FIFO bound (max 5 channels) so 7-day synthetic schedules never grow unbounded in RAM
    if (this._syntheticScheduleCache.size >= 5) {
      const oldestKey = this._syntheticScheduleCache.keys().next().value;
      if (oldestKey !== undefined) {
        this._syntheticScheduleCache.delete(oldestKey);
      }
    }
    this._syntheticScheduleCache.set(cacheKey, generated);
    return generated;
  }

  /**
   * Returns complete 7-day + today schedule for a channel (lazily generated for 7-day guide modal / catch-up).
   */
  getChannelProgrammes(channel) {
    if (!channel) return [];
    const xmlList = this.findXmlProgrammesForChannel(channel);
    const nowMs = Date.now();
    if (xmlList && xmlList.length > 0) {
      const lastProg = xmlList[xmlList.length - 1];
      if (lastProg && lastProg.stopMs && lastProg.stopMs >= nowMs) {
        return xmlList;
      }
      // If XML feed has expired past programmes, keep the past history for Start-Over / Catch-up
      // and seamlessly append generated future programmes so current & next are always populated,
      // while triggering background self-healing refresh.
      this._triggerAutoHeal('expired-channel-schedule');
      const generated = this._getCachedSyntheticSevenDaySchedule(channel);
      const futureGen = generated.filter((p) => p.startMs >= (lastProg ? lastProg.stopMs : nowMs));
      return xmlList.concat(futureGen);
    }

    return this._getCachedSyntheticSevenDaySchedule(channel);
  }

  /**
   * O(log P) binary search over sorted programme arrays for the programme covering targetMs.
   */
  findProgrammeIndexAt(list, targetMs) {
    if (!list || list.length === 0 || typeof targetMs !== 'number' || !isFinite(targetMs)) return -1;
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const p = list[mid];
      const pStart = typeof p.startMs === 'number' ? p.startMs : p.start;
      const pStop = typeof p.stopMs === 'number' ? p.stopMs : p.stop;
      if (targetMs < pStart) {
        hi = mid - 1;
      } else if (targetMs >= pStop) {
        lo = mid + 1;
      } else {
        return mid;
      }
    }
    return -1;
  }

  _findLowerBoundStartMs(list, targetStartMs) {
    if (!list || list.length === 0) return 0;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const p = list[mid];
      const pStart = typeof p.startMs === 'number' ? p.startMs : p.start;
      if (pStart < targetStartMs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  findCurrentProgrammeIndex(list, nowMs) {
    return this.findProgrammeIndexAt(list, nowMs);
  }

  /**
   * O(log P) lookup for the current live programme of a channel.
   */
  getCurrentProgramme(channel, nowMs) {
    if (!channel) return null;
    const refMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
    const xmlList = this.findXmlProgrammesForChannel(channel);
    if (xmlList && xmlList.length > 0) {
      const idx = this.findProgrammeIndexAt(xmlList, refMs);
      if (idx !== -1) {
        const cur = xmlList[idx];
        return {
          id: cur.id,
          title: cur.title,
          desc: cur.desc || 'שידור ישיר בערוץ.',
          startMs: cur.startMs,
          stopMs: cur.stopMs,
          startStr: this.formatTimeCached(cur.startMs),
          stopStr: this.formatTimeCached(cur.stopMs),
          status: 'live'
        };
      }
    }
    const nn = this.computeSyntheticNowNext(channel, refMs);
    return nn ? nn.current : null;
  }

  _getSyntheticScheduleParams(channel) {
    const seed = this.channelSeed(channel);
    const offsetsMin = [0, 0, 15, 30, 10, 20, 45];
    const durationMinOptions = [60, 45, 60, 90, 60];
    return {
      seed: seed,
      lineup: this.getChannelLineupPool(channel),
      startOffsetMs: offsetsMin[seed % offsetsMin.length] * 60000,
      slotDurationMs: durationMinOptions[seed % durationMinOptions.length] * 60000
    };
  }

  _buildSyntheticSlot(channel, params, dayStartMs, slotIdx) {
    const startMs = dayStartMs + (slotIdx * params.slotDurationMs);
    const stopMs = startMs + params.slotDurationMs;
    const startHour = new Date(startMs).getHours();
    const progInfo = this.pickProgrammeFromPool(params.lineup, startHour, slotIdx + params.seed);
    return {
      id: (channel.id || 'ch') + '_' + startMs,
      title: progInfo.title,
      desc: progInfo.desc,
      startMs: startMs,
      stopMs: stopMs
    };
  }

  /**
   * Computes ONLY Previous + Current + Next synthetic slots on-the-fly with ZERO caching in programmesByChannel.
   */
  computeSyntheticNowNext(channel, nowMs) {
    if (!channel) return null;
    const refMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
    const now = new Date(refMs);
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    const params = this._getSyntheticScheduleParams(channel);
    const dayStartMs = todayMidnight + params.startOffsetMs;
    const slotIdx = Math.floor((refMs - dayStartMs) / params.slotDurationMs);

    const prev = this._buildSyntheticSlot(channel, params, dayStartMs, slotIdx - 1);
    const cur = this._buildSyntheticSlot(channel, params, dayStartMs, slotIdx);
    const next = this._buildSyntheticSlot(channel, params, dayStartMs, slotIdx + 1);

    const totalDuration = Math.max(1, cur.stopMs - cur.startMs);
    const elapsed = Math.max(0, refMs - cur.startMs);
    const progress = Math.min(100, Math.round((elapsed / totalDuration) * 100));
    const remainingMin = Math.max(1, Math.ceil((cur.stopMs - refMs) / 60000));

    return {
      previous: {
        id: prev.id,
        title: prev.title,
        desc: prev.desc,
        startStr: this.formatTimeCached(prev.startMs),
        stopStr: this.formatTimeCached(prev.stopMs),
        startMs: prev.startMs,
        stopMs: prev.stopMs
      },
      current: {
        id: cur.id,
        title: cur.title,
        desc: cur.desc || 'שידור ישיר בערוץ.',
        start: new Date(cur.startMs),
        stop: new Date(cur.stopMs),
        startMs: cur.startMs,
        stopMs: cur.stopMs,
        startStr: this.formatTimeCached(cur.startMs),
        stopStr: this.formatTimeCached(cur.stopMs),
        progressPercent: progress,
        remainingMin: remainingMin,
        status: 'live'
      },
      next: {
        id: next.id,
        title: next.title,
        desc: next.desc,
        startStr: this.formatTimeCached(next.startMs),
        stopStr: this.formatTimeCached(next.stopMs),
        startMs: next.startMs,
        stopMs: next.stopMs
      }
    };
  }

  /**
   * Computes ONLY the 5-slot Mini Timeline (2 prev + live + 2 next) on-the-fly with ZERO 7-day allocation.
   */
  computeSyntheticMiniTimeline(channel, nowMs) {
    if (!channel) return [];
    const refMs = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
    const now = new Date(refMs);
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    const params = this._getSyntheticScheduleParams(channel);
    const dayStartMs = todayMidnight + params.startOffsetMs;
    const slotIdx = Math.floor((refMs - dayStartMs) / params.slotDurationMs);

    const slice = [];
    for (let offset = -2; offset <= 2; offset++) {
      const p = this._buildSyntheticSlot(channel, params, dayStartMs, slotIdx + offset);
      const status = offset < 0 ? 'past' : offset === 0 ? 'live' : 'upcoming';
      slice.push({
        id: p.id,
        title: p.title,
        desc: p.desc,
        start: new Date(p.startMs),
        stop: new Date(p.stopMs),
        startMs: p.startMs,
        stopMs: p.stopMs,
        startStr: this.formatTimeCached(p.startMs),
        stopStr: this.formatTimeCached(p.stopMs),
        status: status,
        canStartOver: status === 'past' || status === 'live'
      });
    }
    return slice;
  }

  /**
   * Returns Previous, Current & Next programme using O(log P) binary search + 15-second memoization cache
   * keyed by channel + 15s bucket (automatically invalidated on EPG reload).
   */
  getNowNext(channel, nowMsOpt) {
    if (!channel) return null;
    this._ensureRuntimeCaches();
    const nowMs = typeof nowMsOpt === 'number' && isFinite(nowMsOpt) ? nowMsOpt : Date.now();
    const chKey = (channel.id || channel.uid || '') + '|' + (channel.epgId || '') + '|' + (channel.name || '');
    const bucket15s = Math.floor(nowMs / 15000);
    const memoKey = chKey + '|' + bucket15s + '|' + this._epgCacheEpoch;

    const cached = this._nowNextCache.get(memoKey);
    if (cached && cached.current && nowMs >= cached.current.startMs && nowMs < cached.current.stopMs) {
      return cached;
    }

    let result = null;
    const xmlList = this.findXmlProgrammesForChannel(channel);
    if (xmlList && xmlList.length > 0) {
      const currentIdx = this.findProgrammeIndexAt(xmlList, nowMs);

      if (currentIdx !== -1) {
        const prev = currentIdx > 0 ? xmlList[currentIdx - 1] : null;
        const current = xmlList[currentIdx];
        const next = xmlList[currentIdx + 1] || null;
        const totalDuration = Math.max(1, current.stopMs - current.startMs);
        const elapsed = Math.max(0, nowMs - current.startMs);
        const progress = Math.min(100, Math.round((elapsed / totalDuration) * 100));
        const remainingMin = Math.max(1, Math.ceil((current.stopMs - nowMs) / 60000));

        result = {
          previous: prev
            ? {
                id: prev.id,
                title: prev.title,
                desc: prev.desc || '',
                startStr: this.formatTimeCached(prev.startMs),
                stopStr: this.formatTimeCached(prev.stopMs),
                startMs: prev.startMs,
                stopMs: prev.stopMs
              }
            : null,
          current: {
            id: current.id,
            title: current.title,
            desc: current.desc || 'שידור ישיר בערוץ.',
            start: current.start || new Date(current.startMs),
            stop: current.stop || new Date(current.stopMs),
            startMs: current.startMs,
            stopMs: current.stopMs,
            startStr: this.formatTimeCached(current.startMs),
            stopStr: this.formatTimeCached(current.stopMs),
            progressPercent: progress,
            remainingMin: remainingMin,
            status: 'live'
          },
          next: next
            ? {
                id: next.id,
                title: next.title,
                desc: next.desc || '',
                startStr: this.formatTimeCached(next.startMs),
                stopStr: this.formatTimeCached(next.stopMs),
                startMs: next.startMs,
                stopMs: next.stopMs
              }
            : null
        };
      } else {
        const lastP = xmlList[xmlList.length - 1];
        if (lastP && lastP.stopMs <= nowMs) {
          this._triggerAutoHeal('stale-channel-nownext');
        }
      }
    }

    if (!result) {
      result = this.computeSyntheticNowNext(channel, nowMs);
    }

    if (this._nowNextCache.size >= 512) {
      this._nowNextCache.clear();
    }
    this._nowNextCache.set(memoKey, result);
    return result;
  }

  _formatAdjacentItem(p) {
    if (!p) return null;
    const startMs = typeof p.startMs === 'number' ? p.startMs : (p.start ? new Date(p.start).getTime() : NaN);
    const stopMs = typeof p.stopMs === 'number' ? p.stopMs : (p.stop ? new Date(p.stop).getTime() : NaN);
    const title = typeof p.title === 'string' ? p.title.trim() : '';
    const desc = typeof p.desc === 'string' ? p.desc.trim() : '';
    return {
      id: p.id || (isFinite(startMs) ? 'prog_' + startMs : ''),
      title: title || 'שידור חי',
      desc: desc,
      startMs: startMs,
      stopMs: stopMs,
      startStr: p.startStr || (isFinite(startMs) ? this.formatTimeCached(startMs) : ''),
      stopStr: p.stopStr || (isFinite(stopMs) ? this.formatTimeCached(stopMs) : '')
    };
  }

  /**
   * Returns the next programme for a channel covering (afterMs + 1000) or starting >= (afterMs - 5000).
   */
  getNextProgrammeForChannel(channel, afterMs) {
    if (!channel) return null;
    const list = this.getChannelProgrammes(channel);
    if (!list || list.length === 0) return null;

    const refMs = typeof afterMs === 'number' && isFinite(afterMs) ? afterMs : Date.now();
    let target = null;
    const idx = this.findProgrammeIndexAt(list, refMs + 1000);
    if (idx !== -1) {
      target = list[idx];
    } else {
      const startScan = this._findLowerBoundStartMs(list, refMs - 5000);
      for (let i = startScan; i < list.length; i++) {
        if (list[i].startMs >= refMs - 5000 && (!list[i].stopMs || list[i].stopMs > refMs)) {
          target = list[i];
          break;
        }
      }
    }

    if (!target) return null;

    return {
      id: target.id,
      title: target.title,
      desc: target.desc || 'שידור ישיר בערוץ.',
      start: target.start || new Date(target.startMs),
      stop: target.stop || new Date(target.stopMs),
      startMs: target.startMs,
      stopMs: target.stopMs,
      startStr: this.formatTimeCached(target.startMs),
      stopStr: this.formatTimeCached(target.stopMs),
      status: target.stopMs <= Date.now() ? 'past' : 'live'
    };
  }

  /**
   * Returns Previous and Next programmes relative to a specific Start-Over target programme.
   */
  getAdjacentProgrammesForProgramme(channel, targetProg) {
    if (!channel || !targetProg) return null;
    const list = this.getChannelProgrammes(channel);
    if (!list || list.length === 0) return null;

    const targetStartMs =
      typeof targetProg.startMs === 'number'
        ? targetProg.startMs
        : targetProg.start
        ? new Date(targetProg.start).getTime()
        : NaN;

    let idx = -1;
    if (!isNaN(targetStartMs)) {
      const candIdx = this.findProgrammeIndexAt(list, targetStartMs + 1000);
      if (candIdx !== -1) {
        const cand = list[candIdx];
        if ((targetProg.id && cand.id === targetProg.id) || cand.startMs === targetStartMs) {
          idx = candIdx;
        }
      }
    }

    if (idx === -1) {
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if ((targetProg.id && p.id === targetProg.id) || (!isNaN(targetStartMs) && p.startMs === targetStartMs)) {
          idx = i;
          break;
        }
      }
    }

    if (idx === -1 && !isNaN(targetStartMs)) {
      idx = this.findProgrammeIndexAt(list, targetStartMs + 1000);
    }

    if (idx === -1) return null;

    return {
      previous: idx > 0 ? this._formatAdjacentItem(list[idx - 1]) : null,
      current: this._formatAdjacentItem(list[idx] || targetProg),
      next: idx + 1 < list.length ? this._formatAdjacentItem(list[idx + 1]) : null
    };
  }

  /**
   * Returns a compact Mini Timeline around Now:
   * 2 Previous programmes (for instant Start-Over) + 1 Current Live + 2 Upcoming programmes
   */
  getMiniTimeline(channel) {
    if (!channel) return [];
    const nowMs = Date.now();
    const xmlList = this.findXmlProgrammesForChannel(channel);
    const currentIdx = xmlList && xmlList.length > 0 ? this.findProgrammeIndexAt(xmlList, nowMs) : -1;

    if (currentIdx === -1) {
      return this.computeSyntheticMiniTimeline(channel, nowMs);
    }

    const startIdx = Math.max(0, currentIdx - 2);
    const endIdx = Math.min(xmlList.length - 1, currentIdx + 2);
    const slice = [];

    for (let i = startIdx; i <= endIdx; i++) {
      const p = xmlList[i];
      let status = 'upcoming';
      if (i < currentIdx) status = 'past';
      else if (i === currentIdx) status = 'live';

      slice.push({
        id: p.id,
        title: p.title,
        desc: p.desc || '',
        start: p.start || new Date(p.startMs),
        stop: p.stop || new Date(p.stopMs),
        startMs: p.startMs,
        stopMs: p.stopMs,
        startStr: this.formatTimeCached(p.startMs),
        stopStr: this.formatTimeCached(p.stopMs),
        status: status,
        canStartOver: status === 'past' || status === 'live'
      });
    }

    return slice;
  }

  /**
   * Returns an array of up to 8 Day Buckets (Today + 7 Days Back) for fast Day-by-Day Guide Zapping.
   */
  getChannelGuideByDays(channel) {
    if (!channel) return [];
    this._ensureRuntimeCaches();
    const now = new Date();
    const nowMs = now.getTime();
    const dayBucket = Math.floor(nowMs / 60000);
    const chKey = channel.id || channel.uid || channel.epgId || channel.name || '';
    const memoKey = chKey + '|' + this._epgCacheEpoch + '|' + dayBucket;
    const cachedDays = this._guideByDaysCache.get(memoKey);
    if (cachedDays) {
      return cachedDays;
    }

    const curYear = now.getFullYear();
    const curMonth = now.getMonth();
    const curDate = now.getDate();

    const list = this.getChannelProgrammes(channel);
    const dayNames = ['יום א׳', 'יום ב׳', 'יום ג׳', 'יום ד׳', 'יום ה׳', 'יום ו׳', 'שבת'];
    const days = [];

    for (let offset = 0; offset <= this.MAX_PAST_DAYS; offset++) {
      const dateObj = new Date(curYear, curMonth, curDate - offset, 0, 0, 0, 0);
      const dayStartMs = dateObj.getTime();
      const dayEndMs = new Date(curYear, curMonth, curDate - offset + 1, 0, 0, 0, 0).getTime();

      const dd = ('0' + dateObj.getDate()).slice(-2);
      const mm = ('0' + (dateObj.getMonth() + 1)).slice(-2);
      const shortDate = dd + '/' + mm;

      let label = dayNames[dateObj.getDay()] + ' ' + shortDate;
      if (offset === 0) label = 'היום (' + shortDate + ')';
      else if (offset === 1) label = 'אתמול (' + shortDate + ')';

      const dayProgs = [];
      const startIdx = this._findLowerBoundStartMs(list, dayStartMs);
      for (let i = startIdx; i < list.length; i++) {
        const p = list[i];
        if (p.startMs >= dayEndMs) break;
        if (p.startMs >= dayStartMs) {
          let status = 'upcoming';
          if (p.stopMs <= nowMs) status = 'past';
          else if (p.startMs <= nowMs && p.stopMs > nowMs) status = 'live';

          dayProgs.push({
            id: p.id,
            title: p.title,
            desc: p.desc || '',
            start: p.start || new Date(p.startMs),
            stop: p.stop || new Date(p.stopMs),
            startMs: p.startMs,
            stopMs: p.stopMs,
            startStr: this.formatTimeCached(p.startMs),
            stopStr: this.formatTimeCached(p.stopMs),
            status: status,
            canStartOver: status === 'past' || status === 'live'
          });
        }
      }

      days.push({
        offset: offset,
        label: label,
        shortDate: shortDate,
        isToday: offset === 0,
        programmes: dayProgs
      });
    }

    if (this._guideByDaysCache.size >= 32) {
      this._guideByDaysCache.clear();
    }
    this._guideByDaysCache.set(memoKey, days);
    return days;
  }

  /**
   * Generates a realistic, varied 7-day + today schedule when an M3U channel has no external XMLTV match,
   * using channel-specific time offsets and programme lineups so channels have realistic titles and varied progress bars.
   */
  generateSevenDaySchedule(channel) {
    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    const lineup = this.getChannelLineupPool(channel);
    const result = [];

    // Deterministic per-channel minute offset (0, 10, 15, 20, 30, 45) so not all channels start/end at :00!
    const seed = this.channelSeed(channel);
    const offsetsMin = [0, 0, 15, 30, 10, 20, 45];
    const durationMinOptions = [60, 45, 60, 90, 60];
    const startOffsetMs = offsetsMin[seed % offsetsMin.length] * 60000;
    const slotDurationMs = durationMinOptions[seed % durationMinOptions.length] * 60000;

    const curYear = now.getFullYear();
    const curMonth = now.getMonth();
    const curDate = now.getDate();

    for (let dayOffset = this.MAX_PAST_DAYS; dayOffset >= -1; dayOffset--) {
      const dayStartMs = new Date(curYear, curMonth, curDate - dayOffset, 0, 0, 0, 0).getTime() + startOffsetMs;
      const stepMs = dayOffset <= 0 ? slotDurationMs : 7200000;
      const slotsPerDay = Math.floor(this.DAY_MS / stepMs);

      for (let s = 0; s < slotsPerDay; s++) {
        const startMs = dayStartMs + (s * stepMs);
        const stopMs = startMs + stepMs;
        const startHour = new Date(startMs).getHours();
        const progInfo = this.pickProgrammeFromPool(lineup, startHour, s + seed);

        result.push({
          id: channel.id + '_' + startMs,
          title: progInfo.title,
          desc: progInfo.desc,
          startMs: startMs,
          stopMs: stopMs,
          startStr: this.formatTimeCached(startMs),
          stopStr: this.formatTimeCached(stopMs)
        });
      }
    }

    return result;
  }

  channelSeed(channel) {
    const str = (channel && (channel.name || channel.id)) || 'tv';
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = (h * 31 + str.charCodeAt(i)) & 0x7fffffff;
    }
    return h;
  }

  getChannelLineupPool(channel) {
    const chName = (channel && channel.name) || 'הערוץ';
    const lowerName = chName.toLowerCase();
    const chGroup = ((channel && channel.group) || '').toLowerCase();

    if (
      chGroup.indexOf('ספורט') !== -1 ||
      chGroup.indexOf('sport') !== -1 ||
      lowerName.indexOf('sport') !== -1 ||
      lowerName.indexOf('5stars') !== -1 ||
      lowerName.indexOf('5plus') !== -1 ||
      lowerName.indexOf('5live') !== -1 ||
      lowerName.indexOf('ספורט') !== -1 ||
      lowerName.indexOf('one') !== -1
    ) {
      return [
        { title: 'בוקר ספורט - מהדורה מוקדמת', desc: 'פתיחת יום עם תקצירי משחקי הלילה, כותרות הספורט מהארץ ומהעולם וראיונות.' },
        { title: 'מגזין ספורט עולמי', desc: 'סיקור נרחב של אירועי הספורט הגדולים, תקצירים מליגות בכירות וכתבות צבע מיוחדות.' },
        { title: 'אולפן ליגת האלופות והכדורגל האירופי', desc: 'מיטב השערים, הניתוחים הטקטיים וההכנות למשחקי השבוע באירופה.' },
        { title: 'משחק מרכזי ישיר: שידור חי', desc: 'אולפן המשחק המרכזי עם מיטב השדרים והפרשנים, ניתוח המהלכים וראיונות מהמגרש.' },
        { title: 'חדשות הספורט - המהדורה המרכזית', desc: 'סיכום כל משחקי היום, שערי המחזור, טבלאות ופאנל הפרשנים של הערוץ.' },
        { title: 'יציע העיתונות - פאנל ספורט', desc: 'דיונים סוערים ופרשנויות על כל הנושאים הבוערים בספורט הישראלי והעולמי.' }
      ];
    }

    if (
      chGroup.indexOf('חדשות') !== -1 ||
      chGroup.indexOf('news') !== -1 ||
      lowerName.indexOf('11') !== -1 ||
      lowerName.indexOf('12') !== -1 ||
      lowerName.indexOf('13') !== -1 ||
      lowerName.indexOf('14') !== -1 ||
      lowerName.indexOf('channel 9') !== -1 ||
      lowerName.indexOf('i24') !== -1 ||
      lowerName.indexOf('news') !== -1 ||
      lowerName.indexOf('knesset') !== -1
    ) {
      return [
        { title: 'חדשות הבוקר - פותחים יום', desc: 'כל הדיווחים הראשונים, מבזקי תנועה, סקירת עיתונות ומזג האוויר באולפן פתוח.' },
        { title: 'משדר היום - אקטואליה וחדשות', desc: 'דיווחים ישירים ממוקדי ההתרחשויות, פרשנים באולפן וראיונות מיוחדים.' },
        { title: 'יומן הצהריים ואקטואליה', desc: 'סיכום אירועי הבוקר והצהריים מהארץ ומהעולם עם כתבי החדשות בשטח.' },
        { title: 'חמש עם - רצועת האקטואליה', desc: 'כל הכותרות המרכזיות של אחר הצהריים, כלכלה, ביטחון וצרכנות.' },
        { title: 'מהדורת החדשות המרכזית', desc: 'כל הכותרות, הדיווחים הבלעדיים, הפרשנויות מהשטח וכתבות תחקיר מיוחדות של כתבי המערכת.' },
        { title: 'אולפן הלילה - היום שהיה', desc: 'דיוני עומק, ראיונות וכל מה שקורה מאחורי הקלעים של סדר היום הציבורי.' }
      ];
    }

    if (
      lowerName.indexOf('comedy') !== -1 ||
      lowerName.indexOf('קומדי') !== -1 ||
      chGroup.indexOf('בידור') !== -1 ||
      chGroup.indexOf('סרטים') !== -1 ||
      chGroup.indexOf('סדרות') !== -1
    ) {
      return [
        { title: 'מופע סטנדאפ מרכזי', desc: 'מיטב הקומיקאים ואמני הסטנדאפ במופע קורע מצחוק.' },
        { title: 'סיטקום קומי - פרקים נבחרים', desc: 'הקומדיות האהובות והמוכרות ברצף פרקים מיוחד.' },
        { title: 'סדרת דרמה קומית יומית', desc: 'פרק מרתק ושנון בסדרה היומית האהובה בכיכובם של מיטב השחקנים.' },
        { title: 'סרט הערב: קומדיה ופעולה', desc: 'שובר קופות עטור שבחים בהקרנה מיוחדת לצופי הערוץ באיכות Full HD.' },
        { title: 'לילה של צחוק - מערכונים', desc: 'לקט מערכונים ותוכניות בידור נבחרות אל תוך הלילה.' }
      ];
    }

    if (lowerName.indexOf('24') !== -1 || chGroup.indexOf('מוזיקה') !== -1 || lowerName.indexOf('music') !== -1) {
      return [
        { title: 'להיטי הבוקר - מוזיקה ישראלית', desc: 'השירים האהובים ביותר מכל הזמנים לפתיחת היום באנרגיה טובה.' },
        { title: 'מצעד הלהיטים הרשמי', desc: 'השירים החמים והמושמעים ביותר השבוע בישראל ובעולם.' },
        { title: 'אולפן חי - הופעות ואירוח מוזיקלי', desc: 'מיטב האמנים והיוצרים בביצועים חיים וראיונות מיוחדים באולפן.' },
        { title: 'קליפים חדשים בבכורה', desc: 'כל הסינגלים והקליפים החדשים שיצאו השבוע במוזיקה הים-תיכונית והישראלית.' }
      ];
    }

    if (lowerName.indexOf('good life') !== -1 || lowerName.indexOf('החיים הטובים') !== -1 || chGroup.indexOf('לייף') !== -1) {
      return [
        { title: 'מסע קולינרי מסביב לעולם', desc: 'השפים המובילים יוצאים לגלות טעמים, שווקים ומתכונים מיוחדים ברחבי העולם.' },
        { title: 'עיצוב הבית ואדריכלות מודרנית', desc: 'הצצה לבתים המעוצבים ביותר, טיפים לשדרוג הסלון ופתרונות עיצוב חכמים.' },
        { title: 'יעדים קסומים - מגזין תיירות ונופש', desc: 'המלצות לחופשות הבאות, מלונות בוטיק, טבע ותרבות באירופה ובמזרח.' },
        { title: 'בריאות, כושר ואיכות חיים', desc: 'תוכנית האירוח המרכזית לתזונה נכונה, איזון ואורח חיים בריא.' }
      ];
    }

    if (
      chGroup.indexOf('מסורת') !== -1 ||
      chGroup.indexOf('דת') !== -1 ||
      lowerName.indexOf('kabbalah') !== -1 ||
      lowerName.indexOf('hidabroot') !== -1 ||
      lowerName.indexOf('angel') !== -1
    ) {
      return [
        { title: 'שיעור הבוקר - חוכמה ופרשת השבוע', desc: 'שיחות מעוררות השראה על פרשת השבוע, ערכים והתבוננות פנימית.' },
        { title: 'מגזין תרבות, רוח ומורשת', desc: 'תוכנית אירוח מיוחדת בנושאי משפחה, חינוך, היסטוריה ומסורת.' },
        { title: 'מפגשים ושיחות על משמעות החיים', desc: 'רב-שיח מרתק ושאלות ותשובות עם צופים מכל רחבי הארץ והעולם.' },
        { title: 'משדר הערב המרכזי - מדע ורוח', desc: 'הרצאות מרתקות וסיפורים אישיים מרגשים בשידור חי.' }
      ];
    }

    return [
      { title: 'מגזין הבוקר המרכזי', desc: 'תוכנית בוקר עשירה בכתבות צבע, ראיונות ואירוח באולפן.' },
      { title: 'רצועת הצהריים - תרבות ופנאי', desc: 'מיטב כתבות המגזין, סקירות תרבות ותוכניות מקור באיכות HD.' },
      { title: 'המשדר המרכזי - שידור חי', desc: 'התוכנית המרכזית של הערוץ עם אורחים מיוחדים וסיקור נרחב.' },
      { title: 'סדרת דוקו ותחקירים', desc: 'סיפורים אנושיים מרתקים והצצה אל מאחורי הקלעים בפרק מיוחד.' },
      { title: 'רצועת הערב והלילה', desc: 'מיטב תוכניות האירוח והמקור של הערוץ בשידור ישיר.' }
    ];
  }

  pickProgrammeFromPool(pool, hour, indexSeed) {
    if (!pool || pool.length === 0) {
      return { title: 'המשדר המרכזי', desc: 'שידור ישיר בערוץ.' };
    }
    const idx = Math.abs(hour + indexSeed) % pool.length;
    return pool[idx];
  }

  generateSmartFallbackNowNext(channel, now) {
    const nowMs = now && typeof now.getTime === 'function' ? now.getTime() : Date.now();
    return this.computeSyntheticNowNext(channel, nowMs);
  }

  /**
   * Pre-formatted HH:MM time-string cache keyed by minute epoch bucket
   * to eliminate repeated Date formatting allocations across EPG/Guide rendering.
   */
  formatTimeCached(dateOrMs) {
    if (!dateOrMs && dateOrMs !== 0) return '';
    const ms = typeof dateOrMs === 'number'
      ? dateOrMs
      : (dateOrMs && typeof dateOrMs.getTime === 'function' ? dateOrMs.getTime() : NaN);
    if (!isFinite(ms)) return '';
    this._ensureRuntimeCaches();
    const minBucket = Math.floor(ms / 60000);
    const cached = this._formatTimeCache.get(minBucket);
    if (cached !== undefined) return cached;

    const date = new Date(ms);
    const h = ('0' + date.getHours()).slice(-2);
    const m = ('0' + date.getMinutes()).slice(-2);
    const formatted = h + ':' + m;
    if (this._formatTimeCache.size >= 4096) {
      this._formatTimeCache.clear();
    }
    this._formatTimeCache.set(minBucket, formatted);
    return formatted;
  }

  formatTime(dateOrMs) {
    return this.formatTimeCached(dateOrMs);
  }

  /**
   * Normalizes Hebrew/English text for VOD & Voice search:
   * strips niqqud (\u0591-\u05C7), quotes/geresh, punctuation separators, and lowercases.
   */
  normalizeSearchText(str) {
    if (!str || typeof str !== 'string') return '';
    return str
      .replace(VOD_NIQQUD_RE, '')
      .replace(VOD_QUOTES_RE, '')
      .replace(VOD_SEP_RE, ' ')
      .replace(VOD_WS_RE, ' ')
      .trim()
      .toLowerCase();
  }

  _getVodSourceMap() {
    this._ensureRuntimeCaches();
    if (this.programmesByChannel && this.programmesByChannel.size > 0) {
      return this.programmesByChannel;
    }
    return this.programmes || this.programmesByChannel;
  }

  _forEachProgrammeList(fn) {
    const src = this._getVodSourceMap();
    if (!src) return;
    if (typeof src.forEach === 'function') {
      src.forEach((list, chKey) => {
        if (!chKey || (typeof chKey === 'string' && chKey.indexOf('gen_') === 0) || !Array.isArray(list)) return;
        fn(list, chKey);
      });
    } else if (typeof src === 'object') {
      const keys = Object.keys(src);
      for (let i = 0; i < keys.length; i++) {
        const chKey = keys[i];
        const list = src[chKey];
        if (!chKey || chKey.indexOf('gen_') === 0 || !Array.isArray(list)) continue;
        fn(list, chKey);
      }
    }
  }

  _resolveChannelMapName(channelMap, chKey, normCache) {
    if (!channelMap || !chKey) return '';
    if (normCache && normCache[chKey] !== undefined) return normCache[chKey];
    let entry = null;
    if (typeof channelMap.get === 'function') {
      entry = channelMap.get(chKey) || null;
    } else if (typeof channelMap === 'object') {
      entry = channelMap[chKey] || null;
    }
    const rawName = typeof entry === 'string'
      ? entry
      : (entry && typeof entry === 'object' ? (entry.name || entry.tvgName || '') : '');
    const norm = rawName ? this.normalizeSearchText(rawName) : '';
    if (normCache) normCache[chKey] = norm;
    return norm;
  }

  _buildVodResultItem(chKey, p, pStart, pStop, now, score) {
    return {
      epgChannelId: chKey,
      id: p.id || (chKey + '_' + pStart),
      title: p.title,
      desc: p.desc || '',
      start: pStart,
      stop: pStop,
      startMs: pStart,
      stopMs: pStop,
      startStr: this.formatTimeCached(pStart),
      stopStr: this.formatTimeCached(pStop),
      isLive: pStart <= now && pStop > now,
      isPast: pStop <= now,
      durationMin: Math.max(1, Math.round((pStop - pStart) / 60000)),
      score: score
    };
  }

  /**
   * Returns recent live + past catchup programmes (sorted start desc) across all channels
   * so the Global 7-Day VOD browser populates immediately when search query is empty.
   */
  getRecentVodProgrammes(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const maxDays = typeof opts.maxDays === 'number' && opts.maxDays > 0 ? opts.maxDays : 7;
    const limit = typeof opts.limit === 'number' && opts.limit > 0 ? opts.limit : 80;
    const now = typeof opts.now === 'number' && isFinite(opts.now) ? opts.now : Date.now();
    const minMs = now - (maxDays * this.DAY_MS);
    const results = [];

    this._forEachProgrammeList((list, chKey) => {
      const lb = this._findLowerBoundStartMs(list, minMs);
      const startIdx = lb > 0 ? lb - 1 : 0;
      for (let i = startIdx; i < list.length; i++) {
        const p = list[i];
        if (!p || !p.title) continue;
        const pStart = typeof p.startMs === 'number' ? p.startMs : p.start;
        const pStop = typeof p.stopMs === 'number' ? p.stopMs : p.stop;
        if (typeof pStart !== 'number' || typeof pStop !== 'number') continue;
        if (pStart > now) break;
        if (pStop < minMs) continue;
        if (opts.pastOnly && pStop > now) continue;
        results.push(this._buildVodResultItem(chKey, p, pStart, pStop, now, 0));
      }
    });

    results.sort((a, b) => b.start - a.start);
    return results.length > limit ? results.slice(0, limit) : results;
  }

  /**
   * Global 7-Day VOD & Live Programme Search across ALL loaded XMLTV channels.
   * Uses lazily-cached niqqud-stripped _normTitle / _normDesc per programme for instant search.
   */
  searchAllVodProgrammes(query, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const normQuery = this.normalizeSearchText(typeof query === 'string' ? query : '');
    if (!normQuery) {
      return this.getRecentVodProgrammes(opts);
    }

    const maxDays = typeof opts.maxDays === 'number' && opts.maxDays > 0 ? opts.maxDays : 7;
    const pastOnly = Boolean(opts.pastOnly);
    const limit = typeof opts.limit === 'number' && opts.limit > 0 ? opts.limit : 80;
    const channelMap = opts.channelMap || null;
    const now = typeof opts.now === 'number' && isFinite(opts.now) ? opts.now : Date.now();
    const minMs = now - (maxDays * this.DAY_MS);
    const maxMs = now + (4 * 3600000);

    const tokens = normQuery.split(' ');
    const tokenCount = tokens.length;
    const chNormCache = channelMap ? Object.create(null) : null;
    const results = [];

    this._forEachProgrammeList((list, chKey) => {
      const normChName = channelMap ? this._resolveChannelMapName(channelMap, chKey, chNormCache) : '';
      const lb = this._findLowerBoundStartMs(list, minMs);
      const startIdx = lb > 0 ? lb - 1 : 0;

      for (let i = startIdx; i < list.length; i++) {
        const p = list[i];
        if (!p || !p.title) continue;
        const pStart = typeof p.startMs === 'number' ? p.startMs : p.start;
        const pStop = typeof p.stopMs === 'number' ? p.stopMs : p.stop;
        if (typeof pStart !== 'number' || typeof pStop !== 'number') continue;
        if (pStart > maxMs) break;
        if (pStop < minMs) continue;
        if (pastOnly && pStop > now) continue;

        if (p._normTitle === undefined) {
          p._normTitle = this.normalizeSearchText(p.title);
        }
        const normTitle = p._normTitle;
        let normDesc = '';
        if (p.desc) {
          if (p._normDesc === undefined) {
            p._normDesc = this.normalizeSearchText(p.desc);
          }
          normDesc = p._normDesc;
        }
        let score = 0;
        let titleHits = 0;
        let allMatched = true;

        for (let t = 0; t < tokenCount; t++) {
          const tok = tokens[t];
          if (!tok) continue;
          let matchedTok = false;
          if (normTitle.indexOf(tok) !== -1) {
            score += 30;
            titleHits++;
            matchedTok = true;
          }
          if (normChName && normChName.indexOf(tok) !== -1) {
            score += 15;
            matchedTok = true;
          }
          if (normDesc && normDesc.indexOf(tok) !== -1) {
            score += 10;
            matchedTok = true;
          }
          if (!matchedTok) {
            allMatched = false;
            break;
          }
        }

        if (!allMatched || score === 0) continue;

        if (normTitle.indexOf(normQuery) !== -1) {
          score += 100;
          if (normTitle.indexOf(normQuery) === 0) {
            score += 35;
          }
        } else if (titleHits === tokenCount && tokenCount > 1) {
          score += 25;
        }

        results.push(this._buildVodResultItem(chKey, p, pStart, pStop, now, score));
      }
    });

    results.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.start - a.start;
    });
    return results.length > limit ? results.slice(0, limit) : results;
  }

  /**
   * Strips episode/season/rerun/subtitle suffixes to derive the canonical series base title
   * (e.g. "ארץ נהדרת - פרק 4" -> "ארץ נהדרת", "חוק וסדר עונה 3 פרק 12" -> "חוק וסדר").
   */
  extractSeriesBaseTitle(rawTitle) {
    if (!rawTitle || typeof rawTitle !== 'string') return '';
    const original = rawTitle.trim();
    if (!original) return '';
    this._ensureRuntimeCaches();
    const cached = this._seriesBaseTitleCache.get(original);
    if (cached !== undefined) return cached;

    let base = original
      .replace(/\s*\(\s*(?:ש\.ח\.?|שידור חוזר|Rerun|Live|שידור חי)\s*\)\s*/gi, ' ')
      .replace(/\s*(?:[-–—:|]|•)\s*(?:שידור חוזר|ש\.ח\.?)\s*$/gi, '')
      .replace(/\s*(?:[-–—:|]|,)?\s*(?:עונה|Season|S)\s*[\dא-ת]+(?:\s*[-–—:|,]?\s*(?:פרק|Episode|Ep\.?|E)\s*[\dא-ת]+)?\s*$/gi, '')
      .replace(/\s*(?:[-–—:|]|,)?\s*(?:פרק|Episode|Ep\.?)\s*[\dא-ת'"]+(?:\s*[-–—:|].*)?$/gi, '')
      .replace(/\s*(?:[-–—:|]|,)?\s*(?:חלק|Part|Pt\.?)\s*[א-ת\d'"]+\s*$/gi, '')
      .replace(/\s+S\d{1,2}E\d{1,3}\b.*$/i, '');

    const dashIdx = base.search(/\s+(?:—|–|-)\s+/);
    if (dashIdx >= 3) {
      const leftPart = base.slice(0, dashIdx).trim();
      const rightPart = base.slice(dashIdx).trim();
      if (leftPart.length >= 3 && /(?:פרק|עונה|ספיישל|חלק|ש\.ח|שידור|חוזר|מיוחד|מהדורה|תוכנית|\d)/.test(rightPart)) {
        base = leftPart;
      }
    }

    base = base.replace(/[\s\-–—:|,]+$/g, '').trim();
    const result = base.length >= 3 ? base : original;
    if (this._seriesBaseTitleCache.size >= 1024) {
      this._seriesBaseTitleCache.clear();
    }
    this._seriesBaseTitleCache.set(original, result);
    return result;
  }

  _collectChannelKeyVariants(channel) {
    const out = Object.create(null);
    if (!channel) return out;
    const rawKeys = [channel.epgId, channel.tvgId, channel.id, channel.tvgName, channel.name];
    for (let i = 0; i < rawKeys.length; i++) {
      const val = rawKeys[i];
      if (!val) continue;
      const trimmed = String(val).trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      const norm = typeof this.normalizeChannelKey === 'function' ? this.normalizeChannelKey(trimmed) : '';
      out[trimmed] = true;
      out[lower] = true;
      if (norm) out[norm] = true;
      if (this.channelAliasMap && typeof this.channelAliasMap.get === 'function') {
        const mapped = this.channelAliasMap.get(trimmed) || this.channelAliasMap.get(lower) || (norm ? this.channelAliasMap.get(norm) : '');
        if (mapped) {
          out[mapped] = true;
          out[String(mapped).toLowerCase()] = true;
        }
      }
      if (this.channelAliasCandidates && typeof this.channelAliasCandidates.get === 'function') {
        const cands = this.channelAliasCandidates.get(trimmed) || this.channelAliasCandidates.get(lower) || (norm ? this.channelAliasCandidates.get(norm) : null);
        if (Array.isArray(cands)) {
          for (let j = 0; j < cands.length; j++) {
            const c = String(cands[j] || '').trim();
            if (c) {
              out[c] = true;
              out[c.toLowerCase()] = true;
            }
          }
        }
      }
    }
    return out;
  }

  /**
   * Returns all airings (past 7 days + currently live) of a specific programme/series
   * sorted with current channel airings first, then newest first, for 1-key Start-Over/VOD access.
   */
  getProgrammeEpisodesLast7Days(channel, programmeOrTitle, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const maxDays = typeof opts.maxDays === 'number' && opts.maxDays > 0 ? opts.maxDays : 7;
    const limit = typeof opts.limit === 'number' && opts.limit > 0 ? opts.limit : 60;
    const now = typeof opts.now === 'number' && isFinite(opts.now) ? opts.now : Date.now();
    const minMs = now - (maxDays * this.DAY_MS);

    const rawTitle = typeof programmeOrTitle === 'string'
      ? programmeOrTitle.trim()
      : (programmeOrTitle && typeof programmeOrTitle.title === 'string' ? programmeOrTitle.title.trim() : '');
    if (!rawTitle) {
      return { seriesTitle: '', rawTitle: '', episodes: [] };
    }

    const baseTitle = this.extractSeriesBaseTitle(rawTitle);
    const normBase = this.normalizeSearchText(baseTitle);
    const normRaw = this.normalizeSearchText(rawTitle);
    const targetVariants = this._collectChannelKeyVariants(channel);
    const baseTokens = normBase ? normBase.split(' ') : [];
    const seen = Object.create(null);
    const matches = [];

    const tryMatchList = (list, chKey, forceSameChannel) => {
      if (!Array.isArray(list) || list.length === 0) return;
      const chKeyStr = String(chKey || '');
      const chKeyLower = chKeyStr.toLowerCase();
      const chKeyNorm = typeof this.normalizeChannelKey === 'function' ? this.normalizeChannelKey(chKeyStr) : '';
      const isSameCh = Boolean(
        forceSameChannel ||
        (chKeyStr && (targetVariants[chKeyStr] || targetVariants[chKeyLower] || (chKeyNorm && targetVariants[chKeyNorm])))
      );

      const lb = this._findLowerBoundStartMs(list, minMs);
      const startIdx = lb > 0 ? lb - 1 : 0;
      for (let i = startIdx; i < list.length; i++) {
        const p = list[i];
        if (!p || !p.title) continue;
        const pStart = typeof p.startMs === 'number' ? p.startMs : p.start;
        const pStop = typeof p.stopMs === 'number' ? p.stopMs : p.stop;
        if (typeof pStart !== 'number' || typeof pStop !== 'number') continue;
        if (pStart > now) break;
        if (pStop < minMs) continue;

        if (p._normTitle === undefined) {
          p._normTitle = this.normalizeSearchText(p.title);
        }
        const normP = p._normTitle;
        if (!normP) continue;

        let matched = false;
        if (normP === normBase || normP === normRaw) {
          matched = true;
        } else if (normBase && (normP.indexOf(normBase + ' ') === 0 || normP.indexOf(normBase) === 0 && normBase.length >= 4)) {
          matched = true;
        } else {
          const pBaseNorm = this.normalizeSearchText(this.extractSeriesBaseTitle(p.title));
          if (pBaseNorm && (pBaseNorm === normBase || (normBase.length >= 4 && pBaseNorm.indexOf(normBase) === 0))) {
            matched = true;
          } else if (normBase.length >= 4 && baseTokens.length > 0) {
            let allIn = true;
            for (let t = 0; t < baseTokens.length; t++) {
              if (baseTokens[t] && normP.indexOf(baseTokens[t]) === -1) {
                allIn = false;
                break;
              }
            }
            if (allIn) matched = true;
          }
        }

        if (!matched) continue;

        const dedupeKey = (isSameCh ? '__SAME__' : chKeyLower) + '|' + pStart + '|' + normP;
        if (seen[dedupeKey]) continue;
        seen[dedupeKey] = true;

        const item = this._buildVodResultItem(chKeyStr, p, pStart, pStop, now, isSameCh ? 200 : 100);
        item.sameChannel = isSameCh;
        matches.push(item);
      }
    };

    this._forEachProgrammeList((list, chKey) => {
      tryMatchList(list, chKey, false);
    });

    if (channel) {
      const chKeyFallback = channel.epgId || channel.tvgId || channel.id || '';
      const chList = this.getChannelProgrammes(channel);
      if (Array.isArray(chList) && chList.length > 0) {
        tryMatchList(chList, chKeyFallback, true);
      }
    }

    matches.sort((a, b) => {
      if (Boolean(b.sameChannel) !== Boolean(a.sameChannel)) {
        return b.sameChannel ? 1 : -1;
      }
      return b.start - a.start;
    });

    return {
      seriesTitle: baseTitle,
      rawTitle: rawTitle,
      episodes: matches.length > limit ? matches.slice(0, limit) : matches
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = EPGService;
}
