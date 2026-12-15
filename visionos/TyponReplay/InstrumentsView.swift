import SwiftUI
import Charts
import ReplayCore

/// Typon's numbers at the clock's moment, and her speed through the race: tap the chart to go to that moment.
struct InstrumentsView: View {
    let scene: RaceScene
    let clock: ReplayClock                     // redraws as it moves
    let seek: (Double) -> Void

    var body: some View {
        let i = scene.instruments(at: clock.t)
        VStack(alignment: .leading, spacing: 12) {
            Text("Typon").font(.headline)
            Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 6) {
                row("Speed", i?.knots, "%.1f kn")
                row("Heel", i.map { abs($0.heel) }, "%.0f°")
                row("Wind angle", i?.twa.map { abs($0) }, "%.0f°")
                row("Wind", i?.tws, "%.1f kn")
            }
            Text("Speed through the race").font(.subheadline).foregroundStyle(.secondary)
            Chart {
                ForEach(scene.profile) { p in
                    LineMark(x: .value("Time", p.date), y: .value("Knots", p.knots))
                }
                RuleMark(x: .value("Now", Date(timeIntervalSince1970: clock.t)))
                    .foregroundStyle(.orange)
            }
            .chartXAxis {
                AxisMarks(values: .stride(by: .minute, count: 30)) { _ in
                    AxisGridLine()
                    AxisValueLabel(format: .dateTime.hour().minute())
                }
            }
            .environment(\.timeZone, TimeZone(identifier: "America/Los_Angeles") ?? .current)   // the race's local time
            .chartOverlay { proxy in
                GeometryReader { geo in
                    Rectangle().fill(.clear).contentShape(Rectangle())
                        .onTapGesture { location in
                            let x0 = proxy.plotFrame.map { geo[$0].origin.x } ?? 0
                            if let d: Date = proxy.value(atX: location.x - x0) { seek(d.timeIntervalSince1970) }
                        }
                }
            }
            .frame(width: 340, height: 150)
        }
    }

    private func row(_ name: String, _ value: Double?, _ format: String) -> some View {
        GridRow {
            Text(name).foregroundStyle(.secondary)
            Text(value.map { String(format: format, $0) } ?? "–").monospacedDigit()
        }
    }
}
