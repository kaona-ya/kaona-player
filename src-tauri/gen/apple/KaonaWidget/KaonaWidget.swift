// Kaona Music's widgets, its Control Center button and its Live Activity.
// The app writes what they show into the App Group (Sources/kaona-app/
// WidgetBridge.swift, Shared/KaonaShared.swift); they only read it. Their
// buttons run App Intents (Shared/PlaybackIntents.swift). Their texts are in
// Shared/<language>.lproj: what a widget draws follows the app's language
// (kaonaText), its name in the gallery the iPhone's.
//
//   · « En cours »: what plays, or played last, with its controls (small,
//     medium, lock screen);
//   · « Récents »: a grid of covers of what was played lately (small 2×2,
//     medium 4×1, large 4×3); a tap opens Kaona and plays it;
//   · Control Center (iOS 18): play/pause;
//   · Live Activity: the Dynamic Island and the lock screen while it plays.

import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

private let ink = Color(red: 0.043, green: 0.047, blue: 0.063)

private func coverImage(_ key: String) -> UIImage? {
    kaonaCoverURL(key).flatMap { UIImage(contentsOfFile: $0.path) }
}

/// The side the app's language is read from, whatever the iPhone's is.
private var reading: LayoutDirection {
    Locale.Language(identifier: kaonaLang()).characterDirection == .rightToLeft ? .rightToLeft : .leftToRight
}

/// A cover, or the app's gradient with a note. The picture fills the place
/// it is given and is cropped to it (an overlay, so a cover that is not
/// square never widens its tile and the grid keeps its squares).
private struct Cover: View {
    let key: String
    var radius: CGFloat = 8
    var body: some View {
        Color.clear
            .overlay {
                if let image = coverImage(key) {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    LinearGradient(colors: [Color(red: 0.42, green: 0.29, blue: 0.85), Color(red: 0.56, green: 0.83, blue: 1.0)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing)
                        .overlay(Image(systemName: "music.note").font(.system(size: 18, weight: .semibold)).foregroundStyle(.white))
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}

// ----- « En cours » ------------------------------------------------------------------

struct NowPlayingEntry: TimelineEntry {
    let date: Date
    let title: String
    let artist: String
    let playing: Bool
    let coverKey: String

    static var empty: NowPlayingEntry { NowPlayingEntry(date: Date(), title: "Kaolu Player", artist: kaonaText("Rien en cours"), playing: false, coverKey: "") }
}

struct NowPlayingProvider: TimelineProvider {
    func placeholder(in context: Context) -> NowPlayingEntry { .empty }
    func getSnapshot(in context: Context, completion: @escaping (NowPlayingEntry) -> Void) { completion(read()) }
    // The app reloads the timeline on every change: no schedule here.
    func getTimeline(in context: Context, completion: @escaping (Timeline<NowPlayingEntry>) -> Void) {
        completion(Timeline(entries: [read()], policy: .never))
    }

    private func read() -> NowPlayingEntry {
        guard let o = kaonaReadJSON("now-playing.json") as? [String: Any],
              let title = o["title"] as? String, !title.isEmpty else {
            kaonaLog("widget en cours : rien à lire")
            return .empty
        }
        return NowPlayingEntry(date: Date(), title: title, artist: o["artist"] as? String ?? "",
                               playing: o["playing"] as? Bool ?? false, coverKey: o["coverKey"] as? String ?? "")
    }
}

private func control(_ intent: some AppIntent, _ symbol: String, size: CGFloat, color: Color = .white) -> some View {
    Button(intent: intent) {
        Image(systemName: symbol).font(.system(size: size, weight: .semibold)).foregroundStyle(color)
            .frame(width: size * 2, height: size * 2)
            .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
}

struct NowPlayingView: View {
    @Environment(\.widgetFamily) private var family
    let entry: NowPlayingEntry

    private var kicker: String { kaonaKicker(entry.playing ? "En cours" : "Dernière écoute") }

    var body: some View {
        switch family {
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text(kicker).font(.system(size: 10, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8).widgetAccentable()
                Text(entry.title).font(.headline).lineLimit(1)
                Text(entry.artist).font(.caption).lineLimit(1).minimumScaleFactor(0.75)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .containerBackground(for: .widget) { Color.clear }
        case .systemMedium:
            HStack(spacing: 14) {
                Cover(key: entry.coverKey, radius: 10).frame(width: 112, height: 112)
                VStack(alignment: .leading, spacing: 4) {
                    Text(kicker).font(.system(size: 10, weight: .semibold)).foregroundStyle(.white.opacity(0.55)).lineLimit(1).minimumScaleFactor(0.8)
                    Text(entry.title).font(.system(size: 17, weight: .bold)).foregroundStyle(.white).lineLimit(2)
                    Text(entry.artist).font(.system(size: 13)).foregroundStyle(.white.opacity(0.7)).lineLimit(1).minimumScaleFactor(0.75)
                    Spacer(minLength: 0)
                    HStack(spacing: 6) {
                        control(KaonaPreviousTrackIntent(), "backward.fill", size: 15)
                        control(KaonaTogglePlaybackIntent(), entry.playing ? "pause.fill" : "play.fill", size: 19)
                        control(KaonaNextTrackIntent(), "forward.fill", size: 15)
                    }
                    .environment(\.layoutDirection, .leftToRight) // previous, play, next: the same order everywhere
                    .padding(.leading, -8)
                }
                Spacer(minLength: 0)
            }
            .containerBackground(for: .widget) { ink }
        default:
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Spacer(minLength: 0)
                    control(KaonaTogglePlaybackIntent(), entry.playing ? "pause.fill" : "play.fill", size: 15)
                        .background(Circle().fill(.black.opacity(0.35)))
                }
                Spacer(minLength: 0)
                Text(entry.title).font(.system(size: 14, weight: .bold)).foregroundStyle(.white).lineLimit(2)
                Text(entry.artist).font(.system(size: 11)).foregroundStyle(.white.opacity(0.75)).lineLimit(1).minimumScaleFactor(0.75)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
            .containerBackground(for: .widget) {
                ZStack {
                    Cover(key: entry.coverKey, radius: 0)
                    LinearGradient(colors: [.clear, .black.opacity(0.75)], startPoint: .center, endPoint: .bottom)
                }
            }
        }
    }
}

struct KaonaNowPlayingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "KaonaNowPlaying", provider: NowPlayingProvider()) { entry in
            NowPlayingView(entry: entry).environment(\.layoutDirection, reading)
        }
        .configurationDisplayName("En cours")
        .description("Le titre que Kaolu joue, ou le dernier écouté, avec ses commandes.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}

// ----- « Récents » -------------------------------------------------------------------

struct RecentEntry: TimelineEntry {
    let date: Date
    let items: [KaonaItem]
}

// One provider for both grids: the file the app writes (recent.json, pinned.json).
struct RecentProvider: TimelineProvider {
    var file = "recent.json"
    func placeholder(in context: Context) -> RecentEntry { RecentEntry(date: Date(), items: []) }
    func getSnapshot(in context: Context, completion: @escaping (RecentEntry) -> Void) { completion(read()) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<RecentEntry>) -> Void) {
        completion(Timeline(entries: [read()], policy: .never))
    }
    private func read() -> RecentEntry {
        let list = ((kaonaReadJSON(file) as? [String: Any])?["items"] as? [Any]) ?? []
        return RecentEntry(date: Date(), items: list.compactMap { KaonaItem($0) })
    }
}

struct RecentView: View {
    @Environment(\.widgetFamily) private var family
    let entry: RecentEntry
    var header = kaonaKicker("Récemment écouté")
    var emptyText = kaonaText("Écoute quelque chose dans Kaolu : tes derniers albums et titres arriveront ici.")

    private var columns: Int { family == .systemSmall ? 2 : 4 }
    private var rows: Int {
        switch family {
        case .systemLarge: return 3
        case .systemMedium: return 1
        default: return 2
        }
    }
    private var titles: Bool { family != .systemSmall }

    var body: some View {
        let items = Array(entry.items.prefix(columns * rows))
        VStack(alignment: .leading, spacing: 8) {
            if family != .systemSmall {
                Text(header).font(.system(size: 10, weight: .semibold)).foregroundStyle(.white.opacity(0.55)).lineLimit(1).minimumScaleFactor(0.8)
            }
            if items.isEmpty {
                Spacer(minLength: 0)
                Text(emptyText)
                    .font(.system(size: 12)).foregroundStyle(.white.opacity(0.7)).minimumScaleFactor(0.75)
                Spacer(minLength: 0)
            } else {
                Grid(horizontalSpacing: 8, verticalSpacing: 8) {
                    ForEach(0..<rows, id: \.self) { row in
                        GridRow {
                            ForEach(0..<columns, id: \.self) { col in
                                let i = row * columns + col
                                if i < items.count { tile(items[i]) } else { Color.clear }
                            }
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .containerBackground(for: .widget) { ink }
    }

    private func tile(_ item: KaonaItem) -> some View {
        Button(intent: KaonaPlayItemIntent(kind: item.kind, itemId: item.id)) {
            VStack(alignment: .leading, spacing: 3) {
                Cover(key: item.coverKey, radius: item.kind == "artist" ? 100 : 6)
                    .aspectRatio(1, contentMode: .fit)
                if titles {
                    Text(item.title).font(.system(size: 10, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
                }
            }
        }
        .buttonStyle(.plain)
    }
}

struct KaonaRecentWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "KaonaRecent", provider: RecentProvider()) { entry in
            RecentView(entry: entry).environment(\.layoutDirection, reading)
        }
        .configurationDisplayName("Récents")
        .description("Tes derniers albums et titres : un toucher les lance dans Kaolu.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

// ----- Pinned playlists (the library's long press › Épingler) -----------------------------

struct KaonaPinnedWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "KaonaPinned", provider: RecentProvider(file: "pinned.json")) { entry in
            RecentView(entry: entry, header: kaonaKicker("Épinglées"), emptyText: kaonaText("Épingle une playlist dans la Bibliothèque (appui long) : elle arrivera ici."))
                .environment(\.layoutDirection, reading)
        }
        .configurationDisplayName("Épinglées")
        .description("Tes playlists épinglées : un toucher les lance dans Kaolu.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

// ----- Control Center (iOS 18) ----------------------------------------------------------

@available(iOS 18.0, *)
struct KaonaPlayPauseControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "KaonaPlayPause") {
            ControlWidgetButton(action: KaonaTogglePlaybackIntent()) {
                Label("Kaolu Player", systemImage: "playpause.fill")
            }
        }
        .displayName("Kaolu : lecture ou pause")
        .description("Met Kaolu en lecture ou en pause.")
    }
}

// The lock screen's controls too (its bottom corners), and the Action button.
@available(iOS 18.0, *)
struct KaonaTrackRadioControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "KaonaTrackRadio") {
            ControlWidgetButton(action: KaonaTrackRadioIntent()) {
                Label("Radio de ce titre", systemImage: "dot.radiowaves.left.and.right")
            }
        }
        .displayName("Kaolu : radio de ce titre")
        .description("Lance une radio dans l’esprit du titre en cours.")
    }
}

// ----- Live Activity: Dynamic Island and lock screen --------------------------------------

struct KaonaLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: KaonaNowPlayingAttributes.self) { context in
            // Lock screen and notification banner.
            HStack(spacing: 12) {
                Cover(key: context.state.coverKey, radius: 8).frame(width: 52, height: 52)
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.state.title).font(.system(size: 15, weight: .bold)).foregroundStyle(.white).lineLimit(1)
                    Text(context.state.artist).font(.system(size: 13)).foregroundStyle(.white.opacity(0.7)).lineLimit(1)
                }
                Spacer(minLength: 0)
                control(KaonaPreviousTrackIntent(), "backward.fill", size: 13)
                control(KaonaTogglePlaybackIntent(), context.state.playing ? "pause.fill" : "play.fill", size: 17)
                control(KaonaNextTrackIntent(), "forward.fill", size: 13)
            }
            .padding(14)
            .activityBackgroundTint(ink.opacity(0.85))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Cover(key: context.state.coverKey, radius: 10).frame(width: 56, height: 56)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Image(systemName: context.state.playing ? "waveform" : "pause.fill")
                        .font(.system(size: 18, weight: .semibold)).foregroundStyle(.white.opacity(0.8))
                        .frame(height: 56)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.state.title).font(.system(size: 15, weight: .bold)).lineLimit(1)
                        Text(context.state.artist).font(.system(size: 13)).foregroundStyle(.secondary).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 34) {
                        control(KaonaPreviousTrackIntent(), "backward.fill", size: 16)
                        control(KaonaTogglePlaybackIntent(), context.state.playing ? "pause.fill" : "play.fill", size: 22)
                        control(KaonaNextTrackIntent(), "forward.fill", size: 16)
                    }
                    .frame(maxWidth: .infinity)
                }
            } compactLeading: {
                Cover(key: context.state.coverKey, radius: 5).frame(width: 24, height: 24)
            } compactTrailing: {
                Image(systemName: context.state.playing ? "waveform" : "pause.fill")
                    .font(.system(size: 13, weight: .semibold)).foregroundStyle(.white)
            } minimal: {
                Cover(key: context.state.coverKey, radius: 12).frame(width: 22, height: 22)
            }
        }
    }
}

// ----- The bundle -----------------------------------------------------------------------------

@main
struct KaonaWidgets: WidgetBundle {
    var body: some Widget {
        KaonaNowPlayingWidget()
        KaonaRecentWidget()
        KaonaPinnedWidget()
        KaonaLiveActivity()
        KaonaActivityWidget()
        if #available(iOS 18.0, *) {
            KaonaPlayPauseControl()
            KaonaTrackRadioControl()
        }
    }
}
