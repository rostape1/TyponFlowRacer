import AVFoundation
import ReplayCore

/// The boat's sound (ReplayCore SoundMix and SoundSynth, made from noise) played through AVAudioEngine. One
/// for the app: the immersive view drives it when it is open, otherwise the diorama, more quietly.
@MainActor
final class SoundEngine {
    private let engine = AVAudioEngine()
    private var synth: SoundSynth?
    /// the speaker button in the controls
    var on = true { didSet { if !on { synth?.set(SoundLevels()) } } }
    /// the immersive view is open, so the diorama's scene stays quiet
    var immersed = false
    /// why there is no sound, if the engine would not start
    private(set) var failed: String?

    /// Start once, the first time a race plays. The ambient category mixes with other apps' sound and keeps
    /// to the device's silent setting.
    func start() {
        guard synth == nil, failed == nil else { return }
        do {
            try AVAudioSession.sharedInstance().setCategory(.ambient)
            let out = engine.outputNode.outputFormat(forBus: 0).sampleRate
            let rate = out > 0 ? out : 48_000
            guard let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1) else { failed = "no audio format"; return }
            let s = SoundSynth(sampleRate: rate)
            let node = Self.source(format: format, synth: s)
            engine.attach(node)
            engine.connect(node, to: engine.mainMixerNode, format: format)
            try engine.start()
            synth = s
        } catch {
            failed = error.localizedDescription
        }
    }

    /// This frame's moment, from the scene that is showing.
    func set(_ m: SoundMoment) {
        guard on else { return }
        if synth == nil { start() }
        synth?.set(SoundMix.levels(m))
    }

    /// The voice at the helm (ReplayCore SailCaller says what and when), so you can watch the sails: its own button
    var voiceOn = true { didSet { if !voiceOn { voice.stopSpeaking(at: .immediate) } } }
    private let voice = AVSpeechSynthesizer()
    func say(_ words: String) {
        guard voiceOn else { return }
        voice.stopSpeaking(at: .immediate)                     // the newest call is the one that counts
        let u = AVSpeechUtterance(string: words)
        u.voice = AVSpeechSynthesisVoice(language: "en-US")
        voice.speak(u)
    }

    /// Built outside the main actor: the audio thread calls this block, and it only touches the synth.
    nonisolated private static func source(format: AVAudioFormat, synth: SoundSynth) -> AVAudioSourceNode {
        AVAudioSourceNode(format: format) { _, _, frameCount, list -> OSStatus in
            for b in UnsafeMutableAudioBufferListPointer(list) {
                guard let p = b.mData?.assumingMemoryBound(to: Float.self) else { continue }
                synth.render(UnsafeMutableBufferPointer(start: p, count: Int(frameCount)))
            }
            return noErr
        }
    }
}
