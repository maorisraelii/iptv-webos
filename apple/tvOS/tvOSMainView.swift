import AVKit
import SwiftUI

enum tvOSTab: String, CaseIterable, Identifiable {
    case channels = "ערוצים"
    case guide = "מדריך 7 ימים"
    case search = "חיפוש"
    case settings = "מקורות והגדרות"

    var id: String { rawValue }
}

struct tvOSMainView: View {
    @EnvironmentObject private var store: AppStore
    @State private var selectedTab: tvOSTab = .channels

    var body: some View {
        ZStack {
            LinearGradient(
                colors: [Color(red: 0.04, green: 0.06, blue: 0.11), Color(red: 0.08, green: 0.11, blue: 0.18)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            .ignoresSafeArea()

            VStack(spacing: 24) {
                // 10-foot Top Navigation Bar
                HStack(spacing: 24) {
                    Text("IPTV Live TV")
                        .font(.title2.bold())
                        .foregroundColor(.white)

                    Spacer()

                    ForEach(tvOSTab.allCases) { tab in
                        Button {
                            selectedTab = tab
                        } label: {
                            Text(tab.rawValue)
                                .font(.headline)
                                .padding(.horizontal, 22)
                                .padding(.vertical, 10)
                                .background(
                                    selectedTab == tab
                                    ? Color(red: 0.25, green: 0.65, blue: 1.0)
                                    : Color.white.opacity(0.08),
                                    in: Capsule()
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 60)
                .padding(.top, 30)

                // Active Tab Content
                Group {
                    switch selectedTab {
                    case .channels:
                        tvOSChannelsSplitView()
                    case .guide:
                        tvOSGuide7DayView()
                    case .search:
                        tvOSSearchView()
                    case .settings:
                        tvOSSettingsView()
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            if store.isFullscreen {
                tvOSFullscreenPlayerView()
                    .transition(.opacity)
                    .zIndex(10)
            }
        }
        .onPlayPauseCommand {
            store.togglePlayPause()
        }
    }
}

// MARK: - tvOS AVPlayer Wrapper

struct tvOSAVPlayerLayerView: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        vc.showsPlaybackControls = false
        vc.videoGravity = .resizeAspect
        vc.view.backgroundColor = .black
        return vc
    }

    func updateUIViewController(_ uiViewController: AVPlayerViewController, context: Context) {
        if uiViewController.player !== player {
            uiViewController.player = player
        }
    }
}

// MARK: - Split Channel List + 16:9 Live Preview

private struct tvOSChannelsSplitView: View {
    @EnvironmentObject private var store: AppStore
    @FocusState private var focusedChannelID: String?

    var body: some View {
        HStack(spacing: 36) {
            // Channel List + Category Strip (RTL Start)
            VStack(alignment: .leading, spacing: 16) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 12) {
                        ForEach(["הכל", "מועדפים"] + store.categories, id: \.self) { category in
                            Button {
                                store.selectedCategory = category
                            } label: {
                                Text(category)
                                    .font(.callout.weight(.semibold))
                                    .padding(.horizontal, 18)
                                    .padding(.vertical, 8)
                                    .background(
                                        store.selectedCategory == category
                                        ? Color(red: 0.25, green: 0.65, blue: 1.0)
                                        : Color.white.opacity(0.1),
                                        in: Capsule()
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 4)
                }

                ScrollView {
                    LazyVStack(spacing: 10) {
                        ForEach(store.filteredChannels) { channel in
                            let prog = store.epgService.currentProgram(for: channel)
                            let isCurrent = store.currentChannel?.id == channel.id

                            Button {
                                if isCurrent {
                                    store.isFullscreen = true
                                } else {
                                    store.play(channel: channel)
                                }
                            } label: {
                                HStack(spacing: 14) {
                                    tvOSChannelBadge(channel: channel)

                                    VStack(alignment: .leading, spacing: 4) {
                                        Text("\(channel.number). \(channel.name)")
                                            .font(.headline)
                                            .foregroundColor(.white)
                                            .lineLimit(1)
                                        if let prog {
                                            Text("\(prog.title) • \(prog.timeRangeText)")
                                                .font(.caption)
                                                .foregroundColor(.white.opacity(0.75))
                                                .lineLimit(1)
                                        } else {
                                            Text(channel.group)
                                                .font(.caption)
                                                .foregroundColor(.gray)
                                        }
                                    }

                                    Spacer()

                                    if store.isFavorite(channel) {
                                        Image(systemName: "star.fill")
                                            .foregroundColor(.yellow)
                                    }
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 12)
                                .background(
                                    isCurrent
                                    ? Color(red: 0.25, green: 0.65, blue: 1.0).opacity(0.28)
                                    : Color.white.opacity(0.07),
                                    in: RoundedRectangle(cornerRadius: 14)
                                )
                            }
                            .buttonStyle(.plain)
                            .focused($focusedChannelID, equals: channel.id)
                            .scaleEffect(focusedChannelID == channel.id ? 1.03 : 1.0)
                            .animation(.easeOut(duration: 0.15), value: focusedChannelID)
                        }
                    }
                    .padding(.vertical, 6)
                }
            }
            .frame(maxWidth: 640)

            // 16:9 Live Preview & Now Playing Info
            VStack(alignment: .leading, spacing: 20) {
                Button {
                    store.isFullscreen = true
                } label: {
                    ZStack(alignment: .bottomLeading) {
                        tvOSAVPlayerLayerView(player: store.player)
                            .aspectRatio(16 / 9, contentMode: .fit)
                            .clipShape(RoundedRectangle(cornerRadius: 18))
                            .overlay(
                                RoundedRectangle(cornerRadius: 18)
                                    .stroke(Color.white.opacity(0.18), lineWidth: 2)
                            )

                        if store.isBuffering {
                            ProgressView()
                                .scaleEffect(1.5)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                        }

                        HStack {
                            Text(store.isCatchupMode ? "CATCH-UP" : "שידור חי")
                                .font(.caption.bold())
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(Color.red.opacity(0.85), in: Capsule())
                            Spacer()
                            Label("לחץ למסך מלא", systemImage: "arrow.up.left.and.arrow.down.right")
                                .font(.caption.bold())
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(.ultraThinMaterial, in: Capsule())
                        }
                        .padding(16)
                    }
                }
                .buttonStyle(.plain)

                if let ch = store.currentChannel {
                    let adjacent = store.epgService.adjacentPrograms(for: ch)
                    let currentProg = store.activeProgram ?? adjacent.current

                    VStack(alignment: .leading, spacing: 10) {
                        Text("\(ch.number). \(ch.name)")
                            .font(.title3.bold())
                            .foregroundColor(.white)

                        if let prog = currentProg {
                            Text("\(prog.title) (\(prog.timeRangeText))")
                                .font(.headline)
                                .foregroundColor(Color(red: 0.25, green: 0.65, blue: 1.0))
                            if !prog.description.isEmpty {
                                Text(prog.description)
                                    .font(.callout)
                                    .foregroundColor(.white.opacity(0.8))
                                    .lineLimit(3)
                            }
                            ProgressView(value: prog.progress())
                                .tint(Color(red: 0.25, green: 0.65, blue: 1.0))
                        }

                        if let next = adjacent.next {
                            Text("הבא בתור: \(next.title) • \(next.timeRangeText)")
                                .font(.caption)
                                .foregroundColor(.gray)
                        }

                        HStack(spacing: 16) {
                            Button {
                                store.isFullscreen = true
                            } label: {
                                Label("מסך מלא", systemImage: "play.rectangle.fill")
                            }

                            Button {
                                store.startOver()
                            } label: {
                                Label("התחל מהתחלה", systemImage: "arrow.counterclockwise")
                            }

                            Button {
                                store.toggleFavorite(ch)
                            } label: {
                                Label(store.isFavorite(ch) ? "הסר ממועדפים" : "הוסף למועדפים", systemImage: store.isFavorite(ch) ? "star.fill" : "star")
                            }
                        }
                        .padding(.top, 6)
                    }
                    .padding(20)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 16))
                }

                Spacer()
            }
        }
        .padding(.horizontal, 60)
        .padding(.bottom, 40)
    }
}

// MARK: - tvOS Fullscreen OSD (Siri Remote Focus Engine)

private struct tvOSFullscreenPlayerView: View {
    @EnvironmentObject private var store: AppStore
    @State private var showOSD = true
    @State private var hideTask: Task<Void, Never>?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            tvOSAVPlayerLayerView(player: store.player)
                .ignoresSafeArea()

            if store.isBuffering {
                ProgressView()
                    .scaleEffect(1.6)
                    .tint(.white)
            }

            if showOSD {
                VStack {
                    // Top OSD
                    HStack {
                        VStack(alignment: .leading, spacing: 6) {
                            if let ch = store.currentChannel {
                                Text("\(ch.number). \(ch.name)")
                                    .font(.title2.bold())
                                    .foregroundColor(.white)
                            }
                            if let prog = store.activeProgram ?? store.currentChannel.flatMap({ store.epgService.currentProgram(for: $0) }) {
                                Text("\(prog.title) • \(prog.timeRangeText)")
                                    .font(.headline)
                                    .foregroundColor(Color(red: 0.25, green: 0.65, blue: 1.0))
                                if !prog.description.isEmpty {
                                    Text(prog.description)
                                        .font(.callout)
                                        .foregroundColor(.white.opacity(0.85))
                                        .lineLimit(2)
                                }
                            }
                        }
                        Spacer()
                        if store.isCatchupMode {
                            Text("מצב Catch-Up")
                                .font(.callout.bold())
                                .padding(.horizontal, 14)
                                .padding(.vertical, 8)
                                .background(Color.red, in: Capsule())
                        }
                    }
                    .padding(40)
                    .background(LinearGradient(colors: [.black.opacity(0.85), .clear], startPoint: .top, endPoint: .bottom))

                    Spacer()

                    // Bottom OSD Actions
                    HStack(spacing: 18) {
                        Button("תוכנית קודמת") {
                            store.zapProgram(delta: -1)
                            scheduleAutoHide()
                        }

                        Button("התחל מהתחלה") {
                            store.startOver()
                            scheduleAutoHide()
                        }

                        Button(store.isPlaying ? "השהה" : "נגן") {
                            store.togglePlayPause()
                            scheduleAutoHide()
                        }

                        Button("-15 שנ׳") {
                            store.seek(by: -15)
                            scheduleAutoHide()
                        }

                        Button("+15 שנ׳") {
                            store.seek(by: 15)
                            scheduleAutoHide()
                        }

                        Button("תוכנית הבאה") {
                            store.zapProgram(delta: 1)
                            scheduleAutoHide()
                        }

                        if store.isCatchupMode {
                            Button("חזור לשידור חי") {
                                store.returnToLive()
                                scheduleAutoHide()
                            }
                        }

                        Button("ערוץ קודם") {
                            store.previousChannel()
                            scheduleAutoHide()
                        }

                        Button("ערוץ הבא") {
                            store.nextChannel()
                            scheduleAutoHide()
                        }

                        Button("יציאה") {
                            store.isFullscreen = false
                        }
                    }
                    .padding(36)
                    .background(LinearGradient(colors: [.clear, .black.opacity(0.9)], startPoint: .top, endPoint: .bottom))
                }
            }
        }
        .onAppear {
            scheduleAutoHide()
        }
        .onExitCommand {
            if showOSD {
                store.isFullscreen = false
            } else {
                withAnimation { showOSD = true }
                scheduleAutoHide()
            }
        }
        .onMoveCommand { _ in
            if !showOSD {
                withAnimation { showOSD = true }
            }
            scheduleAutoHide()
        }
    }

    private func scheduleAutoHide() {
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            if !Task.isCancelled {
                await MainActor.run {
                    withAnimation { showOSD = false }
                }
            }
        }
    }
}

// MARK: - 7-Day Guide View

private struct tvOSGuide7DayView: View {
    @EnvironmentObject private var store: AppStore
    @State private var selectedDayOffset = 0
    @State private var selectedChannel: Channel?

    private let dayLabels: [(Int, String)] = [
        (0, "היום"), (-1, "אתמול"), (-2, "לפני יומיים"),
        (-3, "לפני 3 ימים"), (-4, "לפני 4 ימים"),
        (-5, "לפני 5 ימים"), (-6, "לפני 6 ימים"), (-7, "לפני שבוע")
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 14) {
                    ForEach(dayLabels, id: \.0) { offset, label in
                        Button {
                            selectedDayOffset = offset
                        } label: {
                            Text(label)
                                .padding(.horizontal, 18)
                                .padding(.vertical, 10)
                                .background(
                                    selectedDayOffset == offset
                                    ? Color(red: 0.25, green: 0.65, blue: 1.0)
                                    : Color.white.opacity(0.08),
                                    in: Capsule()
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            let activeChannel = selectedChannel ?? store.currentChannel ?? store.channels.first
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(store.channels.prefix(40)) { ch in
                        Button {
                            selectedChannel = ch
                        } label: {
                            Text(ch.name)
                                .padding(.horizontal, 16)
                                .padding(.vertical, 8)
                                .background(
                                    activeChannel?.id == ch.id
                                    ? Color.white.opacity(0.25)
                                    : Color.white.opacity(0.08),
                                    in: RoundedRectangle(cornerRadius: 10)
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if let activeChannel {
                let programs = store.epgService.programs(for: activeChannel, dayOffset: selectedDayOffset)
                ScrollView {
                    LazyVStack(spacing: 12) {
                        ForEach(programs) { prog in
                            Button {
                                if !prog.isFuture() {
                                    store.playCatchup(channel: activeChannel, program: prog)
                                    store.isFullscreen = true
                                }
                            } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text(prog.title)
                                            .font(.headline)
                                            .foregroundColor(.white)
                                        Text(prog.timeRangeText)
                                            .font(.subheadline)
                                            .foregroundColor(Color(red: 0.25, green: 0.65, blue: 1.0))
                                        if !prog.description.isEmpty {
                                            Text(prog.description)
                                                .font(.caption)
                                                .foregroundColor(.gray)
                                                .lineLimit(2)
                                        }
                                    }
                                    Spacer()
                                    if prog.isLive() {
                                        Text("משודר כעת")
                                            .font(.caption.bold())
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 6)
                                            .background(Color.red, in: Capsule())
                                    }
                                }
                                .padding(18)
                                .background(Color.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 14))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 60)
        .padding(.bottom, 40)
    }
}

// MARK: - Search View

private struct tvOSSearchView: View {
    @EnvironmentObject private var store: AppStore
    @State private var query = ""

    var body: some View {
        let results = store.search(query: query)
        VStack(alignment: .leading, spacing: 20) {
            TextField("חפש ערוץ או תוכנית...", text: $query)
                .padding(.horizontal, 60)

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if !results.channels.isEmpty {
                        Text("ערוצים")
                            .font(.headline)
                            .foregroundColor(.gray)
                        ForEach(results.channels) { ch in
                            Button {
                                store.play(channel: ch)
                                store.isFullscreen = true
                            } label: {
                                HStack {
                                    tvOSChannelBadge(channel: ch)
                                    Text("\(ch.number). \(ch.name)")
                                        .font(.headline)
                                    Spacer()
                                }
                                .padding(14)
                                .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    if !results.vod.isEmpty {
                        Text("תוכניות ו-VOD")
                            .font(.headline)
                            .foregroundColor(.gray)
                            .padding(.top, 12)
                        ForEach(results.vod) { item in
                            Button {
                                store.playCatchup(channel: item.channel, program: item.program)
                                store.isFullscreen = true
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(item.program.title)
                                        .font(.headline)
                                    Text("\(item.channel.name) • \(item.program.timeRangeText)")
                                        .font(.caption)
                                        .foregroundColor(.gray)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(14)
                                .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 60)
                .padding(.bottom, 40)
            }
        }
    }
}

// MARK: - Settings / Sources View

private struct tvOSSettingsView: View {
    @EnvironmentObject private var store: AppStore
    @State private var newName = ""
    @State private var newURL = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("מקורות M3U ולוח שידורים")
                    .font(.title3.bold())

                ForEach(store.sources) { src in
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(src.name)
                                .font(.headline)
                            Text(src.url)
                                .font(.caption)
                                .foregroundColor(.gray)
                                .lineLimit(1)
                        }
                        Spacer()
                        Button(src.isEnabled ? "פעיל" : "כבוי") {
                            store.toggleSource(src)
                        }
                        Button("הסר", role: .destructive) {
                            store.removeSource(src)
                        }
                    }
                    .padding(16)
                    .background(Color.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 14))
                }

                VStack(alignment: .leading, spacing: 12) {
                    Text("הוסף מקור M3U")
                        .font(.headline)
                    TextField("שם המקור", text: $newName)
                    TextField("כתובת M3U (http://...)", text: $newURL)
                    Button("הוסף וטען מקור") {
                        store.addSource(name: newName, url: newURL)
                        newName = ""
                        newURL = ""
                    }
                    .disabled(newURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }

                HStack(spacing: 20) {
                    Button("רענן ערוצים ו-EPG") {
                        Task { await store.refreshAll() }
                    }
                    Button("אפס למקור ברירת המחדל (ישראל)", role: .destructive) {
                        store.resetToDefaultSources()
                    }
                }
            }
            .padding(.horizontal, 60)
            .padding(.bottom, 50)
        }
    }
}

private struct tvOSChannelBadge: View {
    let channel: Channel

    var body: some View {
        Group {
            if let url = URL(string: channel.logo), !channel.logo.isEmpty {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let image):
                        image
                            .resizable()
                            .scaledToFit()
                            .padding(4)
                    default:
                        Text(channel.monogram)
                            .font(.caption.bold())
                    }
                }
            } else {
                Text(channel.monogram)
                    .font(.caption.bold())
            }
        }
        .frame(width: 56, height: 40)
        .background(Color.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
    }
}
