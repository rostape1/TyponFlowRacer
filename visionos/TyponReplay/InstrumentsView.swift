import SwiftUI
import Charts
import ReplayCore

/// Typon's numbers at the clock's moment, and her speed through the race: tap the chart to go to that moment.
struct InstrumentsView: View {
    let scene: RaceScene
    let clock: ReplayClock                     // redraws as it moves
    let seek: (Double) -> Void

    var body: some View {
        if let h = scene.helm { HelmPanel(helm: h) } else { replayPanel }
    }

    private var replayPanel: some View {
        let i = scene.instruments(at: clock.t)
        return VStack(alignment: .leading, spacing: 12) {
            Text("Typon").font(.headline)
            Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 6) {
                row("Speed", i?.knots, "%.1f kn")
                row("Heel", i.map { abs($0.heel) }, "%.0f°")
                row("Wind angle", i?.twa.map { abs($0) }, "%.0f°")
                row("Wind", i?.tws, "%.1f kn")
            }
            let ahead = scene.ahead(at: clock.t)
            if !ahead.rows.isEmpty {                          // the page's corner box: a rival ahead red, behind green
                VStack(alignment: .leading, spacing: 3) {
                    if let c = ahead.count { Text(c) }
                    ForEach(ahead.rows, id: \.ahead.boat) { r in
                        Text(r.ahead.line(name: r.name)).monospacedDigit()
                            .foregroundStyle(r.ahead.metres > 0 ? Color(red: 1, green: 0.54, blue: 0.5) : Color(red: 0.56, green: 0.9, blue: 0.66))
                    }
                }.font(.callout)
            }
            if let card = scene.race.course?.card, clock.t >= card.t { finish(card) }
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

    /// The 3D page's finish card: the review's headline and each rival's gap, on the water, elapsed time.
    private func finish(_ card: FinishCard) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Finish · " + card.t.formatted).font(.headline)
            if let h = card.headline { Text(h).font(.callout.bold()).fixedSize(horizontal: false, vertical: true) }
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 3) {
                ForEach(card.rows, id: \.name) { r in
                    GridRow {
                        Text(r.name)
                        Text(r.gap).monospacedDigit()
                            .foregroundStyle(r.seconds < 0 ? Color(red: 1, green: 0.54, blue: 0.5) : Color(red: 0.56, green: 0.9, blue: 0.66))
                        Text(r.metres.map { "\(Int($0)) m" } ?? "").monospacedDigit().foregroundStyle(.secondary)
                    }
                }
            }.font(.callout)
        }
        .frame(width: 340, alignment: .leading)
    }

    private func row(_ name: String, _ value: Double?, _ format: String) -> some View {
        GridRow {
            Text(name).foregroundStyle(.secondary)
            Text(value.map { String(format: format, $0) } ?? "–").monospacedDigit()
        }
    }
}

/// Take Helm's panel: the Helm tab's instruction, how close to the polar you are, the real Typon, the trim and
/// steering buttons. Redrawn five times a second (the session changes every frame).
struct HelmPanel: View {
    let helm: HelmSession

    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.2)) { _ in
            VStack(alignment: .leading, spacing: 12) {
                if let why = helm.ended {
                    Text(why.uppercased()).font(.title2.bold())
                } else if let v = helm.view {
                    Text(v.main).font(.title2.bold()).foregroundStyle(colour(v.kind))
                    Text(v.reach ? String(format: "%.0f%% polar", v.polarPct) : String(format: "VMG %.0f%% ORC", v.vmgPct))
                        .font(.headline).monospacedDigit()
                } else {
                    Text("TOO LIGHT").font(.title2.bold()).foregroundStyle(.secondary)
                }
                // the laylines' countdown (HelmSession.laylines): TACK in 1:20, TACK NOW, OVERSTOOD +0:15; and the tide's source
                if let l = helm.laylines, !helm.countdownText.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(helm.countdownText).font(.title3.bold()).monospacedDigit()
                            .foregroundStyle(l.countdown.state == "over" ? .orange : ["now", "lay"].contains(l.countdown.state) ? .green : .primary)
                        Text(l.source).font(.caption).foregroundStyle(.secondary)
                    }
                }
                let s = helm.sailing.s
                Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 6) {
                    GridRow { Text("Speed"); Text(String(format: "%.1f kn", s.stw)).monospacedDigit() }
                    GridRow { Text("Polar"); Text(String(format: "%.0f%%", helm.sailing.polarPct)).monospacedDigit() }
                    // apparent, from the bow: what you steer by (the owner, 2026-12-21); the guidance works from it too
                    GridRow { Text("AWA"); Text(helm.sailing.wind.map { String(format: "%.0f°", helm.sailing.polar.awaByBow(twa: abs(helm.sailing.twa), tws: $0.tws, stw: s.stw)) } ?? "–").monospacedDigit() }
                    GridRow { Text("Heel"); Text(String(format: "%.0f°", abs(s.heel))).monospacedDigit() }
                    if let a = helm.ghostAhead {
                        GridRow { Text("Typon"); Text(String(format: a >= 0 ? "%.0f m ahead of her" : "%.0f m behind her", abs(a))).monospacedDigit() }
                    }
                }
                sail("Jib", s.jib, 50, jib: true)
                sail("Main", s.boom, 85, jib: false)
                HStack(spacing: 10) {                                   // each tap: 5° of rudder; the wheel stays there
                    Button("◀ Port") { helm.nudge(-1) }.buttonStyle(.bordered).fixedSize()
                    Button("Centre") { helm.centre() }.buttonStyle(.bordered).fixedSize()
                    Button("Starboard ▶") { helm.nudge(1) }.buttonStyle(.bordered).fixedSize()
                    Text(String(format: "%+.0f°", helm.sailing.s.rudder)).monospacedDigit().frame(width: 40)
                }
                Text("trim losses: estimates · " + (helm.hasTide ? "the race's tide carries you, as it carried Typon"
                                                                  : "no tide for this race, so the gap to Typon includes the tide")
                     + (helm.estimated ? " · wind and heel estimated (tracker race)" : ""))
                    .font(.caption).foregroundStyle(.secondary)
            }
            .frame(width: 380)
        }
    }

    private func colour(_ kind: String) -> Color { kind == "groove" ? .green : kind == "build" ? .orange : .white }

    /// a sail's set angle as a bar (no "right" mark: you learn it from the sails and the speed), and its buttons
    private func sail(_ name: String, _ angle: Double, _ most: Double, jib: Bool) -> some View {
        HStack(spacing: 10) {
            Text(name).frame(width: 40, alignment: .leading)
            Button("in") { helm.trim(jib: jib ? -2 : 0, main: jib ? 0 : -2) }.buttonStyle(.bordered).fixedSize()
            ProgressView(value: min(angle / most, 1)).frame(width: 110)
            Button("out") { helm.trim(jib: jib ? 2 : 0, main: jib ? 0 : 2) }.buttonStyle(.bordered).fixedSize()
            Text(String(format: "%.0f°", angle)).monospacedDigit().frame(width: 36)
        }
    }

}

private extension Double {
    /// Unix seconds as the race's local clock time, "2:13:27 PM"
    var formatted: String {
        let f = DateFormatter(); f.dateFormat = "h:mm:ss a"; f.timeZone = TimeZone(identifier: "America/Los_Angeles")
        return f.string(from: Date(timeIntervalSince1970: self))
    }
}
