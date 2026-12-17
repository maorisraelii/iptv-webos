import SwiftUI

@main
struct IPTVtvOSApp: App {
    @StateObject private var store = AppStore()

    var body: some Scene {
        WindowGroup {
            tvOSMainView()
                .environmentObject(store)
                .environment(\.layoutDirection, .rightToLeft)
                .preferredColorScheme(.dark)
        }
    }
}
