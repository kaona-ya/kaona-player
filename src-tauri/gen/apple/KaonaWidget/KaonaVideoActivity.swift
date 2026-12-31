// Kaolu Player : vue des activités en direct vidéo (téléchargement hors-ligne et lecture TV) dans KaonaWidget.
import ActivityKit
import SwiftUI
import WidgetKit

private let kaonaVideoAccent = Color(red: 0.77, green: 0.66, blue: 1.0)

private func videoActivitySymbol(for kind: String) -> String {
    kind == "tv" ? "tv" : kind == "request" ? "film.stack" : "arrow.down.circle.fill"
}

/// Une demande au lecteur réseau (kind « request », notif-core.js) : le temps restant en compte à rebours, qui avance seul
/// entre deux relevés ; passé l'heure prévue sans nouvelles, « Sans nouvelles du lecteur réseau ».
@available(iOS 16.2, *)
private struct KaonaRequestLine: View {
    let context: ActivityViewContext<KaonaActivityAttributes>

    var body: some View {
        let state = context.state
        HStack(spacing: 4) {
            if context.isStale && !state.done {
                Text(verbatim: "\(kaonaText("Sans nouvelles du NAS")) · \(state.subtitle)").lineLimit(1)
            } else if let end = state.playbackEnd, !state.done, end > Date() {
                Text(timerInterval: Date()...end, countsDown: true)
                    .monospacedDigit()
                    .frame(maxWidth: 64, alignment: .leading)
                Text("· \(state.subtitle)").lineLimit(1)
            } else {
                Text(state.subtitle).lineLimit(1)
            }
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
    }
}

@available(iOS 16.2, *)
private struct KaonaVideoProgress: View {
    let state: KaonaActivityAttributes.ContentState

    var body: some View {
        if let start = state.playbackStart, let end = state.playbackEnd, !state.done, end > start {
            ProgressView(timerInterval: start...end, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
                .tint(kaonaVideoAccent)
        } else if state.progress >= 0 {
            ProgressView(value: min(1, max(0, state.progress)))
                .tint(kaonaVideoAccent)
        }
    }
}

@available(iOS 16.2, *)
private struct KaonaVideoLockScreen: View {
    let context: ActivityViewContext<KaonaActivityAttributes>

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            Image(systemName: context.state.done ? "checkmark.circle.fill" : videoActivitySymbol(for: context.attributes.kind))
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(kaonaVideoAccent)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(context.state.title).font(.headline).lineLimit(1)
                    Spacer(minLength: 6)
                    Text(context.state.detail).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                }
                if context.attributes.kind == "request" {
                    KaonaRequestLine(context: context)
                } else {
                    Text(context.state.subtitle).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                KaonaVideoProgress(state: context.state)
            }
        }
        .padding(16)
        .activityBackgroundTint(Color.black.opacity(0.78))
        .activitySystemActionForegroundColor(kaonaVideoAccent)
    }
}

@available(iOS 16.2, *)
struct KaonaActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: KaonaActivityAttributes.self) { context in
            KaonaVideoLockScreen(context: context)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: context.state.done ? "checkmark.circle.fill" : videoActivitySymbol(for: context.attributes.kind))
                        .font(.system(size: 26, weight: .semibold))
                        .foregroundStyle(kaonaVideoAccent)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(context.state.detail)
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(spacing: 2) {
                        Text(context.state.title).font(.headline).lineLimit(1)
                        if context.attributes.kind == "request" {
                            KaonaRequestLine(context: context).font(.caption)
                        } else {
                            Text(context.state.subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    KaonaVideoProgress(state: context.state).padding(.horizontal, 8)
                }
            } compactLeading: {
                Image(systemName: context.state.done ? "checkmark.circle.fill" : videoActivitySymbol(for: context.attributes.kind))
                    .foregroundStyle(kaonaVideoAccent)
            } compactTrailing: {
                if context.attributes.kind == "request", let end = context.state.playbackEnd, !context.state.done, end > Date(), !context.isStale {
                    Text(timerInterval: Date()...end, countsDown: true)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(kaonaVideoAccent)
                        .frame(maxWidth: 52)
                } else if (context.attributes.kind == "download" || context.attributes.kind == "request"), context.state.progress >= 0, !context.state.done {
                    Text("\(Int((context.state.progress * 100).rounded())) %")
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(kaonaVideoAccent)
                } else if let end = context.state.playbackEnd, !context.state.done {
                    Text(timerInterval: Date()...max(Date(), end), countsDown: true)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(kaonaVideoAccent)
                        .frame(maxWidth: 52)
                } else {
                    Text(context.state.detail).font(.caption2).foregroundStyle(kaonaVideoAccent).lineLimit(1)
                }
            } minimal: {
                Image(systemName: videoActivitySymbol(for: context.attributes.kind)).foregroundStyle(kaonaVideoAccent)
            }
            .keylineTint(kaonaVideoAccent)
        }
    }
}
