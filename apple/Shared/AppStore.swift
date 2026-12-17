import AVFoundation
import AVKit
import Combine
import Foundation

@MainActor
final class AppStore: ObservableObject {
    static let defaultDemoM3UURL = "https://iptv-org.github.io/iptv/countries/il.m3u"

    @Published var sources: [M3USource] = []
    @Published var customEPGURL: String = ""
    @Published var channels: [Channel] = []
    @Published var categories: [String] = []
    @Published var selectedCategory: String = "הכל"
    @Published var favoriteIDs: Set<String> = []

    @Published var currentChannel: Channel?
    @Published var activeProgram: EPGProgram?
    @Published var isCatchupMode: Bool = false
    @Published var isPlaying: Bool = false
    @Published var isBuffering: Bool = false
    @Published var isLoadingSources: Bool = false
    @Published var isLoadingEPG: Bool = false
    @Published var isFullscreen: Bool = false
    @Published var statusMessage: String?
    @Published var errorMessage: String?

    let player: AVPlayer
    let epgService = EPGService()

    private let defaults = UserDefaults.standard
    private let sourcesKey = "iptv_apple_sources_v1"
    private let customEPGKey = "iptv_apple_custom_epg_v1"
    private let favoritesKey = "iptv_apple_favorites_v1"
    private let lastChannelKey = "iptv_apple_last_channel_v1"

    private var playerObservers: [Any] = []
    private var itemEndObserver: NSObjectProtocol?
    private var itemStatusObservation: NSKeyValueObservation?
    private var timeControlObservation: NSKeyValueObservation?

    init() {
        self.player = AVPlayer()
        self.player.allowsExternalPlayback = true
        self.player.usesExternalPlaybackWhileExternalScreenIsActive = true
        configureAudioSession()
        observePlayerState()
        loadPersistedState()

        Task {
            await refreshAll()
        }
    }

    deinit {
        itemStatusObservation?.invalidate()
        timeControlObservation?.invalidate()
        if let itemEndObserver {
            NotificationCenter.default.removeObserver(itemEndObserver)
        }
    }

    private func configureAudioSession() {
        #if os(iOS) || os(tvOS)
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .moviePlayback, options: [.allowAirPlay])
            try session.setActive(true)
        } catch {
            // Ignore audio session activation errors in simulator/background
        }
        #endif
    }

    private func observePlayerState() {
        timeControlObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] player, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                switch player.timeControlStatus {
                case .playing:
                    self.isPlaying = true
                    self.isBuffering = false
                    self.errorMessage = nil
                case .waitingToPlayAtSpecifiedRate:
                    self.isBuffering = true
                case .paused:
                    self.isPlaying = false
                    self.isBuffering = false
                @unknown default:
                    break
                }
            }
        }
    }

    private func loadPersistedState() {
        if let data = defaults.data(forKey: sourcesKey),
           let decoded = try? JSONDecoder().decode([M3USource].self, from: data),
           !decoded.isEmpty {
            self.sources = decoded
        } else {
            self.sources = [
                M3USource(
                    id: "default_il_demo",
                    name: "ערוצי ישראל (ברירת מחדל)",
                    url: Self.defaultDemoM3UURL,
                    epgUrl: EPGService.defaultLiveEPGURLs.first ?? "",
                    isEnabled: true
                )
            ]
        }

        self.customEPGURL = defaults.string(forKey: customEPGKey) ?? ""
        if let favs = defaults.array(forKey: favoritesKey) as? [String] {
            self.favoriteIDs = Set(favs)
        }
    }

    func persistSources() {
        if let data = try? JSONEncoder().encode(sources) {
            defaults.set(data, forKey: sourcesKey)
        }
    }

    func persistCustomEPG() {
        defaults.set(customEPGURL, forKey: customEPGKey)
    }

    func persistFavorites() {
        defaults.set(Array(favoriteIDs), forKey: favoritesKey)
    }

    func refreshAll() async {
        await loadPlaylists()
        await loadEPG()
    }

    func loadPlaylists() async {
        isLoadingSources = true
        defer { isLoadingSources = false }

        let enabledSources = sources.filter(\.isEnabled)
        var aggregatedChannels: [Channel] = []
        var seenURLs = Set<String>()
        var discoveredEPGs: [String] = []

        for src in enabledSources {
            guard let url = URL(string: src.url.trimmingCharacters(in: .whitespacesAndNewlines)) else { continue }
            do {
                var request = URLRequest(url: url)
                request.timeoutInterval = 20
                let (data, response) = try await URLSession.shared.data(for: request)
                if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                    continue
                }
                if let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) {
                    let parsed = M3UParser.parse(text, sourceURL: src.url)
                    for ch in parsed.channels where !seenURLs.contains(ch.url) {
                        seenURLs.insert(ch.url)
                        var numbered = ch
                        numbered.number = aggregatedChannels.count + 1
                        aggregatedChannels.append(numbered)
                    }
                    discoveredEPGs.append(contentsOf: parsed.epgUrls)
                }
            } catch {
                continue
            }
        }

        if aggregatedChannels.isEmpty {
            aggregatedChannels = Self.fallbackDemoChannels
            statusMessage = "נטענה רשימת הדגמה מקומית (בדוק חיבור רשת או מקור M3U)"
        } else {
            statusMessage = "נטענו \(aggregatedChannels.count) ערוצים"
        }

        self.channels = aggregatedChannels
        var cats: [String] = []
        var seenCats = Set<String>()
        for ch in aggregatedChannels where !seenCats.contains(ch.group) {
            seenCats.insert(ch.group)
            cats.append(ch.group)
        }
        self.categories = cats

        if currentChannel == nil {
            let lastURL = defaults.string(forKey: lastChannelKey)
            let initial = aggregatedChannels.first(where: { $0.url == lastURL }) ?? aggregatedChannels.first
            if let initial {
                play(channel: initial)
            }
        }
    }

    func loadEPG() async {
        isLoadingEPG = true
        defer { isLoadingEPG = false }

        var urls: [String] = []
        let trimmedCustom = customEPGURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedCustom.isEmpty {
            urls.append(trimmedCustom)
        }
        for src in sources where src.isEnabled && !src.epgUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            urls.append(src.epgUrl)
        }
        urls.append(contentsOf: EPGService.defaultLiveEPGURLs)

        await epgService.loadEPG(from: urls)
        objectWillChange.send()
    }

    var filteredChannels: [Channel] {
        switch selectedCategory {
        case "הכל":
            return channels
        case "מועדפים":
            return channels.filter { favoriteIDs.contains($0.id) }
        default:
            return channels.filter { $0.group == selectedCategory }
        }
    }

    func isFavorite(_ channel: Channel) -> Bool {
        favoriteIDs.contains(channel.id)
    }

    func toggleFavorite(_ channel: Channel) {
        if favoriteIDs.contains(channel.id) {
            favoriteIDs.remove(channel.id)
        } else {
            favoriteIDs.insert(channel.id)
        }
        persistFavorites()
    }

    func play(channel: Channel) {
        guard let url = URL(string: channel.url) else {
            errorMessage = "כתובת שידור לא תקינה"
            return
        }
        currentChannel = channel
        activeProgram = epgService.currentProgram(for: channel)
        isCatchupMode = false
        errorMessage = nil
        defaults.set(channel.url, forKey: lastChannelKey)
        startPlayback(url: url)
    }

    func playCatchup(channel: Channel, program: EPGProgram, customStart: Date? = nil) {
        if channel.hasCatchupSupport,
           let catchupURL = CatchupURLBuilder.buildCatchupURL(channel: channel, program: program, customStart: customStart) {
            currentChannel = channel
            activeProgram = program
            isCatchupMode = true
            errorMessage = nil
            statusMessage = "מנגן Catch-Up: \(program.title)"
            startPlayback(url: catchupURL)
        } else {
            statusMessage = "הערוץ \(channel.name) אינו תומך ב-Catch-Up — מנגן שידור חי"
            play(channel: channel)
        }
    }

    func startOver() {
        guard let channel = currentChannel else { return }
        let prog = activeProgram ?? epgService.currentProgram(for: channel)
        if let prog, channel.hasCatchupSupport {
            playCatchup(channel: channel, program: prog, customStart: prog.start)
        } else if isCatchupMode {
            player.seek(to: .zero)
            player.play()
        } else {
            statusMessage = "התחל מהתחלה זמין בערוצים עם תמיכת Catch-Up"
        }
    }

    func returnToLive() {
        guard let channel = currentChannel else { return }
        play(channel: channel)
    }

    func zapProgram(delta: Int) {
        guard let channel = currentChannel else { return }
        let list = epgService.resolvePrograms(for: channel)
        guard !list.isEmpty else {
            statusMessage = "אין נתוני לוח שידורים לערוץ זה"
            return
        }

        let now = Date()
        let baseIndex: Int
        if let active = activeProgram, let idx = list.firstIndex(where: { $0.id == active.id }) {
            baseIndex = idx
        } else if let liveIdx = list.firstIndex(where: { $0.isLive(at: now) }) {
            baseIndex = liveIdx
        } else {
            baseIndex = max(0, list.count - 1)
        }

        let targetIndex = min(max(baseIndex + delta, 0), list.count - 1)
        let targetProgram = list[targetIndex]
        if targetProgram.isFuture(at: now) {
            statusMessage = "התוכנית \"\(targetProgram.title)\" טרם שודרה"
            return
        }
        if targetProgram.isLive(at: now) && !isCatchupMode {
            play(channel: channel)
        } else {
            playCatchup(channel: channel, program: targetProgram)
        }
    }

    func nextChannel() {
        let pool = filteredChannels.isEmpty ? channels : filteredChannels
        guard !pool.isEmpty else { return }
        guard let current = currentChannel,
              let idx = pool.firstIndex(where: { $0.id == current.id }) else {
            if let first = pool.first { play(channel: first) }
            return
        }
        let nextIdx = (idx + 1) % pool.count
        play(channel: pool[nextIdx])
    }

    func previousChannel() {
        let pool = filteredChannels.isEmpty ? channels : filteredChannels
        guard !pool.isEmpty else { return }
        guard let current = currentChannel,
              let idx = pool.firstIndex(where: { $0.id == current.id }) else {
            if let first = pool.first { play(channel: first) }
            return
        }
        let prevIdx = (idx - 1 + pool.count) % pool.count
        play(channel: pool[prevIdx])
    }

    func togglePlayPause() {
        if player.timeControlStatus == .playing {
            player.pause()
        } else {
            player.play()
        }
    }

    func seek(by seconds: Double) {
        let current = player.currentTime()
        let currentSeconds = CMTimeGetSeconds(current)
        guard currentSeconds.isFinite else { return }
        let target = max(0, currentSeconds + seconds)
        player.seek(to: CMTime(seconds: target, preferredTimescale: 600))
    }

    func addSource(name: String, url: String, epgUrl: String = "") {
        let cleanURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanURL.isEmpty else { return }
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let source = M3USource(
            name: cleanName.isEmpty ? "מקור חדש" : cleanName,
            url: cleanURL,
            epgUrl: epgUrl.trimmingCharacters(in: .whitespacesAndNewlines),
            isEnabled: true
        )
        sources.append(source)
        persistSources()
        Task { await refreshAll() }
    }

    func removeSource(_ source: M3USource) {
        sources.removeAll { $0.id == source.id }
        persistSources()
        Task { await refreshAll() }
    }

    func toggleSource(_ source: M3USource) {
        guard let idx = sources.firstIndex(where: { $0.id == source.id }) else { return }
        sources[idx].isEnabled.toggle()
        persistSources()
        Task { await refreshAll() }
    }

    func resetToDefaultSources() {
        sources = [
            M3USource(
                id: "default_il_demo",
                name: "ערוצי ישראל (ברירת מחדל)",
                url: Self.defaultDemoM3UURL,
                epgUrl: EPGService.defaultLiveEPGURLs.first ?? "",
                isEnabled: true
            )
        ]
        customEPGURL = ""
        persistSources()
        persistCustomEPG()
        Task { await refreshAll() }
    }

    func search(query: String) -> (channels: [Channel], vod: [VODItem]) {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return ([], []) }

        let matchedChannels = channels.filter { ch in
            ch.name.lowercased().contains(q) || ch.group.lowercased().contains(q)
        }

        var matchedVOD: [VODItem] = []
        let now = Date()
        for ch in channels {
            for prog in epgService.resolvePrograms(for: ch) where prog.start <= now {
                if prog.title.lowercased().contains(q) || prog.description.lowercased().contains(q) {
                    matchedVOD.append(VODItem(channel: ch, program: prog))
                    if matchedVOD.count >= 60 { break }
                }
            }
            if matchedVOD.count >= 60 { break }
        }
        return (matchedChannels, matchedVOD)
    }

    private func startPlayback(url: URL) {
        if let itemEndObserver {
            NotificationCenter.default.removeObserver(itemEndObserver)
            self.itemEndObserver = nil
        }
        itemStatusObservation?.invalidate()

        let item = AVPlayerItem(url: url)
        item.preferredForwardBufferDuration = 6.0

        itemStatusObservation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if item.status == .failed {
                    self.isBuffering = false
                    self.errorMessage = item.error?.localizedDescription ?? "שגיאה בטעינת השידור"
                }
            }
        }

        itemEndObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if self.isCatchupMode {
                    self.returnToLive()
                }
            }
        }

        isBuffering = true
        player.replaceCurrentItem(with: item)
        player.play()
    }

    static let fallbackDemoChannels: [Channel] = [
        Channel(number: 11, name: "כאן 11", url: "https://kan11.media.kan.org.il/hls/live/2024514/2024514/master.m3u8", group: "ערוצים מרכזיים", tvgId: "kan11"),
        Channel(number: 12, name: "קשת 12", url: "https://mako-streaming.akamaized.net/stream/hls/live/2033791/k12dvr/master.m3u8", group: "ערוצים מרכזיים", tvgId: "keshet12"),
        Channel(number: 13, name: "רשת 13", url: "https://d18b0e65.akamaized.net/hls/live/2025305/reshet13/master.m3u8", group: "ערוצים מרכזיים", tvgId: "reshet13"),
        Channel(number: 14, name: "עכשיו 14", url: "https://now14.g-mana.live/media/97723482-e2f4-4c6f-a316-5a1983f3e6e4/mainManifest.m3u8", group: "חדשות ואקטואליה", tvgId: "now14"),
        Channel(number: 23, name: "כאן חינוכית", url: "https://kan23.media.kan.org.il/hls/live/2024691/2024691/master.m3u8", group: "ילדים ונוער", tvgId: "kanchinuchit"),
        Channel(number: 33, name: "מכאן 33", url: "https://makan.media.kan.org.il/hls/live/2024681/2024681/master.m3u8", group: "ערוצים מרכזיים", tvgId: "makan33")
    ]
}
