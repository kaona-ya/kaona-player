// Kaona Video : extension qui dessine les activités en direct (Dynamic Island et écran verrouillé).
import ActivityKit
import SwiftUI
import WidgetKit

private let kaonaAccent = Color(red: 0.77, green: 0.66, blue: 1.0)

private func symbol(for kind: String) -> String {
    kind == "tv" ? "tv" : "arrow.down.circle.fill"
}

/// Barre d'avancement : celle du téléchargement, ou celle d'un film qui avance tout seul sur la TV.
@available(iOS 16.2, *)
private struct KaonaProgress: View {
    let state: KaonaActivityAttributes.ContentState

    var body: some View {
        if let start = state.playbackStart, let end = state.playbackEnd, !state.done, end > start {
            ProgressView(timerInterval: start...end, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
                .tint(kaonaAccent)
        } else if state.progress >= 0 {
            ProgressView(value: min(1, max(0, state.progress)))
                .tint(kaonaAccent)
        }
    }
}

@available(iOS 16.2, *)
private struct KaonaLockScreen: View {
    let context: ActivityViewContext<KaonaActivityAttributes>

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            Image(systemName: context.state.done ? "checkmark.circle.fill" : symbol(for: context.attributes.kind))
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(kaonaAccent)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(context.state.title).font(.headline).lineLimit(1)
                    Spacer(minLength: 6)
                    Text(context.state.detail).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                }
                Text(context.state.subtitle).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                KaonaProgress(state: context.state)
            }
        }
        .padding(16)
        .activityBackgroundTint(Color.black.opacity(0.78))
        .activitySystemActionForegroundColor(kaonaAccent)
    }
}

@available(iOS 16.2, *)
struct KaonaActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: KaonaActivityAttributes.self) { context in
            KaonaLockScreen(context: context)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: context.state.done ? "checkmark.circle.fill" : symbol(for: context.attributes.kind))
                        .font(.system(size: 26, weight: .semibold))
                        .foregroundStyle(kaonaAccent)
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
                        Text(context.state.subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    KaonaProgress(state: context.state).padding(.horizontal, 8)
                }
            } compactLeading: {
                Image(systemName: context.state.done ? "checkmark.circle.fill" : symbol(for: context.attributes.kind))
                    .foregroundStyle(kaonaAccent)
            } compactTrailing: {
                if context.attributes.kind == "download", context.state.progress >= 0, !context.state.done {
                    Text("\(Int((context.state.progress * 100).rounded())) %")
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(kaonaAccent)
                } else if let end = context.state.playbackEnd, !context.state.done {
                    Text(timerInterval: Date()...max(Date(), end), countsDown: true)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(kaonaAccent)
                        .frame(maxWidth: 52)
                } else {
                    Text(context.state.detail).font(.caption2).foregroundStyle(kaonaAccent).lineLimit(1)
                }
            } minimal: {
                Image(systemName: symbol(for: context.attributes.kind)).foregroundStyle(kaonaAccent)
            }
            .keylineTint(kaonaAccent)
        }
    }
}

@main
struct KaonaActivityBundle: WidgetBundle {
    var body: some Widget {
        if #available(iOS 16.2, *) {
            KaonaActivityWidget()
        }
    }
}
