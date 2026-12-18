import XCTest
@testable import IPTVLiveTV

final class SharedEngineTests: XCTestCase {
    // MARK: - M3UParser Tests

    func testM3UParserExtractsHeaderEPGChannelsAndDeduplicates() {
        let m3u = """
        #EXTM3U url-tvg="https://example.com/epg1.xml, https://example.com/epg2.xml"
        #EXTINF:-1 tvg-id="kan11" tvg-name="כאן 11" tvg-logo="https://example.com/kan11.png" group-title="news" tvg-chno="11" catchup="flussonic" catchup-source="https://cdn.example.com/kan11/index-{utc}-{lutc}.m3u8" catchup-days="7",כאן 11
        https://cdn.example.com/kan11/live.m3u8
        #EXTINF:-1 tvg-id="kan11" group-title="news",כאן 11 כפול
        https://cdn.example.com/kan11/live.m3u8
        #EXTINF:-1 tvg-id="sport5" group-title="sports" tvg-chno="55",ספורט 5
        https://cdn.example.com/sport5/live.m3u8
        """

        let result = M3UParser.parse(m3u, sourceURL: "https://provider.example.com/get.php?username=demo&password=secret")

        XCTAssertEqual(result.channels.count, 2, "Duplicate stream URLs must be deduplicated")
        XCTAssertTrue(result.epgUrls.contains("https://example.com/epg1.xml"))
        XCTAssertTrue(result.epgUrls.contains("https://example.com/epg2.xml"))
        XCTAssertTrue(result.epgUrls.contains("https://provider.example.com/xmltv.php?username=demo&password=secret"))

        let ch1 = result.channels[0]
        XCTAssertEqual(ch1.number, 11)
        XCTAssertEqual(ch1.name, "כאן 11")
        XCTAssertEqual(ch1.group, "חדשות ואקטואליה")
        XCTAssertEqual(ch1.catchupType, "flussonic")
        XCTAssertTrue(ch1.hasCatchupSupport)
        XCTAssertEqual(ch1.catchupDays, 7)

        let ch2 = result.channels[1]
        XCTAssertEqual(ch2.number, 55)
        XCTAssertEqual(ch2.group, "ספורט")
        XCTAssertFalse(ch2.hasCatchupSupport)
    }

    // MARK: - EPGService Tests

    func testEPGServiceParsesXMLTVAndMatchesHebrewSynonyms() {
        let now = Date()
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyyMMddHHmmss"

        let prevStart = formatter.string(from: now.addingTimeInterval(-3600))
        let curStart = formatter.string(from: now.addingTimeInterval(-900))
        let curStop = formatter.string(from: now.addingTimeInterval(900))
        let nextStop = formatter.string(from: now.addingTimeInterval(3600))

        let xml = """
        <?xml version="1.0" encoding="UTF-8"?>
        <tv>
          <channel id="keshet12">
            <display-name>קשת 12</display-name>
          </channel>
          <programme channel="keshet12" start="\(prevStart) +0000" stop="\(curStart) +0000">
            <title>תוכנית קודמת</title>
          </programme>
          <programme channel="keshet12" start="\(curStart) +0000" stop="\(curStop) +0000">
            <title><![CDATA[מהדורת "החדשות" & סיכום]]></title>
            <desc>תיאור קצר</desc>
          </programme>
          <programme channel="keshet12" start="\(curStop) +0000" stop="\(nextStop) +0000">
            <title>תוכנית הבאה</title>
          </programme>
        </tv>
        """

        let epg = EPGService()
        epg.parseXMLTV(xml)

        let channel = Channel(number: 12, name: "קשת 12 HD", url: "https://cdn.example.com/12.m3u8", tvgId: "")
        let adjacent = epg.adjacentPrograms(for: channel, at: now)

        XCTAssertEqual(adjacent.previous?.title, "תוכנית קודמת")
        XCTAssertEqual(adjacent.current?.title, "מהדורת \"החדשות\" & סיכום")
        XCTAssertEqual(adjacent.current?.description, "תיאור קצר")
        XCTAssertEqual(adjacent.next?.title, "תוכנית הבאה")

        let todayPrograms = epg.programs(for: channel, dayOffset: 0)
        XCTAssertEqual(todayPrograms.count, 3)

        let vod = epg.recentVODPrograms(for: [channel], limit: 10)
        XCTAssertEqual(vod.count, 2, "Only past and currently airing programs should appear in VOD")
    }

    // MARK: - CatchupURLBuilder Tests

    func testCatchupURLBuilderUsesNowUnixForLutcOnStillAiringProgram() {
        let now = Date(timeIntervalSince1970: 1_700_000_900)
        let progStart = Date(timeIntervalSince1970: 1_700_000_000)
        let progStop = Date(timeIntervalSince1970: 1_700_003_600) // 45m in the future relative to `now`

        let program = EPGProgram(
            id: "p1",
            channelId: "kan11",
            title: "חדשות הערב",
            description: "",
            category: "",
            start: progStart,
            stop: progStop
        )

        let templatedChannel = Channel(
            number: 11,
            name: "כאן 11",
            url: "https://cdn.example.com/kan11/live.m3u8",
            catchupType: "flussonic",
            catchupSource: "https://cdn.example.com/kan11/timeshift.m3u8?utc={start}&lutc={lutc}&dur={duration}&off={offset}"
        )

        let built = CatchupURLBuilder.buildCatchupURL(channel: templatedChannel, program: program, now: now)
        XCTAssertEqual(
            built?.absoluteString,
            "https://cdn.example.com/kan11/timeshift.m3u8?utc=1700000000&lutc=1700000900&dur=3600&off=900",
            "lutc must equal nowUnix (1700000900), never future stopUnix (1700003600)"
        )

        let fallbackChannel = Channel(
            number: 12,
            name: "קשת 12",
            url: "https://cdn.example.com/k12/live.m3u8?token=abc",
            catchupType: "default"
        )

        let fallbackBuilt = CatchupURLBuilder.buildCatchupURL(channel: fallbackChannel, program: program, now: now)
        XCTAssertEqual(
            fallbackBuilt?.absoluteString,
            "https://cdn.example.com/k12/live.m3u8?token=abc&utc=1700000000&lutc=1700000900"
        )
    }
}
