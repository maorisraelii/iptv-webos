import AVKit
import SwiftUI

struct iOSMainView: View {
    @EnvironmentObject private var store: AppStore
    @State private var selectedTab = 0

    var body: some View {
        TabView(selection: $selectedTab) {
            iOSChannelsTab()
                .tabItem {
                    Label("ערוצים", systemImage: "tv")
                }
                .tag(0)

            iOSGuideVODTab()
                .tabItem {
                    Label("מדריך ו-VOD", systemImage: "calendar.day.timeline.right")
                }
                .tag(1)

            iOSSearchTab()
                .tabItem {
                    Label("חיפוש", systemImage: "magnifyingglass")
                }
                .tag(2)

            iOSSettingsTab()
                .tabItem {
                    Label("מקורות", systemImage: "gearshape")
                }
                .tag(3)
        }
        .tint(Color(red: 0.25, green: 0.65, blue: 1.0))
        .fullScreenCover(isPresented: $store.isFullscreen) {
            iOSFullscreenPlayerView()
                .environmentObject(store)
                .environment(\.layoutDirection, .rightToLeft)
        }
    }
}

// MARK: - AVKit Wrappers (AirPlay + PiP)

struct iOSAVPlayerLayerView: UIViewControllerRepresentable {
    let player: AVPlayer
    var showsPlaybackControls: Bool = false

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        vc.showsPlaybackControls = showsPlaybackControls
        vc.allowsPictureInPicturePlayback = true
        vc.canStartPictureInPictureAutomaticallyFromInline = true
        vc.videoGravity = .resizeAspect
        vc.view.backgroundColor = .black
        return vc
    }

    func updateUIViewController(_ uiViewController: AVPlayerViewController, context: Context) {
        if uiViewController.player !== player {
            uiViewController.player = player
        }
        uiViewController.showsPlaybackControls = showsPlaybackControls
    }
}

struct iOSAirPlayButton: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let picker = AVRoutePickerView()
        picker.tintColor = .white
        picker.activeTintColor = UIColor(red: 0.25, green: 0.65, blue: 1.0, alpha: 1.0)
        picker.prioritizesVideoDevices = true
        return picker
    }

    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {}
}

// MARK: - Channels Tab

private struct iOSChannelsTab: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        NavigationStack {
            Group {
                if sizeClass == .regular {
                    HStack(spacing: 0) {
                        channelListSection
                            .frame(width: 380)
                        Divider()
                        previewSection
                            .padding()
                    }
                } else {
                    VStack(spacing: 0) {
                        previewSection
                        channelListSection
                    }
                }
            }
            .background(Color(red: 0.05, green: 0.07, blue: 0.11).ignoresSafeArea())
            .navigationTitle("IPTV Live TV")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        Task { await store.refreshAll() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    iOSAirPlayButton()
                        .frame(width: 28, height: 28)
                }
            }
        }
    }

    private var previewSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .bottomLeading) {
                iOSAVPlayerLayerView(player: store.player, showsPlaybackControls: false)
                    .aspectRatio(16 / 9, contentMode: .fit)
                    .background(Color.black)
                    .clipShape(RoundedRectangle(cornerRadius: sizeClass == .regular ? 14 : 0))
                    .onTapGesture {
                        store.isFullscreen = true
                    }

                if store.isBuffering {
                    ProgressView()
                        .tint(.white)
                        .padding(10)
                        .background(.ultraThinMaterial, in: Circle())
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }

                HStack(spacing: 10) {
                    if store.isCatchupMode {
                        Button("חזור לשידור חי") {
                            store.returnToLive()
                        }
                        .font(.caption.bold())
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(Color.red.opacity(0.85), in: Capsule())
                        .foregroundColor(.white)
                    } else {
                        Text("שידור חי")
                            .font(.caption2.bold())
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(Color.red.opacity(0.85), in: Capsule())
                            .foregroundColor(.white)
                    }

                    Spacer()

                    Button {
                        store.startOver()
                    } label: {
                        Label("מההתחלה", systemImage: "backward.end.fill")
                            .font(.caption.bold())
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(.ultraThinMaterial, in: Capsule())
                    .foregroundColor(.white)

                    Button {
                        store.isFullscreen = true
                    } label: {
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                            .font(.caption.bold())
                            .padding(7)
                            .background(.ultraThinMaterial, in: Circle())
                            .foregroundColor(.white)
                    }
                }
                .padding(10)
            }

            if let ch = store.currentChannel {
                let prog = store.activeProgram ?? store.epgService.currentProgram(for: ch)
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(ch.number). \(ch.name)")
                            .font(.headline)
                            .foregroundColor(.white)
                        if let prog {
                            Text("\(prog.title) • \(prog.timeRangeText)")
                                .font(.subheadline)
                                .foregroundColor(.secondary)
                                .lineLimit(1)
                        }
                    }
                    Spacer()
                    Button {
                        store.toggleFavorite(ch)
                    } label: {
                        Image(systemName: store.isFavorite(ch) ? "star.fill" : "star")
                            .foregroundColor(store.isFavorite(ch) ? .yellow : .gray)
                            .font(.title3)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
            }
        }
    }

    private var channelListSection: some View {
        VStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(["הכל", "מועדפים"] + store.categories, id: \.self) { category in
                        Button {
                            store.selectedCategory = category
                        } label: {
                            Text(category)
                                .font(.subheadline.weight(.medium))
                                .padding(.horizontal, 14)
                                .padding(.vertical, 7)
                                .background(
                                    store.selectedCategory == category
                                    ? Color(red: 0.25, green: 0.65, blue: 1.0)
                                    : Color.white.opacity(0.09),
                                    in: Capsule()
                                )
                                .foregroundColor(.white)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }

            List(store.filteredChannels) { channel in
                let currentProg = store.epgService.currentProgram(for: channel)
                let isSelected = store.currentChannel?.id == channel.id

                Button {
                    store.play(channel: channel)
                } label: {
                    HStack(spacing: 12) {
                        ChannelBadgeView(channel: channel)

                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text("\(channel.number). \(channel.name)")
                                    .font(.body.weight(.semibold))
                                    .foregroundColor(.white)
                                    .lineLimit(1)
                                Spacer()
                                if store.isFavorite(channel) {
                                    Image(systemName: "star.fill")
                                        .font(.caption)
                                        .foregroundColor(.yellow)
                                }
                            }

                            if let prog = currentProg {
                                Text(prog.title)
                                    .font(.caption)
                                    .foregroundColor(.gray)
                                    .lineLimit(1)
                                ProgressView(value: prog.progress())
                                    .tint(Color(red: 0.25, green: 0.65, blue: 1.0))
                            } else {
                                Text(channel.group)
                                    .font(.caption)
                                    .foregroundColor(.gray)
                            }
                        }
                    }
                    .padding(.vertical, 4)
                }
                .listRowBackground(
                    isSelected
                    ? Color(red: 0.25, green: 0.65, blue: 1.0).opacity(0.18)
                    : Color(red: 0.08, green: 0.10, blue: 0.15)
                )
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
        }
    }
}

// MARK: - Fullscreen Touch OSD

private struct iOSFullscreenPlayerView: View {
    @EnvironmentObject private var store: AppStore
    @State private var showOSD = true
    @State private var hideTask: Task<Void, Never>?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            iOSAVPlayerLayerView(player: store.player, showsPlaybackControls: false)
                .ignoresSafeArea()
                .onTapGesture {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        showOSD.toggle()
                    }
                    scheduleAutoHide()
                }

            if store.isBuffering {
                ProgressView()
                    .scaleEffect(1.3)
                    .tint(.white)
            }

            if showOSD {
                VStack {
                    // Top OSD bar
                    HStack {
                        Button {
                            store.isFullscreen = false
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.title2)
                                .foregroundColor(.white)
                        }

                        VStack(alignment: .leading, spacing: 2) {
                            if let ch = store.currentChannel {
                                Text("\(ch.number). \(ch.name)")
                                    .font(.headline)
                                    .foregroundColor(.white)
                            }
                            if let prog = store.activeProgram ?? store.currentChannel.flatMap({ store.epgService.currentProgram(for: $0) }) {
                                Text("\(prog.title) • \(prog.timeRangeText)")
                                    .font(.subheadline)
                                    .foregroundColor(.white.opacity(0.85))
                                    .lineLimit(1)
                            }
                        }

                        Spacer()

                        if store.isCatchupMode {
                            Button("חזור לחי") {
                                store.returnToLive()
                                scheduleAutoHide()
                            }
                            .font(.caption.bold())
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Color.red, in: Capsule())
                            .foregroundColor(.white)
                        }

                        iOSAirPlayButton()
                            .frame(width: 30, height: 30)
                    }
                    .padding()
                    .background(LinearGradient(colors: [.black.opacity(0.8), .clear], startPoint: .top, endPoint: .bottom))

                    Spacer()

                    // Center transport controls
                    HStack(spacing: 28) {
                        Button {
                            store.previousChannel()
                            scheduleAutoHide()
                        } label: {
                            Image(systemName: "chevron.right.circle.fill")
                                .font(.system(size: 32))
                        }

                        Button {
                            store.seek(by: -15)
                            scheduleAutoHide()
                        } label: {
                            Image(systemName: "gobackward.15")
                                .font(.system(size: 30))
                        }

                        Button {
                            store.togglePlayPause()
                            scheduleAutoHide()
                        } label: {
                            Image(systemName: store.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                                .font(.system(size: 54))
                        }

                        Button {
                            store.seek(by: 15)
                            scheduleAutoHide()
                        } label: {
                            Image(systemName: "goforward.15")
                                .font(.system(size: 30))
                        }

                        Button {
                            store.nextChannel()
                            scheduleAutoHide()
                        } label: {
                            Image(systemName: "chevron.left.circle.fill")
                                .font(.system(size: 32))
                        }
                    }
                    .foregroundColor(.white)

                    Spacer()

                    // Bottom OSD: Program Zapping + Start-Over
                    HStack(spacing: 12) {
                        Button {
                            store.zapProgram(delta: -1)
                            scheduleAutoHide()
                        } label: {
                            Label("תוכנית קודמת", systemImage: "backward.fill")
                                .font(.caption.bold())
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(.ultraThinMaterial, in: Capsule())
                        }

                        Button {
                            store.startOver()
                            scheduleAutoHide()
                        } label: {
                            Label("התחל מהתחלה", systemImage: "arrow.counterclockwise")
                                .font(.caption.bold())
                                .padding(.horizontal, 14)
                                .padding(.vertical, 8)
                                .background(Color(red: 0.25, green: 0.65, blue: 1.0), in: Capsule())
                        }

                        Button {
                            store.zapProgram(delta: 1)
                            scheduleAutoHide()
                        } label: {
                            Label("תוכנית הבאה", systemImage: "forward.fill")
                                .font(.caption.bold())
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(.ultraThinMaterial, in: Capsule())
                        }
                    }
                    .foregroundColor(.white)
                    .padding()
                    .background(LinearGradient(colors: [.clear, .black.opacity(0.85)], startPoint: .top, endPoint: .bottom))
                }
            }
        }
        .onAppear {
            scheduleAutoHide()
        }
    }

    private func scheduleAutoHide() {
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            if !Task.isCancelled {
                await MainActor.run {
                    withAnimation { showOSD = false }
                }
            }
        }
    }
}

// MARK: - 7-Day Guide & VOD Tab

private struct iOSGuideVODTab: View {
    @EnvironmentObject private var store: AppStore
    @State private var selectedDayOffset = 0
    @State private var selectedChannel: Channel?

    private let dayLabels: [(Int, String)] = [
        (0, "היום"), (-1, "אתמול"), (-2, "לפני יומיים"),
        (-3, "לפני 3 ימים"), (-4, "לפני 4 ימים"),
        (-5, "לפני 5 ימים"), (-6, "לפני 6 ימים"), (-7, "לפני שבוע")
    ]

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(dayLabels, id: \.0) { offset, label in
                            Button {
                                selectedDayOffset = offset
                            } label: {
                                Text(label)
                                    .font(.subheadline.weight(.medium))
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 7)
                                    .background(
                                        selectedDayOffset == offset
                                        ? Color(red: 0.25, green: 0.65, blue: 1.0)
                                        : Color.white.opacity(0.09),
                                        in: Capsule()
                                    )
                                    .foregroundColor(.white)
                            }
                        }
                    }
                    .padding(12)
                }

                let activeChannel = selectedChannel ?? store.currentChannel ?? store.channels.first
                if !store.channels.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(store.channels.prefix(40)) { ch in
                                Button {
                                    selectedChannel = ch
                                } label: {
                                    Text(ch.name)
                                        .font(.caption.weight(.semibold))
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 6)
                                        .background(
                                            activeChannel?.id == ch.id
                                            ? Color.white.opacity(0.24)
                                            : Color.white.opacity(0.07),
                                            in: RoundedRectangle(cornerRadius: 8)
                                        )
                                        .foregroundColor(.white)
                                }
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                    }
                }

                if let activeChannel {
                    let programs = store.epgService.programs(for: activeChannel, dayOffset: selectedDayOffset)
                    if programs.isEmpty {
                        VStack(spacing: 12) {
                            Spacer()
                            Image(systemName: "calendar.badge.exclamationmark")
                                .font(.largeTitle)
                                .foregroundColor(.gray)
                            Text("אין נתוני לוח שידורים ליום זה עבור \(activeChannel.name)")
                                .foregroundColor(.gray)
                            Spacer()
                        }
                    } else {
                        List(programs) { prog in
                            Button {
                                if prog.isFuture() {
                                    store.statusMessage = "התוכנית טרם שודרה"
                                } else {
                                    store.playCatchup(channel: activeChannel, program: prog)
                                    store.isFullscreen = true
                                }
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack {
                                        Text(prog.title)
                                            .font(.body.weight(.semibold))
                                            .foregroundColor(.white)
                                        Spacer()
                                        if prog.isLive() {
                                            Text("משודר כעת")
                                                .font(.caption2.bold())
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 3)
                                                .background(Color.red, in: Capsule())
                                                .foregroundColor(.white)
                                        }
                                    }
                                    Text(prog.timeRangeText)
                                        .font(.caption)
                                        .foregroundColor(Color(red: 0.25, green: 0.65, blue: 1.0))
                                    if !prog.description.isEmpty {
                                        Text(prog.description)
                                            .font(.caption)
                                            .foregroundColor(.gray)
                                            .lineLimit(2)
                                    }
                                }
                                .padding(.vertical, 4)
                            }
                            .listRowBackground(Color(red: 0.08, green: 0.10, blue: 0.15))
                        }
                        .listStyle(.plain)
                        .scrollContentBackground(.hidden)
                    }
                }
            }
            .background(Color(red: 0.05, green: 0.07, blue: 0.11).ignoresSafeArea())
            .navigationTitle("מדריך 7 ימים ו-VOD")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

// MARK: - Search Tab

private struct iOSSearchTab: View {
    @EnvironmentObject private var store: AppStore
    @State private var query = ""

    var body: some View {
        NavigationStack {
            let results = store.search(query: query)
            List {
                if !results.channels.isEmpty {
                    Section("ערוצים") {
                        ForEach(results.channels) { ch in
                            Button {
                                store.play(channel: ch)
                                store.isFullscreen = true
                            } label: {
                                HStack {
                                    ChannelBadgeView(channel: ch)
                                    Text("\(ch.number). \(ch.name)")
                                        .foregroundColor(.white)
                                }
                            }
                            .listRowBackground(Color(red: 0.08, green: 0.10, blue: 0.15))
                        }
                    }
                }

                if !results.vod.isEmpty {
                    Section("תוכניות ו-VOD") {
                        ForEach(results.vod) { item in
                            Button {
                                store.playCatchup(channel: item.channel, program: item.program)
                                store.isFullscreen = true
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(item.program.title)
                                        .font(.body.weight(.semibold))
                                        .foregroundColor(.white)
                                    Text("\(item.channel.name) • \(item.program.timeRangeText)")
                                        .font(.caption)
                                        .foregroundColor(.gray)
                                }
                            }
                            .listRowBackground(Color(red: 0.08, green: 0.10, blue: 0.15))
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Color(red: 0.05, green: 0.07, blue: 0.11).ignoresSafeArea())
            .searchable(text: $query, prompt: "חפש ערוץ או תוכנית...")
            .navigationTitle("חיפוש")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

// MARK: - Settings / Sources Tab

private struct iOSSettingsTab: View {
    @EnvironmentObject private var store: AppStore
    @State private var newName = ""
    @State private var newURL = ""
    @State private var newEPG = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("מקורות M3U") {
                    ForEach(store.sources) { src in
                        HStack {
                            Toggle(isOn: Binding(
                                get: { src.isEnabled },
                                set: { _ in store.toggleSource(src) }
                            )) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(src.name)
                                        .font(.body.weight(.medium))
                                    Text(src.url)
                                        .font(.caption)
                                        .foregroundColor(.gray)
                                        .lineLimit(1)
                                }
                            }
                        }
                    }
                    .onDelete { offsets in
                        for idx in offsets {
                            store.removeSource(store.sources[idx])
                        }
                    }
                }

                Section("הוסף מקור M3U חדש") {
                    TextField("שם המקור (למשל: פלייליסט ראשי)", text: $newName)
                    TextField("כתובת M3U (http://...)", text: $newURL)
                        .keyboardType(.URL)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    TextField("כתובת EPG אופציונלית (XMLTV)", text: $newEPG)
                        .keyboardType(.URL)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    Button("הוסף וטען מקור") {
                        store.addSource(name: newName, url: newURL, epgUrl: newEPG)
                        newName = ""
                        newURL = ""
                        newEPG = ""
                    }
                    .disabled(newURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }

                Section("לוח שידורים (EPG)") {
                    TextField("כתובת EPG מותאמת אישית", text: $store.customEPGURL)
                        .keyboardType(.URL)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    Button("שמור ורענן EPG") {
                        store.persistCustomEPG()
                        Task { await store.loadEPG() }
                    }
                }

                Section {
                    Button("רענן ערוצים ולוח שידורים") {
                        Task { await store.refreshAll() }
                    }
                    Button("אפס למקור ברירת המחדל (ישראל)", role: .destructive) {
                        store.resetToDefaultSources()
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color(red: 0.05, green: 0.07, blue: 0.11).ignoresSafeArea())
            .navigationTitle("מקורות והגדרות")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

// MARK: - Channel Badge

struct ChannelBadgeView: View {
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
                        monogramView
                    }
                }
            } else {
                monogramView
            }
        }
        .frame(width: 44, height: 32)
        .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
    }

    private var monogramView: some View {
        Text(channel.monogram)
            .font(.caption.bold())
            .foregroundColor(.white)
    }
}
