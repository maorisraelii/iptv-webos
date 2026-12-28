/**
 * Ultra-Fast Polyfills & Zero-Delay Bootstrapper for LG webOS TV (webOS 4.64 Chromium 53 & webOS 5.0+) & Android TV
 */

if (typeof window !== 'undefined' && !window.__ZENPLAY_BOOT_TS) {
  window.__ZENPLAY_BOOT_TS = Date.now();
}

(function initWebOSPolyfills() {
  if (!String.prototype.padStart) {
    String.prototype.padStart = function padStart(targetLength, padString) {
      targetLength = targetLength >> 0;
      padString = String(typeof padString !== 'undefined' ? padString : ' ');
      if (this.length > targetLength) {
        return String(this);
      } else {
        targetLength = targetLength - this.length;
        if (targetLength > padString.length) {
          padString += padString.repeat(targetLength / padString.length);
        }
        return padString.slice(0, targetLength) + String(this);
      }
    };
  }

  if (window.NodeList && !NodeList.prototype.forEach) {
    NodeList.prototype.forEach = Array.prototype.forEach;
  }
})();

(function initFastBoot() {
  var splashDismissed = false;
  var safetyTimer = null;

  function detectPlatformAndSafeMode() {
    try {
      var search = window.location && window.location.search ? window.location.search : '';
      if (/[?&]safeMode=1(?:&|#|$)/.test(search)) {
        window.__IPTV_SAFE_MODE = true;
      }
      var ua = (navigator && navigator.userAgent) ? navigator.userAgent : '';
      var isWebOS =
        Boolean(window.webOSSystem || window.PalmSystem || window.webOS) ||
        /Web0S|webOS|LG NetCast/i.test(ua);
      var isAndroidTv =
        Boolean(window.__IPTV_ANDROID_TV) ||
        Boolean(window.AndroidTvHost) ||
        (window.location && window.location.hostname === 'appassets.androidplatform.net') ||
        (/Android/i.test(ua) && /TV|AFT|SHIELD|BRAVIA|Chromecast|SmartTV|GoogleTV/i.test(ua));
      var isTv = isWebOS || isAndroidTv;

      var doc = document.documentElement;
      if (doc) {
        if (isTv) doc.classList.add('tv-platform');
        if (isWebOS) {
          doc.classList.add('platform-webos');
          doc.classList.add('webos-device');
        }
        if (isAndroidTv) doc.classList.add('platform-androidtv');
        if (window.__IPTV_SAFE_MODE) doc.classList.add('safe-mode');
      }
      window.__IPTV_IS_TV = isTv;
      window.__IPTV_IS_WEBOS = isWebOS;
      window.__IPTV_IS_ANDROID_TV = isAndroidTv;
    } catch (e) {}
  }
  detectPlatformAndSafeMode();

  var lastAppliedZoom = null;
  var lastViewportW = 0;
  var resizeDebounceTimer = null;

  function applyTvViewportScale() {
    try {
      var docEl = document.documentElement;
      if (!docEl) return;
      var ua = (navigator && navigator.userAgent) ? navigator.userAgent : '';
      var isIpad = /iPad/i.test(ua) || Boolean(navigator && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      var isMobileTouch = /iPhone|iPod|Android.*Mobile|Mobile/i.test(ua) || isIpad || Boolean(navigator && navigator.maxTouchPoints > 1 && (window.innerWidth || 0) >= 700);
      if (
        (docEl.classList && (docEl.classList.contains('mobile-phone-ui') || docEl.classList.contains('tablet-touch-ui'))) ||
        window.__IPTV_IS_MOBILE_PHONE ||
        window.__IPTV_IS_TABLET_TOUCH ||
        (!window.__IPTV_IS_TV && isMobileTouch)
      ) {
        if (lastAppliedZoom !== '' || docEl.style.zoom) {
          lastAppliedZoom = '';
          docEl.style.zoom = '';
        }
        return;
      }
      var w = window.innerWidth || docEl.clientWidth || 0;
      if (w <= 0 || w === lastViewportW) return;
      lastViewportW = w;
      var nextZoom = w < 1800 ? String(w / 1920) : '';
      if (nextZoom !== lastAppliedZoom) {
        lastAppliedZoom = nextZoom;
        docEl.style.zoom = nextZoom;
      }
    } catch (e) {}
  }

  function scheduleTvViewportScale() {
    if (resizeDebounceTimer) {
      clearTimeout(resizeDebounceTimer);
    }
    resizeDebounceTimer = setTimeout(function () {
      resizeDebounceTimer = null;
      applyTvViewportScale();
    }, 120);
  }

  window.applyTvViewportScale = applyTvViewportScale;
  applyTvViewportScale();
  window.addEventListener('load', applyTvViewportScale);
  window.addEventListener('resize', scheduleTvViewportScale);

  // LG webOS background relaunch foregrounding guard:
  // If an already-installed IPK has handlesRelaunch: true in appinfo.json, clicking the Home
  // icon while the app is open in the background fires webOSRelaunch and requires explicit
  // webOSSystem.activate() (webOS 5+) / PalmSystem.activate() (webOS 4.x) to surface the window.
  function activateWebOSForeground() {
    try {
      if (window.webOSSystem && typeof window.webOSSystem.activate === 'function') {
        window.webOSSystem.activate();
      } else if (window.PalmSystem && typeof window.PalmSystem.activate === 'function') {
        window.PalmSystem.activate();
      }
    } catch (e) {}
    try {
      window.focus();
    } catch (e) {}
  }
  window.__IPTV_ACTIVATE_WEBOS = activateWebOSForeground;
  document.addEventListener('webOSRelaunch', function () {
    if (window.app && typeof window.app.handleWebOSRelaunch === 'function') {
      return;
    }
    activateWebOSForeground();
    try {
      if (document.body && document.activeElement !== document.body) {
        document.body.focus();
      }
    } catch (e) {}
  });

  function dismissBootSplash() {
    if (splashDismissed) return;
    splashDismissed = true;
    if (safetyTimer) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    var now = Date.now();
    window.__ZENPLAY_SPLASH_DISMISSED_TS = now;
    if (window.__ZENPLAY_BOOT_TS && typeof window.__ZENPLAY_BOOT_READY_MS !== 'number') {
      window.__ZENPLAY_BOOT_READY_MS = Math.max(0, now - window.__ZENPLAY_BOOT_TS);
    }

    // Immediate zero-reflow opacity + display teardown without secondary layout-thrashing timers
    var splash = document.getElementById('boot-splash');
    if (splash) {
      splash.style.opacity = '0';
      splash.style.pointerEvents = 'none';
      splash.style.display = 'none';
      splash.classList.add('fade-out');
      splash.classList.add('hidden');
      splash.setAttribute('aria-hidden', 'true');
    }

    if (window.app && typeof window.app.updateVideoSurfacePosition === 'function') {
      try {
        window.app.updateVideoSurfacePosition(true);
      } catch (e) {}
    }
    if (!window.__IPTV_APP_READY_NOTIFIED && window.AndroidTvHost && typeof window.AndroidTvHost.notifyAppReady === 'function') {
      window.__IPTV_APP_READY_NOTIFIED = true;
      try {
        window.AndroidTvHost.notifyAppReady();
      } catch (e) {}
    }
    try {
      window.focus();
      if (document.body && document.activeElement !== document.body) {
        document.body.focus();
      }
    } catch (e) {}
  }

  window.dismissBootSplash = dismissBootSplash;

  function checkAndBoot() {
    safetyTimer = setTimeout(function () {
      dismissBootSplash();
    }, 3500);

    var remoteUrl = '';
    try {
      remoteUrl = localStorage.getItem('zenplay_iptv_remote_url') || '';
      if (remoteUrl.indexOf('maorisraelii.github.io') !== -1) {
        localStorage.removeItem('zenplay_iptv_remote_url');
        remoteUrl = '';
      }
    } catch (e) {}

    if (remoteUrl && remoteUrl.trim() && window.location.href.indexOf(remoteUrl) !== 0) {
      fetch(remoteUrl, { method: 'HEAD', cache: 'no-cache' })
        .then(function (res) {
          if (res.ok || res.status < 400) {
            window.location.replace(remoteUrl);
          }
        })
        .catch(function () {});
    }
  }

  checkAndBoot();
})();
