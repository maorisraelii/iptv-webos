<div align="center">
  <img src="https://files.catbox.moe/f4jrx8.png" alt="IPTV Live TV App Icon" width="128" height="128" />
</div>

<h1 align="center">📺 Live TV — LG webOS, Android TV, Android Phones, iPhone, iPad &amp; Apple TV (v6.2.0)</h1>

<p align="center">
  <strong>Smart, ultra-fast, native-feeling Live TV &amp; 7-Day Catch-Up IPTV player built for LG webOS Smart TVs (webOS 4.0 – 24+), Android TV / Google TV, Android Phones, iPhone / iPad (PWA &amp; Native SwiftUI iOS), Apple TV (Native tvOS), and Web Browsers — featuring Classic &amp; Apple Liquid Glass themes, OSD Program Zapping, Auto-Healing EPG, Seamless Start-Over, Picture Calibration, and Automatic Background OTA Updates.</strong>
</p>

<p align="center">
  <a href="https://maorisraelii.github.io/iptv-webos/">🌐 Open Web Player / Phone PWA</a> •
  <a href="#-english-documentation">English</a> •
  <a href="#-תיעוד-והתקנה-בעברית">עברית (Hebrew)</a> •
  <a href="#-legal-disclaimer--terms-of-use">⚖️ Legal Disclaimer</a> •
  <a href="https://github.com/maorisraelii/iptv-webos/releases/latest">📦 Latest Releases</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-6.2.0%20Unified-0284c7?style=for-the-badge" alt="Version 6.2.0" />
  <img src="https://img.shields.io/badge/LG%20webOS-TV%20IPK-a50034?style=for-the-badge&logo=lg" alt="LG webOS" />
  <img src="https://img.shields.io/badge/Android-TV%20%26%20Phones-16a34a?style=for-the-badge&logo=android" alt="Android TV & Phones" />
  <img src="https://img.shields.io/badge/Apple-iPhone%20%26%20Apple%20TV-000000?style=for-the-badge&logo=apple" alt="iPhone & Apple TV" />
  <img src="https://img.shields.io/badge/Downloader%20Code-2606856-f97316?style=for-the-badge" alt="Downloader Code 2606856" />
  <img src="https://img.shields.io/badge/Themes-Classic%20%2B%20Liquid%20Glass-a855f7?style=for-the-badge" alt="Classic + Liquid Glass" />
</p>

> ✨ **Unified Multi-Platform Release (`v6.2.0`):** Automatic device-type detection across **LG webOS**, **Android TV**, **Android Phones**, **iPad / Tablets (Split-View PWA)**, **iPhone (Safari PWA + Native iOS)**, **Apple TV (Native tvOS)**, and **Desktop Web**. Downloader Code for Android: **`2606856`**.

> ⚖️ **Legal Notice / הבהרה משפטית:** This application is neutral IPTV/M3U media player software only — it does **not** host, provide, sell, distribute, or curate any streams or copyrighted media. Users must supply their own playlists/EPG URLs and bear 100% sole legal responsibility. ([English Disclaimer](#-legal-disclaimer--terms-of-use) • [הצהרה משפטית בעברית](#-הצהרה-משפטית-ותנאי-שימוש))

---

## 📸 Screenshots (v6.2.0)

<p align="center">
  <img src="screenshots/v6-main-classic.png" alt="Live TV Classic Broadcast Theme" width="90%" />
  <br />
  <em><strong>Classic Broadcast Theme (1080p TV):</strong> Virtualized channel list with real-time EPG, mini progress bars, remaining minutes, 16:9 live preview, 5-show Start-Over strip, and single-line remote legend.</em>
</p>

<p align="center">
  <img src="screenshots/v6-main-glass.png" alt="Live TV Apple Liquid Glass Theme" width="90%" />
  <br />
  <em><strong>Apple Liquid Glass Theme (1080p TV):</strong> Instant 60fps theme toggle in Settings with luminous glass panels and zero reboot required.</em>
</p>

<p align="center">
  <img src="screenshots/v6-osd-zapping.png" alt="Fullscreen OSD Program Zapping and Full Synopsis" width="90%" />
  <br />
  <em><strong>Fullscreen Info Bar (OSD) Program Zapping:</strong> Browse past, current, and upcoming programmes directly inside the OSD with Left/Right + OK for Start-Over, full non-truncated synopsis (up to 8 lines), and remaining-time indicator.</em>
</p>

<p align="center">
  <img src="screenshots/v6-guide-7day.png" alt="7-Day Channel Program Guide and VOD" width="90%" />
  <br />
  <em><strong>7-Day Program Guide &amp; Global VOD:</strong> Browse 7 days of programmes per channel or search across all channels, with 1-click Start-Over / Catch-Up.</em>
</p>

<p align="center">
  <img src="screenshots/v6-ipad-landscape.png" alt="iPadOS Split-View Touch PWA UI" width="80%" />
  <br />
  <em><strong>iPadOS &amp; Tablet Split-View PWA (Home Screen):</strong> Auto-detected touch split layout with clean channel list, 16:9 live preview, 5-show catch-up strip, safe-area support, and zero TV remote clutter.</em>
</p>

<p align="center">
  <img src="screenshots/v6-mobile-portrait.png" alt="Android Phone and iPhone Portrait Touch UI" width="38%" />
  <br />
  <em><strong>Android Phone &amp; iPhone Portrait Touch UI:</strong> Sticky 16:9 live player, responsive touch channel list, bottom navigation bar, and auto-landscape fullscreen OSD with touch &amp; double-tap seek controls.</em>
</p>

---

<a id="-english-documentation"></a>
## 🇬🇧 English Documentation

### 🚀 What's New in v6.2.0 (incl. v6.0.0 – v6.1.1)

1. **Live TV Timeshift Rewind (`js/player.js`, `js/app.js`)**:
   - Rewinding Live TV beyond the short live HLS sliding buffer now automatically transitions into **Live Timeshift (Catch-Up)** at the exact target timestamp, coalescing rapid consecutive taps (`250ms`) into one seamless switch — and safely clamping + notifying when a channel lacks catch-up support.
2. **Automatic Device-Type Detection &amp; Dedicated iPadOS Split-View PWA (`html.tablet-touch-ui`)**:
   - Automatically detects **TV / Desktop**, **iPadOS / Touch Tablets**, and **Phones** (`isTabletTouchMode()` / `isMobilePhoneMode()`).
   - **iPad Home Screen PWA** now renders a clean, native-feeling **2-column Split View** in Landscape (`38%` touch channel list + `62%` live preview) and a spacious Portrait layout, with full `env(safe-area-inset-*)` support, touch fullscreen OSD, and zero TV remote clutter (`#color-bar`, virtual keyboard, and TV zoom disabled).
3. **Apple Swift Unit Tests &amp; macOS iPad/tvOS Simulator CI (`apple/Tests/`, `.github/workflows/build_apple.yml`)**:
   - Added `SharedEngineTests.swift` (`XCTestCase` for M3U, EPG, and Catch-Up) and an automated `verify-apple-simulators` job on `macos-15` that runs `xcodebuild test`, boots an iPad Simulator, installs &amp; launches the native app, and verifies zero crashes.
4. **Android Phone, iPhone, Apple TV &amp; v6.0.0 Core Upgrades**:
   - The unified Android APK (`IPTV-Live-AndroidTV.apk`) now auto-detects TV vs Phone/Tablet (`MainActivity.kt`): Android TV stays locked to landscape, while Android Phones browse in **Portrait** with soft-keyboard support (`adjustResize`) and auto-switch to **Landscape** in fullscreen.
   - Sticky 16:9 preview, scrollable full-width touch channel list, bottom tab bar (`Channels`, `7-Day VOD`, `Search`, `Settings`), touch fullscreen OSD (`-15s/+15s`, Start-Over, Program Zap, Play/Pause), and double-tap seek.
2. **iPhone / iPad Support (Safari PWA + Native SwiftUI `IPTV-Live-iOS.ipa`)**:
   - **Web / PWA (`manifest.json`)**: Add [`https://maorisraelii.github.io/iptv-webos/`](https://maorisraelii.github.io/iptv-webos/) to your iPhone Home Screen in Safari for a full-screen standalone app with `playsInline` preview and hardened native HLS Start-Over continuation.
   - **Native iOS App (`apple/iOS/`)**: Built with SwiftUI + `AVKit` supporting Live TV, AirPlay, Picture-in-Picture, 7-Day Catch-Up/Guide, Search, and RTL Hebrew touch controls.
3. **Apple TV Support (Native SwiftUI `IPTV-Live-tvOS.ipa`)**:
   - Native `apple/tvOS/` SwiftUI + `AVKit` app designed for the **Siri Remote Focus Engine** with split channel list + 16:9 live preview, fullscreen OSD program zapping, Start-Over, 7-Day Guide, and M3U/EPG source management.
4. **v6.0.0 Core UX, EPG &amp; Start-Over Overhaul**:
   - **OSD Program Zapping &amp; Full Synopsis**: Zap past/current/next programmes inside the fullscreen Info Bar (`◄ / ►` + `OK`), with up to **8 full-width lines** of synopsis (no `ui-osd-clean` 2-line clipping) and remaining minutes.
   - **Removed Misleading Red `LIVE` Badges**: Clean styling across channel list, preview card, header, and OSD; prominent badges are reserved for active **Catch-Up / Start-Over / Pause / Seek**.
   - **Auto-Healing EPG (`js/epg.js`)**: Coalesced loading, 20s timeout, corrupt/stale/0-match cache detection, exponential backoff retries, wake-from-sleep &amp; midnight rollover recovery, HTML entity cleanup, and `epg:updated` UI auto-refresh.
   - **Seamless Mid-Program Start-Over (`js/player.js`)**: Uses actual `nowUnix` for `lutc` and continues HLS playback seamlessly past the initiation timestamp without freezing, transitioning cleanly to Live when caught up.
   - **Pure Native Audio &amp; Main-First OTA**: Completely removed Web Audio API normalization/loudness memory for clean direct audio, and prioritized `main/ota-manifest.json` so TVs receive OTA updates automatically on every release.

<details>
<summary><strong>📜 Earlier v5.x Milestones (v5.2.0 – v5.8.2)</strong></summary>

- **v5.8.x**: 115 LG webOS Mali GPU &amp; virtual-list performance optimizations + `⚡ ביצועים` tab + fast turbo channel zapping.
- **v5.6.x – v5.7.0**: Global 7-Day VOD discovery, 1-key programme episodes (Blue/`E`), 2-stage power-saving sleep timer, voice command engine, non-destructive default source append.
- **v5.3.0 – v5.5.0**: Unified Classic + Apple Liquid Glass themes, Picture calibration, 35+ UI/Remote settings, in-app GitHub Issue Reporter, built-in Legal Disclaimer, and silent background OTA.

</details>

---

### 📦 Installation Guides (All Platforms)

#### 📺 LG webOS Smart TVs
- **Option 1 — Android Phone One-Click Installer (Recommended):** Download [`IPTV-webOS-Installer.apk`](https://github.com/maorisraelii/iptv-webos/releases/latest/download/IPTV-webOS-Installer.apk), enable **Developer Mode + Key Server** on your LG TV, enter the 6-char passphrase in the app, and tap **Install / Update**.
- **Option 2 — PC (webOS Dev Manager):** Download [`IPTV-Live-webOS.ipk`](https://github.com/maorisraelii/iptv-webos/releases/latest/download/IPTV-Live-webOS.ipk) from [Latest Releases](https://github.com/maorisraelii/iptv-webos/releases/latest) and install via **webOS Dev Manager**.

#### 🤖 Android TV / Google TV &amp; Android Phones
- **Downloader App (TV or Phone):** Install **Downloader by AFTVnews**, enter code **`2606856`** (`https://aftv.news/2606856`), and install [`IPTV-Live-AndroidTV.apk`](https://github.com/maorisraelii/iptv-webos/releases/latest/download/IPTV-Live-AndroidTV.apk).
- **Direct APK / USB / ADB:** Download [`IPTV-Live-AndroidTV.apk`](https://github.com/maorisraelii/iptv-webos/releases/latest/download/IPTV-Live-AndroidTV.apk) directly on your Android phone or TV, or run `adb install -r IPTV-Live-AndroidTV.apk`.

#### 🍏 iPhone / iPad &amp; Apple TV
- **iPhone / iPad — Instant Safari PWA (No Signing / No Expiration / No PC):** Open [`https://maorisraelii.github.io/iptv-webos/`](https://maorisraelii.github.io/iptv-webos/) in **Safari** → tap **Share** → **Add to Home Screen**.
- **iPhone / iPad — Native App via SideStore / AltStore (Free Apple ID, No iTunes Needed):**
  1. Add our official source URL in **SideStore** (or **AltStore**):
     ```text
     https://maorisraelii.github.io/iptv-webos/altstore-source.json
     ```
  2. Install &amp; refresh **IPTV Live TV** with 1 tap using your free Apple ID (SideStore refreshes directly on-device over Wi-Fi without a PC/iTunes).
- **Apple TV (`IPTV-Live-tvOS.ipa`) &amp; Manual Sideload:** Download the unsigned `.ipa` from [GitHub Releases](https://github.com/maorisraelii/iptv-webos/releases/latest) and sign/install using **Sideloadly** (Windows/Mac, free Apple ID — 7-day refresh) or **Xcode**, or build locally from `apple/` via `xcodegen generate`. *(Apple requires per-device signing on iOS/tvOS unless distributed via a paid \$99/yr Developer account / TestFlight.)*

---

<a id="-legal-disclaimer--terms-of-use"></a>
### ⚖️ Legal Disclaimer &amp; Terms of Use
- **Media Player Software Only:** This project is strictly neutral IPTV / M3U / XMLTV player software. It does **not** host, stream, sell, or distribute any channels or copyrighted media.
- **User Responsibility:** Users must supply their own playlists and XMLTV EPG URLs and bear **100% sole legal responsibility** for complying with applicable copyright and broadcasting laws.
- **Provided "AS-IS":** Provided strictly **"AS-IS"** without warranty of any kind.

---

<a id="-תיעוד-והתקנה-בעברית"></a>
## 🇮🇱 תיעוד והתקנה בעברית

### 🚀 מה חדש בגרסה v6.2.0 (כולל v6.0.0 – v6.1.1)?

1. **הרצה אחורה בשידור חי (Live Timeshift Rewind — `js/player.js`, `js/app.js`)**:
   - הרצה אחורה בשידור חי מעבר לחלון ה-HLS הקצר עוברת כעת אוטומטית ל-**Live Timeshift (Catch-Up)** לנקודת הזמן המבוקשת, עם איחוד לחיצות מהירות (`250ms`) והודעה ברורה אם הערוץ אינו תומך ב-Catch-Up.
2. **זיהוי מכשיר אוטומטי וממשק iPadOS Split-View ייעודי ל-'הוסף למסך הבית' (`html.tablet-touch-ui`)**:
   - האתר מזהה אוטומטית **טלוויזיה / מחשב**, **אייפד / טאבלט** ו**טלפון** ומתאים את הממשק בזמן אמת.
   - באייפד ("הוסף למסך הבית") מוצג ממשק נקי ומותאם למגע (Split-View של 38% רשימת ערוצים + 62% נגן ב-Landscape ופריסה מרווחת ב-Portrait), עם תמיכת `Safe-Area`, OSD מגע מלא וללא שאריות של שלט הטלוויזיה.
3. **בדיקות Swift ואימות אמולטור iPad ו-tvOS אוטומטי (`apple/Tests/`, `build_apple.yml`)**:
   - נוספו בדיקות יחידה ב-Swift (`SharedEngineTests.swift`) ו-job ב-GitHub Actions (`macos-15`) שמריץ טסטים, מפעיל iPad Simulator, מתקין ומשגר את האפליקציה הנייטיבית ומוודא יציבות.
4. **תמיכה מלאה בטלפוני אנדרואיד, אייפון, Apple TV ושדרוגי v6.0.0**:
   - קובץ ה-APK המאוחד (`IPTV-Live-AndroidTV.apk`) מזהה אוטומטית אם מדובר בטלוויזיה או בטלפון: בטלוויזיה המסך נשאר Landscape, ובטלפון הגלישה היא ב-**Portrait** עם מקלדת טלפון תקינה (`adjustResize`) ומעבר אוטומטי ל-**Landscape** במסך מלא.
   - נגן 16:9 צמוד למעלה, רשימת ערוצים מלאה בגלילת מגע, סרגל ניווט תחתון (`ערוצים`, `VOD 7 ימים`, `חיפוש`, `הגדרות`), OSD מגע במסך מלא (`-15s/+15s`, Start-Over, זפזופ תוכניות, השהיה/נגינה) והקשה כפולה בצדדים להרצה.
2. **תמיכה באייפון / אייפד (Safari PWA + אפליקציית SwiftUI נייטיב `IPTV-Live-iOS.ipa`)**:
   - **אפליקציית Web / PWA (`manifest.json`)**: פתיחה ב-Safari בכתובת [`https://maorisraelii.github.io/iptv-webos/`](https://maorisraelii.github.io/iptv-webos/) ← **הוסף למסך הבית**, כולל `playsInline` וניגון HLS נייטיב מוקשח ב-Start-Over.
   - **אפליקציית iOS נייטיב (`apple/iOS/`)**: בנויה ב-SwiftUI + `AVKit` עם AirPlay, Picture-in-Picture, מדריך 7 ימים, חיפוש וממשק RTL בעברית.
3. **תמיכה ב-Apple TV (אפליקציית tvOS נייטיב `IPTV-Live-tvOS.ipa`)**:
   - אפליקציית SwiftUI + `AVKit` ייעודית ל-**Siri Remote Focus Engine** עם רשימת ערוצים + תצוגה מקדימה 16:9, OSD במסך מלא עם זפזופ תוכניות ו-Start-Over, מדריך 7 ימים, חיפוש וניהול מקורות.
4. **שדרוגי הליבה של v6.0.0**:
   - **זפזופ תוכניות בפס המידע ותקציר מלא**: דפדוף בין תוכניות העבר/הווה/עתיד ב-OSD (`◄ / ►` + `OK`), תקציר מלא עד **8 שורות** ללא חיתוך, ודקות שנותרו.
   - **הסרת תגית ה-LIVE האדומה המטעה**: חיווי בולט נשמר רק למצב **Catch-Up / Start-Over / השהיה / הרצה**.
   - **EPG מתרפא אוטומטית (`js/epg.js`)**: זיהוי מטמון פגום/ישן, ניסיונות חוזרים ברקע, התאוששות מהתעוררות ומעבר חצות, ניקוי ישויות HTML ורענון אוטומטי של הממשק.
   - **Start-Over רציף ללא תקיעה (`js/player.js`)**: שימוש ב-`nowUnix` והמשך חלק של זרם ה-HLS מעבר לנקודת ההפעלה, כולל מעבר נקי לשידור חי.
   - **אודיו נקי ישיר מהנגן ו-OTA אוטומטי מ-`main`**: הוסרו כל שאריות נרמול הסאונד, ובדיקת ה-OTA פונה כעת קודם ל-`main/ota-manifest.json`.

---

### 📦 מדריכי התקנה מהירים

#### 📺 LG webOS
- **אשף אנדרואיד מהטלפון (מומלץ):** הורד את [`IPTV-webOS-Installer.apk`](https://github.com/maorisraelii/iptv-webos/releases/latest/download/IPTV-webOS-Installer.apk), הפעל **Developer Mode + Key Server** בטלוויזיה, הזן Passphrase בן 6 תווים והתקן בלחיצה אחת.
- **מחשב (webOS Dev Manager):** הורד את [`IPTV-Live-webOS.ipk`](https://github.com/maorisraelii/iptv-webos/releases/latest/download/IPTV-Live-webOS.ipk) מ-[GitHub Releases](https://github.com/maorisraelii/iptv-webos/releases/latest) והתקן דרך **webOS Dev Manager**.

#### 🤖 Android TV וטלפוני אנדרואיד
- **אפליקציית Downloader:** הזן קוד **`2606856`** (`https://aftv.news/2606856`) להתקנה ישירה של [`IPTV-Live-AndroidTV.apk`](https://github.com/maorisraelii/iptv-webos/releases/latest/download/IPTV-Live-AndroidTV.apk) בטלוויזיה או בטלפון.
- **ישירות בטלפון / USB / ADB:** הורד והתקן את [`IPTV-Live-AndroidTV.apk`](https://github.com/maorisraelii/iptv-webos/releases/latest/download/IPTV-Live-AndroidTV.apk).

#### 🍏 אייפון / אייפד ו-Apple TV
- **אייפון / אייפד — אפליקציית Safari PWA (הכי קל, בלי חתימות, בלי תפוגה ובלי מחשב):** פתח ב-**Safari** את [`https://maorisraelii.github.io/iptv-webos/`](https://maorisraelii.github.io/iptv-webos/) ← כפתור **שתף** ← **הוסף למסך הבית**.
- **אייפון / אייפד — אפליקציית iOS נייטיב דרך SideStore / AltStore (עם Apple ID חינמי, בלי iTunes):**
  1. הוסף באפליקציית **SideStore** (או **AltStore**) את כתובת המקור הרשמית:
     ```text
     https://maorisraelii.github.io/iptv-webos/altstore-source.json
     ```
  2. התקן ועדכן את **IPTV Live TV** בלחיצה אחת עם חשבון Apple ID חינמי (ב-SideStore גם החידוש מתבצע ישירות מהאייפון בלי מחשב).
- **Apple TV (`IPTV-Live-tvOS.ipa`) והתקנה ידנית:** הורד את ה-`.ipa` מ-[GitHub Releases](https://github.com/maorisraelii/iptv-webos/releases/latest) וחתום/התקן עם **Sideloadly** (ב-Windows/Mac עם Apple ID חינמי — דורש חידוש כל 7 ימים) או **Xcode**. *(אפל מחייבת חתימה על קובצי iOS/tvOS, ולכן בלי חשבון מפתח בתשלום \$99/שנה / TestFlight יש לחתום עם הכלי וה-Apple ID החינמי שלך.)*

---

### 🎮 שלט הטלוויזיה (LG webOS &amp; Android TV)

| כפתור בשלט / Button | מצב רשימה (Browse) | מצב מסך מלא (Fullscreen) |
| :--- | :--- | :--- |
| **▲ / ▼** או **CH+ / CH-** | דפדוף ברשימת הערוצים | לחיצה 1: פתיחת פס מידע • לחיצה 2+: זפזופ ערוצים |
| **◄ (שמאל / Left)** | מעבר לסטריפ 5 התוכניות | **כשפס המידע פתוח:** תוכנית הבאה (`OK` ל-Start-Over) • **כשמוסתר:** הרצה קדימה (`×2 → ×16`) |
| **► (ימין / Right)** | חזרה לרשימת הערוצים | **כשפס המידע פתוח:** תוכנית קודמת (`OK` ל-Start-Over) • **כשמוסתר:** הרצה אחורה (`×2 → ×16`) |
| **OK (קצר / ארוך 0.5 ש')** | הפעלה / מסך מלא / Start-Over מהסטריפ | קצר: השהיה/המשך או הפעלת תוכנית ב-OSD • ארוך: הפעלה/כיבוי של Start-Over |
| **0–9** | מעבר מהיר לפי מספר ערוץ | מעבר מהיר לפי מספר ערוץ |
| **אדום 🔴 / ירוק 🟢 / כחול 🔵 / צהוב 🟡** | אדום: יציאה מ-Start-Over • כחול: כל הפרקים • צהוב: מדריך 7 ימים | אדום: Start-Over/חי • ירוק: אחורה • כחול: קדימה • צהוב: מדריך 7 ימים |
| **Back / Return** | חזרה למסך מלא / סגירת מודאל | לחיצה 1: סגירת זפזופ/הסתרת OSD • לחיצה 2: חזרה לרשימת הערוצים |

---

<a id="-הצהרה-משפטית-ותנאי-שימוש"></a>
### ⚖️ הצהרה משפטית ותנאי שימוש
- **נגן מדיה טכנולוגי בלבד:** אפליקציה זו הינה נגן מדיה טכנולוגי בלבד לקובצי M3U / XMLTV שמזין המשתמש, ואינה מארחת, משדרת או מפיצה תכנים המוגנים בזכויות יוצרים.
- **אחריות המשתמש:** המשתמש נדרש לספק מקורות משלו ונושא ב-100% אחריות משפטית על חוקיותם.
- **ללא אחריות ("AS-IS"):** התוכנה מסופקת "כמות שהיא" ללא אחריות מכל סוג.
