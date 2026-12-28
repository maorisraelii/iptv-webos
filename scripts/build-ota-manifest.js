/**
 * Builds a complete, self-contained OTA Manifest (ota-manifest.json)
 * that embeds 100% of the current CSS (css/style.css & css/theme-glass.css) and JS classes
 * (M3UParser, LineupStore, EPGService, VideoPlayer, RemoteController, OTACloudManager, IPTVApp)
 * with lexer-safe JS comment/whitespace/template-HTML stripping, CSS minification & brace/compat
 * validation, and v5.8.0 DOM fallback injectors (including #settings-tab-turbo) for legacy shells.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const appInfo = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'appinfo.json'), 'utf8'));
const version = appInfo.version;
const channel = 'stable';

/**
 * Compacts redundant multi-space indentation inside template HTML literal chunks
 * while preserving non-HTML template strings and ${expr} boundaries intact.
 */
function compactTemplateHtmlChunk(rawChunk) {
  if (!rawChunk || rawChunk.length < 4) return rawChunk;
  const openDelim = rawChunk.charAt(0);
  const closeDelim = rawChunk.slice(-2) === '${' ? '${' : rawChunk.slice(-1);
  const inner = rawChunk.slice(1, rawChunk.length - closeDelim.length);
  if (!/<[a-zA-Z!/]/.test(inner)) {
    return rawChunk;
  }
  const compacted = inner
    .replace(/>[ \t]*\r?\n[ \t]*</g, '><')
    .replace(/\r?\n[ \t]+/g, ' ');
  return openDelim + compacted + closeDelim;
}

/**
 * Strips CSS comments and redundant structural whitespace while preserving calc() +/- spaces
 * and selector combinators so cssPatch / cssGlassPatch use minimal webOS localStorage & parse time.
 */
function minifyCssSafe(rawCss) {
  if (!rawCss || typeof rawCss !== 'string') return '';
  return rawCss
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,])\s*/g, '$1')
    .replace(/:\s+/g, ':')
    .replace(/;\}/g, '}')
    .trim();
}

/**
 * Lexer-safe JavaScript comment & redundant whitespace stripper:
 * Preserves string literals, template literals (${expr}), and regex literals (/.../)
 * while stripping // and /* ... *\/ comments, compacting HTML template indentation,
 * and collapsing redundant indentation/blank lines.
 */
function stripJsCommentsAndWhitespace(src) {
  if (!src || typeof src !== 'string') return '';
  const len = src.length;
  const out = [];
  let i = 0;
  let canStartRegex = true;
  let inLineStart = true;
  let lastWord = '';
  const templateBraceDepths = [];

  const regexKeywords = {
    'return': true, 'throw': true, 'case': true, 'delete': true, 'void': true,
    'typeof': true, 'in': true, 'instanceof': true, 'new': true, 'else': true,
    'do': true, 'await': true, 'yield': true, 'export': true, 'of': true
  };

  function isIdentStart(ch) {
    return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95 || ch === 36;
  }
  function isIdentPart(ch) {
    return isIdentStart(ch) || (ch >= 48 && ch <= 57);
  }

  while (i < len) {
    const c = src.charCodeAt(i);

    // Line comment //
    if (c === 47 && i + 1 < len && src.charCodeAt(i + 1) === 47) {
      i += 2;
      while (i < len && src.charCodeAt(i) !== 10) i++;
      continue;
    }

    // Block comment /* ... */
    if (c === 47 && i + 1 < len && src.charCodeAt(i + 1) === 42) {
      i += 2;
      let hadNewline = false;
      while (i < len) {
        if (src.charCodeAt(i) === 10) hadNewline = true;
        if (src.charCodeAt(i) === 42 && i + 1 < len && src.charCodeAt(i + 1) === 47) {
          i += 2;
          break;
        }
        i++;
      }
      if (hadNewline) {
        if (!inLineStart) {
          out.push('\n');
          inLineStart = true;
        }
      } else if (!inLineStart && out.length > 0 && out[out.length - 1] !== ' ' && out[out.length - 1] !== '\n') {
        out.push(' ');
      }
      continue;
    }

    // Single or double quoted string
    if (c === 34 || c === 39) {
      const quote = c;
      const start = i++;
      while (i < len) {
        const sc = src.charCodeAt(i);
        if (sc === 92) { // backslash
          i += 2;
          continue;
        }
        if (sc === quote) {
          i++;
          break;
        }
        i++;
      }
      out.push(src.slice(start, i));
      inLineStart = false;
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    // Template literal `...`
    if (c === 96) {
      const start = i++;
      let closed = false;
      while (i < len) {
        const tc = src.charCodeAt(i);
        if (tc === 92) {
          i += 2;
          continue;
        }
        if (tc === 36 && i + 1 < len && src.charCodeAt(i + 1) === 123) { // ${
          i += 2;
          out.push(compactTemplateHtmlChunk(src.slice(start, i)));
          templateBraceDepths.push(1);
          inLineStart = false;
          canStartRegex = true;
          lastWord = '';
          closed = true;
          break;
        }
        if (tc === 96) {
          i++;
          out.push(compactTemplateHtmlChunk(src.slice(start, i)));
          inLineStart = false;
          canStartRegex = false;
          lastWord = '';
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        out.push(src.slice(start));
        break;
      }
      continue;
    }

    // Continue template literal after closing } of ${expr}
    if (c === 125 && templateBraceDepths.length > 0) {
      const top = templateBraceDepths[templateBraceDepths.length - 1] - 1;
      if (top === 0) {
        templateBraceDepths.pop();
        const start = i++;
        let closed = false;
        while (i < len) {
          const tc = src.charCodeAt(i);
          if (tc === 92) {
            i += 2;
            continue;
          }
          if (tc === 36 && i + 1 < len && src.charCodeAt(i + 1) === 123) {
            i += 2;
            out.push(compactTemplateHtmlChunk(src.slice(start, i)));
            templateBraceDepths.push(1);
            inLineStart = false;
            canStartRegex = true;
            lastWord = '';
            closed = true;
            break;
          }
          if (tc === 96) {
            i++;
            out.push(compactTemplateHtmlChunk(src.slice(start, i)));
            inLineStart = false;
            canStartRegex = false;
            lastWord = '';
            closed = true;
            break;
          }
          i++;
        }
        if (!closed) {
          out.push(src.slice(start));
          break;
        }
        continue;
      }
      templateBraceDepths[templateBraceDepths.length - 1] = top;
    } else if (c === 123 && templateBraceDepths.length > 0) {
      templateBraceDepths[templateBraceDepths.length - 1]++;
    }

    // Regex literal /.../
    if (c === 47 && canStartRegex) {
      const start = i++;
      let inClass = false;
      while (i < len) {
        const rc = src.charCodeAt(i);
        if (rc === 92) {
          i += 2;
          continue;
        }
        if (rc === 91) { // '['
          inClass = true;
        } else if (rc === 93) { // ']'
          inClass = false;
        } else if (rc === 47 && !inClass) {
          i++;
          while (i < len && isIdentPart(src.charCodeAt(i))) i++;
          break;
        } else if (rc === 10 || rc === 13) {
          break;
        }
        i++;
      }
      out.push(src.slice(start, i));
      inLineStart = false;
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    // Newlines (\r / \n)
    if (c === 13 || c === 10) {
      if (c === 13 && i + 1 < len && src.charCodeAt(i + 1) === 10) i++;
      i++;
      while (out.length > 0 && out[out.length - 1] === ' ') {
        out.pop();
      }
      if (out.length > 0 && out[out.length - 1] !== '\n') {
        out.push('\n');
      }
      inLineStart = true;
      continue;
    }

    // Horizontal whitespace
    if (c === 32 || c === 9 || c === 11 || c === 12) {
      while (i < len) {
        const wc = src.charCodeAt(i);
        if (wc !== 32 && wc !== 9 && wc !== 11 && wc !== 12) break;
        i++;
      }
      if (!inLineStart && out.length > 0 && out[out.length - 1] !== ' ' && out[out.length - 1] !== '\n') {
        out.push(' ');
      }
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(c)) {
      const start = i++;
      while (i < len && isIdentPart(src.charCodeAt(i))) i++;
      const word = src.slice(start, i);
      out.push(word);
      inLineStart = false;
      lastWord = word;
      canStartRegex = Boolean(regexKeywords[word]);
      continue;
    }

    // Numeric literal
    if (c >= 48 && c <= 57) {
      const start = i++;
      while (i < len) {
        const nc = src.charCodeAt(i);
        if ((nc >= 48 && nc <= 57) || (nc >= 65 && nc <= 90) || (nc >= 97 && nc <= 122) || nc === 46 || nc === 95) {
          i++;
        } else {
          break;
        }
      }
      out.push(src.slice(start, i));
      inLineStart = false;
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    // Increment / Decrement operators (++ / --)
    if ((c === 43 || c === 45) && i + 1 < len && src.charCodeAt(i + 1) === c) {
      out.push(src.slice(i, i + 2));
      i += 2;
      inLineStart = false;
      canStartRegex = false;
      lastWord = '';
      continue;
    }

    const chStr = src.charAt(i++);
    out.push(chStr);
    inLineStart = false;
    lastWord = '';
    if (c === 41 || c === 93) { // ')' or ']'
      canStartRegex = false;
    } else {
      canStartRegex = true;
    }
  }

  return out.join('').trim();
}

function extractClassBody(filePath, originalClassName, otaClassName) {
  let code = fs.readFileSync(path.join(process.cwd(), filePath), 'utf8');
  // Remove module.exports and DOMContentLoaded/boot bootstrap at bottom
  code = code.replace(/^if\s*\(\s*typeof\s+module\s*!==\s*'undefined'[\s\S]*$/m, '');
  code = code.replace(/^function\s+boot\s*\(\s*\)[\s\S]*$/m, '');
  code = code.replace(/^if\s*\(\s*typeof\s+document\s*!==\s*'undefined'[\s\S]*$/m, '');
  code = code.replace(/window\.addEventListener\s*\(\s*'DOMContentLoaded'[\s\S]*$/m, '');
  // Rename class declaration to Ota* so it doesn't collide with lexical globals inside Function()
  code = code.replace(new RegExp('\\bclass\\s+' + originalClassName + '\\b'), 'class ' + otaClassName);
  return stripJsCommentsAndWhitespace(code);
}

function extractOtaManagerCode() {
  let code = fs.readFileSync(path.join(process.cwd(), 'js/qr-ota.js'), 'utf8');
  code = code.replace(/^if\s*\(\s*typeof\s+module\s*!==\s*'undefined'[\s\S]*$/m, '');
  // Do not shadow outer APP_BUNDLE_VERSION / APP_BUNDLE_CHANNEL inside IIFE so older base hosts can still report their base version
  code = code.replace(/^const\s+APP_BUNDLE_VERSION\s*=.*$/m, '');
  code = code.replace(/^const\s+APP_BUNDLE_CHANNEL\s*=.*$/m, '');
  code = code.replace(/\bclass\s+OTACloudManager\b/, 'class OtaOTACloudManager');
  return stripJsCommentsAndWhitespace(code);
}

const cssContent = minifyCssSafe(
  fs.readFileSync(path.join(process.cwd(), 'css/style.css'), 'utf8')
);

const glassCssPath = path.join(process.cwd(), 'css/theme-glass.css');
const cssGlassContent = fs.existsSync(glassCssPath)
  ? minifyCssSafe(fs.readFileSync(glassCssPath, 'utf8'))
  : '';

const diagCodeRaw = fs.existsSync(path.join(process.cwd(), 'js/diagnostics.js'))
  ? fs
      .readFileSync(path.join(process.cwd(), 'js/diagnostics.js'), 'utf8')
      .replace(/\r?\n\s*if\s*\(\s*typeof\s+module\s*!==\s*'undefined'[\s\S]*$/m, '\n})(typeof window !== "undefined" ? window : globalThis);')
  : '';
const diagCode = stripJsCommentsAndWhitespace(diagCodeRaw);
const m3uCode = extractClassBody('js/m3u-parser.js', 'M3UParser', 'OtaM3UParser');
const storeCode = extractClassBody('js/lineup-store.js', 'LineupStore', 'OtaLineupStore');
const epgCode = extractClassBody('js/epg.js', 'EPGService', 'OtaEPGService');
const playerCode = extractClassBody('js/player.js', 'VideoPlayer', 'OtaVideoPlayer');
const remoteCode = extractClassBody('js/remote.js', 'RemoteController', 'OtaRemoteController');
const otaCode = extractOtaManagerCode();
const appCode = extractClassBody('js/app.js', 'IPTVApp', 'OtaIPTVApp');

const otaRuntimeWrapper = `
(function() {
  try {
    __OTA_MODULES__

    function syncClassProto(TargetClass, SourceClass) {
      if (!TargetClass || !TargetClass.prototype || !SourceClass || !SourceClass.prototype) return;
      var names = Object.getOwnPropertyNames(SourceClass.prototype);
      for (var i = 0; i < names.length; i++) {
        var name = names[i];
        if (name !== 'constructor') {
          try {
            TargetClass.prototype[name] = SourceClass.prototype[name];
          } catch (e) {}
        }
      }
    }

    if (typeof M3UParser !== 'undefined') syncClassProto(M3UParser, OtaM3UParser);
    if (typeof LineupStore !== 'undefined') syncClassProto(LineupStore, OtaLineupStore);
    if (typeof EPGService !== 'undefined') syncClassProto(EPGService, OtaEPGService);
    if (typeof VideoPlayer !== 'undefined') syncClassProto(VideoPlayer, OtaVideoPlayer);
    if (typeof RemoteController !== 'undefined') syncClassProto(RemoteController, OtaRemoteController);
    if (typeof OTACloudManager !== 'undefined') syncClassProto(OTACloudManager, OtaOTACloudManager);
    if (typeof IPTVApp !== 'undefined') syncClassProto(IPTVApp, OtaIPTVApp);

    if (typeof window !== 'undefined') {
      window.__ZENPLAY_OTA_CLASSIC_CSS = ${JSON.stringify(cssContent)};
      window.__ZENPLAY_OTA_GLASS_CSS = ${JSON.stringify(cssGlassContent)};
    }

    function ensureFallbackVodDom(app) {
      if (typeof document === 'undefined') return;
      var headerLeft = document.querySelector('#top-header .header-left');
      var btnGuide = document.getElementById('btn-open-guide');
      if (headerLeft && !document.getElementById('btn-open-vod')) {
        var vodBtn = document.createElement('button');
        vodBtn.id = 'btn-open-vod';
        vodBtn.className = 'top-nav-btn top-nav-btn-vod focusable';
        vodBtn.setAttribute('data-action', 'open-vod');
        vodBtn.innerHTML = '<span>🎬 VOD 7 ימים</span>';
        if (btnGuide && btnGuide.parentNode === headerLeft) {
          headerLeft.insertBefore(vodBtn, btnGuide.nextSibling);
        } else {
          headerLeft.appendChild(vodBtn);
        }
      }
      var vodOpenEl = document.getElementById('btn-open-vod');
      if (vodOpenEl && vodOpenEl.dataset && vodOpenEl.dataset.otaFallbackBound !== '1') {
        vodOpenEl.dataset.otaFallbackBound = '1';
        if (vodOpenEl.dataset.vodBound !== '1') {
          vodOpenEl.addEventListener('click', function() {
            if (typeof app.openGuideModal === 'function') app.openGuideModal('vod');
          });
        }
      }

      if (headerLeft && !document.getElementById('btn-voice-command')) {
        var voiceBtn = document.createElement('button');
        voiceBtn.id = 'btn-voice-command';
        voiceBtn.className = 'top-nav-btn top-nav-btn-voice focusable';
        voiceBtn.setAttribute('data-action', 'voice-command');
        voiceBtn.title = 'פקודה קולית (V)';
        voiceBtn.innerHTML = '<span>🎤 פקודה קולית</span>';
        var btnSettings = document.getElementById('btn-open-settings');
        if (btnSettings && btnSettings.parentNode === headerLeft) {
          headerLeft.insertBefore(voiceBtn, btnSettings);
        } else {
          headerLeft.appendChild(voiceBtn);
        }
      }
      var voiceBtnEl = document.getElementById('btn-voice-command');
      if (voiceBtnEl && voiceBtnEl.dataset && voiceBtnEl.dataset.otaFallbackBound !== '1') {
        voiceBtnEl.dataset.otaFallbackBound = '1';
        if (voiceBtnEl.dataset.voiceBound !== '1') {
          voiceBtnEl.addEventListener('click', function() {
            if (typeof app.startVoiceCommand === 'function') app.startVoiceCommand();
          });
        }
      }

      var guideCard = document.querySelector('#guide-modal .modal-guide-card') || document.querySelector('#guide-modal .modal-card');
      var daysBar = document.getElementById('guide-days-bar');
      if (guideCard && !document.getElementById('guide-scope-bar')) {
        var scopeBar = document.createElement('div');
        scopeBar.id = 'guide-scope-bar';
        scopeBar.className = 'guide-scope-bar';
        scopeBar.innerHTML =
          '<button id="btn-guide-scope-channel" class="guide-scope-btn active focusable" type="button" data-guide-scope="channel">הערוץ הנוכחי</button>' +
          '<button id="btn-guide-scope-vod" class="guide-scope-btn focusable" type="button" data-guide-scope="vod">VOD כל הערוצים — 7 ימים</button>';
        if (daysBar && daysBar.parentNode === guideCard) {
          guideCard.insertBefore(scopeBar, daysBar);
        } else {
          guideCard.appendChild(scopeBar);
        }
      }
      if (guideCard && !document.getElementById('vod-search-bar')) {
        var vodSearchBar = document.createElement('div');
        vodSearchBar.id = 'vod-search-bar';
        vodSearchBar.className = 'vod-search-bar hidden';
        vodSearchBar.innerHTML =
          '<input type="text" id="vod-search-input" class="tv-input vod-search-input focusable" placeholder="חפש תוכנית מ-7 הימים האחרונים..." dir="rtl">' +
          '<button id="btn-vod-only-past" class="vod-filter-btn focusable" type="button">רק שידורים מוקלטים</button>';
        if (daysBar && daysBar.parentNode === guideCard) {
          guideCard.insertBefore(vodSearchBar, daysBar);
        } else {
          guideCard.appendChild(vodSearchBar);
        }
      }
      var scopeChBtn = document.getElementById('btn-guide-scope-channel');
      if (scopeChBtn && scopeChBtn.dataset && scopeChBtn.dataset.otaFallbackBound !== '1') {
        scopeChBtn.dataset.otaFallbackBound = '1';
        if (scopeChBtn.dataset.vodBound !== '1') {
          scopeChBtn.addEventListener('click', function() {
            if (typeof app.setGuideScope === 'function') app.setGuideScope('channel');
          });
        }
      }
      var scopeVodBtn = document.getElementById('btn-guide-scope-vod');
      if (scopeVodBtn && scopeVodBtn.dataset && scopeVodBtn.dataset.otaFallbackBound !== '1') {
        scopeVodBtn.dataset.otaFallbackBound = '1';
        if (scopeVodBtn.dataset.vodBound !== '1') {
          scopeVodBtn.addEventListener('click', function() {
            if (typeof app.setGuideScope === 'function') app.setGuideScope('vod');
          });
        }
      }
      var vodInput = document.getElementById('vod-search-input');
      if (vodInput && vodInput.dataset && vodInput.dataset.otaFallbackBound !== '1') {
        vodInput.dataset.otaFallbackBound = '1';
        if (vodInput.dataset.vodBound !== '1') {
          vodInput.addEventListener('input', function() {
            app.vodSearchQuery = vodInput.value || '';
            if (typeof app.renderVodProgrammes === 'function') app.renderVodProgrammes();
          });
        }
      }
      var vodPastBtn = document.getElementById('btn-vod-only-past');
      if (vodPastBtn && vodPastBtn.dataset && vodPastBtn.dataset.otaFallbackBound !== '1') {
        vodPastBtn.dataset.otaFallbackBound = '1';
        if (vodPastBtn.dataset.vodBound !== '1') {
          vodPastBtn.addEventListener('click', function() {
            if (typeof app.toggleVodOnlyPast === 'function') app.toggleVodOnlyPast();
          });
        }
      }
    }

    function ensureFallbackSleepAndVoiceDom(app) {
      if (typeof document === 'undefined' || !document.body) return;
      if (!document.getElementById('sleep-warning-modal')) {
        var sleepModal = document.createElement('div');
        sleepModal.id = 'sleep-warning-modal';
        sleepModal.className = 'modal-backdrop hidden';
        sleepModal.setAttribute('aria-hidden', 'true');
        sleepModal.innerHTML =
          '<div id="sleep-warning-card" class="modal-card sleep-warning-card">' +
            '<div class="sleep-warning-badge">מצב חיסכון בחשמל</div>' +
            '<h2 class="sleep-warning-title">המסך ייכבה בקרוב עקב חוסר פעילות</h2>' +
            '<p class="sleep-warning-desc">המערכת עומדת לעבור למצב חיסכון בחשמל ולהפסיק את השידור כדי לחסוך באנרגיה ולמנוע צריבת מסך.</p>' +
            '<div class="sleep-countdown-row">' +
              '<span id="sleep-countdown-sec" class="sleep-countdown-sec">60</span>' +
              '<span class="sleep-countdown-unit">שניות לכיבוי</span>' +
            '</div>' +
            '<div id="sleep-countdown-bar-track" class="sleep-countdown-bar-track" dir="ltr">' +
              '<div id="sleep-countdown-bar" class="sleep-countdown-bar" style="width:100%;"></div>' +
            '</div>' +
            '<div class="sleep-warning-actions">' +
              '<button id="btn-sleep-stay-awake" class="btn-tv-primary focusable" type="button">אני עדיין צופה — בטל כיבוי (OK)</button>' +
            '</div>' +
          '</div>';
        document.body.appendChild(sleepModal);
      }
      var stayAwakeBtn = document.getElementById('btn-sleep-stay-awake');
      if (stayAwakeBtn && stayAwakeBtn.dataset && stayAwakeBtn.dataset.otaFallbackBound !== '1') {
        stayAwakeBtn.dataset.otaFallbackBound = '1';
        if (stayAwakeBtn.dataset.sleepBound !== '1') {
          stayAwakeBtn.addEventListener('click', function() {
            if (typeof app.cancelSleepWarning === 'function') app.cancelSleepWarning();
          });
        }
      }

      if (!document.getElementById('power-save-screen')) {
        var powerSaveEl = document.createElement('div');
        powerSaveEl.id = 'power-save-screen';
        powerSaveEl.className = 'power-save-screen hidden';
        powerSaveEl.setAttribute('aria-hidden', 'true');
        powerSaveEl.innerHTML =
          '<div class="power-save-hint">מצב חיסכון בחשמל — הטלוויזיה תעבור לשומר מסך בעוד כ-2 דקות • לחץ על כל מקש לחזרה</div>';
        document.body.appendChild(powerSaveEl);
      }
      var powerSaveNode = document.getElementById('power-save-screen');
      if (powerSaveNode && powerSaveNode.dataset && powerSaveNode.dataset.otaFallbackBound !== '1') {
        powerSaveNode.dataset.otaFallbackBound = '1';
        if (powerSaveNode.dataset.sleepBound !== '1') {
          powerSaveNode.addEventListener('click', function() {
            if (typeof app.exitPowerSaveMode === 'function') app.exitPowerSaveMode();
          });
        }
      }

      if (!document.getElementById('voice-overlay')) {
        var voiceEl = document.createElement('div');
        voiceEl.id = 'voice-overlay';
        voiceEl.className = 'modal-backdrop hidden';
        voiceEl.setAttribute('aria-hidden', 'true');
        voiceEl.innerHTML =
          '<div class="modal-card voice-card">' +
            '<div class="voice-header">' +
              '<div id="voice-mic-ring" class="voice-mic-ring">🎤</div>' +
              '<div class="voice-title-col">' +
                '<h2 id="voice-status-text">מקשיב... אמור שם ערוץ, מספר או תוכנית</h2>' +
                '<div id="voice-transcript-text" class="voice-transcript-text">דוגמה: "קשת 12", "ערוץ 11", "מסך מלא", "חדשות"</div>' +
              '</div>' +
            '</div>' +
            '<div class="voice-actions">' +
              '<button id="btn-voice-fallback-search" class="btn-tv-primary focusable hidden" type="button">פתח חיפוש מהיר (ערוצים / VOD)</button>' +
              '<button id="btn-voice-cancel" class="btn-tv-secondary focusable" type="button">✕ ביטול (BACK)</button>' +
            '</div>' +
          '</div>';
        document.body.appendChild(voiceEl);
      }
      var voiceCancelBtn = document.getElementById('btn-voice-cancel');
      if (voiceCancelBtn && voiceCancelBtn.dataset && voiceCancelBtn.dataset.otaFallbackBound !== '1') {
        voiceCancelBtn.dataset.otaFallbackBound = '1';
        if (voiceCancelBtn.dataset.voiceBound !== '1') {
          voiceCancelBtn.addEventListener('click', function() {
            if (typeof app.closeVoiceOverlay === 'function') app.closeVoiceOverlay();
            else if (typeof app.closeModals === 'function') app.closeModals();
          });
        }
      }
    }

    function ensureFallbackSettingsDom(app) {
      if (typeof document === 'undefined') return;
      var actionsCol = document.querySelector('#settings-tab-sources .epg-actions-col');
      var loadSampleBtn = document.getElementById('btn-load-sample');
      if (actionsCol && !document.getElementById('btn-append-default-source')) {
        var appendBtn = document.createElement('button');
        appendBtn.id = 'btn-append-default-source';
        appendBtn.className = 'btn-tv-secondary focusable';
        appendBtn.type = 'button';
        appendBtn.setAttribute('data-action', 'append-default-source');
        appendBtn.textContent = '+ הוסף מקור ברירת מחדל (ללא מחיקה)';
        if (loadSampleBtn && loadSampleBtn.parentNode === actionsCol) {
          actionsCol.insertBefore(appendBtn, loadSampleBtn.nextSibling);
        } else {
          actionsCol.appendChild(appendBtn);
        }
      }
      var appendBtnEl = document.getElementById('btn-append-default-source');
      if (appendBtnEl && appendBtnEl.dataset && appendBtnEl.dataset.otaFallbackBound !== '1') {
        appendBtnEl.dataset.otaFallbackBound = '1';
        if (appendBtnEl.dataset.appendDefaultBound !== '1') {
          appendBtnEl.addEventListener('click', function() {
            if (typeof app.appendDefaultSource === 'function') {
              app.appendDefaultSource();
            } else if (app.store && typeof app.store.appendDefaultSource === 'function') {
              var res = app.store.appendDefaultSource();
              if (typeof app.renderSourcesManagerList === 'function') app.renderSourcesManagerList();
              if (typeof app.refreshAllSources === 'function') app.refreshAllSources(false, { keepModalOpen: true });
              if (typeof app.showToast === 'function') {
                app.showToast(res && res.added ? 'מקור ברירת המחדל נוסף לרשימה ללא מחיקה ✓' : 'מקור ברירת המחדל הופעל מחדש ✓');
              }
            }
          });
        }
      }

      var appPanel = document.getElementById('settings-tab-appearance');
      if (appPanel && (!document.getElementById('ui-sleep-options') || !document.getElementById('ui-voice-lang-options'))) {
        var card = document.createElement('div');
        card.className = 'perf-section-card ui-pref-card';
        card.id = 'ui-power-voice-card';
        card.innerHTML =
          '<h3>כיבוי מסך אוטומטי (חיסכון בחשמל) ושפת פקודות קוליות</h3>' +
          '<p class="perf-desc">טיימר כיבוי מסך אוטומטי בחוסר פעילות (ברירת מחדל: 4 שעות):</p>' +
          '<div class="perf-options-grid ui-grid-4" id="ui-sleep-options">' +
            '<button id="btn-sleep-0" class="perf-option-btn focusable" type="button" data-sleep-hours="0"><span class="perf-opt-title">כבוי</span><span class="perf-opt-sub">ללא כיבוי אוטומטי</span></button>' +
            '<button id="btn-sleep-1" class="perf-option-btn focusable" type="button" data-sleep-hours="1"><span class="perf-opt-title">1 שעה</span><span class="perf-opt-sub">חיסכון מהיר</span></button>' +
            '<button id="btn-sleep-2" class="perf-option-btn focusable" type="button" data-sleep-hours="2"><span class="perf-opt-title">2 שעות</span><span class="perf-opt-sub">צפייה קצרה</span></button>' +
            '<button id="btn-sleep-3" class="perf-option-btn focusable" type="button" data-sleep-hours="3"><span class="perf-opt-title">3 שעות</span><span class="perf-opt-sub">מאוזן</span></button>' +
            '<button id="btn-sleep-4" class="perf-option-btn focusable" type="button" data-sleep-hours="4"><span class="perf-opt-title">4 שעות</span><span class="perf-opt-sub">ברירת מחדל</span></button>' +
            '<button id="btn-sleep-6" class="perf-option-btn focusable" type="button" data-sleep-hours="6"><span class="perf-opt-title">6 שעות</span><span class="perf-opt-sub">צפייה ממושכת</span></button>' +
            '<button id="btn-sleep-8" class="perf-option-btn focusable" type="button" data-sleep-hours="8"><span class="perf-opt-title">8 שעות</span><span class="perf-opt-sub">לילה ארוך</span></button>' +
          '</div>' +
          '<p class="perf-desc">שפת זיהוי פקודות קוליות (Voice Language):</p>' +
          '<div class="perf-options-grid" id="ui-voice-lang-options">' +
            '<button id="btn-voicelang-he" class="perf-option-btn focusable" type="button" data-voice-lang="he-IL"><span class="perf-opt-title">עברית (he-IL)</span><span class="perf-opt-sub">ברירת מחדל</span></button>' +
            '<button id="btn-voicelang-en" class="perf-option-btn focusable" type="button" data-voice-lang="en-US"><span class="perf-opt-title">English (en-US)</span><span class="perf-opt-sub">פקודות באנגלית</span></button>' +
          '</div>';
        var actionsBar = appPanel.querySelector('.perf-actions-bar');
        if (actionsBar && actionsBar.parentNode === appPanel) {
          appPanel.insertBefore(card, actionsBar);
        } else {
          appPanel.appendChild(card);
        }
        var sleepBtns = card.querySelectorAll('[data-sleep-hours]');
        for (var i = 0; i < sleepBtns.length; i++) {
          (function(btn) {
            if (btn && btn.dataset && btn.dataset.otaFallbackBound !== '1') {
              btn.dataset.otaFallbackBound = '1';
              btn.addEventListener('click', function() {
                var hrs = parseInt(btn.dataset.sleepHours, 10);
                if (!isNaN(hrs) && typeof app.setUiPref === 'function') {
                  app.setUiPref('sleepTimeoutHours', hrs, false);
                }
              });
            }
          })(sleepBtns[i]);
        }
        var voiceLangBtns = card.querySelectorAll('[data-voice-lang]');
        for (var j = 0; j < voiceLangBtns.length; j++) {
          (function(btn) {
            if (btn && btn.dataset && btn.dataset.otaFallbackBound !== '1') {
              btn.dataset.otaFallbackBound = '1';
              btn.addEventListener('click', function() {
                var lang = btn.dataset.voiceLang;
                if (lang && typeof app.setUiPref === 'function') {
                  app.setUiPref('voiceLang', lang, false);
                }
              });
            }
          })(voiceLangBtns[j]);
        }
      }
    }

    function ensureFallbackTurboTabDom(app) {
      if (typeof document === 'undefined') return;
      var tabsBar = document.querySelector('#settings-modal .settings-tabs-bar');
      var tabPerf = document.getElementById('tab-btn-performance');
      var tabAbout = document.getElementById('tab-btn-about');
      var turboTabBtn = document.getElementById('tab-btn-turbo');
      if (tabsBar && !turboTabBtn) {
        turboTabBtn = document.createElement('button');
        turboTabBtn.id = 'tab-btn-turbo';
        turboTabBtn.className = 'settings-tab-btn focusable';
        turboTabBtn.type = 'button';
        turboTabBtn.setAttribute('data-settings-tab', 'turbo');
        turboTabBtn.textContent = '⚡ ביצועים';
        if (tabPerf && tabPerf.parentNode === tabsBar) {
          tabsBar.insertBefore(turboTabBtn, tabPerf.nextSibling);
        } else if (tabAbout && tabAbout.parentNode === tabsBar) {
          tabsBar.insertBefore(turboTabBtn, tabAbout);
        } else {
          tabsBar.appendChild(turboTabBtn);
        }
      }
      if (turboTabBtn && turboTabBtn.dataset && turboTabBtn.dataset.otaFallbackBound !== '1') {
        turboTabBtn.dataset.otaFallbackBound = '1';
        if (turboTabBtn.dataset.turboBound !== '1' && turboTabBtn.dataset.perfBound !== '1') {
          turboTabBtn.addEventListener('click', function() {
            if (typeof app.switchSettingsTab === 'function') {
              app.switchSettingsTab('turbo');
            }
          });
        }
      }

      var settingsCard =
        document.querySelector('#settings-modal .modal-settings-card') ||
        document.querySelector('#settings-modal .modal-card');
      var perfPanel = document.getElementById('settings-tab-performance');
      var aboutPanel = document.getElementById('settings-tab-about');
      var turboPanel = document.getElementById('settings-tab-turbo');
      if (settingsCard && !turboPanel) {
        turboPanel = document.createElement('div');
        turboPanel.id = 'settings-tab-turbo';
        turboPanel.className = 'modal-body settings-tab-content hidden';
        turboPanel.innerHTML =
          '<div class="perf-section-card ui-pref-card">' +
            '<h3>פרופיל האצת מערכת ו-LG webOS</h3>' +
            '<p class="perf-desc">בחר פרופיל ביצועים מותאם לחומרת הטלוויזיה להאצת גלילה בשלט, חיסכון בזיכרון וניגון חלק:</p>' +
            '<div class="perf-options-grid" id="turbo-preset-options">' +
              '<button id="btn-turbo-auto" class="perf-option-btn focusable" type="button" data-turbo-preset="auto"><span class="perf-opt-title">אוטומטי חכם (מזהה webOS אוטומטית)</span><span class="perf-opt-sub">מומלץ • מתאים אוטומטית לטלוויזיות LG</span></button>' +
              '<button id="btn-turbo-webos" class="perf-option-btn focusable" type="button" data-turbo-preset="webos_turbo"><span class="perf-opt-title">⚡ טורבו LG webOS (מומלץ לטלוויזיות איטיות)</span><span class="perf-opt-sub">וירטואליזציה, GPU שטוח וניגון חומרה מהיר</span></button>' +
              '<button id="btn-turbo-lowram" class="perf-option-btn focusable" type="button" data-turbo-preset="ultra_low_ram"><span class="perf-opt-title">חיסכון קיצוני בזיכרון (1GB RAM / אלפי ערוצים)</span><span class="perf-opt-sub">EPG קצר, מונוגרמה ובאפר חסכוני</span></button>' +
              '<button id="btn-turbo-quality" class="perf-option-btn focusable" type="button" data-turbo-preset="max_quality"><span class="perf-opt-title">איכות מלאה (מחשב / סטרימר חזק)</span><span class="perf-opt-sub">כל האפקטים ורזולוציה מקסימלית</span></button>' +
            '</div>' +
          '</div>' +
          '<div class="perf-section-card ui-pref-card" id="perf-live-telemetry">' +
            '<h3>מדדי ביצועים בזמן אמת וניקוי מהיר</h3>' +
            '<div class="perf-telemetry-grid">' +
              '<div class="perf-metric-box"><span class="perf-metric-label">FPS</span><strong id="metric-fps">60</strong></div>' +
              '<div class="perf-metric-box"><span class="perf-metric-label">זמן תגובת שלט</span><strong id="metric-dpad-ms">0.4 ms</strong></div>' +
              '<div class="perf-metric-box"><span class="perf-metric-label">רכיבי DOM פעילים</span><strong id="metric-dom-nodes">--</strong></div>' +
              '<div class="perf-metric-box"><span class="perf-metric-label">שורות מרונדרות</span><strong id="metric-virtual-rows">--</strong></div>' +
              '<div class="perf-metric-box"><span class="perf-metric-label">תוכניות EPG בזיכרון</span><strong id="metric-epg-ram">--</strong></div>' +
              '<div class="perf-metric-box"><span class="perf-metric-label">מנוע ניגון</span><strong id="metric-player-mode">--</strong></div>' +
            '</div>' +
            '<div class="perf-action-btns">' +
              '<button id="btn-run-perf-boost" class="btn-tv-primary focusable" type="button">⚡ בצע האצה, ניקוי זיכרון ומדידת מהירות כעת</button>' +
              '<button id="btn-reset-perf-prefs" class="btn-tv-secondary focusable" type="button">אפס הגדרות ביצועים</button>' +
            '</div>' +
          '</div>' +
          '<div class="perf-section-card ui-pref-card">' +
            '<h3>וירטואליזציית רשימת ערוצים והאצת גלילה בשלט</h3>' +
            '<p class="perf-desc">וירטואליזציית שורות ערוצים:</p>' +
            '<div class="perf-options-grid ui-grid-3" id="perf-virtual-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="virtualListMode" data-perf-value="auto"><span class="perf-opt-title">אוטומטי מעל 80 ערוצים</span><span class="perf-opt-sub">ברירת מחדל</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="virtualListMode" data-perf-value="always"><span class="perf-opt-title">פעיל תמיד — מינימום DOM</span><span class="perf-opt-sub">מהיר במיוחד</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="virtualListMode" data-perf-value="off"><span class="perf-opt-title">כבוי</span><span class="perf-opt-sub">רינדור מלא</span></button>' +
            '</div>' +
            '<p class="perf-desc">דחיית עומס בהחזקת חצים (Fast Hold):</p>' +
            '<div class="perf-options-grid" id="perf-hold-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="fastHoldMode" data-perf-value="on"><span class="perf-opt-title">דחיית טעינת תצוגה מקדימה בהחזקת חצים</span><span class="perf-opt-sub">גלילה חלקה פי 5</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="fastHoldMode" data-perf-value="off"><span class="perf-opt-title">כבוי</span><span class="perf-opt-sub">עדכון מלא בכל צעד</span></button>' +
            '</div>' +
            '<p class="perf-desc">השהיית התייצבות ערוץ לפני טעינת וידאו (מ״ש):</p>' +
            '<div class="perf-options-grid ui-grid-4" id="perf-settle-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="previewSettleMs" data-perf-value="150"><span class="perf-opt-title">150 מ״ש</span><span class="perf-opt-sub">מיידי</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="previewSettleMs" data-perf-value="280"><span class="perf-opt-title">280 מ״ש</span><span class="perf-opt-sub">מאוזן</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="previewSettleMs" data-perf-value="450"><span class="perf-opt-title">450 מ״ש</span><span class="perf-opt-sub">מומלץ ל-TV</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="previewSettleMs" data-perf-value="700"><span class="perf-opt-title">700 מ״ש</span><span class="perf-opt-sub">רגוע</span></button>' +
            '</div>' +
          '</div>' +
          '<div class="perf-section-card ui-pref-card">' +
            '<h3>האצת וידאו, GPU, לוגואים וזיכרון ב-webOS</h3>' +
            '<p class="perf-desc">תקרת רזולוציה בחלון תצוגה מוקטן:</p>' +
            '<div class="perf-options-grid ui-grid-3" id="perf-prevcap-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="previewMaxHeight" data-perf-value="480"><span class="perf-opt-title">480p בחלון מוקטן</span><span class="perf-opt-sub">חוסך 70% מעבד</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="previewMaxHeight" data-perf-value="720"><span class="perf-opt-title">720p בחלון מוקטן</span><span class="perf-opt-sub">חד וחסכוני</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="previewMaxHeight" data-perf-value="0"><span class="perf-opt-title">ללא הגבלה</span><span class="perf-opt-sub">איכות מלאה</span></button>' +
            '</div>' +
            '<p class="perf-desc">מנוע HLS ב-webOS:</p>' +
            '<div class="perf-options-grid" id="perf-nativehls-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="preferNativeHls" data-perf-value="on"><span class="perf-opt-title">נגן חומרה טבעי של webOS</span><span class="perf-opt-sub">מינימום CPU ו-RAM</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="preferNativeHls" data-perf-value="off"><span class="perf-opt-title">HLS.js תמיד</span><span class="perf-opt-sub">שליטת באפר מלאה</span></button>' +
            '</div>' +
            '<p class="perf-desc">עיבוד סאונד (Audio DSP):</p>' +
            '<div class="perf-options-grid" id="perf-audiodsp-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="audioDspBypass" data-perf-value="on"><span class="perf-opt-title">עקיפת DSP שמע לחיסכון במעבד</span><span class="perf-opt-sub">ווליום חומרה ישיר</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="audioDspBypass" data-perf-value="off"><span class="perf-opt-title">נרמול שמע מלא</span><span class="perf-opt-sub">Web Audio פעיל</span></button>' +
            '</div>' +
            '<p class="perf-desc">טווח ימי EPG בזיכרון:</p>' +
            '<div class="perf-options-grid ui-grid-3" id="perf-epgdays-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="epgHorizonDays" data-perf-value="2"><span class="perf-opt-title">יומיים — קל במיוחד</span><span class="perf-opt-sub">חיסכון 70% RAM</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="epgHorizonDays" data-perf-value="4"><span class="perf-opt-title">4 ימים</span><span class="perf-opt-sub">מאוזן</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="epgHorizonDays" data-perf-value="7"><span class="perf-opt-title">7 ימים מלא</span><span class="perf-opt-sub">ארכיון שבועי מלא</span></button>' +
            '</div>' +
            '<p class="perf-desc">טעינת לוגואים של ערוצים:</p>' +
            '<div class="perf-options-grid ui-grid-3" id="perf-logos-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="logoLoadMode" data-perf-value="throttled"><span class="perf-opt-title">טעינה מדורגת (עד 3 במקביל)</span><span class="perf-opt-sub">מונע עומס רשת</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="logoLoadMode" data-perf-value="monogram"><span class="perf-opt-title">מונוגרמה מיידית (ללא תמונות)</span><span class="perf-opt-sub">0ms טעינה</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="logoLoadMode" data-perf-value="eager"><span class="perf-opt-title">טעינה רגילה</span><span class="perf-opt-sub">מלא</span></button>' +
            '</div>' +
            '<p class="perf-desc">מצב רינדור GPU:</p>' +
            '<div class="perf-options-grid" id="perf-gpuflat-options">' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="gpuFlatMode" data-perf-value="on"><span class="perf-opt-title">מצב GPU שטוח ומהיר</span><span class="perf-opt-sub">ללא צללים וגרדיאנטים</span></button>' +
              '<button class="perf-option-btn focusable" type="button" data-perf-pref="gpuFlatMode" data-perf-value="off"><span class="perf-opt-title">רגיל</span><span class="perf-opt-sub">לפי ערכת הנושא</span></button>' +
            '</div>' +
          '</div>';
        if (perfPanel && perfPanel.parentNode === settingsCard) {
          settingsCard.insertBefore(turboPanel, perfPanel.nextSibling);
        } else if (aboutPanel && aboutPanel.parentNode === settingsCard) {
          settingsCard.insertBefore(turboPanel, aboutPanel);
        } else {
          settingsCard.appendChild(turboPanel);
        }
      }

      if (turboPanel) {
        var presetBtns = turboPanel.querySelectorAll('[data-turbo-preset]');
        for (var p = 0; p < presetBtns.length; p++) {
          (function(btn) {
            if (btn && btn.dataset && btn.dataset.otaFallbackBound !== '1') {
              btn.dataset.otaFallbackBound = '1';
              if (btn.dataset.turboBound !== '1' && btn.dataset.perfBound !== '1') {
                btn.addEventListener('click', function() {
                  var preset = btn.dataset.turboPreset;
                  if (!preset) return;
                  if (typeof app.applyTurboPreset === 'function') app.applyTurboPreset(preset, false);
                  else if (typeof app.setTurboPreset === 'function') app.setTurboPreset(preset, false);
                  else if (typeof app.setPerfPref === 'function') app.setPerfPref('turboPreset', preset, false);
                });
              }
            }
          })(presetBtns[p]);
        }

        var perfPrefBtns = turboPanel.querySelectorAll('[data-perf-pref]');
        for (var k = 0; k < perfPrefBtns.length; k++) {
          (function(btn) {
            if (btn && btn.dataset && btn.dataset.otaFallbackBound !== '1') {
              btn.dataset.otaFallbackBound = '1';
              if (btn.dataset.turboBound !== '1' && btn.dataset.perfBound !== '1') {
                btn.addEventListener('click', function() {
                  var key = btn.dataset.perfPref;
                  var val = btn.dataset.perfValue;
                  if (!key || typeof val === 'undefined') return;
                  if (typeof app.setPerfPref === 'function') {
                    var numKeys = { previewSettleMs: 1, previewMaxHeight: 1, epgHorizonDays: 1 };
                    app.setPerfPref(key, numKeys[key] ? parseInt(val, 10) : val, false);
                  }
                });
              }
            }
          })(perfPrefBtns[k]);
        }

        var boostBtn = document.getElementById('btn-run-perf-boost');
        if (boostBtn && boostBtn.dataset && boostBtn.dataset.otaFallbackBound !== '1') {
          boostBtn.dataset.otaFallbackBound = '1';
          if (boostBtn.dataset.turboBound !== '1' && boostBtn.dataset.perfBound !== '1') {
            boostBtn.addEventListener('click', function() {
              if (typeof app.runPerfBoostAndBenchmark === 'function') {
                app.runPerfBoostAndBenchmark();
              }
            });
          }
        }

        var resetPerfBtn = document.getElementById('btn-reset-perf-prefs');
        if (resetPerfBtn && resetPerfBtn.dataset && resetPerfBtn.dataset.otaFallbackBound !== '1') {
          resetPerfBtn.dataset.otaFallbackBound = '1';
          if (resetPerfBtn.dataset.turboBound !== '1' && resetPerfBtn.dataset.perfBound !== '1') {
            resetPerfBtn.addEventListener('click', function() {
              if (typeof app.resetPerfPrefs === 'function') {
                app.resetPerfPrefs(false);
              }
            });
          }
        }
      }
    }

    function upgradeLiveAppInstance() {
      if (typeof window !== 'undefined') {
        if (!window.__ZENPLAY_BASE_BUNDLE_VERSION) {
          window.__ZENPLAY_BASE_BUNDLE_VERSION =
            (typeof APP_BUNDLE_VERSION === 'string' && APP_BUNDLE_VERSION) ? APP_BUNDLE_VERSION : '${version}';
        }
        if (!window.__ZENPLAY_BASE_BUNDLE_CHANNEL) {
          window.__ZENPLAY_BASE_BUNDLE_CHANNEL = 'stable';
        }
      }

      var app = window.app;
      if (!app) return;

      syncClassProto({ prototype: Object.getPrototypeOf(app) }, OtaIPTVApp);
      if (typeof app.ensureRuntimeState === 'function') {
        app.ensureRuntimeState();
      }
      if (typeof app.isPowerSaveMode !== 'boolean') app.isPowerSaveMode = false;
      if (typeof app.guideScope !== 'string') app.guideScope = 'channel';
      if (typeof app.vodOnlyPast !== 'boolean') app.vodOnlyPast = false;
      if (typeof app._lastActivityMs !== 'number') app._lastActivityMs = Date.now();
      if (!app._webosRelaunchOtaBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        app._webosRelaunchOtaBound = true;
        document.addEventListener('webOSRelaunch', function(ev) {
          if (typeof app.handleWebOSRelaunch === 'function') {
            app.handleWebOSRelaunch(ev);
          } else {
            try {
              if (window.webOSSystem && typeof window.webOSSystem.activate === 'function') {
                window.webOSSystem.activate();
              } else if (window.PalmSystem && typeof window.PalmSystem.activate === 'function') {
                window.PalmSystem.activate();
              }
            } catch (e) {}
          }
        });
      }

      if (app.epg) {
        syncClassProto({ prototype: Object.getPrototypeOf(app.epg) }, OtaEPGService);
        if (typeof app.epg._ensureRuntimeCaches === 'function') {
          app.epg._ensureRuntimeCaches();
        }
        if (!app.epg.programmes) app.epg.programmes = app.epg.programmesByChannel;
        if (!app.epg.channelAliasMap) app.epg.channelAliasMap = new Map();
        if (!app.epg.channelAliasCandidates) app.epg.channelAliasCandidates = new Map();
        if (app.epg.channelAliasCandidates.size === 0 && app.epg.channelAliasMap.size > 0 && typeof app.epg._addAliasCandidate === 'function') {
          app.epg.channelAliasMap.forEach(function(targetId, aliasKey) {
            app.epg._addAliasCandidate(app.epg.channelAliasCandidates, aliasKey, targetId);
          });
        }
        if (!app.epg.loadedUrls) app.epg.loadedUrls = [];
        if (!app.epg._channelMatchCache) app.epg._channelMatchCache = new Map();
        if (!app.epg._normCache) app.epg._normCache = new Map();
        if (!app.epg._formatTimeCache) app.epg._formatTimeCache = new Map();
        if (!app.epg._nowNextCache) app.epg._nowNextCache = new Map();
        app.epg.EPG_CACHE_KEY = 'zenplay_iptv_epg_cache_v491';
        app.epg.DEFAULT_LIVE_EPG_URLS = [
          'https://raw.githubusercontent.com/maorisraelii/iptv-webos/main/epg-il.xml',
          'https://maorisraelii.github.io/iptv-webos/epg-il.xml',
          'https://gist.githubusercontent.com/maorisraelii/b4408ca1c31143ed2f50164629f53f1c/raw/epg-il.xml',
          'epg-il.xml'
        ];
        app.epg.DEFAULT_LIVE_EPG_URL = app.epg.DEFAULT_LIVE_EPG_URLS[0];
        if (typeof app.epg.rebuildAliasesFromLoadedChannels === 'function') {
          app.epg.rebuildAliasesFromLoadedChannels();
        }
      }

      if (app.store) {
        syncClassProto({ prototype: Object.getPrototypeOf(app.store) }, OtaLineupStore);
        if (typeof app.store._ensureStoreState === 'function') {
          app.store._ensureStoreState();
        }
        if (!app.store.discoveredEpgUrls) app.store.discoveredEpgUrls = [];
        if (!app.store._heCollator && typeof Intl !== 'undefined' && typeof Intl.Collator === 'function') {
          app.store._heCollator = new Intl.Collator('he');
        }
        if (typeof app.store.rebuildChannelIndices === 'function') {
          app.store.rebuildChannelIndices();
        }
        if (typeof app.store.loadFavorites === 'function') {
          app.store.loadFavorites();
        }
        if (app.store.parser) {
          syncClassProto({ prototype: Object.getPrototypeOf(app.store.parser) }, OtaM3UParser);
          if (typeof app.store.parser._ensureParserState === 'function') {
            app.store.parser._ensureParserState();
          }
        }
      }

      if (app.player) {
        syncClassProto({ prototype: Object.getPrototypeOf(app.player) }, OtaVideoPlayer);
        if (typeof app.player._ensureAvRuntimeState === 'function') {
          app.player._ensureAvRuntimeState();
        }
        if (typeof app.player._mediaRecoveryAttempts !== 'number') app.player._mediaRecoveryAttempts = 0;
        if (!app.player._currentUrl) app.player._currentUrl = '';
        if (typeof app.player.catchupOriginStartMs !== 'number') app.player.catchupOriginStartMs = 0;
        if (typeof app.player._streamCatchupOriginMs !== 'number') app.player._streamCatchupOriginMs = 0;
        if (typeof app.player._pendingCatchupTargetMs !== 'number') app.player._pendingCatchupTargetMs = 0;
        if (typeof app.player._lastBoundaryCheckMs !== 'number') app.player._lastBoundaryCheckMs = 0;
        if (app.player.callbacks) {
          if (typeof app.player.callbacks.getNextProgramme !== 'function') {
            app.player.callbacks.getNextProgramme = function(channel, currentProg, afterMs) {
              return (app.epg && typeof app.epg.getNextProgrammeForChannel === 'function')
                ? app.epg.getNextProgrammeForChannel(channel, afterMs)
                : null;
            };
          }
          if (typeof app.player.callbacks.onProgrammeChanged !== 'function') {
            app.player.callbacks.onProgrammeChanged = function(channel) {
              if (typeof app.refreshVisibleEPGLabels === 'function') app.refreshVisibleEPGLabels();
              if (app.selectedChannel && channel && app.selectedChannel.id === channel.id) {
                if (typeof app.updateOSD === 'function') app.updateOSD(channel, false);
                if (app.mode === 'FULLSCREEN' && typeof app.showOSD === 'function') app.showOSD();
              }
            };
          }
        }
        if (app.player.video) {
          try { app.player.video.playbackRate = 1.0; } catch (e) {}
        }
      }

      if (app.remote) {
        syncClassProto({ prototype: Object.getPrototypeOf(app.remote) }, OtaRemoteController);
        if (typeof app.remote._ensureRemoteRuntimeState === 'function') {
          app.remote._ensureRemoteRuntimeState();
        }
      }

      if (app.otaManager) {
        syncClassProto({ prototype: Object.getPrototypeOf(app.otaManager) }, OtaOTACloudManager);
        if (typeof app.otaManager._ensureOtaRuntimeState === 'function') {
          app.otaManager._ensureOtaRuntimeState();
        }
        if (typeof app.otaManager._pendingChangelogInfo === 'undefined') {
          app.otaManager._pendingChangelogInfo = null;
        }
        if (typeof app.otaManager.ensureOTAChannelControlsDOM === 'function') {
          app.otaManager.ensureOTAChannelControlsDOM();
        }
        if (typeof app.otaManager.updateVersionBadgesUI === 'function') {
          app.otaManager.updateVersionBadgesUI();
        }
      }

      if (typeof app.ensureThemeControlsDOM === 'function') {
        app.ensureThemeControlsDOM();
      }
      if (typeof app.ensureUiCustomizationDOM === 'function') {
        app.ensureUiCustomizationDOM();
      }
      if (typeof app.ensureTurboTabDOM === 'function') {
        app.ensureTurboTabDOM();
      }
      if (typeof app.ensureVodHeaderBtnDOM === 'function') {
        app.ensureVodHeaderBtnDOM();
      }
      if (typeof app.ensureProgramEpisodesDOM === 'function') {
        app.ensureProgramEpisodesDOM();
      }
      if (typeof app.ensurePowerSaveDOM === 'function') {
        app.ensurePowerSaveDOM();
      }
      if (typeof app.ensureVoiceDOM === 'function') {
        app.ensureVoiceDOM();
      }
      if (typeof app.ensureAppendDefaultBtnDOM === 'function') {
        app.ensureAppendDefaultBtnDOM();
      }
      if (typeof app.ensureDisclaimerDOM === 'function') {
        app.ensureDisclaimerDOM();
      }

      ensureFallbackVodDom(app);
      ensureFallbackSleepAndVoiceDom(app);
      ensureFallbackSettingsDom(app);
      ensureFallbackTurboTabDom(app);
      if (!document.getElementById('program-episodes-modal') && document.body) {
        var epModalEl = document.createElement('div');
        epModalEl.id = 'program-episodes-modal';
        epModalEl.className = 'modal-backdrop hidden';
        epModalEl.setAttribute('aria-hidden', 'true');
        epModalEl.innerHTML =
          '<div class="modal-card program-episodes-card">' +
            '<div class="modal-header program-episodes-header">' +
              '<div class="program-episodes-title-col">' +
                '<div class="program-episodes-badge-row">' +
                  '<span class="color-badge badge-blue"></span>' +
                  '<span class="program-episodes-kicker">כל שידורי התוכנית מהשבוע האחרון (סטארט אובר / VOD)</span>' +
                  '<span id="program-episodes-count" class="program-episodes-count">0 שידורים</span>' +
                '</div>' +
                '<h2 id="program-episodes-title">תוכנית נבחרת</h2>' +
              '</div>' +
              '<button id="btn-close-program-episodes" class="modal-close-btn focusable" data-action="close-modal" type="button">✕ סגור (BACK)</button>' +
            '</div>' +
            '<div id="program-episodes-list" class="program-episodes-list"></div>' +
          '</div>';
        document.body.appendChild(epModalEl);
        var epCloseEl = document.getElementById('btn-close-program-episodes');
        if (epCloseEl) {
          epCloseEl.addEventListener('click', function() {
            if (typeof app.closeModals === 'function') app.closeModals();
          });
        }
      }
      var blueHintLabel = document.getElementById('hint-blue-label');
      if (blueHintLabel) {
        blueHintLabel.textContent = 'כל פרקי התוכנית (7 ימים)';
      }

      if (typeof app.applyUiPrefs === 'function') {
        app.applyUiPrefs(true);
      }
      if (typeof app.applyAvPrefs === 'function') {
        app.applyAvPrefs(true);
      }
      if (typeof app.applyPerfPrefs === 'function') {
        app.applyPerfPrefs(true);
      }
      if (typeof app.applyTheme === 'function') {
        app.applyTheme(app.getTheme(), true);
      }

      if (typeof app.ensureRuntimeState === 'function') {
        app.ensureRuntimeState();
      }

      if (app.__zenplayOtaUpgradedVersion !== '${version}') {
        app.__zenplayOtaUpgradedVersion = '${version}';
        if (typeof app.initSleepTimer === 'function') {
          app.initSleepTimer();
        }
        if (app.player && typeof app.player.startWatchdogAndQualityRamp === 'function') {
          app.player.startWatchdogAndQualityRamp();
        }
        if (app.player && typeof app.player.applyEffectiveVolume === 'function') {
          app.player.applyEffectiveVolume();
        }
        var hasLoadedChannels =
          (Array.isArray(app.allChannels) && app.allChannels.length > 0) ||
          (Array.isArray(app.visibleChannels) && app.visibleChannels.length > 0);
        if (hasLoadedChannels) {
          if (Array.isArray(app.visibleChannels) && app.visibleChannels.length > 0) {
            if (typeof app.renderChannelList === 'function') {
              app.renderChannelList();
              if (app.focusArea === 'channels' && (!app.isModalOpen || !app.isModalOpen()) && typeof app.updateChannelFocusFast === 'function') {
                app.updateChannelFocusFast();
              }
            }
          } else if (typeof app.applyChannelFilter === 'function') {
            app.applyChannelFilter();
          }
          if (!app.isSafeMode || !app.isSafeMode()) {
            if (typeof app.loadActiveEPGSources === 'function') {
              app.loadActiveEPGSources(false);
            }
          }
        }
        if (typeof app.updateVideoSurfacePosition === 'function') {
          app.updateVideoSurfacePosition(true);
        }
      } else if (
        Array.isArray(app.allChannels) &&
        app.allChannels.length > 0 &&
        typeof document !== 'undefined' &&
        document.querySelectorAll('#channel-list .channel-item').length === 0
      ) {
        if (typeof app.applyChannelFilter === 'function') {
          app.applyChannelFilter();
        }
        if (!app.selectedChannel && Array.isArray(app.visibleChannels) && app.visibleChannels.length > 0 && typeof app.restoreLastWatchedChannel === 'function') {
          app.restoreLastWatchedChannel(false);
        }
      }
    }

    upgradeLiveAppInstance();
    setTimeout(upgradeLiveAppInstance, 60);
    setTimeout(upgradeLiveAppInstance, 450);
  } catch (err) {
    console.warn('OTA Runtime Bundle Error:', err);
  }
})();
`;

const strippedWrapper = stripJsCommentsAndWhitespace(otaRuntimeWrapper);
const jsPatch = strippedWrapper.replace('__OTA_MODULES__', function() {
  return [diagCode, m3uCode, storeCode, epgCode, playerCode, remoteCode, otaCode, appCode].join('\n');
});

/**
 * Validates balanced CSS braces {} and zero Chromium 53 / LG webOS 4.x forbidden CSS
 * (clamp(), min(), max(), gap:, display: grid, unpaired -webkit-line-clamp).
 */
function validateCssPatch(cssText, label) {
  if (!cssText || typeof cssText !== 'string') {
    throw new Error('[OTA Builder] ' + label + ' must be a non-empty string');
  }
  const clean = cssText.replace(/\/\*[\s\S]*?\*\//g, '');

  // 1. Balanced {} braces check (ignoring quoted CSS string literals)
  let braceDepth = 0;
  let inQuote = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    if (inQuote !== 0) {
      if (ch === 92) {
        i++;
        continue;
      }
      if (ch === inQuote) {
        inQuote = 0;
      }
      continue;
    }
    if (ch === 34 || ch === 39) {
      inQuote = ch;
      continue;
    }
    if (ch === 123) { // '{'
      braceDepth++;
    } else if (ch === 125) { // '}'
      braceDepth--;
      if (braceDepth < 0) {
        throw new Error('[OTA Builder] ' + label + ' has unexpected closing brace } at offset ' + i);
      }
    }
  }
  if (braceDepth !== 0) {
    throw new Error('[OTA Builder] ' + label + ' has unbalanced CSS braces (net depth=' + braceDepth + ')');
  }

  // 2. Forbidden Chromium 53 / webOS 4.x CSS features
  if (/:\s*[^;{}]*\b(?:clamp|min|max)\s*\(/i.test(clean)) {
    throw new Error('[OTA Builder] ' + label + ' contains forbidden CSS clamp()/min()/max() (webOS 4.x incompatible)');
  }
  if (/(?:^|[;{\s])(?:row-|column-)?gap\s*:/im.test(clean)) {
    throw new Error('[OTA Builder] ' + label + ' contains forbidden CSS gap property (Chromium 53 incompatible)');
  }
  if (/display\s*:\s*(?:inline-)?grid\b/i.test(clean)) {
    throw new Error('[OTA Builder] ' + label + ' contains forbidden display: grid (Chromium 53 incompatible)');
  }

  const webkitClamps = (clean.match(/-webkit-line-clamp\s*:/g) || []).length;
  const stdClamps = (clean.match(/(?:^|[^-])line-clamp\s*:/gm) || []).length;
  if (webkitClamps !== stdClamps) {
    throw new Error('[OTA Builder] ' + label + ' must pair every -webkit-line-clamp with standard line-clamp');
  }
}

function validateBundleAndMetadata(manifestObj) {
  if (!manifestObj || typeof manifestObj !== 'object') {
    throw new Error('[OTA Builder] Manifest must be a valid object');
  }
  if (!manifestObj.version || !/^\d+\.\d+\.\d+$/.test(manifestObj.version)) {
    throw new Error('[OTA Builder] Invalid semver version: ' + manifestObj.version);
  }
  if (!manifestObj.channel || typeof manifestObj.channel !== 'string') {
    throw new Error('[OTA Builder] Missing OTA channel');
  }
  if (!manifestObj.releaseDate || !/^\d{4}-\d{2}-\d{2}$/.test(manifestObj.releaseDate)) {
    throw new Error('[OTA Builder] Invalid releaseDate: ' + manifestObj.releaseDate);
  }
  if (!manifestObj.title || typeof manifestObj.title !== 'string') {
    throw new Error('[OTA Builder] Missing release title');
  }
  if (!Array.isArray(manifestObj.releaseNotes) || manifestObj.releaseNotes.length === 0) {
    throw new Error('[OTA Builder] Missing releaseNotes array');
  }
  if (!manifestObj.cssPatch || manifestObj.cssPatch.length < 1000) {
    throw new Error('[OTA Builder] cssPatch unexpectedly small or empty');
  }
  if (!manifestObj.cssGlassPatch || manifestObj.cssGlassPatch.length < 1000) {
    throw new Error('[OTA Builder] cssGlassPatch unexpectedly small or empty');
  }
  if (!manifestObj.jsPatch || manifestObj.jsPatch.length < 1000) {
    throw new Error('[OTA Builder] jsPatch unexpectedly small or empty');
  }

  // Validate CSS patches (balanced braces + zero forbidden Chromium 53 CSS)
  validateCssPatch(manifestObj.cssPatch, 'cssPatch');
  validateCssPatch(manifestObj.cssGlassPatch, 'cssGlassPatch');

  // Validate generated jsPatch parses cleanly
  new Function(manifestObj.jsPatch);

  // Enforce Chromium 53 / LG webOS 4.x syntax compatibility on generated jsPatch
  const compatRules = [
    { name: 'optional-chaining', rx: /\x3f\.[a-zA-Z_$]/ },
    { name: 'nullish-coalescing', rx: /\x3f\x3f/ },
    { name: 'object-spread', rx: /\x7b\s*\.\.\./ },
    { name: 'async-fn', rx: /\basync\s+function\b/ },
    { name: 'optional-catch', rx: /\bcatch\s*\x7b/ },
    { name: 'array-flat', rx: /\.(?:flat|flatMap)\(/ },
    { name: 'string-replace-all', rx: /\x2ereplaceAll\(/ },
    { name: 'object-entries-values', rx: /Object\.(?:values|entries|fromEntries)\(/ }
  ];
  for (let i = 0; i < compatRules.length; i++) {
    if (compatRules[i].rx.test(manifestObj.jsPatch)) {
      throw new Error('[OTA Builder] jsPatch contains Chromium 53 incompatible syntax: ' + compatRules[i].name);
    }
  }
}

let releaseMeta = {
  title: 'עדכון גרסה ' + version,
  releaseNotes: ['שיפורי ביצועים, יציבות ועדכוני ממשק'],
  releaseDate: ''
};
try {
  const notesPath = path.join(process.cwd(), 'ota-release-notes.json');
  if (fs.existsSync(notesPath)) {
    const parsedNotes = JSON.parse(fs.readFileSync(notesPath, 'utf8'));
    if (parsedNotes && parsedNotes.title) releaseMeta.title = parsedNotes.title;
    if (parsedNotes && Array.isArray(parsedNotes.releaseNotes) && parsedNotes.releaseNotes.length > 0) {
      releaseMeta.releaseNotes = parsedNotes.releaseNotes;
    }
    if (parsedNotes && typeof parsedNotes.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsedNotes.releaseDate)) {
      releaseMeta.releaseDate = parsedNotes.releaseDate;
    }
  }
} catch (e) {
  console.warn('[OTA Builder] Warning reading ota-release-notes.json:', e.message);
}

const deterministicDate = releaseMeta.releaseDate
  || (process.env.SOURCE_DATE_EPOCH
    ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10));

const bundleSha256 = crypto
  .createHash('sha256')
  .update(JSON.stringify({
    version: version,
    channel: channel,
    title: releaseMeta.title,
    releaseNotes: releaseMeta.releaseNotes,
    cssPatch: cssContent,
    cssGlassPatch: cssGlassContent,
    jsPatch: jsPatch
  }))
  .digest('hex');

const manifest = {
  version: version,
  channel: channel,
  releaseDate: deterministicDate,
  title: releaseMeta.title,
  releaseNotes: releaseMeta.releaseNotes,
  bundleSha256: bundleSha256,
  bundleBytes: {
    cssPatch: Buffer.byteLength(cssContent, 'utf8'),
    cssGlassPatch: Buffer.byteLength(cssGlassContent, 'utf8'),
    jsPatch: Buffer.byteLength(jsPatch, 'utf8')
  },
  cssPatch: cssContent,
  cssGlassPatch: cssGlassContent,
  jsPatch: jsPatch
};

validateBundleAndMetadata(manifest);

const outPath = path.join(process.cwd(), 'ota-manifest.json');
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2), 'utf8');
console.log(
  `[OTA Builder] Wrote ota-manifest.json (v${version} [${channel}], sha256=${bundleSha256.slice(0, 12)}, Classic CSS: ${(cssContent.length / 1024).toFixed(1)} KB, Glass CSS: ${(cssGlassContent.length / 1024).toFixed(1)} KB, JS: ${(jsPatch.length / 1024).toFixed(1)} KB)`
);
