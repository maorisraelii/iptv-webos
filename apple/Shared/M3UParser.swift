import Foundation

enum M3UParser {
    private static let groupNameMap: [String: String] = [
        "general": "ערוצים מרכזיים",
        "news": "חדשות ואקטואליה",
        "sports": "ספורט",
        "sport": "ספורט",
        "entertainment": "בידור",
        "movies": "סרטים וסינמה",
        "series": "סדרות",
        "kids": "ילדים ונוער",
        "children": "ילדים ונוער",
        "music": "מוזיקה",
        "religious": "מסורת ודת",
        "documentary": "דוקו וטבע",
        "education": "חינוך ומדע",
        "culture": "תרבות",
        "legislative": "ציבורי וכנסת",
        "business": "כלכלה ועסקים",
        "lifestyle": "לייף סטייל"
    ]

    static func parse(_ content: String, sourceURL: String? = nil) -> PlaylistParseResult {
        var channels: [Channel] = []
        var categories: [String] = []
        var categorySet = Set<String>()
        var epgUrls: [String] = []
        var epgUrlSet = Set<String>()
        var seenStreamURLs = Set<String>()

        if let sourceURL, let xtreamEPG = deriveXtreamXMLTVURL(from: sourceURL) {
            epgUrlSet.insert(xtreamEPG)
            epgUrls.append(xtreamEPG)
        }

        var pendingAttrs: [String: String]? = nil
        var pendingName = ""
        var nextAutoNumber = 1

        content.enumerateLines { rawLine, _ in
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { return }

            if line.hasPrefix("#EXTM3U") {
                let headerAttrs = parseAttributes(in: line)
                for key in ["url-tvg", "x-tvg-url", "tvg-url", "epg-url", "tvg-epg"] {
                    if let rawVal = headerAttrs[key] {
                        for candidate in rawVal.split(separator: ",") {
                            let clean = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
                            if (clean.hasPrefix("http://") || clean.hasPrefix("https://")) && !epgUrlSet.contains(clean) {
                                epgUrlSet.insert(clean)
                                epgUrls.append(clean)
                            }
                        }
                    }
                }
                return
            }

            if line.hasPrefix("#EXTINF:") {
                let (attrs, displayName) = parseExtInfLine(line)
                pendingAttrs = attrs
                pendingName = displayName
                return
            }

            if line.hasPrefix("#") {
                return
            }

            // Stream URL line
            let streamURL = line
            guard streamURL.hasPrefix("http://") || streamURL.hasPrefix("https://") else {
                pendingAttrs = nil
                pendingName = ""
                return
            }

            guard !seenStreamURLs.contains(streamURL) else {
                pendingAttrs = nil
                pendingName = ""
                return
            }
            seenStreamURLs.insert(streamURL)

            if epgUrls.isEmpty, let xtreamEPG = deriveXtreamXMLTVURL(from: streamURL) {
                if !epgUrlSet.contains(xtreamEPG) {
                    epgUrlSet.insert(xtreamEPG)
                    epgUrls.append(xtreamEPG)
                }
            }

            let attrs = pendingAttrs ?? [:]
            let rawGroup = attrs["group-title"] ?? "כללי"
            let normalizedGroup = localizeGroupName(rawGroup)
            if !categorySet.contains(normalizedGroup) {
                categorySet.insert(normalizedGroup)
                categories.append(normalizedGroup)
            }

            let rawName = pendingName.isEmpty ? (attrs["tvg-name"] ?? "ערוץ \(nextAutoNumber)") : pendingName
            let cleanName = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
            let channelNumber = Int(attrs["tvg-chno"] ?? "") ?? nextAutoNumber
            nextAutoNumber = max(nextAutoNumber + 1, channelNumber + 1)

            var catchupType = (attrs["catchup"] ?? attrs["catchup-type"] ?? "").lowercased()
            let catchupSource = attrs["catchup-source"] ?? ""
            if catchupType.isEmpty && !catchupSource.isEmpty {
                catchupType = "flussonic"
            }
            let catchupDays = Int(attrs["catchup-days"] ?? attrs["timeshift"] ?? "") ?? 7

            let channel = Channel(
                id: streamURL,
                number: channelNumber,
                name: cleanName,
                url: streamURL,
                logo: attrs["tvg-logo"] ?? "",
                group: normalizedGroup,
                tvgId: attrs["tvg-id"] ?? "",
                tvgName: attrs["tvg-name"] ?? cleanName,
                catchupType: catchupType,
                catchupSource: catchupSource,
                catchupDays: catchupDays
            )
            channels.append(channel)

            pendingAttrs = nil
            pendingName = ""
        }

        return PlaylistParseResult(channels: channels, categories: categories, epgUrls: epgUrls)
    }

    private static func localizeGroupName(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "כללי" }
        let firstPart = trimmed.split(separator: ";").first.map(String.init) ?? trimmed
        let key = firstPart.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return groupNameMap[key] ?? firstPart.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func parseExtInfLine(_ line: String) -> ([String: String], String) {
        // Find the last comma outside quotes
        var inQuotes = false
        var quoteChar: Character = "\""
        var splitIndex: String.Index? = nil

        for idx in line.indices {
            let ch = line[idx]
            if inQuotes {
                if ch == quoteChar {
                    inQuotes = false
                }
            } else {
                if ch == "\"" || ch == "'" {
                    inQuotes = true
                    quoteChar = ch
                } else if ch == "," {
                    splitIndex = idx
                }
            }
        }

        let attrSection: String
        let titleSection: String
        if let splitIndex {
            attrSection = String(line[..<splitIndex])
            titleSection = String(line[line.index(after: splitIndex)...]).trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            attrSection = line
            titleSection = ""
        }

        return (parseAttributes(in: attrSection), titleSection)
    }

    private static func parseAttributes(in text: String) -> [String: String] {
        var result: [String: String] = [:]
        var i = text.startIndex

        while i < text.endIndex {
            // Skip whitespace and non-key chars
            while i < text.endIndex && (text[i].isWhitespace || text[i] == ",") {
                i = text.index(after: i)
            }
            // Read key up to '=' or whitespace
            let keyStart = i
            while i < text.endIndex && text[i] != "=" && !text[i].isWhitespace {
                i = text.index(after: i)
            }
            guard i < text.endIndex, text[i] == "=" else {
                if i < text.endIndex { i = text.index(after: i) }
                continue
            }

            let key = String(text[keyStart..<i]).lowercased()
            i = text.index(after: i) // skip '='
            while i < text.endIndex && text[i].isWhitespace {
                i = text.index(after: i)
            }
            guard i < text.endIndex else { break }

            let value: String
            if text[i] == "\"" || text[i] == "'" {
                let q = text[i]
                i = text.index(after: i)
                let valStart = i
                while i < text.endIndex && text[i] != q {
                    i = text.index(after: i)
                }
                value = String(text[valStart..<i])
                if i < text.endIndex {
                    i = text.index(after: i)
                }
            } else {
                let valStart = i
                while i < text.endIndex && !text[i].isWhitespace {
                    i = text.index(after: i)
                }
                value = String(text[valStart..<i])
            }

            if !key.isEmpty {
                result[key] = value
            }
        }

        return result
    }

    private static func deriveXtreamXMLTVURL(from urlString: String) -> String? {
        guard let url = URL(string: urlString),
              let scheme = url.scheme,
              let host = url.host else { return nil }
        let portPart = url.port.map { ":\($0)" } ?? ""
        let base = "\(scheme)://\(host)\(portPart)"

        if url.path.lowercased().hasSuffix("/get.php"),
           let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let user = components.queryItems?.first(where: { $0.name.lowercased() == "username" })?.value,
           let pass = components.queryItems?.first(where: { $0.name.lowercased() == "password" })?.value,
           !user.isEmpty, !pass.isEmpty {
            return "\(base)/xmltv.php?username=\(user)&password=\(pass)"
        }

        let parts = url.pathComponents.filter { $0 != "/" }
        if parts.count >= 4 && parts[0].lowercased() == "live" {
            return "\(base)/xmltv.php?username=\(parts[1])&password=\(parts[2])"
        }
        if parts.count == 3, Int(parts[2].split(separator: ".").first ?? "") != nil {
            return "\(base)/xmltv.php?username=\(parts[0])&password=\(parts[1])"
        }
        return nil
    }
}
