import Foundation

enum CatchupURLBuilder {
    static func hasCatchupSupport(for channel: Channel?) -> Bool {
        guard let channel else { return false }
        return channel.hasCatchupSupport
    }

    static func buildCatchupURL(
        channel: Channel,
        program: EPGProgram,
        customStart: Date? = nil,
        now: Date = Date()
    ) -> URL? {
        let effectiveStart = customStart ?? program.start
        let startUnix = Int(effectiveStart.timeIntervalSince1970)
        guard startUnix > 0 else {
            return URL(string: channel.url)
        }

        let nowUnix = Int(now.timeIntervalSince1970)
        let progStopUnix = program.stopUnix > 0 ? program.stopUnix : (startUnix + 7200)
        let stopUnix = max(startUnix + 60, progStopUnix)
        // Live UTC (lutc) is current wall-clock time; avoids passing a future timestamp when program is still airing
        let lutcUnix = nowUnix
        let durationSec = max(60, stopUnix - startUnix)
        let offsetSec = max(0, nowUnix - startUnix)

        let template = channel.catchupSource.trimmingCharacters(in: .whitespacesAndNewlines)
        if !template.isEmpty {
            if !template.contains("{") {
                return URL(string: template)
            }
            var resolved = template
            resolved = replaceCaseInsensitive(resolved, tokens: ["${start}", "{utc}", "{start}"], with: String(startUnix))
            resolved = replaceCaseInsensitive(resolved, tokens: ["${stop}", "{stop}"], with: String(stopUnix))
            resolved = replaceCaseInsensitive(resolved, tokens: ["{lutc}", "${lutc}"], with: String(lutcUnix))
            resolved = replaceCaseInsensitive(resolved, tokens: ["{timestamp}", "${now}", "{now}"], with: String(nowUnix))
            resolved = replaceCaseInsensitive(resolved, tokens: ["${duration}", "{duration}"], with: String(durationSec))
            resolved = replaceCaseInsensitive(resolved, tokens: ["${offset}", "{offset}"], with: String(offsetSec))
            return URL(string: resolved)
        }

        let separator = channel.url.contains("?") ? "&" : "?"
        return URL(string: "\(channel.url)\(separator)utc=\(startUnix)&lutc=\(lutcUnix)")
    }

    private static func replaceCaseInsensitive(_ source: String, tokens: [String], with replacement: String) -> String {
        var result = source
        for token in tokens {
            result = result.replacingOccurrences(of: token, with: replacement, options: .caseInsensitive)
        }
        return result
    }
}
