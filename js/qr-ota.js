/**
 * OTA Cloud Update Engine, 4-Digit Phone/PC Cloud M3U Sync & Pure SVG QR Generator
 * Designed for LG webOS 4.0 - 24+ (Chromium 53+)
 */

const APP_BUNDLE_VERSION = '5.7.1';
const APP_BUNDLE_CHANNEL = 'stable';
const OTA_GIST_RAW_BASE = 'https://gist.githubusercontent.com/maorisraelii/b4408ca1c31143ed2f50164629f53f1c/raw';
const OTA_GITHUB_RAW_STABLE = 'https://raw.githubusercontent.com/maorisraelii/iptv-webos/main/ota-manifest.json';
const REMOTE_PORTAL_BASE_URL = 'https://gist.githack.com/maorisraelii/b4408ca1c31143ed2f50164629f53f1c/raw/remote.html';

const OTA_STORAGE_KEYS = {
  INSTALLED_VERSION: 'zenplay_ota_installed_version',
  INSTALLED_CHANNEL: 'zenplay_ota_installed_channel',
  INSTALLED_META: 'zenplay_ota_installed_meta_v1',
  UPDATE_CHANNEL: 'zenplay_ota_update_channel',
  INSTALLED_BUNDLE: 'zenplay_ota_installed_bundle',
  LAST_BASE_BUNDLE_VERSION: 'zenplay_last_base_bundle_version',
  JUST_UPDATED_INFO: 'zenplay_ota_just_updated_info',
  AUTO_OTA_ENABLED: 'zenplay_ota_auto_update_v1',
  TV_PAIRING_CODE: 'zenplay_tv_pairing_code',
  LAST_CLOUD_MSG_ID: 'zenplay_last_cloud_msg_id',
  CUSTOM_OTA_URL: 'zenplay_custom_ota_manifest_url'
};

/* ==========================================================================
   1. Compact ISO/IEC 18004 QR Code Matrix -> Inline SVG Generator (Pure JS)
   Supports Version 1 to 6 (ECC Level L) with bounded _qrSvgCache memoization
   ========================================================================== */
const QRCodeGenerator = (function () {
  // GF(256) exponent & log tables for Reed-Solomon ECC
  const EXP = new Array(256);
  const LOG = new Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = (x << 1) ^ (x & 128 ? 0x11d : 0);
  }
  EXP[255] = EXP[0];

  const _qrSvgCache = {};
  const _qrSvgCacheKeys = [];
  const MAX_QR_SVG_CACHE = 24;

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[(LOG[a] + LOG[b]) % 255];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const root = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const msg = data.slice();
    for (let i = 0; i < ecLen; i++) msg.push(0);
    for (let i = 0; i < data.length; i++) {
      const coef = msg[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return msg.slice(data.length);
  }

  // Version table for Level L (1..6): [totalDataBytes, ecBytesPerBlock, numBlocks, alignPositions]
  const VERSIONS = [
    null,
    { dataBytes: 19, ecBytes: 7, blocks: 1, align: [] },
    { dataBytes: 34, ecBytes: 10, blocks: 1, align: [6, 18] },
    { dataBytes: 55, ecBytes: 15, blocks: 1, align: [6, 22] },
    { dataBytes: 80, ecBytes: 20, blocks: 1, align: [6, 26] },
    { dataBytes: 108, ecBytes: 26, blocks: 1, align: [6, 30] },
    { dataBytes: 136, ecBytes: 18, blocks: 2, align: [6, 34] }
  ];

  function utf8Bytes(str) {
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function createMatrix(text) {
    const bytes = utf8Bytes(text);
    let ver = 1;
    while (ver <= 6 && VERSIONS[ver].dataBytes - 2 < bytes.length) {
      ver++;
    }
    if (ver > 6) ver = 6;
    const spec = VERSIONS[ver];
    const size = ver * 4 + 17;

    // Build bit stream: Byte mode (0100), 8-bit length, payload, terminator, pad bytes
    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    }
    pushBits(4, 4);
    pushBits(bytes.length, 8);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
    const maxBits = spec.dataBytes * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);
    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCodewords.push(b);
    }
    let padToggle = true;
    while (dataCodewords.length < spec.dataBytes) {
      dataCodewords.push(padToggle ? 0xec : 0x11);
      padToggle = !padToggle;
    }

    // Interleave blocks if blocks > 1
    let finalBytes = [];
    if (spec.blocks === 1) {
      const ec = rsEncode(dataCodewords, spec.ecBytes);
      finalBytes = dataCodewords.concat(ec);
    } else {
      const blockLen = spec.dataBytes / spec.blocks;
      const b1 = dataCodewords.slice(0, blockLen);
      const b2 = dataCodewords.slice(blockLen);
      const ec1 = rsEncode(b1, spec.ecBytes);
      const ec2 = rsEncode(b2, spec.ecBytes);
      for (let i = 0; i < blockLen; i++) finalBytes.push(b1[i], b2[i]);
      for (let i = 0; i < spec.ecBytes; i++) finalBytes.push(ec1[i], ec2[i]);
    }

    const grid = [];
    const reserved = [];
    for (let r = 0; r < size; r++) {
      grid.push(new Array(size).fill(0));
      reserved.push(new Array(size).fill(false));
    }

    function setFinder(row, col) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = row + r;
          const cc = col + c;
          if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
          const on =
            (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
            (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
            (r >= 2 && r <= 4 && c >= 2 && c <= 4);
          grid[rr][cc] = on ? 1 : 0;
          reserved[rr][cc] = true;
        }
      }
    }

    setFinder(0, 0);
    setFinder(0, size - 7);
    setFinder(size - 7, 0);

    // Alignment patterns
    const align = spec.align;
    for (let i = 0; i < align.length; i++) {
      for (let j = 0; j < align.length; j++) {
        const ar = align[i];
        const ac = align[j];
        if (reserved[ar][ac]) continue;
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            const on = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0);
            grid[ar + r][ac + c] = on ? 1 : 0;
            reserved[ar + r][ac + c] = true;
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!reserved[6][i]) {
        grid[6][i] = i % 2 === 0 ? 1 : 0;
        reserved[6][i] = true;
      }
      if (!reserved[i][6]) {
        grid[i][6] = i % 2 === 0 ? 1 : 0;
        reserved[i][6] = true;
      }
    }

    // Reserve format areas + dark module
    for (let i = 0; i < 9; i++) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = true;
      reserved[size - 1 - i][8] = true;
    }
    grid[size - 8][8] = 1;
    reserved[size - 8][8] = true;

    // Place data bits (upward/downward 2-column zig-zag)
    const allBits = [];
    for (let i = 0; i < finalBytes.length; i++) {
      for (let b = 7; b >= 0; b--) allBits.push((finalBytes[i] >> b) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!reserved[r][c]) {
            const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
            // Mask 0: (r + c) % 2 === 0
            grid[r][c] = (r + c) % 2 === 0 ? bit ^ 1 : bit;
          }
        }
      }
      upward = !upward;
    }

    // Write Format Info for Level L (01) + Mask 0 (000) -> 0x77c4
    const fmt = 0x77c4;
    const fmtBits = [];
    for (let i = 0; i < 15; i++) fmtBits.push((fmt >> i) & 1);

    const rCoords = [8, 8, 8, 8, 8, 8, 8, 8, 7, 5, 4, 3, 2, 1, 0];
    const cCoords = [0, 1, 2, 3, 4, 5, 7, 8, 8, 8, 8, 8, 8, 8, 8];
    for (let i = 0; i < 15; i++) {
      grid[rCoords[i]][cCoords[i]] = fmtBits[14 - i];
    }
    for (let i = 0; i < 7; i++) {
      grid[size - 1 - i][8] = fmtBits[i];
    }
    for (let i = 7; i < 15; i++) {
      grid[8][size - 15 + i] = fmtBits[i];
    }

    return grid;
  }

  function renderSVG(text, pxSize) {
    try {
      const sizePx = pxSize || 136;
      const cacheKey = String(sizePx) + '|' + String(text || '');
      if (_qrSvgCache[cacheKey]) {
        return _qrSvgCache[cacheKey];
      }

      const grid = createMatrix(String(text || ''));
      const n = grid.length;
      const quiet = 2;
      const total = n + quiet * 2;
      const pathParts = [];
      for (let r = 0; r < n; r++) {
        const row = grid[r];
        let c = 0;
        while (c < n) {
          if (row[c]) {
            let runLen = 1;
            while (c + runLen < n && row[c + runLen]) {
              runLen++;
            }
            pathParts.push('M' + (c + quiet) + ',' + (r + quiet) + 'h' + runLen + 'v1h-' + runLen + 'z');
            c += runLen;
          } else {
            c++;
          }
        }
      }

      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
        total +
        ' ' +
        total +
        '" width="' +
        sizePx +
        '" height="' +
        sizePx +
        '" shape-rendering="crispEdges">' +
        '<rect width="100%" height="100%" fill="#ffffff" rx="2"/>' +
        '<path d="' +
        pathParts.join('') +
        '" fill="#070b14"/>' +
        '</svg>';

      if (_qrSvgCacheKeys.length >= MAX_QR_SVG_CACHE) {
        const evicted = _qrSvgCacheKeys.shift();
        if (evicted) delete _qrSvgCache[evicted];
      }
      _qrSvgCacheKeys.push(cacheKey);
      _qrSvgCache[cacheKey] = svg;
      return svg;
    } catch (e) {
      return '';
    }
  }

  return { renderSVG: renderSVG, _qrSvgCache: _qrSvgCache };
})();

/* ==========================================================================
   2. OTA Update & Phone/PC Cloud Sync Manager
   ========================================================================== */
class OTACloudManager {
  constructor(app) {
    this.app = app;
    this.pairingCode = this.getOrCreatePairingCode();
    this.cloudPollTimer = null;
    this.pendingManifest = null;
    this.otaAutoTimer = null;
    this._isInstallingOta = false;
    this._pendingChangelogInfo = null;
    this._pendingUpdateAvailable = null;
    this._appliedBundleSignature = null;
    this._fetchingGlassCss = false;

    this._ensureOtaRuntimeState();

    if (typeof window !== 'undefined') {
      if (!window.__ZENPLAY_BASE_BUNDLE_VERSION) {
        window.__ZENPLAY_BASE_BUNDLE_VERSION = typeof APP_BUNDLE_VERSION !== 'undefined' ? APP_BUNDLE_VERSION : '5.2.2';
      }
      if (!window.__ZENPLAY_BASE_BUNDLE_CHANNEL) {
        window.__ZENPLAY_BASE_BUNDLE_CHANNEL = 'stable';
      }
    }

    this.reconcileBaseBundleUpgrade();
    this.ensureOTAChannelControlsDOM();
    this.applySavedOTABundle();
  }

  _ensureOtaRuntimeState() {
    if (!this._qrSvgCache && typeof QRCodeGenerator !== 'undefined' && QRCodeGenerator._qrSvgCache) {
      this._qrSvgCache = QRCodeGenerator._qrSvgCache;
    }
    if (typeof this._cloudPollStep !== 'number') {
      this._cloudPollStep = 0;
    }
    if (typeof this._cloudPollInFlight !== 'boolean') {
      this._cloudPollInFlight = false;
    }
    if (typeof this._tabsListenerBound !== 'boolean') {
      this._tabsListenerBound = false;
    }
    if (typeof this._cachedBundleRawSig !== 'string') {
      this._cachedBundleRawSig = '';
      this._cachedBundleObj = null;
    }
    if (typeof this._cachedMetaRaw !== 'string') {
      this._cachedMetaRaw = '';
      this._cachedMetaObj = null;
    }
  }

  isAutoOtaEnabled() {
    try {
      return localStorage.getItem(OTA_STORAGE_KEYS.AUTO_OTA_ENABLED) !== '0';
    } catch (e) {
      return true;
    }
  }

  setAutoOtaEnabled(enabled) {
    try {
      localStorage.setItem(OTA_STORAGE_KEYS.AUTO_OTA_ENABLED, enabled ? '1' : '0');
    } catch (e) {}
    return this.isAutoOtaEnabled();
  }

  getBaseBundleVersion() {
    if (typeof window !== 'undefined' && window.__ZENPLAY_BASE_BUNDLE_VERSION) {
      return window.__ZENPLAY_BASE_BUNDLE_VERSION;
    }
    return typeof APP_BUNDLE_VERSION !== 'undefined' ? APP_BUNDLE_VERSION : '5.2.2';
  }

  getBaseBundleChannel() {
    return 'stable';
  }

  isSafeMode() {
    if (typeof window === 'undefined') return false;
    try {
      if (window.__IPTV_SAFE_MODE === true) return true;
      const search = window.location && window.location.search ? window.location.search : '';
      if (/[?&]safeMode=1(?:&|#|$)/.test(search)) {
        window.__IPTV_SAFE_MODE = true;
        return true;
      }
    } catch (e) {}
    return false;
  }

  isAndroidTvWebView() {
    if (typeof window === 'undefined') return false;
    try {
      return (
        Boolean(window.__IPTV_ANDROID_TV) ||
        Boolean(window.__IPTV_IS_ANDROID_TV) ||
        Boolean(window.AndroidTvHost) ||
        (window.location && window.location.hostname === 'appassets.androidplatform.net')
      );
    } catch (e) {
      return false;
    }
  }

  isTvPlatform() {
    if (this.isAndroidTvWebView()) return true;
    try {
      if (typeof window !== 'undefined' && (window.__IPTV_IS_TV || window.__IPTV_IS_WEBOS)) return true;
      if (typeof document !== 'undefined' && document.documentElement && document.documentElement.classList.contains('tv-platform')) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  stripBackdropFilterCss(css) {
    if (!css || typeof css !== 'string') return css || '';
    return css.replace(/(?:-webkit-)?backdrop-filter\s*:[^;}]*;?/gi, '');
  }

  getBundleSignature(bundle, themeOverride) {
    if (!bundle) return '';
    const activeTheme = themeOverride || (this.app && typeof this.app.getTheme === 'function' ? this.app.getTheme() : 'classic');
    return [
      bundle.version || '',
      activeTheme,
      bundle.updatedAt || 0,
      bundle.cssPatch ? bundle.cssPatch.length : 0,
      bundle.cssGlassPatch ? bundle.cssGlassPatch.length : 0,
      bundle.jsPatch ? bundle.jsPatch.length : 0
    ].join('|');
  }

  getSavedBundleMeta() {
    this._ensureOtaRuntimeState();
    try {
      const raw = localStorage.getItem(OTA_STORAGE_KEYS.INSTALLED_META);
      if (!raw) {
        this._cachedMetaRaw = '';
        this._cachedMetaObj = null;
        return null;
      }
      if (raw === this._cachedMetaRaw && this._cachedMetaObj) {
        return this._cachedMetaObj;
      }
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.version) {
        this._cachedMetaRaw = raw;
        this._cachedMetaObj = parsed;
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  saveInstalledMeta(version, channel, sha256) {
    this._ensureOtaRuntimeState();
    try {
      const metaObj = {
        version: String(version || ''),
        channel: String(channel || 'stable'),
        sha256: String(sha256 || '')
      };
      const raw = JSON.stringify(metaObj);
      localStorage.setItem(OTA_STORAGE_KEYS.INSTALLED_META, raw);
      this._cachedMetaRaw = raw;
      this._cachedMetaObj = metaObj;
    } catch (e) {}
  }

  clearSavedBundleStorage() {
    this._ensureOtaRuntimeState();
    this._cachedBundleRawSig = '';
    this._cachedBundleObj = null;
    this._cachedMetaRaw = '';
    this._cachedMetaObj = null;
    try {
      localStorage.removeItem(OTA_STORAGE_KEYS.INSTALLED_BUNDLE);
      localStorage.removeItem(OTA_STORAGE_KEYS.INSTALLED_META);
      localStorage.removeItem(OTA_STORAGE_KEYS.INSTALLED_VERSION);
      localStorage.removeItem(OTA_STORAGE_KEYS.INSTALLED_CHANNEL);
    } catch (e) {}
  }

  saveInstalledBundleSafe(bundleObj) {
    if (!bundleObj || typeof bundleObj !== 'object') return false;
    this._ensureOtaRuntimeState();
    const serialized = JSON.stringify(bundleObj);
    const sig = serialized.length + ':' + serialized.slice(0, 80);
    let saved = false;
    try {
      localStorage.setItem(OTA_STORAGE_KEYS.INSTALLED_BUNDLE, serialized);
      saved = true;
    } catch (e) {
      // If localStorage is tight (e.g. large EPG cache on Smart TV), evict recoverable EPG cache and retry once
      try {
        localStorage.removeItem('zenplay_iptv_epg_cache_v491');
        localStorage.setItem(OTA_STORAGE_KEYS.INSTALLED_BUNDLE, serialized);
        saved = true;
      } catch (retryErr) {
        saved = false;
      }
    }
    if (saved) {
      this._cachedBundleRawSig = sig;
      this._cachedBundleObj = bundleObj;
      this.saveInstalledMeta(
        bundleObj.version || '',
        bundleObj.channel || 'stable',
        bundleObj.bundleSha256 || bundleObj.sha256 || ''
      );
    }
    return saved;
  }

  /**
   * O(1) cold-boot version reconciliation using lightweight zenplay_ota_installed_meta_v1:
   * When base bundle version already supersedes the installed OTA version, evicts stale OTA keys
   * immediately WITHOUT reading or JSON.parsing the 1.2MB bundle payload on webOS!
   */
  reconcileBaseBundleUpgrade() {
    this._ensureOtaRuntimeState();
    try {
      const baseVer = this.getBaseBundleVersion();
      const lastBaseVer = localStorage.getItem(OTA_STORAGE_KEYS.LAST_BASE_BUNDLE_VERSION);
      const isUpgraded = !lastBaseVer || this.compareSemver(baseVer, lastBaseVer) > 0;
      const otaVer = localStorage.getItem(OTA_STORAGE_KEYS.INSTALLED_VERSION);
      const meta = this.getSavedBundleMeta();

      // Fast O(1) header check: skip 1.2MB JSON.parse when metadata confirms base >= saved OTA
      if (meta && meta.version && (!otaVer || otaVer === meta.version)) {
        if (this.compareSemver(meta.version, baseVer) <= 0) {
          this.clearSavedBundleStorage();
          if (isUpgraded) {
            localStorage.setItem(OTA_STORAGE_KEYS.LAST_BASE_BUNDLE_VERSION, baseVer);
          }
          return;
        }
      } else {
        const bundle = this.getSavedBundle();
        if (bundle) {
          if (this.isSavedBundleStaleForBase(bundle)) {
            this.clearSavedBundleStorage();
          } else {
            this.saveInstalledMeta(
              bundle.version,
              bundle.channel || 'stable',
              bundle.bundleSha256 || bundle.sha256 || ''
            );
          }
        } else if (isUpgraded && otaVer && this.compareSemver(otaVer, baseVer) <= 0) {
          this.clearSavedBundleStorage();
        }
      }

      if (isUpgraded) {
        localStorage.setItem(OTA_STORAGE_KEYS.LAST_BASE_BUNDLE_VERSION, baseVer);
      }
    } catch (e) {}
  }

  getSavedBundle() {
    this._ensureOtaRuntimeState();
    try {
      // O(1) short-circuit via lightweight header if base version already supersedes saved OTA
      const meta = this.getSavedBundleMeta();
      const otaVer = localStorage.getItem(OTA_STORAGE_KEYS.INSTALLED_VERSION);
      if (meta && meta.version && (!otaVer || otaVer === meta.version)) {
        if (this.compareSemver(meta.version, this.getBaseBundleVersion()) <= 0) {
          return null;
        }
      }

      const raw = localStorage.getItem(OTA_STORAGE_KEYS.INSTALLED_BUNDLE);
      if (!raw) {
        this._cachedBundleRawSig = '';
        this._cachedBundleObj = null;
        return null;
      }

      const sig = raw.length + ':' + raw.slice(0, 80);
      if (sig === this._cachedBundleRawSig && this._cachedBundleObj) {
        return this._cachedBundleObj;
      }

      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this._cachedBundleRawSig = sig;
        this._cachedBundleObj = parsed;
        if (parsed.version && (!meta || meta.version !== parsed.version)) {
          this.saveInstalledMeta(
            parsed.version,
            parsed.channel || 'stable',
            parsed.bundleSha256 || parsed.sha256 || ''
          );
        }
        return parsed;
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  isSavedBundleStaleForBase(bundle) {
    if (!bundle || !bundle.version || (!bundle.cssPatch && !bundle.cssGlassPatch && !bundle.jsPatch)) {
      return true;
    }
    const baseVer = this.getBaseBundleVersion();
    return this.compareSemver(bundle.version, baseVer) <= 0;
  }

  isSavedBundleActive(bundle) {
    if (this.isSafeMode()) {
      return false;
    }
    return !this.isSavedBundleStaleForBase(bundle);
  }

  getRunningChannel() {
    return 'stable';
  }

  getRunningVersion() {
    const baseVer = this.getBaseBundleVersion();
    if (this.isSafeMode()) {
      return baseVer;
    }
    try {
      const meta = this.getSavedBundleMeta();
      const otaVer = localStorage.getItem(OTA_STORAGE_KEYS.INSTALLED_VERSION);
      if (meta && meta.version && (!otaVer || otaVer === meta.version)) {
        if (this.compareSemver(meta.version, baseVer) > 0) {
          return meta.version;
        }
        return baseVer;
      }
      const bundle = this.getSavedBundle();
      if (this.isSavedBundleActive(bundle)) {
        return bundle.version;
      }
      if (otaVer && this.compareSemver(otaVer, baseVer) > 0) {
        return otaVer;
      }
    } catch (e) {}
    return baseVer;
  }

  getUpdateChannel() {
    return 'stable';
  }

  setUpdateChannel(channel) {
    const targetTheme = channel === 'beta' || channel === 'glass' ? 'glass' : 'classic';
    if (this.app && typeof this.app.applyTheme === 'function') {
      this.app.applyTheme(targetTheme, false);
    }
    this.updateVersionBadgesUI();
    return Promise.resolve(null);
  }

  compareSemver(v1, v2) {
    const p1 = String(v1 || '0.0.0')
      .replace(/^v/i, '')
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
    const p2 = String(v2 || '0.0.0')
      .replace(/^v/i, '')
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
      const a = p1[i] || 0;
      const b = p2[i] || 0;
      if (a > b) return 1;
      if (a < b) return -1;
    }
    return 0;
  }

  getOrCreatePairingCode() {
    try {
      let code = localStorage.getItem(OTA_STORAGE_KEYS.TV_PAIRING_CODE);
      if (!code || code.length < 4) {
        code = String(Math.floor(1000 + Math.random() * 9000));
        localStorage.setItem(OTA_STORAGE_KEYS.TV_PAIRING_CODE, code);
      }
      return code;
    } catch (e) {
      return '4829';
    }
  }

  getRemotePortalUrl() {
    return REMOTE_PORTAL_BASE_URL + '?code=' + encodeURIComponent(this.pairingCode);
  }

  renderPairingQR() {
    const qrBox = document.getElementById('tv-qr-svg-box');
    const codeBadge = document.getElementById('tv-pairing-code-display');
    const portalUrlEl = document.getElementById('tv-portal-short-hint');

    if (codeBadge && codeBadge.textContent !== this.pairingCode) {
      codeBadge.textContent = this.pairingCode;
    }
    if (qrBox) {
      const portalUrl = this.getRemotePortalUrl();
      if (qrBox.getAttribute('data-qr-url') !== portalUrl || !qrBox.firstChild) {
        qrBox.innerHTML = QRCodeGenerator.renderSVG(portalUrl, 126);
        qrBox.setAttribute('data-qr-url', portalUrl);
      }
    }
    if (portalUrlEl) {
      const hintText = 'קוד טלוויזיה: ' + this.pairingCode;
      if (portalUrlEl.textContent !== hintText) {
        portalUrlEl.textContent = hintText;
      }
    }
  }

  _bindSettingsTabPollGuard() {
    if (typeof document === 'undefined') return;
    const tabsBar = document.querySelector('#settings-modal .settings-tabs-bar');
    if (tabsBar && tabsBar.getAttribute('data-ota-poll-guard') !== '1') {
      tabsBar.setAttribute('data-ota-poll-guard', '1');
      tabsBar.addEventListener('click', (e) => {
        const target = e && e.target && typeof e.target.closest === 'function'
          ? e.target.closest('[data-settings-tab]')
          : null;
        if (!target) return;
        const tab = target.getAttribute('data-settings-tab');
        if (tab && tab !== 'sources') {
          this.stopCloudSyncPolling();
        } else if (tab === 'sources' && this.app && this.app.mode === 'SETTINGS') {
          if (!this.cloudPollTimer) {
            this.startCloudSyncPolling();
          }
        }
      });
    }
  }

  ensureOTAChannelControlsDOM() {
    if (typeof document === 'undefined') return;

    const aboutTabBtn = document.getElementById('tab-btn-about');
    if (aboutTabBtn && aboutTabBtn.textContent !== 'אודות' && aboutTabBtn.textContent !== 'עדכונים ואודות') {
      aboutTabBtn.textContent = 'עדכונים ואודות';
    }

    const legacyCard = document.getElementById('ota-channel-card');
    if (legacyCard && legacyCard.parentNode) {
      legacyCard.parentNode.removeChild(legacyCard);
    }

    this._bindSettingsTabPollGuard();

    if (this.app && typeof this.app.ensureThemeControlsDOM === 'function') {
      this.app.ensureThemeControlsDOM();
    }
  }

  /**
   * Updates all version labels across screens
   */
  updateVersionBadgesUI() {
    this.ensureOTAChannelControlsDOM();

    const runningVer = this.getRunningVersion();
    const verLabel = 'v' + runningVer;

    const osdVer = document.getElementById('osd-version-badge');
    const osdFooterVer = document.getElementById('osd-footer-version');
    const headerVer = document.getElementById('header-version-badge');
    const aboutVer = document.getElementById('about-version-text');

    if (osdVer && osdVer.textContent !== verLabel) osdVer.textContent = verLabel;
    const footerLabel = 'גרסה ' + verLabel;
    if (osdFooterVer && osdFooterVer.textContent !== footerLabel) osdFooterVer.textContent = footerLabel;
    if (headerVer && headerVer.textContent !== verLabel) headerVer.textContent = verLabel;
    if (aboutVer) {
      const aboutText =
        'גרסה ' +
        verLabel +
        ' • גרסה מאוחדת (קלאסי + Apple Liquid Glass) • עדכוני OTA פעילים';
      if (aboutVer.textContent !== aboutText) {
        aboutVer.textContent = aboutText;
      }
    }
  }

  setBaseStylesheetDisabled(disabled) {
    if (typeof document === 'undefined') return;
    try {
      const activeTheme =
        this.app && typeof this.app.getTheme === 'function'
          ? this.app.getTheme()
          : (typeof window !== 'undefined' && window.__IPTV_THEME === 'glass' ? 'glass' : 'classic');
      const links = document.querySelectorAll('link[rel="stylesheet"]');
      for (let i = 0; i < links.length; i++) {
        const href = links[i].getAttribute('href') || '';
        const isClassic = href.indexOf('css/style.css') !== -1;
        const isGlass = href.indexOf('css/theme-glass.css') !== -1;
        if (!isClassic && !isGlass) continue;
        if (disabled) {
          links[i].disabled = false;
          links[i].media = 'not all';
        } else {
          const shouldDisable = isGlass ? activeTheme !== 'glass' : activeTheme === 'glass';
          links[i].disabled = false;
          links[i].media = shouldDisable ? 'not all' : 'all';
        }
      }
    } catch (e) {}
  }

  hasActiveOtaCss() {
    if (this.isSafeMode()) return false;
    const bundle = this.getSavedBundle();
    if (!this.isSavedBundleActive(bundle)) return false;
    const hasMemoryCss =
      typeof window !== 'undefined' &&
      Boolean(window.__ZENPLAY_OTA_GLASS_CSS || window.__ZENPLAY_OTA_CLASSIC_CSS);
    return Boolean(hasMemoryCss || (bundle && (bundle.cssPatch || bundle.cssGlassPatch)));
  }

  applyThemeStylesheet(themeOverride) {
    if (typeof document === 'undefined') return false;
    try {
      if (this.isSafeMode()) return false;
      const bundle = this.getSavedBundle();
      if (!this.isSavedBundleActive(bundle)) return false;
      const activeTheme =
        themeOverride || (this.app && typeof this.app.getTheme === 'function' ? this.app.getTheme() : 'classic');
      const memClassic = typeof window !== 'undefined' ? (window.__ZENPLAY_OTA_CLASSIC_CSS || '') : '';
      const memGlass = typeof window !== 'undefined' ? (window.__ZENPLAY_OTA_GLASS_CSS || '') : '';
      const classicCss = bundle.cssPatch || memClassic;
      const glassCss = bundle.cssGlassPatch || memGlass;

      if (activeTheme === 'glass' && !glassCss && !this._fetchingGlassCss) {
        this._fetchingGlassCss = true;
        this.fetchManifestWithFallback()
          .then((manifest) => {
            this._fetchingGlassCss = false;
            if (manifest && manifest.cssGlassPatch) {
              if (typeof window !== 'undefined') {
                window.__ZENPLAY_OTA_GLASS_CSS = manifest.cssGlassPatch;
              }
              const latestBundle = this.getSavedBundle() || bundle;
              latestBundle.cssGlassPatch = manifest.cssGlassPatch;
              this.saveInstalledBundleSafe(latestBundle);
              const nowTheme = this.app && typeof this.app.getTheme === 'function' ? this.app.getTheme() : 'classic';
              if (nowTheme === 'glass') {
                this._appliedBundleSignature = null;
                this.applyThemeStylesheet('glass');
              }
            }
          })
          .catch(() => {
            this._fetchingGlassCss = false;
          });
      }
      const rawCss =
        activeTheme === 'glass'
          ? (glassCss || classicCss)
          : (classicCss || glassCss);
      if (!rawCss) {
        this.setBaseStylesheetDisabled(false);
        return false;
      }
      const cssToApply = this.isTvPlatform() ? this.stripBackdropFilterCss(rawCss) : rawCss;
      let styleEl = document.getElementById('zenplay-ota-css');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'zenplay-ota-css';
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = cssToApply;
      if (rawCss.length > 1000) {
        this.setBaseStylesheetDisabled(true);
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * Applies any OTA CSS/JS patches stored in localStorage from previous OTA updates
   */
  applySavedOTABundle() {
    if (typeof document === 'undefined') return;
    try {
      if (this.isSafeMode()) {
        this.setBaseStylesheetDisabled(false);
        const safeOtaStyle = document.getElementById('zenplay-ota-css');
        if (safeOtaStyle && safeOtaStyle.parentNode) {
          safeOtaStyle.parentNode.removeChild(safeOtaStyle);
        }
        return;
      }

      const bundle = this.getSavedBundle();
      if (!this.isSavedBundleActive(bundle)) {
        this.setBaseStylesheetDisabled(false);
        const existingOtaStyle = document.getElementById('zenplay-ota-css');
        if (existingOtaStyle && existingOtaStyle.parentNode) {
          existingOtaStyle.parentNode.removeChild(existingOtaStyle);
        }
        return;
      }

      const signature = this.getBundleSignature(bundle);
      if (this._appliedBundleSignature === signature) return;
      const jsSig = [
        bundle.version || '',
        bundle.updatedAt || 0,
        bundle.jsPatch ? bundle.jsPatch.length : 0
      ].join('|');
      this._appliedBundleSignature = signature;

      if (bundle.cssPatch || bundle.cssGlassPatch) {
        this.applyThemeStylesheet();
        if (this.app && typeof this.app.updateVideoSurfacePosition === 'function') {
          setTimeout(() => this.app.updateVideoSurfacePosition(true), 60);
        }
      } else {
        this.setBaseStylesheetDisabled(false);
      }

      if (bundle.jsPatch && this._appliedJsSignature !== jsSig) {
        this._appliedJsSignature = jsSig;
        try {
          const fn = new Function(bundle.jsPatch);
          fn();
        } catch (jsErr) {
          console.warn('OTA jsPatch execution warning:', jsErr);
        }
      }
    } catch (e) {}
  }

  /**
   * Computes startup OTA network deferral delay:
   * - 6500ms on real LG webOS / Smart TV hardware so cold boot avoids network/JSON contention
   *   while first HLS frame, M3U lineup, and UI settle
   * - Fast 650ms on local loopback / automated WebDriver hosts so E2E suites run fast
   */
  getStartupCheckDelayMs() {
    try {
      if (typeof window !== 'undefined' && typeof window.__ZENPLAY_OTA_STARTUP_DELAY_MS === 'number') {
        return Math.max(0, window.__ZENPLAY_OTA_STARTUP_DELAY_MS);
      }
      const isAutomatedOrLoopback =
        typeof window !== 'undefined' &&
        (
          (typeof navigator !== 'undefined' && navigator.webdriver === true) ||
          (window.location && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost'))
        );
      if (isAutomatedOrLoopback) {
        return 650;
      }
      if (this.isTvPlatform()) {
        return 6500;
      }
    } catch (e) {}
    return 2200;
  }

  /**
   * Startup OTA lifecycle:
   * 1. Update all version badges and channel controls on screen
   * 2. If an OTA update just completed before reload, show the "Updated Successfully!" popup
   * 3. Defer background cloud OTA manifest check (6500ms on webOS/TV to eliminate boot contention)
   * 4. Poll once for any pending Phone/PC M3U cloud pushes
   */
  initStartupChecks() {
    this.ensureOTAChannelControlsDOM();
    this.updateVersionBadgesUI();
    this.renderPairingQR();

    if (this.isSafeMode()) {
      return;
    }

    // Check if an OTA update was just installed
    try {
      const justUpdatedRaw = localStorage.getItem(OTA_STORAGE_KEYS.JUST_UPDATED_INFO);
      if (justUpdatedRaw) {
        localStorage.removeItem(OTA_STORAGE_KEYS.JUST_UPDATED_INFO);
        const info = JSON.parse(justUpdatedRaw);
        if (info && info.version) {
          setTimeout(() => {
            this.showOTASuccessPopup(info);
          }, 350);
          return;
        }
      }
    } catch (e) {}

    if (this.otaAutoTimer) {
      clearTimeout(this.otaAutoTimer);
      this.otaAutoTimer = null;
    }
    const startupDelayMs = this.getStartupCheckDelayMs();
    this.otaAutoTimer = setTimeout(() => {
      this.otaAutoTimer = null;
      this.checkForOTAUpdate(false, false);
      this.pollCloudM3UPush(true);
    }, startupDelayMs);
  }

  getManifestCandidateUrls() {
    try {
      const custom = localStorage.getItem(OTA_STORAGE_KEYS.CUSTOM_OTA_URL);
      if (custom && custom.trim()) return [custom.trim()];
    } catch (e) {}

    const ts = Date.now();
    return [
      OTA_GIST_RAW_BASE + '/ota-manifest.json?t=' + ts,
      OTA_GITHUB_RAW_STABLE + '?t=' + ts
    ];
  }

  getManifestUrl() {
    return this.getManifestCandidateUrls()[0];
  }

  fetchManifestJson(url) {
    const isAndroidVirtualOrigin =
      typeof window !== 'undefined' &&
      window.location &&
      window.location.hostname === 'appassets.androidplatform.net' &&
      /^https?:\/\//i.test(url) &&
      url.indexOf('https://appassets.androidplatform.net/') !== 0;

    return fetch(url, { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .catch((err) => {
        if (!isAndroidVirtualOrigin) throw err;
        const proxyUrl = 'https://appassets.androidplatform.net/__proxy__?url=' + encodeURIComponent(url);
        return fetch(proxyUrl, { cache: 'no-store' }).then((proxyRes) => {
          if (!proxyRes.ok) throw new Error('Proxy HTTP ' + proxyRes.status);
          return proxyRes.json();
        });
      });
  }

  fetchManifestWithFallback() {
    const urls = this.getManifestCandidateUrls();
    let idx = 0;

    const tryNext = (lastErr) => {
      if (idx >= urls.length) {
        return Promise.reject(lastErr || new Error('No OTA manifest endpoint succeeded'));
      }
      const url = urls[idx++];
      return this.fetchManifestJson(url).then((manifest) => {
        if (!manifest || !manifest.version) {
          throw new Error('Invalid manifest payload');
        }
        return manifest;
      }).catch((err) => tryNext(err));
    };

    return tryNext(null);
  }

  checkForOTAUpdate(manualTrigger) {
    if (this.otaAutoTimer) {
      clearTimeout(this.otaAutoTimer);
      this.otaAutoTimer = null;
    }
    if (manualTrigger) {
      this.app.showToast('בודק עדכוני OTA מול שרת הענן...');
    }

    return this.fetchManifestWithFallback()
      .then((manifest) => {
        if (!manifest || !manifest.version) {
          if (manualTrigger) this.app.showToast('לא נמצא מניפסט עדכון בשרת');
          return null;
        }

        const currentVer = this.getRunningVersion();
        const isNewer = this.compareSemver(manifest.version, currentVer) > 0;

        if (isNewer) {
          this.pendingManifest = manifest;
          if (this.isAutoOtaEnabled()) {
            this.performOTAUpdate(manifest, { autoSilent: true });
          } else {
            this.showOTAUpdateAvailablePopup(manifest, currentVer);
          }
          return manifest;
        }

        if (manualTrigger) {
          this.app.showToast('האפליקציה מעודכנת לגרסה האחרונה (v' + currentVer + ') ✓');
        }
        return null;
      })
      .catch((err) => {
        console.warn('OTA check warning:', err);
        if (manualTrigger) {
          this.app.showToast('האפליקציה בגרסה v' + this.getRunningVersion() + ' (שרת OTA לא זמין כעת)');
        }
        return null;
      });
  }

  showOTAUpdateAvailablePopup(manifest, currentVer) {
    if (this.app && this.app.mode === 'DISCLAIMER') {
      this._pendingUpdateAvailable = { manifest: manifest, currentVer: currentVer };
      return;
    }

    const modal = document.getElementById('ota-modal');
    if (!modal) return;

    if (this.app && typeof this.app.cancelAutoFullscreen === 'function') {
      this.app.cancelAutoFullscreen();
    }

    const settingsModal = document.getElementById('settings-modal');
    if (settingsModal && !settingsModal.classList.contains('hidden')) {
      settingsModal.classList.add('hidden');
      this.stopCloudSyncPolling();
    }

    this.app.previousModeBeforeModal = this.app.mode === 'FULLSCREEN' ? 'FULLSCREEN' : 'BROWSE';
    this.app.mode = 'OTA';

    const fromLabel = 'v' + currentVer;
    const toLabel = 'v' + manifest.version;

    const badgeEl = document.getElementById('ota-modal-badge');
    const titleEl = document.getElementById('ota-modal-title');
    const verCompareEl = document.getElementById('ota-version-compare');
    const notesListEl = document.getElementById('ota-release-notes');
    const progressWrap = document.getElementById('ota-progress-wrap');
    const btnConfirm = document.getElementById('btn-ota-confirm');
    const btnLater = document.getElementById('btn-ota-later');

    if (badgeEl) {
      badgeEl.textContent = 'עדכון גרסה חדש זמין (OTA)';
      badgeEl.className = 'ota-status-pill pill-available';
    }
    if (titleEl) {
      titleEl.textContent = manifest.title || ('גרסה חדשה זמינה: ' + toLabel);
    }
    if (verCompareEl) {
      verCompareEl.textContent = 'פעיל כעת: ' + fromLabel + '   ⬅   יעד: ' + toLabel;
    }
    if (notesListEl) {
      notesListEl.innerHTML = '';
      const notes = Array.isArray(manifest.releaseNotes)
        ? manifest.releaseNotes
        : ['שיפורי ביצועים, יציבות שידור ועדכוני ממשק חדשים.'];
      notes.forEach((line) => {
        const li = document.createElement('li');
        li.textContent = '• ' + line;
        notesListEl.appendChild(li);
      });
    }
    if (progressWrap) progressWrap.classList.add('hidden');
    if (btnConfirm) {
      btnConfirm.textContent = 'עדכן עכשיו לגרסה ' + toLabel + ' (OK)';
      btnConfirm.onclick = () => this.performOTAUpdate(manifest);
    }
    if (btnLater) {
      btnLater.classList.remove('hidden');
      btnLater.onclick = () => this.closeOTAModal();
    }

    modal.classList.remove('hidden');
    this.app.updateVideoSurfacePosition();
    if (btnConfirm) {
      this.app.setFocusedElementFast(btnConfirm);
    }
  }

  _commitAndApplyOTABundle(manifest, previousVer) {
    try {
      const baseVer = this.getBaseBundleVersion();
      const sha = manifest.bundleSha256 || manifest.sha256 || '';
      localStorage.setItem(OTA_STORAGE_KEYS.INSTALLED_VERSION, manifest.version);
      localStorage.setItem(OTA_STORAGE_KEYS.INSTALLED_CHANNEL, 'stable');
      localStorage.setItem(OTA_STORAGE_KEYS.UPDATE_CHANNEL, 'stable');
      localStorage.setItem(OTA_STORAGE_KEYS.LAST_BASE_BUNDLE_VERSION, baseVer);
      this.saveInstalledMeta(manifest.version, 'stable', sha);
      this.saveInstalledBundleSafe({
        version: manifest.version,
        channel: 'stable',
        bundleSha256: sha,
        baseBundleVersion: baseVer,
        appliedOnBaseVersion: baseVer,
        updatedAt: Date.now(),
        cssPatch: manifest.cssPatch || '',
        cssGlassPatch: manifest.cssGlassPatch || '',
        jsPatch: manifest.jsPatch || ''
      });
      localStorage.setItem(
        OTA_STORAGE_KEYS.JUST_UPDATED_INFO,
        JSON.stringify({
          version: manifest.version,
          channel: 'stable',
          previousVersion: previousVer,
          title: manifest.title || ('האפליקציה עודכנה לגרסה v' + manifest.version),
          releaseNotes: manifest.releaseNotes || []
        })
      );
    } catch (e) {}

    this.applySavedOTABundle();
    this.updateVersionBadgesUI();
    if (this.app && typeof this.app.updateVideoSurfacePosition === 'function') {
      this.app.updateVideoSurfacePosition(true);
    }

    try {
      localStorage.removeItem(OTA_STORAGE_KEYS.JUST_UPDATED_INFO);
    } catch (e) {}

    return {
      version: manifest.version,
      channel: 'stable',
      previousVersion: previousVer,
      title: manifest.title,
      releaseNotes: manifest.releaseNotes
    };
  }

  performOTAUpdate(manifest, options) {
    if (!manifest || this._isInstallingOta) return;
    this._isInstallingOta = true;

    const previousVer = this.getRunningVersion();
    const autoSilent = Boolean(options && options.autoSilent);

    if (autoSilent) {
      try {
        const info = this._commitAndApplyOTABundle(manifest, previousVer);
        this.showOTASuccessPopup(info);
      } finally {
        this._isInstallingOta = false;
      }
      return;
    }

    const progressWrap = document.getElementById('ota-progress-wrap');
    const progressFill = document.getElementById('ota-progress-fill');
    const progressText = document.getElementById('ota-progress-text');
    const btnConfirm = document.getElementById('btn-ota-confirm');
    const btnLater = document.getElementById('btn-ota-later');

    if (progressWrap) progressWrap.classList.remove('hidden');
    if (btnLater) btnLater.classList.add('hidden');
    if (btnConfirm) btnConfirm.textContent = 'מוריד ומחיל עדכון OTA...';

    let pct = 20;
    if (progressFill) progressFill.style.width = pct + '%';
    if (progressText) progressText.textContent = 'מוריד חבילת עדכון v' + manifest.version + '... (20%)';

    const stepTimer = setInterval(() => {
      pct = Math.min(95, pct + 25);
      if (progressFill) progressFill.style.width = pct + '%';
      if (progressText) progressText.textContent = 'מתקין רכיבי מערכת ומעדכן ממשק... (' + pct + '%)';
    }, 220);

    setTimeout(() => {
      try {
        clearInterval(stepTimer);
        if (progressFill) progressFill.style.width = '100%';
        if (progressText) progressText.textContent = 'העדכון הושלם (100%)!';

        const info = this._commitAndApplyOTABundle(manifest, previousVer);
        this.showOTASuccessPopup(info);
      } finally {
        this._isInstallingOta = false;
      }
    }, 750);
  }

  flushPendingChangelog() {
    if (this.app && this.app.mode === 'DISCLAIMER') return false;
    if (this._pendingChangelogInfo) {
      const info = this._pendingChangelogInfo;
      this._pendingChangelogInfo = null;
      this.showOTASuccessPopup(info);
      return true;
    }
    if (this._pendingUpdateAvailable) {
      const pending = this._pendingUpdateAvailable;
      this._pendingUpdateAvailable = null;
      this.showOTAUpdateAvailablePopup(pending.manifest, pending.currentVer);
      return true;
    }
    return false;
  }

  showOTASuccessPopup(info) {
    if (!info) return;
    if (this.app && this.app.mode === 'DISCLAIMER') {
      this._pendingChangelogInfo = info;
      return;
    }

    const modal = document.getElementById('ota-modal');
    if (!modal) return;

    if (this.app && typeof this.app.cancelAutoFullscreen === 'function') {
      this.app.cancelAutoFullscreen();
    }

    const settingsModal = document.getElementById('settings-modal');
    if (settingsModal && !settingsModal.classList.contains('hidden')) {
      settingsModal.classList.add('hidden');
      this.stopCloudSyncPolling();
    }

    if (this.app.mode !== 'OTA') {
      this.app.previousModeBeforeModal = this.app.mode === 'FULLSCREEN' ? 'FULLSCREEN' : 'BROWSE';
    }
    this.app.mode = 'OTA';

    const verLabel = 'v' + info.version;

    const badgeEl = document.getElementById('ota-modal-badge');
    const titleEl = document.getElementById('ota-modal-title');
    const verCompareEl = document.getElementById('ota-version-compare');
    const notesListEl = document.getElementById('ota-release-notes');
    const progressWrap = document.getElementById('ota-progress-wrap');
    const btnConfirm = document.getElementById('btn-ota-confirm');
    const btnLater = document.getElementById('btn-ota-later');

    if (badgeEl) {
      badgeEl.textContent = 'מה חדש בגרסה ✓';
      badgeEl.className = 'ota-status-pill pill-success';
    }
    if (titleEl) {
      titleEl.textContent = 'המערכת התעדכנה אוטומטית לגרסה ' + verLabel;
    }
    if (verCompareEl) {
      verCompareEl.textContent = 'שינויים וחידושים בגרסה ' + verLabel;
    }
    if (notesListEl) {
      notesListEl.innerHTML = '';
      const notes = Array.isArray(info.releaseNotes) && info.releaseNotes.length > 0
        ? info.releaseNotes
        : ['כל שיפורי הגרסה החדשה הופעלו בהצלחה בטלוויזיה.'];
      notes.forEach((line) => {
        const li = document.createElement('li');
        li.textContent = '✓ ' + line;
        notesListEl.appendChild(li);
      });
    }
    if (progressWrap) progressWrap.classList.add('hidden');
    if (btnLater) btnLater.classList.add('hidden');
    if (btnConfirm) {
      btnConfirm.textContent = 'המשך לצפייה (OK)';
      btnConfirm.onclick = () => this.closeOTAModal();
    }

    modal.classList.remove('hidden');
    this.app.updateVideoSurfacePosition();
    if (btnConfirm) {
      this.app.setFocusedElementFast(btnConfirm);
    }
  }

  closeOTAModal() {
    const modal = document.getElementById('ota-modal');
    if (modal) modal.classList.add('hidden');
    if (this.app.previousModeBeforeModal === 'FULLSCREEN') {
      this.app.mode = 'FULLSCREEN';
      this.app.updateVideoSurfacePosition();
      if (typeof this.app.updateStreamStatsOverlay === 'function') {
        this.app.updateStreamStatsOverlay();
      }
    } else {
      this.app.mode = 'BROWSE';
      this.app.focusArea = 'channels';
      this.app.updateVideoSurfacePosition();
      this.app.updateChannelFocusFast();
      if (typeof this.app.scheduleAutoFullscreen === 'function') {
        this.app.scheduleAutoFullscreen();
      }
    }
  }

  /* --------------------------------------------------------------------------
     4-Digit Cloud M3U Push Polling (Phone QR / PC Studio -> TV)
     Adaptive backoff: 4s -> 8s -> 15s when idle; hard-stop outside Sources tab
     -------------------------------------------------------------------------- */

  _isSourcesTabActive() {
    if (!this.app || this.app.mode !== 'SETTINGS') return false;
    if (this.app.activeSettingsTab && this.app.activeSettingsTab !== 'sources') {
      return false;
    }
    if (typeof document !== 'undefined') {
      const settingsModal = document.getElementById('settings-modal');
      if (settingsModal && settingsModal.classList.contains('hidden')) {
        return false;
      }
      const sourcesPanel = document.getElementById('settings-tab-sources');
      if (sourcesPanel && sourcesPanel.classList.contains('hidden')) {
        return false;
      }
    }
    return true;
  }

  _getAdaptivePollDelayMs(step) {
    if (step < 2) return 4000;
    if (step < 4) return 8000;
    return 15000;
  }

  _scheduleNextCloudPoll() {
    if (this.cloudPollTimer) {
      clearTimeout(this.cloudPollTimer);
      this.cloudPollTimer = null;
    }
    if (!this._isSourcesTabActive()) {
      this.stopCloudSyncPolling();
      return;
    }
    const delayMs = this._getAdaptivePollDelayMs(this._cloudPollStep || 0);
    this.cloudPollTimer = setTimeout(() => {
      this.cloudPollTimer = null;
      if (!this._isSourcesTabActive()) {
        this.stopCloudSyncPolling();
        return;
      }
      this._cloudPollStep = (this._cloudPollStep || 0) + 1;
      this.pollCloudM3UPush(true).then((applied) => {
        if (applied) {
          this._cloudPollStep = 0;
        }
        if (this._isSourcesTabActive()) {
          this._scheduleNextCloudPoll();
        } else {
          this.stopCloudSyncPolling();
        }
      });
    }, delayMs);
  }

  startCloudSyncPolling() {
    this._ensureOtaRuntimeState();
    this.stopCloudSyncPolling();
    this._bindSettingsTabPollGuard();
    this.renderPairingQR();

    if (!this._isSourcesTabActive()) {
      return;
    }
    this._cloudPollStep = 0;
    this.pollCloudM3UPush(true);
    this._scheduleNextCloudPoll();
  }

  stopCloudSyncPolling() {
    if (this.cloudPollTimer) {
      clearTimeout(this.cloudPollTimer);
      clearInterval(this.cloudPollTimer);
      this.cloudPollTimer = null;
    }
    this._cloudPollStep = 0;
  }

  pollCloudM3UPush(silent) {
    if (!silent) {
      this._cloudPollStep = 0;
    }
    if (silent && this._cloudPollInFlight) {
      return Promise.resolve(false);
    }
    this._cloudPollInFlight = true;

    const topic = 'zenplay_iptv_tv_' + this.pairingCode.toLowerCase();
    const url = 'https://ntfy.sh/' + topic + '/json?poll=1&since=30m';

    if (!silent) {
      this.app.showToast('בודק משלוחי M3U מהטלפון/מחשב (קוד ' + this.pairingCode + ')...');
    }

    return fetch(url, { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then((ndjson) => {
        this._cloudPollInFlight = false;
        if (!ndjson || !ndjson.trim()) {
          if (!silent) this.app.showToast('ממתין למשלוח מהטלפון/מחשב (קוד ' + this.pairingCode + ')');
          return false;
        }
        const lines = ndjson.trim().split(/\r?\n/);
        let latestPayload = null;
        let latestId = '';

        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const evt = JSON.parse(lines[i]);
            if (evt && evt.event === 'message' && evt.message) {
              const data = JSON.parse(evt.message);
              if (data && data.type === 'ZENPLAY_M3U_PUSH' && Array.isArray(data.sources)) {
                latestPayload = data;
                latestId = evt.id || String(data.timestamp || '');
                break;
              }
            }
          } catch (e) {}
        }

        const lastProcessed = localStorage.getItem(OTA_STORAGE_KEYS.LAST_CLOUD_MSG_ID);
        if (latestPayload && latestId && latestId !== lastProcessed) {
          localStorage.setItem(OTA_STORAGE_KEYS.LAST_CLOUD_MSG_ID, latestId);
          this.applyCloudM3UPush(latestPayload);
          return true;
        } else if (!silent) {
          this.app.showToast('לא נמצא משלוח חדש מהטלפון (קוד ' + this.pairingCode + ')');
        }
        return false;
      })
      .catch(() => {
        this._cloudPollInFlight = false;
        return false;
      });
  }

  applyCloudM3UPush(payload) {
    if (!payload || !Array.isArray(payload.sources) || payload.sources.length === 0) return;

    this.app.store.sources = payload.sources;
    this.app.store.saveSources();

    if (payload.overrides && typeof payload.overrides === 'object') {
      this.app.store.overrides = payload.overrides;
      this.app.store.saveOverrides();
    }

    if (payload.epgUrl && payload.epgUrl.trim()) {
      localStorage.setItem(STORAGE_KEYS.EPG_URL, payload.epgUrl.trim());
      const epgInput = document.getElementById('epg-url-input');
      if (epgInput) epgInput.value = payload.epgUrl.trim();
      this.app.epg.loadEPG(payload.epgUrl.trim(), () => this.app.refreshVisibleEPGLabels(), true);
    }

    this.app.renderSourcesManagerList();
    this.app.refreshAllSources(false);
    if (this.app.mode === 'SETTINGS') {
      this.app.closeModals();
    }
    this.app.showToast('התקבלו ' + payload.sources.length + ' מקורות M3U מהטלפון/מחשב! טוען ערוצים...');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { QRCodeGenerator, OTACloudManager, APP_BUNDLE_VERSION, APP_BUNDLE_CHANNEL };
}
