/**
 * High-Speed M3U Parser optimized for LG webOS TV (webOS 4.64 & 5.0+)
 * - Single-pass indexOf('\n') scanner (zero whole-file split array allocation)
 * - Zero-regex fast-path attribute extractor + group-title string interning
 * - O(1) hash map deduplication of identical stream URLs during parse
 * - Extracts all EPG URLs from #EXTM3U headers and derives Xtream Codes xmltv.php URLs
 */
const HEADER_EPG_ATTR_REGEX = /(?:x-tvg-url|url-tvg|tvg-url|epg-url|tvg-epg)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/gi;
const XTREAM_GET_REGEX = /^(https?:\/\/[^\/]+)\/get\.php\?([^#]+)/i;
const XTREAM_USER_REGEX = /(?:^|&)username=([^&]+)/i;
const XTREAM_PASS_REGEX = /(?:^|&)password=([^&]+)/i;
const XTREAM_STREAM_REGEX = /^(https?:\/\/[^\/]+)\/(?:live\/)?([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)\/\d+(?:\.[a-z0-9]+)?$/i;

const GROUP_NAME_MAP = {
  'general': 'ערוצים מרכזיים',
  'news': 'חדשות ואקטואליה',
  'sports': 'ספורט',
  'sport': 'ספורט',
  'entertainment': 'בידור',
  'movies': 'סרטים וסינמה',
  'series': 'סדרות',
  'kids': 'ילדים ונוער',
  'children': 'ילדים ונוער',
  'music': 'מוזיקה',
  'religious': 'מסורת ודת',
  'documentary': 'דוקו וטבע',
  'education': 'חינוך ומדע',
  'culture': 'תרבות',
  'legislative': 'ציבורי וכנסת',
  'business': 'כלכלה ועסקים',
  'lifestyle': 'לייף סטייל'
};

const MAX_GROUP_INTERN_ENTRIES = 2048;

class M3UParser {
  constructor() {
    this.channels = [];
    this.categories = [];
    this.categoryMap = new Map();
    this.epgUrl = '';
    this.epgUrls = [];
    this._groupInternTable = Object.create(null);
    this._groupInternCount = 0;
    this._catchupInternTable = Object.create(null);
    this.lastParseStats = { totalParsed: 0, duplicatesSkipped: 0 };
  }

  _ensureParserState() {
    if (!this._groupInternTable || typeof this._groupInternTable !== 'object') {
      this._groupInternTable = Object.create(null);
      this._groupInternCount = 0;
    }
    if (typeof this._groupInternCount !== 'number') {
      this._groupInternCount = Object.keys(this._groupInternTable).length;
    }
    if (!this._catchupInternTable || typeof this._catchupInternTable !== 'object') {
      this._catchupInternTable = Object.create(null);
    }
  }

  /**
   * Fast ASCII charCode whitespace trimmer returning sliced string without intermediate allocations.
   */
  _trimBounds(str, start, end) {
    if (!str) return '';
    let s = typeof start === 'number' ? start : 0;
    let e = typeof end === 'number' ? end : str.length;
    while (s < e && str.charCodeAt(s) <= 32) s++;
    while (e > s && str.charCodeAt(e - 1) <= 32) e--;
    if (s >= e) return '';
    return (s === 0 && e === str.length) ? str : str.slice(s, e);
  }

  _internCatchupType(rawType) {
    if (!rawType) return '';
    const cached = this._catchupInternTable[rawType];
    if (cached !== undefined) return cached;
    const lower = rawType.toLowerCase();
    const interned = this._catchupInternTable[lower] || this._detachShortString(lower);
    this._catchupInternTable[rawType] = interned;
    this._catchupInternTable[lower] = interned;
    return interned;
  }

  _computeMonogram(name) {
    if (!name || typeof name !== 'string') return '?';
    let c1 = '';
    let c2 = '';
    let inWord = false;
    const len = name.length;
    for (let i = 0; i < len; i++) {
      const code = name.charCodeAt(i);
      const isSep = code <= 32 || code === 45 || code === 47 || code === 124 || code === 46;
      if (isSep) {
        inWord = false;
        continue;
      }
      const isAlphaNum =
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        (code >= 0x0590 && code <= 0x05FF);
      if (!isAlphaNum) continue;
      if (!c1) {
        c1 = name.charAt(i).toUpperCase();
        inWord = true;
      } else if (!inWord) {
        c2 = name.charAt(i).toUpperCase();
        break;
      }
    }
    return c1 ? (c2 ? c1 + c2 : c1) : name.charAt(0).toUpperCase();
  }

  /**
   * Detaches a short string from a huge M3U parent backing buffer so V8/WebKit can GC the file string.
   */
  _detachShortString(str) {
    if (!str || str.length === 0) return '';
    const len = str.length;
    if (len > 256) return str;
    const codes = new Array(len);
    for (let i = 0; i < len; i++) {
      codes[i] = str.charCodeAt(i);
    }
    return String.fromCharCode.apply(null, codes);
  }

  /**
   * Appends comma-delimited HTTP(S) EPG URLs without intermediate split() array allocations.
   */
  _addCommaSeparatedEpgUrls(rawVal, discoveredEpgSet) {
    if (!rawVal) return;
    const len = rawVal.length;
    let start = 0;
    while (start < len) {
      let comma = rawVal.indexOf(',', start);
      if (comma === -1) comma = len;
      let s = start;
      let e = comma;
      while (s < e && rawVal.charCodeAt(s) <= 32) s++;
      while (e > s && rawVal.charCodeAt(e - 1) <= 32) e--;
      if (e - s >= 8) {
        const candidate = rawVal.slice(s, e);
        if (candidate.indexOf('http://') === 0 || candidate.indexOf('https://') === 0) {
          discoveredEpgSet.add(candidate);
        }
      }
      start = comma + 1;
    }
  }

  /**
   * Zero-regex fast-path for header EPG attributes (x-tvg-url, url-tvg, tvg-url, epg-url, tvg-epg).
   */
  _scanHeaderEpgUrls(line, discoveredEpgSet) {
    const fastAttrs = ['url-tvg="', 'x-tvg-url="', 'tvg-url="', 'epg-url="', 'tvg-epg="'];
    let foundAny = false;
    for (let a = 0; a < fastAttrs.length; a++) {
      const needle = fastAttrs[a];
      const idx = line.indexOf(needle);
      if (idx !== -1 && (idx === 0 || line.charCodeAt(idx - 1) <= 32)) {
        const valStart = idx + needle.length;
        const endQ = line.indexOf('"', valStart);
        if (endQ !== -1) {
          this._addCommaSeparatedEpgUrls(line.slice(valStart, endQ), discoveredEpgSet);
          foundAny = true;
        }
      }
    }
    if (foundAny) return;

    HEADER_EPG_ATTR_REGEX.lastIndex = 0;
    let match;
    while ((match = HEADER_EPG_ATTR_REGEX.exec(line)) !== null) {
      const rawVal = (match[1] || match[2] || match[3] || '').trim();
      if (rawVal) {
        this._addCommaSeparatedEpgUrls(rawVal, discoveredEpgSet);
      }
    }
  }

  /**
   * Zero-regex fast-path extractor for core double-quoted #EXTINF attributes
   * (tvg-id, tvg-name, tvg-logo, group-title, catchup-days) within [startPos, endPos).
   */
  extractCoreAttrFast(line, attrName, startPos, endPos) {
    const needle = attrName + '="';
    const needleLen = needle.length;
    let idx = line.indexOf(needle, startPos);
    while (idx !== -1 && idx + needleLen <= endPos) {
      const prev = idx > startPos ? line.charCodeAt(idx - 1) : 32;
      if (prev <= 32) {
        const valStart = idx + needleLen;
        const endQ = line.indexOf('"', valStart);
        if (endQ !== -1 && endQ < endPos) {
          return line.slice(valStart, endQ).trim();
        }
        return '';
      }
      idx = line.indexOf(needle, idx + 1);
    }
    return '';
  }

  _initParseState(content, sourceMeta) {
    const srcId = (sourceMeta && sourceMeta.id) ? sourceMeta.id : 'src_default';
    const srcName = (sourceMeta && sourceMeta.name) ? sourceMeta.name : 'פלייליסט ראשי';
    const srcUrl = (sourceMeta && sourceMeta.url)
      ? sourceMeta.url
      : typeof sourceMeta === 'string'
      ? sourceMeta
      : '';

    const discoveredEpgSet = new Set();
    const xtreamFromSource = this.deriveXtreamEpgUrl(srcUrl);
    if (xtreamFromSource) {
      discoveredEpgSet.add(xtreamFromSource);
    }

    return {
      content: content,
      len: content.length,
      pos: 0,
      srcId: srcId,
      srcName: srcName,
      channels: [],
      categorySet: new Set(),
      categoryMap: new Map(),
      discoveredEpgSet: discoveredEpgSet,
      seenUrls: Object.create(null),
      currentItem: null,
      channelNumber: 1,
      lineIndex: 0,
      duplicatesSkipped: 0
    };
  }

  _stepParseLines(st, deadlineMs) {
    const content = st.content;
    const len = st.len;
    let pos = st.pos;
    let linesInSlice = 0;

    while (pos < len) {
      let nl = content.indexOf('\n', pos);
      if (nl === -1) nl = len;

      let s = pos;
      let e = nl;
      if (e > s && content.charCodeAt(e - 1) === 13) e--;
      while (s < e && content.charCodeAt(s) <= 32) s++;
      while (e > s && content.charCodeAt(e - 1) <= 32) e--;
      pos = nl + 1;

      const currentLineIdx = st.lineIndex++;
      if (s >= e) continue;

      const firstChar = content.charCodeAt(s);
      if (firstChar === 35) { // '#'
        if (currentLineIdx < 30) {
          const line = content.slice(s, e);
          if (line.indexOf('=') !== -1) {
            this._scanHeaderEpgUrls(line, st.discoveredEpgSet);
          }
        }
        if (e - s >= 8 && content.charCodeAt(s + 1) === 69 && content.indexOf('#EXTINF:', s) === s) {
          st.currentItem = this.parseExtInfRange(content, s, e, st.channelNumber, st.srcId, st.srcName);
        } else if (e - s >= 8 && content.charCodeAt(s + 1) === 69 && content.indexOf('#EXTGRP:', s) === s) {
          if (st.currentItem) {
            const grp = this._trimBounds(content, s + 8, e);
            if (grp) st.currentItem.group = this.normalizeGroupName(grp);
          }
        }
      } else if (st.currentItem) {
        const line = content.slice(s, e);
        if (st.seenUrls[line]) {
          st.duplicatesSkipped++;
          st.currentItem = null;
        } else {
          st.seenUrls[line] = true;
          const item = st.currentItem;
          item.url = line;
          item.uid = st.srcId + '::' + this.hashKey(item.name + '|' + line);
          item.id = item.uid;
          item.monogram = this._computeMonogram(item.name);
          item._searchName = item.name.toLowerCase();
          st.channels.push(item);

          if (st.discoveredEpgSet.size === 0) {
            const xtreamFromStream = this.deriveXtreamEpgFromStreamUrl(line);
            if (xtreamFromStream) {
              st.discoveredEpgSet.add(xtreamFromStream);
            }
          }

          const group = item.group || 'טלוויזיה חיה';
          st.categorySet.add(group);
          let catList = st.categoryMap.get(group);
          if (!catList) {
            catList = [];
            st.categoryMap.set(group, catList);
          }
          catList.push(item);

          st.channelNumber++;
          st.currentItem = null;
        }
      }

      linesInSlice++;
      if (deadlineMs > 0 && (linesInSlice & 127) === 0 && Date.now() >= deadlineMs) {
        st.pos = pos;
        return false;
      }
    }

    st.pos = pos;
    return true;
  }

  _finishParseState(st) {
    this.epgUrls = Array.from(st.discoveredEpgSet);
    this.epgUrl = this.epgUrls.length > 0 ? this.epgUrls[0] : '';
    this.channels = st.channels;
    this.categories = Array.from(st.categorySet);
    this.categoryMap = st.categoryMap;
    this.lastParseStats = {
      totalParsed: st.channels.length,
      duplicatesSkipped: st.duplicatesSkipped
    };
    st.content = null;

    return {
      channels: this.channels,
      categories: this.categories,
      categoryMap: this.categoryMap,
      epgUrl: this.epgUrl,
      epgUrls: this.epgUrls
    };
  }

  /**
   * Parse M3U content string via single-pass indexOf('\n') scanner
   * @param {string} content
   * @param {Object} sourceMeta Optional { id, name, url } for Multi-M3U playlists
   */
  parse(content, sourceMeta) {
    this._ensureParserState();
    if (!content || typeof content !== 'string') {
      this.lastParseStats = { totalParsed: 0, duplicatesSkipped: 0 };
      return { channels: [], categories: [], epgUrl: '', epgUrls: [] };
    }
    const st = this._initParseState(content, sourceMeta);
    this._stepParseLines(st, 0);
    return this._finishParseState(st);
  }

  /**
   * Frame-budgeted async M3U parser yielding every chunkBudgetMs (default 6ms)
   * so huge playlists never freeze the webOS UI thread.
   */
  parseChunked(content, sourceMeta, chunkBudgetMs, callback) {
    this._ensureParserState();
    const budget = (typeof chunkBudgetMs === 'number' && chunkBudgetMs >= 1) ? chunkBudgetMs : 6;
    if (!content || typeof content !== 'string') {
      this.lastParseStats = { totalParsed: 0, duplicatesSkipped: 0 };
      const emptyRes = { channels: [], categories: [], epgUrl: '', epgUrls: [] };
      if (typeof callback === 'function') callback(emptyRes);
      return Promise.resolve(emptyRes);
    }

    const st = this._initParseState(content, sourceMeta);
    return new Promise((resolve) => {
      const pump = () => {
        const done = this._stepParseLines(st, Date.now() + budget);
        if (!done) {
          setTimeout(pump, 16);
          return;
        }
        const result = this._finishParseState(st);
        if (typeof callback === 'function') callback(result);
        resolve(result);
      };
      setTimeout(pump, 0);
    });
  }

  deriveXtreamEpgUrl(m3uUrl) {
    if (!m3uUrl || typeof m3uUrl !== 'string') return '';
    if (m3uUrl.indexOf('/get.php?') === -1) return '';
    try {
      const m = m3uUrl.match(XTREAM_GET_REGEX);
      if (!m) return '';
      const base = m[1];
      const query = m[2];
      const userMatch = query.match(XTREAM_USER_REGEX);
      const passMatch = query.match(XTREAM_PASS_REGEX);
      if (userMatch && passMatch) {
        return base + '/xmltv.php?username=' + userMatch[1] + '&password=' + passMatch[1];
      }
    } catch (e) {}
    return '';
  }

  deriveXtreamEpgFromStreamUrl(streamUrl) {
    if (!streamUrl || typeof streamUrl !== 'string') return '';
    // Fast zero-regex guard: Xtream stream URLs end with numeric stream ID (or .ts/.m3u8) after 2-3 path segments
    if (streamUrl.indexOf('http://') !== 0 && streamUrl.indexOf('https://') !== 0) return '';
    const dotIdx = streamUrl.lastIndexOf('.');
    const slashIdx = streamUrl.lastIndexOf('/');
    if (slashIdx <= 8) return '';
    const lastSegEnd = dotIdx > slashIdx ? dotIdx : streamUrl.length;
    if (lastSegEnd <= slashIdx + 1) return '';
    const lastChar = streamUrl.charCodeAt(lastSegEnd - 1);
    if (lastChar < 48 || lastChar > 57) return '';

    try {
      const m = streamUrl.match(XTREAM_STREAM_REGEX);
      if (m && m[1] && m[2] && m[3]) {
        const u = m[2].toLowerCase();
        // Avoid false positives on generic paths like /hls/stream/123.m3u8
        if (u !== 'hls' && u !== 'live' && u !== 'stream' && u !== 'tv' && u !== 'play' && u !== 'channels') {
          return m[1] + '/xmltv.php?username=' + encodeURIComponent(m[2]) + '&password=' + encodeURIComponent(m[3]);
        }
      }
    } catch (e) {}
    return '';
  }

  hashKey(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) + h) + str.charCodeAt(i);
      h = h & h;
    }
    return Math.abs(h).toString(36);
  }

  /**
   * Matches lowercase attribute keys directly by length and charCodes before allocating a lowercase string.
   */
  _matchAttrKeyFast(line, start, end) {
    const kLen = end - start;
    const c0 = line.charCodeAt(start);
    if (kLen === 6 && c0 === 116 && line.indexOf('tvg-id', start) === start) return 'tvg-id';
    if (kLen === 8) {
      if (c0 === 116 && line.indexOf('tvg-name', start) === start) return 'tvg-name';
      if (c0 === 116 && line.indexOf('tvg-logo', start) === start) return 'tvg-logo';
      if (c0 === 116 && line.indexOf('tvg-chno', start) === start) return 'tvg-chno';
    }
    if (kLen === 11 && c0 === 103 && line.indexOf('group-title', start) === start) return 'group-title';
    if (kLen === 12 && c0 === 99 && line.indexOf('catchup-days', start) === start) return 'catchup-days';
    if (kLen === 7 && c0 === 99 && line.indexOf('catchup', start) === start) return 'catchup';
    if (kLen === 14 && c0 === 99 && line.indexOf('catchup-source', start) === start) return 'catchup-source';
    return line.slice(start, end).toLowerCase();
  }

  parseExtInf(line, number, srcId, srcName) {
    return this.parseExtInfRange(line, 0, line.length, number, srcId, srcName);
  }

  parseExtInfRange(line, startPos, endPos, number, srcId, srcName) {
    const item = {
      id: srcId + '_ch_' + number,
      uid: '',
      sourceId: srcId,
      sourceName: srcName,
      originalNumber: number,
      number: number,
      name: '',
      tvgName: '',
      logo: '',
      group: 'טלוויזיה חיה',
      epgId: '',
      url: ''
    };

    // Single-pass zero-regex attribute scanner directly over [startPos, endPos)
    const len = endPos;
    let i = startPos + 8; // skip '#EXTINF:'
    let commaIndex = -1;

    while (i < len) {
      let c = line.charCodeAt(i);
      while (i < len && c <= 32) {
        c = line.charCodeAt(++i);
      }
      if (i >= len) break;
      if (c === 44) { // ','
        commaIndex = i;
        break;
      }

      const keyStart = i;
      while (i < len) {
        c = line.charCodeAt(i);
        if (c === 61 || c <= 32 || c === 44) break; // '=', whitespace, ','
        i++;
      }

      if (i < len && line.charCodeAt(i) === 61) { // '='
        const key = this._matchAttrKeyFast(line, keyStart, i);
        i++; // skip '='
        while (i < len && line.charCodeAt(i) <= 32) i++;

        let val = '';
        if (i < len) {
          const q = line.charCodeAt(i);
          if (q === 34 || q === 39) { // '"' or "'"
            const valStart = i + 1;
            const endQ = line.indexOf(q === 34 ? '"' : "'", valStart);
            if (endQ !== -1 && endQ < len) {
              val = this._trimBounds(line, valStart, endQ);
              i = endQ + 1;
            } else {
              val = this._trimBounds(line, valStart, len);
              i = len;
            }
          } else {
            const valStart = i;
            while (i < len) {
              c = line.charCodeAt(i);
              if (c <= 32 || c === 44) break;
              i++;
            }
            val = this._trimBounds(line, valStart, i);
          }
        }

        if (val) {
          if (key === 'group-title') {
            item.group = this.normalizeGroupName(val);
          } else if (key === 'tvg-chno' || key === 'channel-number' || key === 'ch-number') {
            const parsedNum = parseInt(val, 10);
            if (!isNaN(parsedNum) && parsedNum > 0) {
              item.number = parsedNum;
              item.originalNumber = parsedNum;
            }
          } else if (key === 'tvg-logo') {
            item.logo = val;
          } else if (key === 'tvg-name') {
            item.tvgName = val;
            if (!item.name) item.name = val;
          } else if (key === 'tvg-id' || key === 'channel-id') {
            item.epgId = val;
          } else if (key === 'catchup') {
            item.catchupType = this._internCatchupType(val);
            if (item.catchupDays === undefined) item.catchupDays = 7;
          } else if (key === 'catchup-source') {
            item.catchupSource = val;
            if (item.catchupDays === undefined) item.catchupDays = 7;
          } else if (key === 'catchup-days' || key === 'timeshift' || key === 'tvg-rec') {
            const d = parseInt(val, 10);
            if (!isNaN(d) && d > 0) {
              item.catchupDays = Math.min(7, d);
              if (!item.catchupType) {
                item.catchupType = this._internCatchupType('flussonic');
              }
            }
          }
        }
      } else if (i < len && line.charCodeAt(i) === 44) {
        commaIndex = i;
        break;
      }
    }

    if (commaIndex !== -1) {
      const parsedName = this._trimBounds(line, commaIndex + 1, len);
      if (parsedName) {
        item.name = parsedName;
      }
    }

    if (!item.name) {
      item.name = 'ערוץ ' + number;
    }

    return item;
  }

  /**
   * Interns repeated group-title strings into a lookup table to eliminate duplicate heap strings
   * across 5,000+ channel playlists.
   */
  normalizeGroupName(rawGroup) {
    if (!rawGroup) return 'טלוויזיה חיה';
    this._ensureParserState();
    const trimmed = rawGroup.trim();
    if (!trimmed) return 'טלוויזיה חיה';

    const cached = this._groupInternTable[trimmed];
    if (cached !== undefined) {
      return cached;
    }

    const g = trimmed.toLowerCase();
    let normalized;
    if (g === 'undefined' || g === 'none' || g === 'null' || g === 'uncategorized') {
      normalized = 'טלוויזיה חיה';
    } else {
      normalized = GROUP_NAME_MAP[g] || this._detachShortString(trimmed);
    }

    if (this._groupInternCount >= MAX_GROUP_INTERN_ENTRIES) {
      this._groupInternTable = Object.create(null);
      this._groupInternCount = 0;
    }
    this._groupInternTable[trimmed] = normalized;
    if (this._groupInternTable[normalized] === undefined) {
      this._groupInternTable[normalized] = normalized;
      this._groupInternCount += 2;
    } else {
      this._groupInternCount += 1;
    }
    return normalized;
  }
}

M3UParser.parseChunked = function (content, sourceMeta, chunkBudgetMs, callback) {
  return new M3UParser().parseChunked(content, sourceMeta, chunkBudgetMs, callback);
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = M3UParser;
}
