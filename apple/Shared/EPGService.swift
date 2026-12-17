import Foundation

final class EPGService {
    static let defaultLiveEPGURLs: [String] = [
        "https://raw.githubusercontent.com/maorisraelii/iptv-webos/main/epg-il.xml",
        "https://maorisraelii.github.io/iptv-webos/epg-il.xml",
        "https://gist.githubusercontent.com/maorisraelii/b4408ca1c31143ed2f50164629f53f1c/raw/epg-il.xml"
    ]

    private static let channelSynonyms: [String: String] = [
        "כאן11": "kan11", "kan11": "kan11", "channel11": "kan11", "11": "kan11",
        "קשת12": "keshet12", "קשת": "keshet12", "keshet12": "keshet12", "channel12": "keshet12", "12": "keshet12",
        "רשת13": "reshet13", "רשת": "reshet13", "reshet13": "reshet13", "channel13": "reshet13", "13": "reshet13",
        "עכשיו14": "now14", "now14": "now14", "channel14": "now14", "14": "now14",
        "חינוכית": "kanchinuchit", "כאןחינוכית": "kanchinuchit", "kanchinuchit": "kanchinuchit", "23": "kanchinuchit",
        "i24": "i24news", "i24news": "i24news", "עבריתi24": "i24news",
        "hot3": "hot3", "הוט3": "hot3", "3": "hot3",
        "one": "oneil", "onehd": "oneil", "one1": "oneil", "one2": "one2il",
        "9": "channel9il", "ישראלפלוס": "channel9il",
        "24": "channel24il", "מוזיקה24": "channel24il",
        "מכאן33": "makan33", "makan33": "makan33", "33": "makan33",
        "ספורט5": "sport5", "5sport": "sport5", "sport5": "sport5",
        "5plus": "sport5plus", "ספורט5פלוס": "sport5plus",
        "5stars": "sport5stars", "ספורט5סטארס": "sport5stars",
        "5live": "sport5live", "ספורט5לייב": "sport5live",
        "5gold": "sport5gold", "ספורט5גולד": "sport5gold",
        "ספורט1": "sport1il", "sport1": "sport1il",
        "ספורט2": "sport2il", "sport2": "sport2il",
        "ספורט3": "sport3il", "sport3": "sport3il",
        "ספורט4": "sport4il", "sport4": "sport4il"
    ]

    private(set) var programsByChannelId: [String: [EPGProgram]] = [:]
    private(set) var aliasToChannelIds: [String: [String]] = [:]
    private(set) var channelNamesById: [String: [String]] = [:]

    func clear() {
        programsByChannelId.removeAll()
        aliasToChannelIds.removeAll()
        channelNamesById.removeAll()
    }

    func loadEPG(from urls: [String]) async {
        let candidates = urls.isEmpty ? Self.defaultLiveEPGURLs : urls
        for rawURL in candidates {
            guard let url = URL(string: rawURL.trimmingCharacters(in: .whitespacesAndNewlines)) else { continue }
            do {
                var request = URLRequest(url: url)
                request.timeoutInterval = 25
                let (data, response) = try await URLSession.shared.data(for: request)
                if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                    continue
                }
                if let xmlString = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) {
                    if xmlString.contains("<programme") || xmlString.contains("<tv") {
                        parseXMLTV(xmlString)
                        if !programsByChannelId.isEmpty {
                            return
                        }
                    }
                }
            } catch {
                continue
            }
        }
    }

    func parseXMLTV(_ xml: String) {
        let now = Date()
        let minDate = Calendar.current.date(byAdding: .day, value: -7, to: now) ?? now.addingTimeInterval(-7 * 86400)
        let maxDate = Calendar.current.date(byAdding: .day, value: 2, to: now) ?? now.addingTimeInterval(2 * 86400)

        var newPrograms: [String: [EPGProgram]] = [:]
        var newAliases: [String: Set<String>] = [:]
        var newNames: [String: [String]] = [:]

        func registerAlias(_ rawAlias: String, for channelId: String) {
            let norm = Self.normalizeChannelKey(rawAlias)
            guard !norm.isEmpty else { return }
            newAliases[norm, default: []].insert(channelId)
        }

        // Parse <channel id="...">...</channel>
        let channelPattern = #"<channel\b([^>]*)>([\s\S]*?)</channel>"#
        if let chRegex = try? NSRegularExpression(pattern: channelPattern, options: [.caseInsensitive]) {
            let nsXml = xml as NSString
            let matches = chRegex.matches(in: xml, range: NSRange(location: 0, length: nsXml.length))
            for match in matches {
                let attrsStr = nsXml.substring(with: match.range(at: 1))
                let bodyStr = nsXml.substring(with: match.range(at: 2))
                guard let id = extractAttribute("id", from: attrsStr), !id.isEmpty else { continue }
                registerAlias(id, for: id)
                let names = extractAllTagValues("display-name", from: bodyStr)
                if !names.isEmpty {
                    newNames[id] = names
                    for name in names {
                        registerAlias(name, for: id)
                    }
                }
            }
        }

        // Parse <programme ...>...</programme>
        let progPattern = #"<programme\b([^>]*)>([\s\S]*?)</programme>"#
        if let progRegex = try? NSRegularExpression(pattern: progPattern, options: [.caseInsensitive]) {
            let nsXml = xml as NSString
            let matches = progRegex.matches(in: xml, range: NSRange(location: 0, length: nsXml.length))
            for (idx, match) in matches.enumerated() {
                let attrsStr = nsXml.substring(with: match.range(at: 1))
                let bodyStr = nsXml.substring(with: match.range(at: 2))
                guard let channelId = extractAttribute("channel", from: attrsStr),
                      let startStr = extractAttribute("start", from: attrsStr),
                      let stopStr = extractAttribute("stop", from: attrsStr),
                      let startDate = Self.parseXMLTVDate(startStr),
                      let stopDate = Self.parseXMLTVDate(stopStr),
                      stopDate > startDate else {
                    continue
                }

                // Keep 7 days back + today + 1 day ahead
                if stopDate < minDate || startDate > maxDate {
                    continue
                }

                let title = extractFirstTagValue("title", from: bodyStr) ?? "שידור חי"
                let desc = extractFirstTagValue("desc", from: bodyStr) ?? ""
                let category = extractFirstTagValue("category", from: bodyStr) ?? ""

                registerAlias(channelId, for: channelId)
                let prog = EPGProgram(
                    id: "\(channelId)_\(Int(startDate.timeIntervalSince1970))_\(idx)",
                    channelId: channelId,
                    title: title,
                    description: desc,
                    category: category,
                    start: startDate,
                    stop: stopDate
                )
                newPrograms[channelId, default: []].append(prog)
            }
        }

        // Sort each channel's schedule chronologically
        for (cid, list) in newPrograms {
            newPrograms[cid] = list.sorted { $0.start < $1.start }
        }

        self.programsByChannelId = newPrograms
        self.aliasToChannelIds = newAliases.mapValues { Array($0) }
        self.channelNamesById = newNames
    }

    func resolvePrograms(for channel: Channel) -> [EPGProgram] {
        let candidates = [channel.tvgId, channel.tvgName, channel.name]
        for candidate in candidates where !candidate.isEmpty {
            if let direct = programsByChannelId[candidate], !direct.isEmpty {
                return direct
            }
            let norm = Self.normalizeChannelKey(candidate)
            if let matchedIds = aliasToChannelIds[norm] {
                for id in matchedIds {
                    if let list = programsByChannelId[id], !list.isEmpty {
                        return list
                    }
                }
            }
        }
        return []
    }

    func currentProgram(for channel: Channel, at date: Date = Date()) -> EPGProgram? {
        let list = resolvePrograms(for: channel)
        return list.first { $0.start <= date && $0.stop > date }
    }

    func adjacentPrograms(for channel: Channel, at date: Date = Date()) -> (previous: EPGProgram?, current: EPGProgram?, next: EPGProgram?) {
        let list = resolvePrograms(for: channel)
        guard !list.isEmpty else { return (nil, nil, nil) }

        if let currentIndex = list.firstIndex(where: { $0.start <= date && $0.stop > date }) {
            let prev = currentIndex > 0 ? list[currentIndex - 1] : nil
            let next = currentIndex + 1 < list.count ? list[currentIndex + 1] : nil
            return (prev, list[currentIndex], next)
        }

        let prev = list.last(where: { $0.stop <= date })
        let next = list.first(where: { $0.start > date })
        return (prev, nil, next)
    }

    func programs(for channel: Channel, dayOffset: Int) -> [EPGProgram] {
        let list = resolvePrograms(for: channel)
        guard !list.isEmpty else { return [] }
        let cal = Calendar.current
        guard let targetDay = cal.date(byAdding: .day, value: dayOffset, to: Date()) else { return [] }
        let startOfDay = cal.startOfDay(for: targetDay)
        guard let endOfDay = cal.date(byAdding: .day, value: 1, to: startOfDay) else { return [] }
        return list.filter { $0.stop > startOfDay && $0.start < endOfDay }
    }

    func recentVODPrograms(for channels: [Channel], limit: Int = 120) -> [VODItem] {
        let now = Date()
        var items: [VODItem] = []
        for ch in channels {
            let progs = resolvePrograms(for: ch)
            for p in progs where p.start <= now {
                items.append(VODItem(channel: ch, program: p))
            }
        }
        items.sort { $0.program.start > $1.program.start }
        if items.count > limit {
            return Array(items.prefix(limit))
        }
        return items
    }

    static func normalizeChannelKey(_ raw: String) -> String {
        var s = raw.lowercased()
        s = s.replacingOccurrences(of: #"\[[^\]]*\]"#, with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: #"\([^)]*\)"#, with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: #"\b(?:1080p|720p|576p|480p|4k|uhd|fhd|hd|sd|hevc|h265|h264|israel|il|tv|channel|ch)\b"#, with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: #"(?:בשידור\s*חי|שידור\s*חי|ערוץ)"#, with: "", options: .regularExpression)
        let stripped = s.unicodeScalars.filter { scalar in
            CharacterSet.alphanumerics.contains(scalar) || (0x0590...0x05FF).contains(scalar.value)
        }
        let compact = String(String.UnicodeScalarView(stripped))
        return channelSynonyms[compact] ?? compact
    }

    static func parseXMLTVDate(_ raw: String) -> Date? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 14 else { return nil }
        let digits = String(trimmed.prefix(14))

        var tzOffsetSeconds = 0
        let rest = trimmed.dropFirst(14).trimmingCharacters(in: .whitespaces)
        if rest.count >= 5 && (rest.hasPrefix("+") || rest.hasPrefix("-")) {
            let sign = rest.hasPrefix("-") ? -1 : 1
            let hh = Int(rest.dropFirst(1).prefix(2)) ?? 0
            let mm = Int(rest.dropFirst(3).prefix(2)) ?? 0
            tzOffsetSeconds = sign * (hh * 3600 + mm * 60)
        }

        let df = DateFormatter()
        df.locale = Locale(identifier: "en_US_POSIX")
        df.dateFormat = "yyyyMMddHHmmss"
        df.timeZone = TimeZone(secondsFromGMT: tzOffsetSeconds)
        return df.date(from: digits)
    }

    private func extractAttribute(_ name: String, from attrs: String) -> String? {
        let pattern = #"\b\#(name)\s*=\s*(?:"([^"]*)"|'([^']*)')"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return nil }
        let ns = attrs as NSString
        guard let match = regex.firstMatch(in: attrs, range: NSRange(location: 0, length: ns.length)) else { return nil }
        if match.range(at: 1).location != NSNotFound {
            return cleanXMLText(ns.substring(with: match.range(at: 1)))
        }
        if match.range(at: 2).location != NSNotFound {
            return cleanXMLText(ns.substring(with: match.range(at: 2)))
        }
        return nil
    }

    private func extractFirstTagValue(_ tag: String, from body: String) -> String? {
        let pattern = "<\(tag)\\b[^>]*>([\\s\\S]*?)</\(tag)>"
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return nil }
        let ns = body as NSString
        guard let match = regex.firstMatch(in: body, range: NSRange(location: 0, length: ns.length)),
              match.range(at: 1).location != NSNotFound else { return nil }
        return cleanXMLText(ns.substring(with: match.range(at: 1)))
    }

    private func extractAllTagValues(_ tag: String, from body: String) -> [String] {
        let pattern = "<\(tag)\\b[^>]*>([\\s\\S]*?)</\(tag)>"
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return [] }
        let ns = body as NSString
        return regex.matches(in: body, range: NSRange(location: 0, length: ns.length)).compactMap { match in
            guard match.range(at: 1).location != NSNotFound else { return nil }
            let val = cleanXMLText(ns.substring(with: match.range(at: 1)))
            return val.isEmpty ? nil : val
        }
    }

    private func cleanXMLText(_ raw: String) -> String {
        var text = raw
        text = text.replacingOccurrences(of: "<![CDATA[", with: "")
        text = text.replacingOccurrences(of: "]]>", with: "")
        text = text.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        text = text
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&apos;", with: "'")
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&nbsp;", with: " ")
            .replacingOccurrences(of: "&amp;", with: "&")
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
