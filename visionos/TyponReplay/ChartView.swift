import SwiftUI
import MapKit
import ReplayCore

/// The chart panel (docs/superpowers/specs/2026-12-21-minimap-design.md): NOAA's nautical chart over Apple's map,
/// Typon (orange, her heading), at the helm the real Typon as a faded ghost, the other boats with their names, the
/// marks (the next one larger), the laylines and her track. North up, following her; a pinch pauses that for 15 s.
/// Refreshed once a second, in a window of its own (ChartWindow); + and − zoom, the scope returns to Typon.
struct ChartPanel: View {
    let scene: RaceScene
    @State private var zoom = 1.0                       // the +/- buttons: the following region times this

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            ChartView(state: ChartState(scene: scene), zoom: zoom)
                .overlay(alignment: .topTrailing) {
                    VStack(spacing: 6) {
                        Button { zoom = max(zoom / 1.6, 0.05) } label: { Image(systemName: "plus") }
                        Button { zoom = min(zoom * 1.6, 40) } label: { Image(systemName: "minus") }
                        Button { zoom = 1 } label: { Image(systemName: "scope") }          // back to Typon and the next mark
                    }
                    .buttonBorderShape(.circle).padding(10)
                }
        }
        .frame(minWidth: 280, minHeight: 280)
    }
}

/// The chart's window (TyponReplayApp): movable and resizable as any window; closing it closes the chart, the
/// controls' Map button opens it again (ReplayStore.chartOpen follows it).
struct ChartWindow: View {
    @Environment(ReplayStore.self) private var store
    var body: some View {
        Group {
            if let scene = store.chartScene { ChartPanel(scene: scene) }
            else { Text("Open a race to see the chart").padding() }
        }
        .onAppear { store.chartOpen = true }
        .onDisappear { store.chartOpen = false }
    }
}

/// What the chart shows at this moment.
struct ChartState {
    var boats: [ChartBoat] = []          // Typon first if she is on the water (at the helm: where the model has her)
    var ghost: ChartBoat?                 // at the helm, the real Typon
    var marks: [Mark] = []
    var next: Leg?
    /// at the helm the way round, in order, and how many of it are behind you
    var legs: [[Double]] = [], from: [Double] = [], done = 0
    var port: [(lat: Double, lon: Double)] = [], stbd: [(lat: Double, lon: Double)] = []
    var t = 0.0                           // race time, for her track

    @MainActor init(scene: RaceScene) {
        let race = scene.race, t = scene.clock.t
        self.t = t
        var all = chartBoats(looks: race.boats, tracks: race.replay.boats, t0: race.replay.t0, t: t)
        if let h = scene.helm {
            // at the helm your boat is where the model has her, even where her log has a gap; the log is the ghost
            let f = h.sailing.frame(), name = race.boats.first { $0.own }?.name ?? "Typon"
            if let i = all.firstIndex(where: { $0.own }) { ghost = all[i]; all.remove(at: i) }
            all.append(ChartBoat(name: name, lat: f.lat, lon: f.lon, hdg: f.hdg, own: true))
            next = h.target
            legs = h.course.legs.map { $0.at } + [h.course.at]
            from = h.course.from; done = h.course.index
            if let v = h.laylines {
                port = v.port?.pts.map { ($0.lat, $0.lon) } ?? []
                stbd = v.stbd?.pts.map { ($0.lat, $0.lon) } ?? []
            }
        } else {
            next = race.course?.legs?.first { $0.t > t }
        }
        if let n = next, n.at.count != 2 { next = nil }                      // a malformed leg: none, not a crash
        boats = all.filter { $0.own } + all.filter { !$0.own }
        marks = race.course?.marks ?? []
    }
}

private final class Pin: MKPointAnnotation {
    enum Kind { case own, ghost, rival, mark, next, number }
    var kind: Kind = .rival
    var hdg = 0.0
    var rgb: [[Double]] = []
}

private final class NOAATiles: MKTileOverlay {
    override func url(forTilePath path: MKTileOverlayPath) -> URL {
        noaaTileURL(z: path.z, x: path.x, y: path.y) ?? URL(string: "about:blank")!
    }
}

struct ChartView: UIViewRepresentable {
    let state: ChartState
    var zoom = 1.0

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> MKMapView {
        let map = MKMapView()
        map.delegate = context.coordinator
        map.isRotateEnabled = false                      // north up
        map.pointOfInterestFilter = .excludingAll
        let tiles = NOAATiles(urlTemplate: nil)
        tiles.minimumZ = 2; tiles.maximumZ = 16
        tiles.canReplaceMapContent = false               // Apple's map wherever NOAA has no tile, or no network
        map.addOverlay(tiles, level: .aboveRoads)
        return map
    }

    func updateUIView(_ map: MKMapView, context: Context) {
        let c = context.coordinator
        map.removeAnnotations(map.annotations)
        map.removeOverlays(map.overlays.filter { !($0 is MKTileOverlay) })
        func pin(_ lat: Double, _ lon: Double, _ kind: Pin.Kind, _ title: String?, hdg: Double = 0, rgb: [[Double]] = []) {
            let p = Pin(); p.coordinate = .init(latitude: lat, longitude: lon); p.title = title
            p.kind = kind; p.hdg = hdg; p.rgb = rgb; map.addAnnotation(p)
        }
        for m in state.marks where m.at.count == 2 {
            let isNext = state.next.map { abs($0.at[0] - m.at[0]) < 1e-6 && abs($0.at[1] - m.at[1]) < 1e-6 } ?? false
            pin(m.at[1], m.at[0], isNext ? .next : .mark, m.label, rgb: m.rgb)
        }
        if let n = state.next, !state.marks.contains(where: { abs($0.at[0] - n.at[0]) < 1e-6 && abs($0.at[1] - n.at[1]) < 1e-6 }) {
            pin(n.at[1], n.at[0], .next, n.label)                                   // an estimated mark, not in the list
        }
        for (i, at) in state.legs.enumerated() where i >= state.done {               // 1, 2 ... and F, in the order to round them
            pin(at[1], at[0], .number, i == state.legs.count - 1 ? "F" : "\(i + 1)")
        }
        if !state.legs.isEmpty {
            let way = ([state.from] + state.legs).map { CLLocationCoordinate2D(latitude: $0[1], longitude: $0[0]) }
            let line = MKPolyline(coordinates: way, count: way.count); line.title = "course"; map.addOverlay(line, level: .aboveRoads)
        }
        if let g = state.ghost { pin(g.lat, g.lon, .ghost, nil, hdg: g.hdg) }
        for b in state.boats { pin(b.lat, b.lon, b.own ? .own : .rival, b.own ? nil : b.name, hdg: b.hdg) }
        // her track: where she was drawn, the last 10 minutes (once a second)
        if let own = state.boats.first(where: { $0.own }) { c.trail.add(lat: own.lat, lon: own.lon, t: state.t) }   // ChartTrail: moved, race time, seeks
        for (pts, name) in [(state.port, "port"), (state.stbd, "stbd")] where pts.count >= 2 {
            let line = MKPolyline(coordinates: pts.map { .init(latitude: $0.lat, longitude: $0.lon) }, count: pts.count); line.title = name
            map.addOverlay(line, level: .aboveLabels)
        }
        if c.trail.points.count >= 2 {
            let pts = c.trail.points.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
            let line = MKPolyline(coordinates: pts, count: pts.count); line.title = "trail"; map.addOverlay(line, level: .aboveLabels)
        }
        // follow her and the next mark, unless a pinch or drag happened in the last 15 s
        if zoom != c.zoom { c.zoom = zoom; c.userUntil = .distantPast }            // a +/- press: follow again, at that zoom
        guard Date() > c.userUntil, let own = state.boats.first(where: { $0.own }) else { return }
        var fit = [(lat: own.lat, lon: own.lon)]
        if let n = state.next { fit.append((n.at[1], n.at[0])) }
        if let r = chartRegion(fit: fit) {
            map.setRegion(MKCoordinateRegion(center: .init(latitude: r.lat, longitude: r.lon),
                                             span: .init(latitudeDelta: r.latSpan * zoom, longitudeDelta: r.lonSpan * zoom)), animated: c.placed)
            c.placed = true
        }
    }

    final class Coordinator: NSObject, MKMapViewDelegate {
        var trail = ChartTrail()
        var userUntil = Date.distantPast
        var placed = false
        var zoom = 1.0

        // Only a finger on the map counts as the user (MapKit also moves it by itself, e.g. when it is first laid
        // out, and that must not pause the following): a pan or pinch recognizer under way. The 15 s run from
        // when the gesture ends, so a long drag is never snapped back mid-way.
        private func touched(_ v: UIView) -> Bool {
            (v.gestureRecognizers ?? []).contains { [.began, .changed].contains($0.state) } || v.subviews.contains { touched($0) }
        }
        func mapView(_ map: MKMapView, regionWillChangeAnimated animated: Bool) {
            if touched(map) { userUntil = .distantFuture }
        }
        func mapView(_ map: MKMapView, regionDidChangeAnimated animated: Bool) {
            if userUntil == .distantFuture { userUntil = Date().addingTimeInterval(15) }   // the gesture is over: leave it be a while
        }

        func mapView(_ map: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
            if let t = overlay as? MKTileOverlay { return MKTileOverlayRenderer(tileOverlay: t) }
            guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
            let r = MKPolylineRenderer(polyline: line)
            switch line.title {
            case "port": r.strokeColor = UIColor(red: 0.86, green: 0.16, blue: 0.2, alpha: 0.85); r.lineWidth = 3
            case "stbd": r.strokeColor = UIColor(red: 0.15, green: 0.72, blue: 0.35, alpha: 0.85); r.lineWidth = 3
            case "course": r.strokeColor = UIColor(red: 0.04, green: 0.09, blue: 0.16, alpha: 0.75); r.lineWidth = 1.5; r.lineDashPattern = [4, 4]
            default: r.strokeColor = UIColor.orange.withAlphaComponent(0.8); r.lineWidth = 2
            }
            return r
        }

        func mapView(_ map: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
            guard let p = annotation as? Pin else { return nil }
            let v = MKAnnotationView(annotation: p, reuseIdentifier: nil)
            v.canShowCallout = false
            // drawn here, filled and outlined in white: SF Symbols' tint came out black on the chart (visionOS)
            func arrow(_ colour: UIColor, _ size: CGFloat) -> UIImage {
                UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
                    let p = UIBezierPath(); p.move(to: CGPoint(x: size / 2, y: 1)); p.addLine(to: CGPoint(x: size - 2, y: size - 2))
                    p.addLine(to: CGPoint(x: size / 2, y: size * 0.7)); p.addLine(to: CGPoint(x: 2, y: size - 2)); p.close()
                    colour.setFill(); p.fill(); UIColor.white.setStroke(); p.lineWidth = 1.5; p.stroke()
                }
            }
            func dot(_ colour: UIColor, _ size: CGFloat, ring: Bool) -> UIImage {
                UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
                    let r = CGRect(x: 0, y: 0, width: size, height: size)
                    if ring { UIColor.white.setFill(); UIBezierPath(ovalIn: r).fill(); colour.setStroke()
                        let o = UIBezierPath(ovalIn: r.insetBy(dx: 2, dy: 2)); o.lineWidth = 3; o.stroke() }
                    colour.setFill(); UIBezierPath(ovalIn: r.insetBy(dx: size * 0.3, dy: size * 0.3)).fill()
                    UIColor.black.withAlphaComponent(0.5).setStroke(); let e = UIBezierPath(ovalIn: r.insetBy(dx: 0.5, dy: 0.5)); e.lineWidth = 1; e.stroke()
                }
            }
            let buoy = p.rgb.first.map { UIColor(red: $0[0], green: $0[1], blue: $0[2], alpha: 1) } ?? .systemYellow
            let turn = CGAffineTransform(rotationAngle: p.hdg * .pi / 180)
            switch p.kind {
            case .own: v.image = arrow(.orange, 24); v.transform = turn
            case .ghost: v.image = arrow(.orange.withAlphaComponent(0.4), 20); v.transform = turn
            case .rival: v.image = arrow(.systemBlue, 18); v.transform = turn
            case .mark: v.image = dot(buoy, 12, ring: false)
            case .next: v.image = dot(buoy, 24, ring: true)
            case .number:                                                      // just under the mark it numbers
                let l = UILabel(); l.text = p.title; l.font = .boldSystemFont(ofSize: 10); l.textAlignment = .center; l.textColor = .white
                l.backgroundColor = UIColor(red: 0.04, green: 0.09, blue: 0.16, alpha: 0.85); l.frame = CGRect(x: 0, y: 0, width: 15, height: 15)
                l.layer.cornerRadius = 7.5; l.clipsToBounds = true
                v.frame = l.frame; v.addSubview(l); v.centerOffset = CGPoint(x: 0, y: 16)
            }
            if let title = p.title, p.kind == .rival || p.kind == .next {             // names beside the rivals and the next mark
                let label = UILabel(); label.text = title; label.font = .boldSystemFont(ofSize: 11); label.textColor = .black
                label.backgroundColor = UIColor.white.withAlphaComponent(0.7); label.sizeToFit()
                label.frame.origin = CGPoint(x: (v.image?.size.width ?? 16) + 2, y: -2)
                if p.kind == .rival { label.transform = CGAffineTransform(rotationAngle: -p.hdg * .pi / 180) }   // upright though the arrow turns
                v.addSubview(label)
            }
            return v
        }
    }
}
