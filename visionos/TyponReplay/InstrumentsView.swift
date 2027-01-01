import SwiftUI
import Charts
import ReplayCore

/// Typon's numbers at the clock's moment, and her speed through the race: tap the chart to go to that moment.
struct InstrumentsView: View {
    let scene: RaceScene
    let clock: ReplayClock                     // redraws as it moves
    let seek: (Double) -> Void
    /// Take Helm once more from the start
    let restart: () -> Void

    var body: some View {
        if let h = scene.helm { HelmPanel(helm: h, scene: scene, restart: restart) } else { replayPanel }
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

/// Take Helm's panel, as the page's (ReplayCore SailSession): what to do now, the countdown onto the other tack, her numbers
/// and the next mark, then Tack, steering, the race's speed and who trims. After the finish, the table. Redrawn five times a second.
struct HelmPanel: View {
    let helm: SailSession
    let scene: RaceScene
    let restart: () -> Void
    @State private var voice = true
    @State private var bestTime = " "

    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.2)) { _ in
            VStack(alignment: .leading, spacing: 12) {
                if let rows = helm.results { finished(rows) } else { sailing }
            }
            .frame(width: 400)
        }
        .onAppear { voice = scene.sound?.voiceOn ?? true }
    }

    @ViewBuilder private var sailing: some View {
        let a = helm.advice, s = helm.sailing.s, m = helm.mark
        Text(helm.banner(t: scene.clock.t)).font(.title2.bold()).monospacedDigit().foregroundStyle(colour(a))
            .fixedSize(horizontal: false, vertical: true).frame(minHeight: 60, alignment: .topLeading)
        Text(a?.act == nil && helm.helmsman.turning == nil ? a?.line ?? "" : " ").font(.title3.bold()).monospacedDigit().frame(minHeight: 24)
        Grid(alignment: .leading, horizontalSpacing: 22, verticalSpacing: 4) {
            GridRow { big(String(format: "%.1f", s.stw), "boat kn"); big(helm.awa.map { String(format: "%.0f°", $0) } ?? "–", "AWA"); big(String(format: "%.0f", helm.sailing.wind?.tws ?? 0), "true wind kn") }
            GridRow { big(String(format: "%.0f%%", helm.sailing.polarPct), "polar"); big(fmtDistLL(m.metres), helm.target.label); big(bearing(m.off), "mark") }
        }
        if let g = helm.ghostAhead {
            Text(String(format: g >= 0 ? "%.0f m ahead of the real Typon" : "%.0f m behind the real Typon", abs(g))).monospacedDigit()
        }
        HStack(spacing: 10) {
            Button("◀ Port") { helm.nudge(-1) }.buttonStyle(.bordered).fixedSize()
            if a?.act != nil { Button(helm.about.capitalized) { helm.goAbout() }.buttonStyle(.borderedProminent).tint(.orange).fixedSize() }
            else { Button(helm.about.capitalized) { helm.goAbout() }.buttonStyle(.bordered).fixedSize() }
            Button("Starboard ▶") { helm.nudge(1) }.buttonStyle(.bordered).fixedSize()
            if !helm.holds { Button("Centre") { helm.centre() }.buttonStyle(.bordered).fixedSize() }
        }
        HStack(spacing: 10) {
            ForEach(SailRate.choices, id: \.self) { v in choice("\(Int(v))×", on: helm.want == v) { helm.want = v } }
            if helm.rate.now < helm.want { Text(String(format: "now %.0f×", helm.rate.now)).font(.caption).foregroundStyle(.secondary) }
        }
        HStack(spacing: 10) {
            choice("Auto trim", on: helm.autoTrim) { helm.setAutoTrim(!helm.autoTrim) }
            choice("Helmsman", on: helm.holds) { helm.holds.toggle() }            // holds her angle when you let go of the wheel
            choice("Voice", on: voice) { voice.toggle(); scene.sound?.voiceOn = voice }
        }
        if !helm.autoTrim {
            sail("Jib", s.jib, 50, jib: true)
            sail("Main", s.boom, 85, jib: false)
        }
        Text(notes).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }

    private var notes: String {
        var n = [helm.hasTide ? "the race's tide carries you, as it carried Typon" : "no tide for this race, so the gap to Typon includes the tide"]
        if !helm.hasShore { n.append("NO SHORE MAP: watch the land yourself") }
        n.append("trim losses: estimates")
        if helm.estimated { n.append("wind and heel estimated (tracker race)") }
        return n.joined(separator: " · ")
    }

    /// You, the real Typon and every rival with a finish time, first home first, and your best time if you started at the gun.
    @ViewBuilder private func finished(_ rows: [SailResult]) -> some View {
        let gun = helm.plan.gun, mine = (rows.first { $0.you }?.t ?? gun) - gun, real = (rows.first { $0.name == "The real Typon" }?.t ?? gun) - gun
        let place = (rows.firstIndex { $0.you } ?? 0) + 1, d = real - mine
        Text("You finished · " + hms(mine)).font(.title2.bold())
        Text(hms(abs(d)) + (d > 0 ? " ahead of" : " behind") + " the real Typon, \(place) of \(rows.count) on the water").fixedSize(horizontal: false, vertical: true)
        Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 3) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                GridRow { Text(r.name); Text(hms(r.t - gun)).monospacedDigit() }.fontWeight(r.you ? .bold : .regular)
            }
        }
        Text(bestTime).font(.callout)
            .onAppear { bestTime = helm.fresh ? best(mine) : "You took the helm part way, so no best time is kept." }
        HStack { Button("Sail again", action: restart).buttonStyle(.borderedProminent) }
        Text("Elapsed time, no handicap. Speed from Typon's ORC polar in the wind she logged; what bad trim costs is an estimate. Rivals do not react to you.")
            .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
    /// kept on this headset, one per race
    private func best(_ mine: Double) -> String {
        let key = "sail-best-" + scene.race.id, was = UserDefaults.standard.double(forKey: key)
        if was == 0 || mine < was { UserDefaults.standard.set(mine, forKey: key) }
        return was == 0 ? "Your first time on this course." : mine < was ? "A new best (was \(hms(was)))." : "Your best: \(hms(was))."
    }
    private func hms(_ s: Double) -> String { let n = Int(s.rounded()); return String(format: "%d:%02d:%02d", n / 3600, n / 60 % 60, n % 60) }

    private func colour(_ a: SailAdvice?) -> Color {
        guard let a else { return .secondary }
        if a.act != nil || ["aground", "shore", "irons", "early", "over"].contains(a.key) { return .orange }
        return ["groove", "fetch"].contains(a.key) ? .green : .white
    }
    private func bearing(_ off: Double) -> String { let n = Int(abs(off).rounded()); return n < 3 ? "ahead" : off < 0 ? "◀\(n)°" : "\(n)°▶" }
    private func big(_ value: String, _ name: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value).font(.title.bold()).monospacedDigit().lineLimit(1)
            Text(name).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }.frame(width: 118, alignment: .leading)
    }
    private func choice(_ title: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action).buttonStyle(.bordered).tint(on ? Color.accentColor : nil).fixedSize()
    }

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
