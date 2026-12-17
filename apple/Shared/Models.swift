import Foundation

struct Channel: Identifiable, Codable, Hashable {
    let id: String
    var number: Int
    var name: String
    var url: String
    var logo: String
    var group: String
    var tvgId: String
    var tvgName: String
    var catchupType: String
    var catchupSource: String
    var catchupDays: Int
    var monogram: String

    var hasCatchupSupport: Bool {
        !catchupType.isEmpty || !catchupSource.isEmpty
    }

    init(
        id: String? = nil,
        number: Int = 0,
        name: String,
        url: String,
        logo: String = "",
        group: String = "כללי",
        tvgId: String = "",
        tvgName: String = "",
        catchupType: String = "",
        catchupSource: String = "",
        catchupDays: Int = 7,
        monogram: String? = nil
    ) {
        self.id = id ?? url
        self.number = number
        self.name = name
        self.url = url
        self.logo = logo
        self.group = group.isEmpty ? "כללי" : group
        self.tvgId = tvgId
        self.tvgName = tvgName
        self.catchupType = catchupType
        self.catchupSource = catchupSource
        self.catchupDays = catchupDays
        self.monogram = monogram ?? Channel.computeMonogram(for: name)
    }

    static func computeMonogram(for name: String) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "?" }
        let parts = trimmed.split { ch in
            ch.isWhitespace || ch == "-" || ch == "/" || ch == "|" || ch == "."
        }
        let letters = parts.compactMap { part -> String? in
            for scalar in part.unicodeScalars {
                if CharacterSet.alphanumerics.contains(scalar) || (0x0590...0x05FF).contains(scalar.value) {
                    return String(scalar).uppercased()
                }
            }
            return nil
        }
        if letters.count >= 2 {
            return letters[0] + letters[1]
        }
        return letters.first ?? String(trimmed.prefix(1)).uppercased()
    }
}

struct M3USource: Identifiable, Codable, Hashable {
    var id: String
    var name: String
    var url: String
    var epgUrl: String
    var isEnabled: Bool

    init(
        id: String = UUID().uuidString,
        name: String,
        url: String,
        epgUrl: String = "",
        isEnabled: Bool = true
    ) {
        self.id = id
        self.name = name
        self.url = url
        self.epgUrl = epgUrl
        self.isEnabled = isEnabled
    }
}

struct EPGProgram: Identifiable, Codable, Hashable {
    let id: String
    let channelId: String
    let title: String
    let description: String
    let category: String
    let start: Date
    let stop: Date

    var startUnix: Int {
        Int(start.timeIntervalSince1970)
    }

    var stopUnix: Int {
        Int(stop.timeIntervalSince1970)
    }

    func isLive(at date: Date = Date()) -> Bool {
        date >= start && date < stop
    }

    func isPast(at date: Date = Date()) -> Bool {
        stop <= date
    }

    func isFuture(at date: Date = Date()) -> Bool {
        start > date
    }

    func progress(at date: Date = Date()) -> Double {
        let total = stop.timeIntervalSince(start)
        guard total > 0 else { return 0 }
        let elapsed = date.timeIntervalSince(start)
        return min(max(elapsed / total, 0), 1)
    }

    var durationMinutes: Int {
        max(1, Int(stop.timeIntervalSince(start) / 60))
    }

    var timeRangeText: String {
        let startStr = EPGProgram.timeFormatter.string(from: start)
        let stopStr = EPGProgram.timeFormatter.string(from: stop)
        return "\(startStr) - \(stopStr)"
    }

    private static let timeFormatter: DateFormatter = {
        let df = DateFormatter()
        df.dateFormat = "HH:mm"
        return df
    }()
}

struct VODItem: Identifiable, Hashable {
    let id: String
    let channel: Channel
    let program: EPGProgram

    init(channel: Channel, program: EPGProgram) {
        self.id = "\(channel.id)|\(program.id)"
        self.channel = channel
        self.program = program
    }
}

struct PlaylistParseResult {
    let channels: [Channel]
    let categories: [String]
    let epgUrls: [String]
}
