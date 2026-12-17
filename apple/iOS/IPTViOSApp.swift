import SwiftUI

@main
struct IPTViOSApp: App {
    @StateObject private var store = AppStore()

    var body: some Scene {
        WindowGroup {
            iOSMainView()
                .environmentObject(store)
                .environment(\.layoutDirection, .rightToLeft)
                .preferredColorScheme(.dark)
        }
    }
}
