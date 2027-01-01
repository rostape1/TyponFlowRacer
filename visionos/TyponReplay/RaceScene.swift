import Foundation
import RealityKit
import UIKit
import Metal
import ReplayCore

/// One race in RealityKit: the board (chart on the land's relief, the bridge), and every boat from its model,
/// painted in its own colours, with a rival's crew and the name on its main from the race's extras file. Each
/// frame the clock moves on and every boat and its parts are set from ReplayCore's BoatPose, as make_ar.py
/// keys them in the AR dioramas.
@MainActor
final class RaceScene {
    let root = Entity()
    let race: RaceFile
    /// the rivals' tacks and gybes, for the controls' short note (Turns.swift), found once
    lazy var turns: [TurnEvent] = turnEvents(looks: race.boats, tracks: race.replay.boats, t0: race.replay.t0)
    /// the clock, shared with the other view of the same race (the diorama and the immersive view)
    let playback: Playback
    var clock: ReplayClock { playback.clock }
    private var rigs: [Rig] = []
    /// the kite since you took the helm, for how far its two crew are to their work
    private var helmKite = KiteLog()
    private var ghostRig: Rig?
    /// Typon's heel and pitch (radians) and heave (board units) this frame, and the eased copy the Onboard view
    /// moves you with
    private var ownMotion: (roll: Double, pitch: Double, heave: Double) = (0, 0, 0)
    private var carried: (roll: Double, pitch: Double, heave: Double) = (0, 0, 0)
    /// how much of her heel you lean with, Onboard (1: all of it, the horizon tilting by her whole heel)
    static let onboardHeelShare = 0.5
    /// Typon's wheel, for the steering gesture
    private(set) var wheelEntity: Entity?
    /// Take Helm's session (shared by both views through the clock)
    var helm: SailSession? { playback.helm }
    /// the app's sound, fed each frame (playSound); the hands, immersed (steerByHand)
    var sound: SoundEngine?
    var hands: HandGrab?
    private var rimGrip = RimGrip()
    private var rimRadius: Double?
    /// what Typon is doing this frame, for the sound: her bow's slam, the winch being ground, the genoa shaking
    private var ownSlam = 0.0, ownGrinding = false, ownFlog = 0.0

    /// the tide under this race and the Bay's land (ReplayStore), for Take Helm; nil when there is none
    var tide: RaceTide?, shore: Shore?
    /// the replay's speed, given back when you leave the helm
    private var replaySpeed = 30.0
    /// You sail her (ReplayCore SailSession): from a minute before the gun, or from here when the race is under way
    /// (again: from the start once more). The real Typon sails on as a ghost. Throws why it cannot.
    func takeHelm(again: Bool = false) throws {
        guard let own = rigs.first(where: { $0.own }) else { throw HelmError.notOnWater }
        let s = try SailSession(race: race, own: own.track, t: again ? race.replay.t0 : clock.t, tide: tide, shore: shore)
        if let was = playback.helm { s.want = was.want; s.holds = was.holds } else { replaySpeed = clock.speed }
        playback.helm = s
        playback.clock.open = true                                 // the race runs on until you finish
        playback.clock.seek(to: s.t0)
        helmKite = KiteLog()
        playback.clock.play()
    }
    /// Back to the replay at this moment.
    func leaveHelm() {
        guard playback.helm != nil else { return }
        playback.helm = nil
        playback.clock.open = false; playback.clock.speed = replaySpeed
        playback.clock.seek(to: clock.t)                           // not past the race's end
        apply()
    }
    /// which way the board is turned (the View buttons); immersed, always behind Typon (chase)
    private(set) var heading: Heading = .windUp
    private var turn = AngleFilter(seconds: 2)
    private var ownHdg: Double?
    /// the race's mean wind, from Typon's track: Wind up turns it to blow from the far side
    let meanWind: Double?
    /// immersed: at her helm or behind her, the board at true size around you; nil in the diorama
    private(set) var stance: Stance?
    private var sunLight: Entity?
    private let arrows = Entity()
    /// the course's buoys (the 3D page's marks), and over each rival its tag: who's ahead, or its name
    private let buoys = Entity()
    /// Typon's wet shell, [port, starboard] (wetShell): faded in as the spray wets her
    private var wetShell: [ModelEntity] = []
    private var tags: [Int: (e: Entity, text: String)] = [:]
    /// Typon's speed every 10 s through the race, for the profile chart
    let profile: [ProfilePoint]
    /// Follow Typon: how many times larger the board is drawn, centred on her (1: the whole board)
    private(set) var zoom: Double = 1
    private var follow = Follow()
    private var ownAt: (x: Double, z: Double)?
    /// zoomed in, the chart's picture is too coarse: a sea surface over it and the tracks as ribbons instead
    private var sea: ModelEntity?
    private var water: ShaderGraphMaterial?
    private var seaTime: Double = 0
    /// the sea the boats ride (ReplayCore Sea.swift, the 3D page's): where its pattern is under Typon, the
    /// boats' eased heave, the wind it is made of (Typon's over the last 10 minutes), her velocity, and how
    /// many times her real speed the water moves past her now
    private var drift = SeaDrift()
    private var seaWx: Wind?
    private var ownVel: (east: Double, south: Double)?
    private var seaPaceNow = 0.0
    /// zoomed in far enough to see them (and immersed), the waves themselves: a disc of sea round Typon moved
    /// each frame (SeaSurface); how much of their height shows at this zoom
    private var surface: SeaSurface?
    private var waveAmp = 0.0
    private var lastTick: Double = 0
    private var boardEntity: Entity?
    private var winchTurn: Float = 0
    private var booms: [BoomSpring] = []
    private var lastRaceT: Double?
    /// Typon's bow spray (ReplayCore Spray.swift, the 3D page's spray.js rules): the puffs in her frame turned
    /// with her heading only, drawn as soft billboards; shown immersed and zoomed in where the waves are drawn
    private var spray: (root: Entity, sprites: [Entity], pool: SprayPool, bow: Spray.Bow)?
    /// Typon's B&G display (sailboat3d.js DISPLAY, drawDisplay): its screen, redrawn when a number changes
    private var display: (screen: ModelEntity, spec: Display, texture: TextureResource, shown: String)?
    private let tracks = Entity()
    /// Take Helm's laylines to the next mark (LaylineEntity), in the tracks' frame
    private let laylineEntity = LaylineEntity()

    private struct Rig {
        let boat: Entity
        let model: BoatModel
        let track: Track
        let boom: Entity?, jib: Entity?, spin: Entity?, crew: Entity?
        let names: [Entity]
        let own: Bool
        let wake: Entity?
        /// Take Helm: the real Typon, see-through, on her logged track (shown only while you sail her)
        var ghost = false
        /// the boat's index in the race's boats
        var index = 0
        /// Typon's wheel (a part of its own in her model; nil in a models.json from before), turned at the helm
        var wheel: Entity?
        /// Typon's helm and trimmers, each with its rest pivot and when it goes across in a tack
        var people: [(e: Entity, pivot: SIMD3<Float>, delay: Double)] = []
        /// Typon's genoa sheets (the working one, the lazy one) and a winch handle a side (starboard, port)
        var sheets: [Entity] = []
        var handles: [Entity] = []
        /// the trimmers' arms (in their person, swinging about the axis across the shoulders): forward one grinds
        var arms: [(e: Entity, axis: SIMD3<Float>, grinds: Bool)] = []
        /// Typon's crew bending at their work, and the tacks they work at; nil with a models.json from before (then the parts above)
        var figures: CrewEntity?
        var crossings: [Crossing] = []
        /// the kite's sheet, and the mainsheet's three parts from the traveller car to the boom
        var spinSheet: Entity?
        /// with the kite's two aboard: the guy, and the tails of the sheet and the guy to their hands
        var guyLines: [Entity] = []
        var mainsheet: [Entity] = []
        /// the traveller's car, its two blocks and the block under the boom (the page's, left out of the export)
        var mainBlocks: [Entity] = []
    }

    private init(race: RaceFile, playback: Playback?) {
        self.race = race
        if let playback {
            self.playback = playback
        } else {
            var clock = ReplayClock(start: race.replay.t0, end: race.replay.t1, speed: 30)
            if let first = race.replay.firstFix { clock.seek(to: first) }   // not on an empty board
            self.playback = Playback(clock)
        }
        let own = race.boats.firstIndex { $0.own }.flatMap { $0 < race.replay.boats.count ? race.replay.boats[$0] : nil }
        meanWind = own?.meanWind
        self.playback.tacks = own?.boomCrossings(t0: race.replay.t0) ?? []
        profile = own.map { tr in
            stride(from: race.replay.t0, through: race.replay.t1, by: 10).compactMap { t in
                tr.knots(at: t, t0: race.replay.t0).map { ProfilePoint(t: t, knots: $0) }
            }
        } ?? []
    }

    /// One view of a race: the diorama (stance nil) or immersed (a stance), on a clock of its own or shared.
    static func load(_ entry: RaceIndex.Entry, store: ReplayStore, playback: Playback? = nil, stance: Stance? = nil) async throws -> RaceScene {
        guard let models = store.models else { throw URLError(.cannotLoadFromNetwork) }
        let race = try await store.race(entry.id)
        let scene = RaceScene(race: race, playback: playback)
        scene.sound = store.sound
        scene.tide = await store.tide(raceId: entry.id)          // for Take Helm; nil: "no tide"
        scene.shore = await store.shore()
        let board = try await Entity(contentsOf: store.file(entry.id + ".board.usdz", key: entry.boardKey))
        // a box over the board for the drag that turns it (a volume's gestures need an input target)
        let b = race.board, depth = Float(b.half[1] + b.south)
        let target = Entity()
        target.components.set(CollisionComponent(shapes: [ShapeResource.generateBox(size: [Float(2 * b.half[0]), 0.04, depth])
            .offsetBy(translation: [0, 0.02, Float(b.south - b.half[1]) / 2])]))
        target.components.set(InputTargetComponent())
        scene.root.addChild(board)
        scene.boardEntity = board
        scene.root.addChild(target)
        let extras = try await Entity(contentsOf: store.file(entry.id + ".extras.usdz", key: entry.extrasKey))
        var protos: [String: Entity] = [:]
        for (i, look) in race.boats.enumerated() {
            guard i < race.replay.boats.count, let model = models.models[look.model] else { continue }
            if protos[look.model] == nil {
                protos[look.model] = try await Entity(contentsOf: store.file("models/\(look.model).usdz", key: models.key))
            }
            let boat = protos[look.model]!.clone(recursive: true)
            boat.name = look.name
            paint(boat, look)
            if look.own {                                                // Take Helm's ghost: her, see-through, no crew
                let g = protos[look.model]!.clone(recursive: true)
                g.name = "ghost"
                paint(g, look)
                g.components.set(OpacityComponent(opacity: 0.35))
                for n in ["crew", "helm", "trimFwd", "trimAft"] { g.findEntity(named: n)?.isEnabled = false }
                g.isEnabled = false
                scene.root.addChild(g)
                scene.ghostRig = Rig(boat: g, model: model, track: race.replay.boats[i], boom: g.findEntity(named: "boom"), jib: g.findEntity(named: "jib"),
                                     spin: g.findEntity(named: "spin"), crew: nil, names: [], own: false, wake: nil, ghost: true)
            }
            let boom = boat.findEntity(named: "boom")
            if let extra = extras.findEntity(named: "R\(i)") {         // a rival's crew, and its name on the main
                if let crew = extra.findEntity(named: "crew") { boat.addChild(crew) }
                for j in 0..<2 { if let n = extra.findEntity(named: "name\(j)") { boom?.addChild(n) } }
            }
            let names = (0..<2).compactMap { boom?.findEntity(named: "name\($0)") }
            shadows(boat)
            let wake = Entity()                                          // foam from her stern, immersed only
            wake.position = [0, 0.05, Float(model.loa / 2)]
            wake.components.set(Self.wake())
            wake.isEnabled = false
            boat.addChild(wake)
            scene.root.addChild(boat)
            let jib = boat.findEntity(named: "jib")
            var rig = Rig(boat: boat, model: model, track: race.replay.boats[i], boom: boom, jib: jib,
                          spin: boat.findEntity(named: "spin"), crew: boat.findEntity(named: "crew"), names: names, own: look.own, wake: wake)
            rig.index = i
            // a rival's crew one person at a time (p0 the helm, then the seated crew): each goes across in a tack,
            // the crew a little apart and the helm with the boom, as Typon's
            if !look.own, let crew = rig.crew {
                for k in 0..<6 {
                    guard let e = crew.findEntity(named: "p\(k)") else { break }
                    rig.people.append((e, e.position, k == 0 ? 0 : -0.9 + 0.6 * Double(k - 1)))
                }
            }
            if look.own {                                                // her bow spray (stepSpray)
                let sp = Self.makeSpray(count: 200)
                scene.root.addChild(sp.root)
                scene.spray = sp
                scene.wetShell = Self.wetShell(boat, model)
            }
            if look.own, let spec = model.display, let part = boat.findEntity(named: "display"),
               let img = Self.displayImage(spec, [:]), let tex = try? TextureResource.generate(from: img, options: .init(semantic: .color)) {
                var m = UnlitMaterial(); m.color = .init(tint: .white, texture: .init(tex))
                let screen = ModelEntity(mesh: .generatePlane(width: Float(spec.sw), height: Float(spec.sh)), materials: [m])
                screen.position = [0, 0, Float(spec.d / 2 + 0.0015)]
                part.addChild(screen)
                scene.display = (screen, spec, tex, "")
            }
            if look.own, let w = boat.findEntity(named: "wheel") {        // pinch it to steer (ImmersiveView)
                w.components.set(CollisionComponent(shapes: [.generateSphere(radius: 0.65)]))
                w.components.set(InputTargetComponent())
                rig.wheel = w; scene.wheelEntity = w
            }
            // the trimmer tailing the new sheet goes across first, then the other; the helm with the boom
            for (name, delay) in [("trimFwd", -0.8), ("trimAft", 0.5), ("helm", 0.0)] {
                if let e = boat.findEntity(named: name), let p = model.pivots[name] { rig.people.append((e, SIMD3(Float(p[0]), Float(p[1]), Float(p[2])), delay)) }
            }
            for (name, person, grinds) in [("trimFwdArms", "trimFwd", true), ("trimAftArms", "trimAft", false)] {
                guard let e = boat.findEntity(named: name), let p = boat.findEntity(named: person),
                      let a = model.pivots[name], let b = model.pivots[person], let ax = model.axes?[name], ax.count == 3 else { continue }
                p.addChild(e)                                            // mirrored with the person, swung at the shoulder
                e.position = [Float(a[0] - b[0]), Float(a[1] - b[1]), Float(a[2] - b[2])]
                rig.arms.append((e, normalize(SIMD3(Float(ax[0]), Float(ax[1]), Float(ax[2]))), grinds))
            }
            if look.own, let spec = model.crewRig, let frame = jib?.parent,
               let c = CrewEntity(spec, material: { material($0.color, $0.finish == "gloss" ? .gloss : .cloth) }) {
                for p in rig.people { p.e.isEnabled = false }            // the resting figures give way to the working ones
                rig.people = []; rig.arms = []
                frame.addChild(c.root); rig.figures = c; rig.crossings = rig.track.crossings(t0: race.replay.t0)
            }
            if model.sheet != nil, let frame = jib?.parent {
                rig.sheets = (0..<2).map { _ in Self.line(segments: 6, rope: model.rope) }
                rig.handles = (0..<2).map { _ in Self.winchHandle() }
                for e in rig.sheets + rig.handles { frame.addChild(e) }
            }
            if model.spinSheet != nil, let frame = jib?.parent {
                let e = Self.line(segments: 4, rope: model.rope); frame.addChild(e); rig.spinSheet = e
                if rig.figures != nil, model.spinSheet?.tack != nil {
                    rig.guyLines = [Self.line(segments: 2, rope: model.rope), Self.line(segments: 2, rope: model.rope), Self.line(segments: 2, rope: model.rope)]
                    for e in rig.guyLines { frame.addChild(e) }
                }
            }
            if model.mainsheet != nil, let frame = jib?.parent {
                rig.mainsheet = (0..<3).map { _ in Self.line(segments: 1, material: Self.mainRope, rope: model.rope) }
                for e in rig.mainsheet { frame.addChild(e) }
                let dark = SimpleMaterial(color: UIColor(red: 0.09, green: 0.1, blue: 0.11, alpha: 1), roughness: 0.4, isMetallic: false)
                rig.mainBlocks = [ModelEntity(mesh: .generateBox(size: [0.16, 0.05, 0.1], cornerRadius: 0.01), materials: [dark])]
                    + (0..<3).map { _ in ModelEntity(mesh: .generateSphere(radius: 0.055), materials: [dark]) }
                for e in rig.mainBlocks { frame.addChild(e) }
            }
            scene.rigs.append(rig)
        }
        if let g = scene.ghostRig { scene.rigs.append(g); scene.ghostRig = nil }
        scene.addSun()
        await scene.addSea()
        scene.root.addChild(scene.tracks)
        scene.tracks.addChild(scene.laylineEntity)
        scene.addArrows()
        scene.addBuoys()
        if let stance { scene.setStance(stance) }
        scene.apply()
        scene.placeBoard(seconds: nil)
        return scene
    }

    // ---- the clock ----
    func tick(_ seconds: Double) {
        playback.tick()
        if let c = helm?.call { helm?.call = nil; sound?.say(c) }          // what the voice calls out at the helm
        seaTime += seconds
        lastTick = seconds
        // The water moves past Typon at the replay's rate, at most seaPace times her real speed (as the 3D
        // page): at her real speed she looks parked, pinned to the board at 30x she would bob ten times a second
        let c = playback.clock
        seaPaceNow = SeaDrift.pace(rate: c.playing ? (playback.slowed ? 3 : c.speed) : 0)
        drift.advance(velocity: ownVel, seconds: seconds, pace: seaPaceNow)
        apply(seconds: seconds)                                // the boats ride the waves even when paused
        placeBoard(seconds: seconds)
        moveSea()
        steerByHand()
        playSound()
    }

    /// The sound of this moment (ReplayCore SoundMix): the immersive view's when it is open, else the
    /// diorama's, quieter. Paused, only the wind.
    private func playSound() {
        guard let sound, stance != nil || !sound.immersed else { return }
        let c = playback.clock
        guard let i = instruments(at: c.t) else { sound.set(SoundMoment(aws: 0, stw: 0)); return }
        var stw = i.knots ?? 0, twa = i.twa ?? 0, tws = i.tws ?? 0
        if let h = helm, let w = h.sailing.wind { stw = h.sailing.s.stw; twa = h.sailing.twa; tws = w.tws }
        let on = c.playing
        sound.set(SoundMoment(aws: SoundMoment.apparent(tws: tws, twa: twa, stw: stw), stw: on ? stw : 0, slam: on ? ownSlam : 0,
                              grinding: on && ownGrinding, flog: on ? ownFlog : 0, near: stance != nil ? 1 : 0.3))
    }

    /// Take Helm, Onboard, on the headset: a fist on the wheel's rim holds it, and the wheel follows your hands
    /// round the hub (ReplayCore RimGrip), one hand or both. The pinch still works (ImmersiveView).
    private func steerByHand() {
        var held = false
        defer { if hands != nil { helm?.rimHeld = held } }               // let go, and the helmsman takes her
        guard let hands, let helm, stance == .onboard, let w = wheelEntity, let parent = w.parent else { rimGrip = RimGrip(); return }
        if rimRadius == nil {                                          // the rim: half the wheel's width in its own plane
            let e = w.visualBounds(relativeTo: w).extents
            rimRadius = Double(max(e.x, e.y)) / 2
        }
        var on: [Int: Double] = [:]
        for (id, p) in hands.fists() {
            let q = parent.convert(position: p, from: nil) - w.position     // the boat's frame, less the hub
            if let a = RimGrab.onRim(SIMD3(Double(q.x), Double(q.y), Double(q.z)), radius: rimRadius ?? 0.45) { on[id] = a }
        }
        if let set = rimGrip.update(hands: on, wheel: helm.wheel) { held = true; helm.grip(set) }
    }
    func play() { playback.clock.play() }
    func pause() { playback.clock.pause() }
    func seek(fraction: Double) { seek(to: clock.start + fraction * (clock.end - clock.start)) }
    func seek(to t: Double) { playback.clock.seek(to: t); apply(); placeBoard(seconds: nil); moveSea() }
    func setSpeed(_ s: Double) { playback.clock.speed = s }

    /// North up, Wind up, or Chase (which follows Typon, so it zooms in if the whole board was showing).
    func setHeading(_ h: Heading) {
        heading = h
        if h == .chase && zoom == 1 { setZoom(16) } else { placeBoard(seconds: nil) }
    }

    /// Immersed at true size, at her helm or behind her; nil back to the diorama's own zoom.
    func setStance(_ s: Stance?) {
        stance = s
        if s != nil { setZoom(1 / race.board.metres) }
        // the diorama draws the hills and the bridge bridgeVex times taller, to read on a small board; at true
        // size round you they stand at their real height
        boardEntity?.scale = [1, s != nil ? Float(1 / max(race.board.bridgeVex, 1)) : 1, 1]
        // metres from you that shadows are drawn (visionOS: shadowProjection, not maximumDistance)
        sunLight?.components.set(DirectionalLightComponent.Shadow(shadowProjection: .automatic(maximumDistance: s != nil ? 80 : 2), depthBias: 1))
        placeBuoys()
        apply(); placeBoard(seconds: nil)
    }

    func setZoom(_ z: Double) {
        zoom = z
        sea?.isEnabled = z > 1
        sea?.position = [0, Float(seaLevel), 0]
        // the waves drawn only where they read as waves: the dominant one at least a few centimetres in the view
        waveAmp = z > 1 ? seaViewAmp(waveInView: seaState(seaWx?.tws).L * z * race.board.metres) : 0
        buildTracks()
        placeBuoys()
        apply(); placeBoard(seconds: nil); moveSea()
    }

    /// The sea surface's height on the board: a metre and a half over the chart's water (under the land, which
    /// rises through it), or enough that the two never flicker through each other in the volume.
    private var seaLevel: Double { max(1.5 * race.board.metres, 0.0006 / zoom) }

    /// Typon's numbers at t: speed over the ground, heel, the true wind's angle and speed.
    /// Who's ahead of Typon at t, as the 3D page lists it (static/js/ahead.js, written by export_ar.mjs):
    /// leaders first, each with its name.
    func ahead(at t: Double) -> (rows: [(name: String, ahead: Ahead)], count: String?) {
        guard let i = race.boats.firstIndex(where: { $0.own }), i < race.replay.boats.count else { return ([], nil) }
        let tr = race.replay.boats[i], all = tr.aheadAll(t0: race.replay.t0, at: t)
        let rows = tr.ahead(t0: race.replay.t0, at: t).compactMap { a in
            a.boat < race.boats.count ? (race.boats[a.boat].name, a) : nil
        }
        let up = all.filter { $0.metres > 0 }.count          // more than it lists: how many each way, as the page says
        return (rows, all.count > rows.count ? "\(up) ahead, \(all.count - up) behind" : nil)
    }

    func instruments(at t: Double) -> Instruments? {
        guard let i = race.boats.firstIndex(where: { $0.own }), i < race.replay.boats.count else { return nil }
        let tr = race.replay.boats[i], t0 = race.replay.t0
        guard let f = tr.state(at: t, t0: t0) else { return nil }
        let w = tr.wind(at: t, t0: t0)
        return Instruments(knots: tr.knots(at: t, t0: t0), heel: f.heel, twa: w.map { wrap180($0.twd - f.hdg) }, tws: w?.tws)
    }

    /// Every boat and its parts at the clock's time. seconds: real time since the last frame, for easing the
    /// boats' heave; 0 (a seek, a new zoom) snaps it.
    func apply(seconds: Double = 0) {
        let t = clock.t
        let raceStep = lastRaceT.map { t - $0 } ?? -1           // race seconds since the last frame; a seek snaps the booms
        lastRaceT = t
        if booms.count != rigs.count { booms = Array(repeating: BoomSpring(), count: rigs.count) }
        let own = rigs.first { $0.own }, t0 = race.replay.t0, helm = self.helm
        seaWx = own?.track.seaWind(at: min(t, race.replay.t1), t0: t0)            // you may still be sailing after she finished
        // at the helm, Typon is where the model has her (her log is the ghost)
        let ownFrame = { (o: Rig) in helm.map { $0.frame() } ?? o.track.smoothState(at: t, t0: t0) }
        if let h = helm {
            let v = h.sailing.s.stw * 0.514444, a = h.sailing.s.hdg * .pi / 180
            ownVel = (v * sin(a), -v * cos(a))
        } else { ownVel = own?.track.velocity(at: t, t0: t0) }
        // Typon's place on the board, first: each boat rides the wave under it, measured from her
        let ownP = own.flatMap { o in ownFrame(o).map { BoatPose(frame: $0, model: o.model, board: race.board, zoom: zoom) } }
        for (k, r) in rigs.enumerated() {
            if r.ghost && helm == nil { r.boat.isEnabled = false; continue }
            guard let f = r.own ? ownFrame(r) : r.track.smoothState(at: t, t0: race.replay.t0) else { r.boat.isEnabled = false; continue }
            r.boat.isEnabled = true
            // the boom on a spring: it swings across in a tack or gybe and overshoots a little
            let swung = Frame(lat: f.lat, lon: f.lon, hdg: f.hdg, heel: f.heel, boom: booms[k].follow(f.boom, raceSeconds: raceStep), jib: f.jib, spin: f.spin)
            let p = BoatPose(frame: swung, model: r.model, board: race.board, zoom: zoom)
            if r.own { ownAt = (p.x, p.z); ownHdg = f.hdg }
            if r.ghost, let o = ownP, hypot(p.x - o.x, p.z - o.z) < 12 * race.board.metres { r.boat.isEnabled = false; continue }   // not inside you at the start
            // riding the waves: each boat rises and falls on the sea's height where it is (the 3D page's
            // seaHeight), eased; the sea is flat here, so its mean height (seaLift) is taken off. Typon pitches
            // as she logged it, the rivals on the same sea out of step; with no log (a tracker race), a swell
            // sized by the wind. Heel is each boat's own, from the frames.
            let sec = seaTime + (r.own ? 0 : Double(k) * 1.7)
            let swell = min(max((seaWx?.tws ?? 10) / 20, 0.2), 1.2)
            let pitch = ReplayCore.pitch(at: t, sec: sec, rows: race.pitch) ?? 2.0 * swell * sin(sec * 2.1) * .pi / 180
            let m = race.board.metres
            let dx = ownP.map { (p.x - $0.x) / m } ?? 0, dz = ownP.map { (p.z - $0.z) / m } ?? 0   // metres from Typon
            let h = seaHeight(x: drift.at.x + dx, z: drift.at.z + dz, t: seaTime, twd: seaWx?.twd, tws: seaWx?.tws) - seaLift(seaWx?.tws)
            // metres, in board units: on the moving surface at its true height; with the sea flat (the whole
            // board, or too far out to see the waves), at the boats' drawn scale, so they still visibly ride
            let hv = drift.heave(k, toward: h, seconds: seconds, pace: seaPaceNow)
            let heave = hv * (waveAmp * m + (1 - waveAmp) * p.scale)
            r.boat.transform = Transform(scale: SIMD3(repeating: Float(p.scale)),
                                         rotation: simd_quatf(angle: Float(p.yaw), axis: [0, 1, 0]) * simd_quatf(angle: Float(p.roll), axis: [0, 0, 1])
                                            * simd_quatf(angle: Float(pitch), axis: [1, 0, 0]),
                                         translation: [Float(p.x), Float((zoom > 1 ? seaLevel : 0) + heave), Float(p.z)])
            if r.own {
                ownMotion = (Double(p.roll), pitch, heave)
                updateDisplay(hdg: f.hdg, t: t, t0: t0)
                // the water at her bow against the hull, rising fast: she slams and throws spray (as the page)
                let a = f.hdg * .pi / 180
                let hb = seaHeight(x: drift.at.x + Spray.ahead * sin(a), z: drift.at.z - Spray.ahead * cos(a), t: seaTime, twd: seaWx?.twd, tws: seaWx?.tws) - seaLift(seaWx?.tws) - hv
                stepSpray(seconds: seconds, hb: hb, hdg: f.hdg, pose: p, y: Float((zoom > 1 ? seaLevel : 0) + heave))
            }
            r.wake?.isEnabled = stance != nil
            // at the helm, an eased sail luffs: the genoa shakes harder, the main a little
            let shake = (sin(seaTime * 23 + Double(k)) + 0.5 * sin(seaTime * 37))
            let luffJib = r.own && helm != nil ? helm!.sailing.luff.jib : 0, luffMain = r.own && helm != nil ? helm!.sailing.luff.main : 0
            place(r.boom, at: r.model.pivots["boom"], turn: simd_quatf(angle: Float(p.boom + luffMain * 0.03 * shake), axis: [0, 1, 0]), mirror: p.boomMirror)
            let axis = r.model.jibAxis.count == 3 ? normalize(SIMD3<Float>(Float(r.model.jibAxis[0]), Float(r.model.jibAxis[1]), Float(r.model.jibAxis[2]))) : SIMD3<Float>(0, 1, 0)
            // the genoa luffs as it crosses the wind: shaking, harder the nearer the centreline (real time, so
            // it shakes in slow motion too)
            // at the helm she can be sheeted in to 8° and must not shake there (the owner, 2026-12-21; P51): under it
            // she is only ever on her way across
            let crossing = max(0, 1 - abs(f.jib) / (r.own && helm != nil ? 8 : 10))
            let luff = max(crossing, luffJib) * 0.07 * shake
            if r.own { ownFlog = p.jibVisible ? max(crossing, luffJib) : 0 }
            place(r.jib, at: r.model.pivots["jib"], turn: simd_quatf(angle: Float(p.jib + luff), axis: axis), mirror: p.jibMirror)
            r.jib?.isEnabled = p.jibVisible
            place(r.spin, at: r.model.pivots["spin"], turn: simd_quatf(angle: Float(p.spin), axis: [0, 1, 0]), mirror: p.spinSide < 0)
            r.spin?.isEnabled = p.spinVisible
            if r.own || r.people.isEmpty { r.crew?.scale = [p.crewMirror ? -1 : 1, 1, 1] }   // a rival's people cross one by one (crossTack)
            if !r.people.isEmpty { crossTack(r, f, t: t) }
            if let c = r.figures { crewWork(r, c, f, t: t) }
            if let w = r.wheel {                                       // the wheel: as you set it at the helm; in the replay with her turns
                w.orientation = simd_quatf(angle: Float(helm == nil && r.figures != nil ? replayWheel(r, t: t) : wheelAngle(r.own ? helm?.wheel ?? 0 : 0)), axis: [0, 0, 1])
            }
            if !r.sheets.isEmpty { trimSheets(r, f, t: t, visible: p.jibVisible) }
            if let e = r.spinSheet { kiteSheet(r, e, visible: p.spinVisible) }
            if !r.mainsheet.isEmpty { mainsheet(r) }
            if r.names.count == 2 { r.names[0].isEnabled = p.name0Visible; r.names[1].isEnabled = !p.name0Visible }
        }
        placeArrows(t: t)
        placeTags(t: t)
    }

    // ---- the course and the tags, as the 3D page draws them ----

    /// A buoy 1.8 m tall, banded if two colours (the page's makeMark), with its name over it.
    private func addBuoys() {
        for m in race.course?.buoys ?? [] {
            guard m.at.count == 2 else { continue }
            let c = m.rgb.map { UIColor(red: CGFloat($0[0]), green: CGFloat($0[1]), blue: CGFloat($0[2]), alpha: 1) }
            let top = SimpleMaterial(color: c[0], roughness: 0.3, isMetallic: false)
            let b = Entity()
            let body = ModelEntity(mesh: .generateCylinder(height: 1.8, radius: 0.72), materials: [top]); body.position.y = 0.75
            let cap = ModelEntity(mesh: .generateSphere(radius: 0.6), materials: [top]); cap.position.y = 1.65
            b.addChild(body); b.addChild(cap)
            if c.count > 1 {
                let band = ModelEntity(mesh: .generateCylinder(height: 0.5, radius: 0.8), materials: [SimpleMaterial(color: c[1], roughness: 0.3, isMetallic: false)])
                band.position.y = 0.55; b.addChild(band)
            }
            let p = race.board.point(lat: m.at[1], lon: m.at[0])
            let holder = Entity(); holder.position = [Float(p.x), 0, Float(p.z)]
            holder.addChild(b)
            if let l = Self.text(m.label, colour: .white) { l.name = "label"; holder.addChild(l) }
            buoys.addChild(holder)
        }
        root.addChild(buoys)
        // Take Helm's next mark: a tall see-through beacon, as on the page, with its name and how far
        var m = UnlitMaterial(color: UIColor(red: 1, green: 0.69, blue: 0.13, alpha: 1)); m.blending = .transparent(opacity: 0.45)
        let pole = ModelEntity(mesh: .generateCylinder(height: 70, radius: 1.6), materials: [m]); pole.position.y = 36
        beacon.addChild(pole); beacon.isEnabled = false; root.addChild(beacon)
        placeBuoys()
    }

    /// The buoys at the boats' drawn scale (bigger than life on the whole board, as the page's grow), on the sea,
    /// their names a constant size in the view.
    private func placeBuoys() {
        let s = Float(BoatPose.boatScale(race.board, zoom: zoom))      // model metres -> board units, as the boats
        for h in buoys.children {
            h.position.y = Float(zoom > 1 ? seaLevel : 0)
            h.children.first?.scale = SIMD3(repeating: s)
            if let l = h.findEntity(named: "label") {
                l.scale = SIMD3(repeating: Float(labelSize / zoom))
                l.position.y = s * 2.4
            }
        }
    }

    /// a label's letters in the view: 1.2 cm in the diorama, 40 cm round you immersed
    private var labelSize: Double { stance != nil ? 0.4 : 0.012 }

    /// Over each rival: who's ahead (the page's tag: red ahead, green behind) when the page shows one, otherwise
    /// its name. Rebuilt only when its words change.
    private func placeTags(t: Double) {
        guard helm == nil else { tagsAtHelm(); return }
        beacon.isEnabled = false
        for k in [Self.ghostTag, Self.markTag] { tags[k]?.e.isEnabled = false }
        let ahead = Dictionary(ahead(at: t).rows.map { ($0.ahead.boat, $0) }, uniquingKeysWith: { a, _ in a })
        for r in rigs where !r.own && !r.ghost {
            let a = ahead[r.index]
            let words = a.map { $0.ahead.line(name: $0.name) } ?? race.boats[r.index].name
            guard r.boat.isEnabled else { tags[r.index]?.e.isEnabled = false; continue }
            if tags[r.index]?.text != words {
                tags[r.index]?.e.removeFromParent()
                let colour: UIColor = a.map { $0.ahead.metres > 0 ? UIColor(red: 1, green: 0.54, blue: 0.5, alpha: 1) : UIColor(red: 0.56, green: 0.9, blue: 0.66, alpha: 1) } ?? .white
                guard let e = Self.text(words, colour: colour) else { continue }
                root.addChild(e); tags[r.index] = (e, words)
            }
            guard let e = tags[r.index]?.e else { continue }
            e.isEnabled = true
            e.scale = SIMD3(repeating: Float(labelSize / zoom))
            e.position = r.boat.position + [0, Float(BoatPose.boatScale(race.board, zoom: zoom) * 22), 0]   // over the masthead
        }
    }

    /// At the helm, as on the page: a name and how far on the nearest six within 4 km and on the real Typon, and the
    /// beacon over the next mark. Letters grow with the distance, so a mark a mile off can be read. (Who's ahead is worked
    /// out from the real Typon's track, so it is not shown here.)
    private func tagsAtHelm() {
        guard let h = helm, let o = ownAt else { return }
        let m = race.board.metres, now = seaTime
        func metres(_ p: SIMD3<Float>) -> Double { hypot(Double(p.x) - o.x, Double(p.z) - o.z) / m }
        func tag(_ key: Int, _ words: () -> String, _ colour: UIColor, at p: SIMD3<Float>, far: Double) {
            if tags[key] == nil || now - (taggedAt[key] ?? -9) > 2 {                  // new letters at most every 2 s
                let w = words()
                taggedAt[key] = now
                if tags[key]?.text != w, let e = Self.text(w, colour: colour) { tags[key]?.e.removeFromParent(); root.addChild(e); tags[key] = (e, w) }
            }
            guard let e = tags[key]?.e else { return }
            e.isEnabled = true; e.position = p
            e.scale = SIMD3(repeating: Float((stance != nil ? max(0.4, far * 0.012) : labelSize) / zoom))
        }
        let up = SIMD3<Float>(0, Float(BoatPose.boatScale(race.board, zoom: zoom) * 22), 0)
        let others = rigs.filter { !$0.own && $0.boat.isEnabled }.map { ($0, metres($0.boat.position)) }
        let near = Set(others.filter { !$0.0.ghost && $0.1 < 4000 }.sorted { $0.1 < $1.1 }.prefix(6).map { $0.0.index })
        for r in rigs where !r.own {
            let key = r.ghost ? Self.ghostTag : r.index, far = metres(r.boat.position)
            guard r.boat.isEnabled, r.ghost || near.contains(r.index), far > 25 else { tags[key]?.e.isEnabled = false; continue }
            tag(key, { (r.ghost ? "Real Typon" : race.boats[r.index].name) + " " + fmtDistLL(far) }, r.ghost ? .orange : .white, at: r.boat.position + up, far: far)
        }
        let n = h.target, p = race.board.point(lat: n.at[1], lon: n.at[0]), at = SIMD3<Float>(Float(p.x), Float(zoom > 1 ? seaLevel : 0), Float(p.z))
        beacon.isEnabled = true; beacon.position = at
        beacon.scale = SIMD3(repeating: Float(BoatPose.boatScale(race.board, zoom: zoom)))
        tag(Self.markTag, { n.label + " " + fmtDistLL(metres(at)) }, UIColor(red: 1, green: 0.8, blue: 0.35, alpha: 1), at: at + up * 3.4, far: metres(at))
    }
    private static let ghostTag = -1, markTag = -2
    private var taggedAt: [Int: Double] = [:]
    private let beacon = Entity()

    /// Words a unit tall, centred, always facing you.
    private static func text(_ s: String, colour: UIColor) -> Entity? {
        let mesh = MeshResource.generateText(s, extrusionDepth: 0.02, font: .systemFont(ofSize: 1, weight: .semibold),
                                             containerFrame: .zero, alignment: .center, lineBreakMode: .byClipping)
        let m = ModelEntity(mesh: mesh, materials: [UnlitMaterial(color: colour)])
        let w = mesh.bounds.extents.x
        m.position = [-w / 2, 0, 0]
        let e = Entity(); e.addChild(m)
        e.components.set(BillboardComponent())
        return e
    }

    /// The wheel in the replay, from her turn rate (the page's).
    private func replayWheel(_ r: Rig, t: Double) -> Double {
        let t0 = race.replay.t0, a = r.track.smoothState(at: t - 1.5, t0: t0)?.hdg, b = r.track.smoothState(at: t + 1.5, t0: t0)?.hdg
        return CrewWork.wheel(rate: a.flatMap { a in b.map { remainder($0 - a, 360) / 3 } } ?? 0, clock: seaTime)
    }

    /// Typon's crew at work (CrewWork), as on the page: in the replay by her logged tacks; at the helm by yours, which
    /// they can only start on once the boom crosses.
    private func crewWork(_ r: Rig, _ c: CrewEntity, _ f: Frame, t: Double) {
        let clock = playback.clock
        var x: Double?, side: Double = f.boom < 0 ? -1 : 1, kite = f.spin != nil, up: Double, tackedAt: Double?
        if let h = helm {
            tackedAt = h.sailing.s.tackedAt; side = Double(h.sailing.s.side)
            if let at = tackedAt, t >= at, t - at <= CrewWork.to { x = CrewWork.lateStart(t - at) }
            helmKite.add(t, up: kite); up = helmKite.station(t)
        } else {
            helmKite = KiteLog()
            let k = CrewWork.stretch(clock.playing ? (playback.slowed ? 3 : clock.speed) : 1)
            if let m = CrewWork.moment(t, r.crossings, stretch: k) { x = m.x; side = m.side; kite = m.kite }
            up = r.track.kite(near: t, t0: race.replay.t0, stretch: k).station(t, stretch: k)
        }
        c.update(x: x, side: side, kite: kite, up: up, clock: seaTime, wheel: helm.map { wheelAngle($0.wheel) } ?? replayWheel(r, t: t),
                 heel: f.heel, tackedAt: tackedAt, helmShown: stance != .onboard)
    }

    /// Typon's crew in a tack: each goes across the cockpit when the boom does, up off the seat on the way.
    /// Onboard you are her helm, so the helm is hidden and you see the trimmers work.
    private func crossTack(_ r: Rig, _ f: Frame, t: Double) {
        // at the helm, the crew go across when you tack, not when the real Typon did
        let cross: (t: Double, side: Double)?
        if r.own, let h = helm { cross = h.sailing.s.tackedAt.flatMap { abs(t - $0) < 8 ? ($0, Double(h.sailing.s.side)) : nil } }
        else { cross = r.track.boomCross(near: t, t0: race.replay.t0) }
        for (e, pivot, delay) in r.people {
            let c = crewCrossing(at: t, boom: f.boom, cross: cross, delay: delay)
            e.transform = Transform(scale: [c.side < 0 ? -1 : 1, 1, 1], rotation: simd_quatf(),
                                    translation: [pivot.x * Float(c.side), pivot.y + 0.35 * Float(c.lift), pivot.z])
        }
        if r.own, let helm = r.people.first(where: { $0.e.name == "helm" })?.e { helm.isEnabled = stance != .onboard }
    }

    /// Typon's genoa sheets: the working one from the clew through its car and turning block to the primary
    /// winch, slack as the genoa crosses in a tack; the lazy one sagging to the other side. The winch handle
    /// on the working side turns while the genoa is being sheeted in.
    private func trimSheets(_ r: Rig, _ f: Frame, t: Double, visible: Bool) {
        guard let sh = r.model.sheet, let jib = r.jib, sh.clew.count == 3, sh.lead.count == 3 else { return }
        for e in r.sheets + r.handles { e.isEnabled = visible }
        if r.own { ownGrinding = false }
        guard visible else { return }
        let c4 = jib.transform.matrix * SIMD4<Float>(Float(sh.clew[0]), Float(sh.clew[1]), Float(sh.clew[2]), 1)
        let clew = SIMD3(c4.x, c4.y, c4.z), side: Float = f.jib < 0 ? -1 : 1
        let after = r.track.smoothState(at: t + 0.5, t0: race.replay.t0)?.jib, before = r.track.smoothState(at: t - 0.5, t0: race.replay.t0)?.jib
        let rate = r.own && helm != nil ? 0 : after.flatMap { a in before.map { abs(a) - abs($0) } } ?? 0   // at the helm: her log is not you
        let work = sheeting(jib: f.jib, rate: rate)
        let winding = r.figures?.winding ?? work.grinding   // the bending crew wind when their hands do
        if r.own { ownGrinding = winding }
        func lead(_ s: Float) -> [SIMD3<Float>] { sh.lead(jib: f.jib).map { SIMD3(s * Float($0[0]), Float($0[1]), Float($0[2])) } }
        func sagging(_ to: [SIMD3<Float>], _ sag: Float, sway: Float = 0) -> [SIMD3<Float>] {
            (0..<4).map { k in let u = Float(k) / 4, b = 4 * u * (1 - u); return clew + (to[0] - clew) * u - SIMD3(-sway * b, sag * b, 0) } + to
        }
        Self.draw(r.sheets[0], through: sagging(lead(side), Float(work.sag)))
        Self.draw(r.sheets[1], through: sagging(lead(-side), 0.7, sway: Float(0.12 * sin(seaTime * 1.3) + 0.05 * sin(seaTime * 3.1))))   // the lazy sheet stirs in the wind
        if r.figures == nil, winding { winchTurn += Float(lastTick) * 7 }
        // the forward trimmer grinds (arms going round with the handle), the other tails, pulling hand over hand
        for (e, axis, grinds) in r.arms {
            let swing: Float = work.grinding ? (grinds ? 0.55 * sin(winchTurn) : 0.35 * sin(Float(seaTime) * 9)) : 0
            e.orientation = simd_quatf(angle: swing, axis: axis)
        }
        for (k, h) in r.handles.enumerated() {
            let s: Float = k == 0 ? 1 : -1, w = lead(s)[2]
            let held = r.figures?.handle                            // where the crew have it (crew.js handleAt)
            h.isEnabled = r.figures == nil ? s == side : held.map { ($0.side > 0) == (k == 1) } ?? false
            let turn = held.map { -Float($0.angle) } ?? winchTurn * s
            h.transform = Transform(rotation: simd_quatf(angle: turn, axis: [0, 1, 0]), translation: w + SIMD3(0, 0.1, 0))
        }
    }

    /// The kite's sheet: from its clew through the turning block on the clew's side, forward to the winch.
    private func kiteSheet(_ r: Rig, _ e: Entity, visible: Bool) {
        e.isEnabled = visible
        if !visible { for g in r.guyLines { g.isEnabled = false } }
        guard visible, let sh = r.model.spinSheet, let spin = r.spin, sh.clew.count == 3, sh.lead.count == 2 else { return }
        let c4 = spin.transform.matrix * SIMD4<Float>(Float(sh.clew[0]), Float(sh.clew[1]), Float(sh.clew[2]), 1)
        let clew = SIMD3(c4.x, c4.y, c4.z), sx: Float = clew.x < 0 ? -1 : 1
        let lead = sh.lead.map { SIMD3(sx * Float($0[0]), Float($0[1]), Float($0[2])) }
        let mid = (clew + lead[0]) / 2 - SIMD3(0, 0.25, 0)                 // a little belly in the long run aft
        Self.draw(e, through: [clew, (clew + mid) / 2 - SIMD3(0, 0.06, 0), mid, lead[0], lead[1]])
        // the guy: from the pole's end by the windward quarter's block to the winch there; the tails to the crew's hands
        guard r.guyLines.count == 3, let tack = sh.tack, tack.count == 3, let c = r.figures, c.shown.count == 5 else { for g in r.guyLines { g.isEnabled = false }; return }
        let t4 = spin.transform.matrix * SIMD4<Float>(Float(tack[0]), Float(tack[1]), Float(tack[2]), 1)
        let wind = sh.lead.map { SIMD3(-sx * Float($0[0]), Float($0[1]), Float($0[2])) }
        r.guyLines[0].isEnabled = true
        Self.draw(r.guyLines[0], through: [SIMD3(t4.x, t4.y, t4.z), wind[0], wind[1]])
        for (k, winch) in [lead[1], wind[1]].enumerated() {
            let tail = CrewWork.tail(winch: V3(winch), c.shown[3 + k], guy: k == 1)
            r.guyLines[1 + k].isEnabled = tail != nil
            if let tail { Self.draw(r.guyLines[1 + k], through: tail.map { SIMD3<Float>($0) }) }
        }
    }

    /// The mainsheet: three parts from the block on the traveller car (under the boom, within the track) up to
    /// the block under the boom, as the page's setMainsheet.
    private func mainsheet(_ r: Rig) {
        guard let m = r.model.mainsheet, let boom = r.boom, m.high.count == 3, m.low.count == 2 else { return }
        let h4 = boom.transform.matrix * SIMD4<Float>(Float(m.high[0]), Float(m.high[1]), Float(m.high[2]), 1)
        let high = SIMD3(h4.x, h4.y, h4.z), trx = Float(m.trx)
        let low = SIMD3(min(max(high.x, -trx), trx), Float(m.low[0]), Float(m.low[1]))
        for (i, e) in r.mainsheet.enumerated() {
            let dx = SIMD3<Float>([-0.05, 0, 0.05][i], 0, 0)
            Self.draw(e, through: [low + dx, high + dx * 0.5])
        }
        // the car on the track under the blocks, two round black blocks side by side on it, one under the boom
        if r.mainBlocks.count == 4 {
            r.mainBlocks[0].position = low - SIMD3(0, 0.08, 0)
            r.mainBlocks[1].position = low - SIMD3(0.05, 0, 0)
            r.mainBlocks[2].position = low + SIMD3(0.05, 0, 0)
            r.mainBlocks[3].position = high
        }
    }

    private static let mainRope = SimpleMaterial(color: UIColor(red: 0.85, green: 0.83, blue: 0.78, alpha: 1), roughness: 0.8, isMetallic: false)
    private static let rope = SimpleMaterial(color: UIColor(red: 0.15, green: 0.19, blue: 0.24, alpha: 1), roughness: 0.8, isMetallic: false)
    /// A line of n segments: Typon's in her rope (the page's ROPE, model.rope: white-grey, its own thickness;
    /// the braid itself only on her winch wraps, in the model), a rival's dark
    private static func line(segments n: Int, material: SimpleMaterial? = nil, rope look: BoatModel.Rope? = nil) -> Entity {
        let e = Entity()
        var mesh = MeshResource.generateBox(size: [0.014, 1, 0.014]), mat = material ?? rope
        if let look, let c = look.rgb {
            mesh = .generateCylinder(height: 1, radius: Float(look.r))
            mat = SimpleMaterial(color: UIColor(red: c[0], green: c[1], blue: c[2], alpha: 1), roughness: 0.85, isMetallic: false)
        }
        for _ in 0..<n { e.addChild(ModelEntity(mesh: mesh, materials: [mat])) }
        return e
    }
    /// A line through the points, one stretched box a segment.
    private static func draw(_ e: Entity, through pts: [SIMD3<Float>]) {
        for (i, seg) in e.children.enumerated() {
            guard i + 1 < pts.count, length(pts[i + 1] - pts[i]) > 1e-4 else { seg.isEnabled = false; continue }
            let a = pts[i], b = pts[i + 1], len = length(b - a)
            seg.isEnabled = true
            seg.transform = Transform(scale: [1, len, 1], rotation: simd_quatf(from: [0, 1, 0], to: (b - a) / len), translation: (a + b) / 2)
        }
    }
    private static func winchHandle() -> Entity {
        let m = SimpleMaterial(color: .lightGray, roughness: 0.3, isMetallic: true), e = Entity()
        let arm = ModelEntity(mesh: .generateBox(size: [0.24, 0.02, 0.03], cornerRadius: 0.008), materials: [m]); arm.position = [0.105, 0, 0]
        let grip = ModelEntity(mesh: .generateBox(size: [0.036, 0.13, 0.036], cornerRadius: 0.018), materials: [SimpleMaterial(color: .darkGray, roughness: 0.8, isMetallic: false)]); grip.position = [Float(CrewWork.handleArm), 0.065, 0]
        e.addChild(arm); e.addChild(grip)
        return e
    }

    /// Where the board goes. In the diorama: the whole board at the volume's centre, or zoomed in with Typon
    /// there (eased after her; the volume crops the rest), turned North up, Wind up or after her heading.
    /// Immersed: at true size, turned after her heading, with you at her helm or 30 m behind her and 8 m up.
    /// A seek or a change of view (seconds nil) goes straight there.
    func placeBoard(seconds: Double?) {
        if let o = ownAt {
            if stance != nil || seconds == nil { follow = Follow(); follow.move(toward: o.x, o.z, seconds: 0, snapBeyond: 0) }
            else if let seconds { follow.move(toward: o.x, o.z, seconds: seconds, snapBeyond: 0.05) }
        }
        let h: Heading = stance != nil ? .chase : heading
        let target: Double
        switch h {
        case .north: target = 0
        case .windUp: target = meanWind ?? 0
        case .chase: target = ownHdg ?? meanWind ?? 0
        }
        if let seconds, h == .chase { turn.move(toward: target, by: seconds) } else { turn.snap(to: target) }
        let a = turn.value ?? 0
        let focus: (x: Double, z: Double) = zoom > 1 ? (follow.x, follow.z) : (0, 0)
        let sea = seaLevel * zoom                                     // the sea's height in the view, metres
        let anchor: (x: Double, y: Double, z: Double)
        switch stance {
        case .onboard: anchor = (0, -(sea + 0.9), -5.9)              // her helm (5.9 m aft of the mast, on deck) at your feet
        case .behind: anchor = (0, -(sea + 6.4), -30)                // your eyes 8 m over the water, her 30 m ahead
        case nil: anchor = (0, 0, 0)
        }
        let p = boardPlacement(focus: focus, zoom: zoom, turn: a, anchor: anchor)
        root.scale = SIMD3(repeating: Float(zoom))
        root.orientation = simd_quatf(angle: Float(a * .pi / 180), axis: [0, 1, 0])
        root.position = [Float(p.x), Float(p.y), Float(p.z)]
        // Onboard you stand on her and move with her: her heave, heel and pitch (eased over ~0.2 s, so it is not
        // jerky) are taken out of the whole world about the point on the water under her, so she stays still round
        // you, the wheel where your hand is, and the sea and the horizon move instead
        guard stance == .onboard else { carried = (0, 0, 0); return }
        let k = seconds.map { 1 - exp(-$0 / 0.2) } ?? 1
        carried = (carried.roll + (ownMotion.roll - carried.roll) * k, carried.pitch + (ownMotion.pitch - carried.pitch) * k,
                   carried.heave + (ownMotion.heave - carried.heave) * k)
        let pivot = SIMD3<Float>(Float(anchor.x), Float(anchor.y + sea), Float(anchor.z))
        // all of her heave and pitch (they moved the wheel away from your hand), half her heel: the horizon tilting by
        // the whole 20-30° is hard on the stomach in a headset, and she still looks heeled
        let undo = (simd_quatf(angle: Float(carried.roll * Self.onboardHeelShare), axis: [0, 0, 1]) * simd_quatf(angle: Float(carried.pitch), axis: [1, 0, 0])).inverse
        let m = Transform(translation: pivot).matrix * Transform(rotation: undo).matrix * Transform(translation: -pivot).matrix
            * Transform(translation: [0, -Float(carried.heave * zoom), 0]).matrix * root.transform.matrix
        root.transform = Transform(matrix: m)
    }

    /// Eight arrows on the water round Typon, blowing the way the true wind at her blows, longer in more wind.
    private func addArrows() {
        let shape = arrowShape()
        var d = MeshDescriptor(name: "arrow")
        d.positions = MeshBuffers.Positions(shape.points.map { SIMD3<Float>(Float($0[0]), 0, Float($0[1])) })
        d.primitives = .triangles(shape.triangles)
        guard let mesh = try? MeshResource.generate(from: [d]) else { return }
        var m = UnlitMaterial(color: .white)
        m.blending = .transparent(opacity: 0.8)
        for _ in 0..<8 { arrows.addChild(ModelEntity(mesh: mesh, materials: [m])) }
        arrows.isEnabled = false
        root.addChild(arrows)
    }

    private func placeArrows(t: Double) {
        guard playback.windOn, let o = ownAt, let i = race.boats.firstIndex(where: { $0.own }), i < race.replay.boats.count,
              let w = helm?.sailing.wind ?? race.replay.boats[i].wind(at: t, t0: race.replay.t0) else { arrows.isEnabled = false; return }
        arrows.isEnabled = true
        // the ring's radius in the view: 40 m immersed, 12 cm zoomed in, 5 cm on the whole board
        let r = (stance != nil ? 40 : zoom > 1 ? 0.12 : 0.05) / zoom
        let len = r * 0.45 * min(max(w.tws / 12, 0.5), 1.6)
        let y = seaLevel + max(0.3 * race.board.metres, 0.0008 / zoom) + seaLift(seaWx?.tws) * waveAmp * race.board.metres
        let yaw = simd_quatf(angle: Float(-(w.twd + 180) * .pi / 180), axis: [0, 1, 0])   // the way it blows
        for (k, a) in arrows.children.enumerated() {
            let ang = Double(k) * .pi / 4
            a.transform = Transform(scale: SIMD3(repeating: Float(len)), rotation: yaw,
                                    translation: [Float(o.x + r * cos(ang)), Float(y), Float(o.z + r * sin(ang))])
        }
    }

    /// The sea: the 3D page's water (ripples, foam lace, the Bay's grey-green) as a shader graph (WaterGraph.swift,
    /// written by tools/make_water.py) on two surfaces, a flat plane across the board and the moving waves round Typon.
    /// RealityKit lights it: the race's sky mirrored in it, the sun glittering on the ripples. If the graph does not
    /// load, plain glossy water and a line in the console.
    private func addSea() async {
        let b = race.board
        var plain = PhysicallyBasedMaterial()
        plain.roughness = 0.12
        plain.metallic = 0.0
        plain.baseColor = .init(tint: UIColor(red: 0.115, green: 0.24, blue: 0.235, alpha: 1))
        do { water = try await Self.waterMaterial() } catch { print("TyponReplay: the water's material did not load, plain water instead: \(error)") }
        let m: any RealityKit.Material = water ?? plain
        let hx = Float(b.half[0]), hz = Float(b.half[1])
        if let plane = try? SeaSurface.flat(hx, hz) {
            let e = ModelEntity(mesh: plane, materials: [m])
            e.name = "sea"
            e.isEnabled = false
            sea = e
            root.addChild(e)
        }
        if let sf = try? SeaSurface(material: m) { surface = sf; root.addChild(sf.entity) }
    }

    private static func waterMaterial() async throws -> ShaderGraphMaterial {
        var m = try await ShaderGraphMaterial(named: "/Root/Water", from: Data(waterGraph.utf8))
        // the noise tile, its soft patches (the fourth channel) in a picture of their own: an image's alpha is not plain data
        let n = 256, px = seaNoise(n)
        for (name, channels) in [("noise", [0, 1, 2]), ("soft", [3, 3, 3])] {
            var rgb = [UInt8](repeating: 255, count: n * n * 4)
            for i in 0..<(n * n) { for c in 0..<3 { rgb[i * 4 + c] = px[i * 4 + channels[c]] } }
            guard let provider = CGDataProvider(data: Data(rgb) as CFData),
                  let img = CGImage(width: n, height: n, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: n * 4, space: CGColorSpaceCreateDeviceRGB(),
                                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: provider, decode: nil,
                                    shouldInterpolate: true, intent: .defaultIntent) else { continue }
            try m.setParameter(name: name, value: .textureResource(try TextureResource.generate(from: img, options: .init(semantic: .raw))))
        }
        return m
    }

    /// The water moves past Typon: the point of the sea under her is drift.at, the same one the boats' heave is
    /// worked out from (apply). The surfaces stay; the material is told where the water is.
    private func moveSea() {
        guard zoom > 1, let sea, let o = ownAt else { return }
        let b = race.board, m = b.metres
        waveAmp = seaViewAmp(waveInView: seaState(seaWx?.tws).L * zoom * m)
        // with the waves drawn, the plane goes down under their troughs (it carries on past the disc's edge, where
        // the disc comes down to meet it); the tracks and arrows go up over their crests
        let lift = seaLift(seaWx?.tws) * waveAmp * m
        sea.position = [0, Float(seaLevel - 1.05 * lift), 0]
        tracks.position.y = Float(lift)
        laylineEntity.update(helm?.laylines, board: race.board, zoom: zoom, immersed: stance != nil,
                             y: Float(seaLevel + 0.0008 / zoom), now: Date().timeIntervalSinceReferenceDate)
        let at = SIMD2(drift.at.x, drift.at.z)
        if var w = water {
            // the ripples' size follows the view, so they read as ripples at any zoom rather than as fine noise
            let look = WaterLook(twd: seaWx?.twd, tws: seaWx?.tws, t: seaTime), grown = stance != nil ? 1 : max(1, 0.125 / zoom / m / 40)
            func put(_ name: String, _ v: SIMD2<Double>) { try? w.setParameter(name: name, value: .simd2Float(SIMD2<Float>(v))) }
            func put(_ name: String, _ v: Double) { try? w.setParameter(name: name, value: .float(Float(v))) }
            put("wind", look.wind); put("gustShift", look.gustShift); put("shiftFoam", look.shiftFoam)
            put("shiftA", look.shiftA); put("shiftB", look.shiftB); put("shiftC", look.shiftC)
            put("ripple", look.ripple); put("chop", look.chop); put("foam", look.foam)
            put("uvScale", SIMD2(1 / grown, 1 / grown)); put("offset", at / grown); put("far", 0.0)
            surface?.entity.model?.materials = [w]
            // the plane's texture coordinates run 0...1 across the board: in metres from its north-west corner
            put("uvScale", SIMD2(2 * b.half[0], 2 * b.half[1]) / (m * grown)); put("far", 1.0)
            put("offset", (at - SIMD2(o.x + b.half[0], o.z + b.half[1]) / m) / grown)
            sea.model?.materials = [w]
        }
        guard let surface else { return }
        surface.entity.isEnabled = waveAmp > 0
        guard waveAmp > 0 else { return }
        surface.entity.position = [Float(o.x), Float(seaLevel), Float(o.z)]
        surface.entity.scale = SIMD3(repeating: Float(m))                 // the disc's vertices are real metres
        surface.update(at: (at.x, at.y), t: seaTime, twd: seaWx?.twd, tws: seaWx?.tws, amp: waveAmp, edgeDrop: 1.05 * seaLift(seaWx?.tws) * waveAmp)
    }

    /// 64 x 1: the sea's colour (the plane's tint) at u = 0 to the foam's white (Foam.white) at u = 1; grey:
    /// black to white instead (the wet shell's opacity).
    static func foamRamp(grey: Bool = false) -> CGImage? {
        let sea: [Double] = grey ? [0, 0, 0] : [0.10, 0.27, 0.34], top = grey ? 1.0 : Foam.white, n = 64
        var px = [UInt8](repeating: 255, count: n * 4)
        for i in 0..<n {
            let f = Double(i) / Double(n - 1)
            for c in 0..<3 { px[i * 4 + c] = UInt8(((sea[c] + (top - sea[c]) * f) * 255).rounded()) }
        }
        guard let provider = CGDataProvider(data: Data(px) as CFData) else { return nil }
        return CGImage(width: n, height: 1, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: n * 4,
                       space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    /// Zoomed in, every boat's track as a ribbon on the sea, coloured by % of ORC as on the chart: Typon's 5 m
    /// wide and the rivals' 3 m, never thinner than a millimetre and a half in the volume.
    private func buildTracks() {
        for c in Array(tracks.children) where c !== laylineEntity { c.removeFromParent() }
        guard zoom > 1, let segs = race.segments else { return }
        let b = race.board, minW = 0.0015 / zoom
        var groups: [String: (rgb: [Int], pts: [SIMD3<Float>], idx: [UInt32])] = [:]
        for s in segs where s.rgb.count == 3 {
            let line = s.pts.filter { $0.count == 2 }.map { b.point(lat: $0[0], lon: $0[1]) }
            let wide = stance != nil ? (s.own ? 1.2 : 0.8) : (s.own ? 5.0 : 3.0)     // metres; immersed, a thin line on the water
            let r = ribbon(line, width: max(wide * b.metres, minW))
            if r.triangles.isEmpty { continue }
            let key = s.rgb.map(String.init).joined(separator: ",") + (s.own ? "o" : "")
            var g = groups[key] ?? (rgb: s.rgb, pts: [], idx: [])
            let base = UInt32(g.pts.count), y = Float(seaLevel + (s.own ? 0.0006 : 0.0004) / zoom)   // Typon's on top
            g.pts += r.points.map { SIMD3<Float>(Float($0[0]), y, Float($0[1])) }
            g.idx += r.triangles.map { $0 + base }
            groups[key] = g
        }
        for g in groups.values {
            var d = MeshDescriptor(name: "track")
            d.positions = MeshBuffers.Positions(g.pts)
            d.primitives = .triangles(g.idx)
            guard let mesh = try? MeshResource.generate(from: [d]) else { continue }
            let colour = UIColor(red: CGFloat(g.rgb[0]) / 255, green: CGFloat(g.rgb[1]) / 255, blue: CGFloat(g.rgb[2]) / 255, alpha: 1)
            tracks.addChild(ModelEntity(mesh: mesh, materials: [UnlitMaterial(color: colour)]))
        }
    }

    /// The sun where it stood at the middle of the race (make_vision.py), lighting the sails and casting
    /// their shadows on the water; none at night.
    private func addSun() {
        guard let sun = race.sun, sun.count == 2, sun[1] > 0 else { return }
        let d = toSun(azimuth: sun[0], elevation: sun[1])
        let light = Entity()
        light.name = "sun"
        light.components.set(DirectionalLightComponent(color: .white, intensity: 2000))
        light.components.set(DirectionalLightComponent.Shadow(shadowProjection: .automatic(maximumDistance: stance != nil ? 80 : 2), depthBias: 1))
        light.look(at: .zero, from: SIMD3<Float>(Float(d.x), Float(d.y), Float(d.z)), relativeTo: nil)
        root.addChild(light)
        sunLight = light
        // the sky's light from above, softer, no shadow: the side away from the sun is not black
        let fill = Entity()
        fill.components.set(DirectionalLightComponent(color: .white, intensity: 500))
        fill.look(at: .zero, from: [0.2, 1, 0.3], relativeTo: nil)
        root.addChild(fill)
    }

    /// One frame of Typon's spray: seconds real time, hb the water's height at her bow, her heading and pose.
    private func stepSpray(seconds: Double, hb: Double, hdg: Double, pose p: BoatPose, y: Float) {
        guard var sp = spray else { return }
        let slam = Spray.slam(&sp.bow, hb: hb, dt: seconds)
        ownSlam = slam
        let v = ownVel.map { ($0.east * $0.east + $0.south * $0.south).squareRoot() / 0.5144 } ?? 0
        var twa = ((seaWx?.twd ?? hdg) - hdg).truncatingRemainder(dividingBy: 360)
        if twa > 180 { twa -= 360 } else if twa < -180 { twa += 360 }
        let close = stance != nil || waveAmp > 0.5                   // the page throws none zoomed out
        sp.pool.step(dt: seconds, kn: v, wind: seaWx?.tws ?? 0, twa: twa, slam: slam, emit: close)
        sp.root.isEnabled = close
        sp.root.transform = Transform(scale: SIMD3(repeating: Float(p.scale)), rotation: simd_quatf(angle: Float(p.yaw), axis: [0, 1, 0]),
                                      translation: [Float(p.x), y, Float(p.z)])
        for (i, e) in sp.sprites.enumerated() {
            guard i < sp.pool.puffs.count else { e.isEnabled = false; continue }
            let f = sp.pool.puffs[i], g = min(1, f.age / f.life), size = f.size * (1 + 4.5 * g)
            e.isEnabled = true
            e.position = SIMD3(Float(f.p.x), Float(f.p.y), Float(f.p.z))
            e.scale = SIMD3(repeating: Float(2 * size))
            e.components.set(OpacityComponent(opacity: Float(0.8 * (1 - g) * (1 - g).squareRoot() * min(1, f.age * 12))))
        }
        // where it lands she darkens and shines, then dries (the page's setTyponWet): the shell's own opacity is
        // how wet each point gets, this how wet that side is now
        let dark = rigs.first(where: \.own)?.model.wet?["DARK"] ?? 0.22
        for (s, e) in wetShell.enumerated() {
            let o = dark * sp.pool.wet[s]
            e.isEnabled = o > 0.004
            e.components.set(OpacityComponent(opacity: Float(o)))
        }
        spray = sp
    }

    /// Typon's wet shell from her model (make_vision.py write_wet), [port, starboard]: black and glossy, its
    /// opacity from a ramp along u (how wet each point gets); hidden until the spray wets her.
    private static func wetShell(_ boat: Entity, _ model: BoatModel) -> [ModelEntity] {
        let shells = ["wetPort", "wetStbd"].compactMap { n in boat.findEntity(named: n).flatMap { Self.firstModel($0) } }
        guard shells.count == 2, let ramp = foamRamp(grey: true),
              let tex = try? TextureResource.generate(from: ramp, options: .init(semantic: .raw)) else { shells.forEach { $0.isEnabled = false }; return [] }
        var m = PhysicallyBasedMaterial()
        m.baseColor = .init(tint: .black)
        m.roughness = .init(floatLiteral: Float(model.wet?["GLOSS"] ?? 0.06))
        m.specular = .init(floatLiteral: 1)     // the material's own type: a bare 1 does not compile
        m.blending = .transparent(opacity: .init(scale: 1, texture: .init(tex)))
        for e in shells { e.model?.materials = e.model?.materials.map { _ in m } ?? [m]; e.isEnabled = false }
        return shells
    }

    private static func firstModel(_ e: Entity) -> ModelEntity? {
        if let m = e as? ModelEntity, m.model != nil { return m }
        for c in e.children { if let m = firstModel(c) { return m } }
        return nil
    }

    /// Typon's spray: a pool of puffs drawn as billboards with a soft, lumpy disc of mist (the page's look
    /// without its Blender flipbook)
    private static func makeSpray(count: Int) -> (root: Entity, sprites: [Entity], pool: SprayPool, bow: Spray.Bow) {
        let root = Entity()
        var m = UnlitMaterial(color: .white)
        if let img = puffImage(size: 64), let tex = try? TextureResource.generate(from: img, options: .init(semantic: .color)) {
            m.color = .init(tint: UIColor(red: 0.97, green: 0.98, blue: 1, alpha: 1), texture: .init(tex))
        }
        m.blending = .transparent(opacity: 1.0)
        let mesh = MeshResource.generatePlane(width: 1, height: 1)
        let sprites = (0..<count).map { _ -> Entity in
            let e = ModelEntity(mesh: mesh, materials: [m])
            e.components.set(BillboardComponent())
            e.isEnabled = false
            root.addChild(e)
            return e
        }
        return (root, sprites, SprayPool(), Spray.Bow())
    }

    /// A soft puff of mist: white, its alpha falling off to the rim in a few lumps (sea3d.js's disc)
    /// Her display's numbers now: her speed through the water (at the helm, the model's), the true wind, % of ORC
    private func updateDisplay(hdg: Double, t: Double, t0: Double) {
        guard let d = display else { return }
        let spd = helm.map { $0.sailing.s.stw } ?? ownVel.map { ($0.east * $0.east + $0.south * $0.south).squareRoot() / 0.514444 }
        let w = helm.map { $0.sailing.wind } ?? rigs.first { $0.own }?.track.wind(at: t, t0: t0)
        let vals = displayValues(spd: spd, tws: w?.tws, twa: w.map { abs(wrap180($0.twd - hdg)) }, pct: helm.map { $0.sailing.polarPct } ?? w?.pct)
        let key = d.spec.rows.map { r in vals[r.k].map { String(format: "%.\(r.dp)f", $0) } ?? "--" }.joined(separator: "|")
        guard key != d.shown, let img = Self.displayImage(d.spec, vals) else { return }
        try? d.texture.replace(withImage: img, options: .init(semantic: .color))
        display?.shown = key
    }

    /// The display's face, as the page's drawDisplay: black, a window per row with black bands between,
    /// its name and unit small, the number big, bold and outlined, right-aligned
    static func displayImage(_ d: Display, _ vals: [String: Double]) -> CGImage? {
        let w = 128.0, h = w * d.sh / d.sw
        let f = UIGraphicsImageRendererFormat(); f.scale = 2
        let colour = { (hex: String) -> UIColor in
            let v = UInt32(hex.dropFirst(), radix: 16) ?? 0
            return UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
        }
        let lcd = colour(d.lcd), ink = colour(d.ink)
        return UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: f).image { ctx in
            UIColor.black.setFill(); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
            let n = Double(d.rows.count), band = h * d.band, rh = (h - band * (n - 1)) / n
            for (i, r) in d.rows.enumerated() {
                let y = Double(i) * (rh + band)
                lcd.setFill(); ctx.fill(CGRect(x: 0, y: y, width: w, height: rh))
                let small: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: rh * d.label), .foregroundColor: ink]
                (r.k as NSString).draw(at: CGPoint(x: w * 0.06, y: y + rh * 0.05), withAttributes: small)
                let u = r.unit as NSString
                u.draw(at: CGPoint(x: w * 0.94 - u.size(withAttributes: small).width, y: y + rh * 0.05), withAttributes: small)
                let font = UIFont.monospacedSystemFont(ofSize: rh * d.num, weight: .bold)
                let big: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: ink, .strokeColor: ink,
                                                          .strokeWidth: -d.stroke / d.num * 100]    // % of the font size; negative: filled too
                let t = (vals[r.k].map { String(format: "%.\(r.dp)f", $0) } ?? "--") as NSString
                t.draw(at: CGPoint(x: w * 0.95 - t.size(withAttributes: big).width, y: y + rh * 0.97 - font.ascender), withAttributes: big)
            }
        }.cgImage
    }

    private static func puffImage(size n: Int) -> CGImage? {
        var px = [UInt8](repeating: 255, count: n * n * 4)
        for y in 0..<n {
            for x in 0..<n {
                let cx = (Double(x) + 0.5) / Double(n) * 2 - 1, cy = (Double(y) + 0.5) / Double(n) * 2 - 1, r = cx * cx + cy * cy
                let lumps = 0.55 + 0.45 * sin(cx * 3.5 + 7) * sin(cy * 3.0 - 4)
                let a = r >= 1 ? 0 : pow(1 - r, 1.3) * lumps
                let i = (y * n + x) * 4
                let shade = 0.86 + 0.14 * lumps
                px[i] = UInt8(255 * shade * a); px[i + 1] = UInt8(255 * shade * a); px[i + 2] = UInt8(255 * shade * a); px[i + 3] = UInt8(255 * a)
            }
        }
        guard let provider = CGDataProvider(data: Data(px) as CFData) else { return nil }
        return CGImage(width: n, height: n, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: n * 4,
                       space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    /// White foam left on the water behind a boat (the particles stay where they are born as she sails on).
    private static func wake() -> ParticleEmitterComponent {
        var p = ParticleEmitterComponent()
        p.emitterShape = .box
        p.emitterShapeSize = [1.6, 0.05, 0.6]
        p.speed = 0.2
        p.particlesInheritTransform = false
        p.mainEmitter.birthRate = 300
        p.mainEmitter.lifeSpan = 8
        p.mainEmitter.size = 0.4
        p.mainEmitter.color = .constant(.single(.white))
        p.mainEmitter.opacityCurve = .linearFadeOut
        return p
    }

    /// A part at its pivot, turned, and mirrored left-right (scale x -1) when asked.
    private func place(_ e: Entity?, at pivot: [Double]?, turn: simd_quatf, mirror: Bool) {
        guard let e else { return }
        let at = pivot.map { SIMD3<Float>(Float($0[0]), Float($0[1]), Float($0[2])) } ?? e.position
        e.transform = Transform(scale: [mirror ? -1 : 1, 1, 1], rotation: turn, translation: at)
    }

    // ---- looks ----
    /// The meshes make_vision.py names for their role take the boat's colours: hull_*, stripe_*, kite0_*,
    /// kite1_*; Typon's sail marks (marks_*) and her kite's number and eagle (own_*) are hers alone.
    private static func paint(_ e: Entity, _ look: BoatLook) {
        if var mc = e.components[ModelComponent.self] {
            let role = e.name.split(separator: "_").first.map(String.init) ?? ""
            var colour: String?, finish = Finish.satin
            switch role {
            case "hull": colour = look.hull; finish = .gloss
            case "stripe": colour = look.stripe; finish = .stripe
            case "kite0": colour = look.kite.first; finish = .cloth
            case "kite1": colour = look.kite.count > 1 ? look.kite[1] : look.kite.first; finish = .cloth
            case "marks": if let m = look.marks { colour = m; finish = .stripe } else { e.isEnabled = false }
            case "own": if !look.own { e.isEnabled = false }
            default: break
            }
            if let colour {
                // a textured surface (the sailcloth on a kite) keeps its texture, tinted; a plain one is replaced
                mc.materials = mc.materials.map { old -> any Material in
                    if var m = old as? PhysicallyBasedMaterial, m.baseColor.texture != nil {
                        m.baseColor.tint = UIColor(hex: colour)
                        return m
                    }
                    return material(colour, finish)
                }
                e.components.set(mc)
            }
        }
        for c in e.children { paint(c, look) }
    }

    private static func shadows(_ e: Entity) {
        if e.components.has(ModelComponent.self) { e.components.set(GroundingShadowComponent(castsShadow: true)) }
        for c in e.children { shadows(c) }
    }

    /// make_ar.py's FINISH table, in RealityKit's physically based material
    enum Finish { case gloss, stripe, cloth, satin }

    private static func material(_ hex: String, _ finish: Finish) -> PhysicallyBasedMaterial {
        var m = PhysicallyBasedMaterial()
        m.baseColor = .init(tint: UIColor(hex: hex))
        m.metallic = 0.0
        switch finish {
        case .gloss: m.roughness = 0.25; m.clearcoat = 1.0; m.clearcoatRoughness = 0.08
        case .stripe: m.roughness = 0.6
        case .cloth: m.roughness = 0.9
        case .satin: m.roughness = 0.5
        }
        m.faceCulling = .none                                       // a sail is one sheet
        return m
    }
}

extension UIColor {
    /// "#rrggbb"
    convenience init(hex: String) {
        let v = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x808080
        self.init(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
    }
}

/// Typon's numbers at a moment (the instrument panel).
struct Instruments {
    var knots: Double?
    var heel: Double
    var twa: Double?
    var tws: Double?
}

/// One point of the speed profile.
struct ProfilePoint: Identifiable {
    let t: Double
    let knots: Double
    var id: Double { t }
    var date: Date { Date(timeIntervalSince1970: t) }
}

/// The waves themselves: a disc of sea 350 m round Typon (ReplayCore seaDisc, rings close together near her),
/// its points moved each frame by the 3D page's Gerstner waves (seaSurface), fading to flat toward its edge, where
/// it comes down to the flat sea plane under it. The vertices are real metres from her; the entity's scale makes
/// them board units. Shares the plane's material (WaterGraph.swift), placed so the ripples run on.
@MainActor
final class SeaSurface {
    let entity: ModelEntity
    private let mesh: LowLevelMesh
    private let base: [SIMD2<Float>]
    private let spacing: [Double]
    static let radius = 350.0

    struct Vertex { var x, y, z, nx, ny, nz, tx, ty, tz, bx, by, bz, u, v, foam, crest: Float }

    init(material: any RealityKit.Material, rings: Int = 110, segments: Int = 160) throws {
        let disc = seaDisc(radius: Self.radius, rings: rings, segments: segments)
        base = disc.points.map { SIMD2(Float($0[0]), Float($0[1])) }
        spacing = disc.spacing
        mesh = try LowLevelMesh(descriptor: Self.descriptor(points: base.count, indices: disc.triangles.count))
        mesh.withUnsafeMutableIndices { raw in
            let p = raw.bindMemory(to: UInt32.self)
            for (i, v) in disc.triangles.enumerated() { p[i] = v }
        }
        let r = Float(Self.radius)
        mesh.parts.replaceAll([LowLevelMesh.Part(indexOffset: 0, indexCount: disc.triangles.count, topology: .triangle,
                                                 materialIndex: 0, bounds: BoundingBox(min: [-r, -3, -r], max: [r, 3, r]))])
        entity = ModelEntity(mesh: try MeshResource(from: mesh), materials: [material])
        entity.name = "waves"
        entity.isEnabled = false
    }

    private static func descriptor(points: Int, indices: Int) -> LowLevelMesh.Descriptor {
        var d = LowLevelMesh.Descriptor()
        let f = MemoryLayout<Float>.size
        d.vertexAttributes = [.init(semantic: .position, format: .float3, offset: 0),
                              .init(semantic: .normal, format: .float3, offset: 3 * f),
                              .init(semantic: .tangent, format: .float3, offset: 6 * f),
                              .init(semantic: .bitangent, format: .float3, offset: 9 * f),
                              .init(semantic: .uv0, format: .float2, offset: 12 * f),
                              .init(semantic: .uv1, format: .float2, offset: 14 * f)]
        d.vertexLayouts = [.init(bufferIndex: 0, bufferStride: MemoryLayout<Vertex>.stride)]
        d.vertexCapacity = points
        d.indexCapacity = indices
        d.indexType = .uint32
        return d
    }

    /// A flat sea, hx by hz either side of its middle, for the same material: uv 0...1 east and south across it,
    /// no foam or crests of its own.
    static func flat(_ hx: Float, _ hz: Float) throws -> MeshResource {
        let mesh = try LowLevelMesh(descriptor: descriptor(points: 4, indices: 6))
        mesh.withUnsafeMutableBytes(bufferIndex: 0) { raw in
            let p = raw.bindMemory(to: Vertex.self)
            for (i, q) in [(Float(0), Float(0)), (1, 0), (1, 1), (0, 1)].enumerated() {
                p[i] = Vertex(x: (2 * q.0 - 1) * hx, y: 0, z: (2 * q.1 - 1) * hz, nx: 0, ny: 1, nz: 0, tx: 1, ty: 0, tz: 0,
                              bx: 0, by: 0, bz: 1, u: q.0, v: q.1, foam: 0, crest: 0)
            }
        }
        mesh.withUnsafeMutableIndices { raw in
            let p = raw.bindMemory(to: UInt32.self)
            for (i, v) in [UInt32(0), 3, 2, 0, 2, 1].enumerated() { p[i] = v }          // facing up
        }
        mesh.parts.replaceAll([LowLevelMesh.Part(indexOffset: 0, indexCount: 6, topology: .triangle, materialIndex: 0,
                                                 bounds: BoundingBox(min: [-hx, -0.001, -hz], max: [hx, 0.001, hz]))])
        return try MeshResource(from: mesh)
    }

    /// at: the sea's point under Typon (metres); amp: how much of the waves' height shows; edgeDrop: how far
    /// under the surface's mean the flat plane is (metres), which the disc's edge comes down to. Each point
    /// carries where it is on the water (uv0, metres from her), its foam and how high on a crest it is (uv1, 0...1).
    func update(at: (x: Double, z: Double), t: Double, twd: Double?, tws: Double?, amp: Double, edgeDrop: Double) {
        let high = 2 * seaState(tws).A
        let R = Self.radius
        mesh.withUnsafeMutableBytes(bufferIndex: 0) { raw in
            let out = raw.bindMemory(to: Vertex.self)
            for (i, b) in base.enumerated() {
                let x = Double(b.x), z = Double(b.y)
                let fade = seaEdgeFade(hypot(x, z) / R)
                let p = seaSurface(x: at.x + x, z: at.z + z, t: t, twd: twd, tws: tws, amp: amp * fade, spacing: spacing[i])
                let px = x + p.dx, pz = z + p.dz, py = p.h - (1 - fade) * edgeDrop
                var n = SIMD3<Float>(Float(-p.slopeX), 1, Float(-p.slopeZ)); n = normalize(n)
                let tg = normalize(SIMD3<Float>(1, Float(p.slopeX), 0)), bt = normalize(SIMD3<Float>(0, Float(p.slopeZ), 1))
                // white water on the crests (sea3d.js seaFoam, as the page's shader), broken into lace by the material
                let sx = at.x + x, sz = at.z + z
                let full = seaHeight(x: sx, z: sz, t: t, twd: twd, tws: tws) - seaLift(tws)
                let foam = seaFoam(jac: p.jac, h: full, x: sx, z: sz, tws: tws) * amp
                out[i] = Vertex(x: Float(px), y: Float(py), z: Float(pz), nx: n.x, ny: n.y, nz: n.z, tx: tg.x, ty: tg.y, tz: tg.z,
                                bx: bt.x, by: bt.y, bz: bt.z, u: b.x, v: b.y,
                                foam: Float(foam), crest: Float(min(1, max(0, p.h / high))))
            }
        }
    }
}
