import AVFoundation
import Foundation

// Only media instructions cross the bridge. No exercise IDs, reps or result data.
struct CoachingTrack: Decodable {
    struct Clip: Decodable {
        let at: Double
        let until: Double
        let text: String
        let fallback: String?
    }

    let duration: Double
    let clips: [Clip]
    let ticks: [Double]
    let chimes: [Double]
    let voice: String?
    let language: String?
    let name: String?

    var valid: Bool {
        duration.isFinite && duration > 0 && duration <= 7200 &&
        !clips.isEmpty && clips.count <= 1200 && ticks.count + chimes.count <= 5000 &&
        clips.allSatisfy {
            $0.at >= 0.2 && $0.at < $0.until && $0.until <= duration &&
            !$0.text.isEmpty && $0.text.count <= 500 && ($0.fallback?.count ?? 0) <= 500
        } && (ticks + chimes).allSatisfy { $0 >= 0 && $0 + 0.15 <= duration }
    }
}

// Speech callbacks run off the main thread. Copy each buffer before returning it
// to AVFoundation and convert its first channel to the proof's mono PCM format.
private final class SpeechSamples: @unchecked Sendable {
    private var samples: [Int16] = []
    private var failed = false
    private let finish: @Sendable (Data?) -> Void

    init(finish: @escaping @Sendable (Data?) -> Void) {
        self.finish = finish
    }

    func append(_ buffer: AVAudioBuffer) {
        guard let pcm = buffer as? AVAudioPCMBuffer, pcm.frameLength > 0 else {
            finish(failed || samples.isEmpty ? nil : samples.withUnsafeBytes { Data($0) })
            return
        }
        let rate = pcm.format.sampleRate
        let count = Int(pcm.frameLength)
        let stride = pcm.stride
        guard rate > 0, samples.count < 16_000 * 60 else { failed = true; return }
        let floats = pcm.floatChannelData?[0]
        let integers = pcm.int16ChannelData?[0]
        guard floats != nil || integers != nil else { failed = true; return }
        func value(_ i: Int) -> Float {
            if let floats { return floats[i * stride] }
            return Float(integers?[i * stride] ?? 0) / 32768
        }
        for i in 0..<Int((Double(count) * 16_000 / rate).rounded()) {
            let index = Double(i) * rate / 16_000
            let left = min(Int(index), count - 1)
            let a = value(left)
            let sample = a + (value(min(left + 1, count - 1)) - a) * Float(index - Double(left))
            samples.append(Int16(min(1, max(-1, sample)) * 32767))
        }
    }
}

@MainActor
final class CoachingRenderer {
    private static let cache = NSCache<NSString, NSData>()
    private let synth = AVSpeechSynthesizer()
    private let plan: CoachingTrack
    private let voice: AVSpeechSynthesisVoice?
    private var pending: CheckedContinuation<Data, Error>?
    private var token = UUID()
    private var cancelled = false
    private let rate = 16_000

    enum Failure: Error { case speech, invalidTrack }

    init(plan: CoachingTrack) {
        self.plan = plan
        let voices = AVSpeechSynthesisVoice.speechVoices()
        let matches = voices.filter { $0.name == plan.name && $0.language == plan.language }
        voice = voices.first { $0.identifier == plan.voice } ??
            (matches.count == 1 ? matches.first : nil) ?? AVSpeechSynthesisVoice(language: "en-GB")
        synth.usesApplicationAudioSession = false
        Self.cache.totalCostLimit = 24 * 1024 * 1024
    }

    func cancel() {
        cancelled = true
        token = UUID()
        synth.stopSpeaking(at: .immediate)
        pending?.resume(throwing: CancellationError())
        pending = nil
    }

    private func speech(_ text: String) async throws -> Data {
        guard !cancelled else { throw CancellationError() }
        let key = ((voice?.identifier ?? "default") + "|" + text) as NSString
        if let cached = Self.cache.object(forKey: key) { return cached as Data }
        let id = UUID()
        token = id
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = voice
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate
        let data: Data = try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            let samples = SpeechSamples { [weak self] data in
                DispatchQueue.main.async {
                    self?.complete(id, data)
                }
            }
            synth.write(utterance, toBufferCallback: samples.append)
            DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
                self?.complete(id, nil)
            }
        }
        Self.cache.setObject(data as NSData, forKey: key, cost: data.count)
        return data
    }

    private func complete(_ id: UUID, _ data: Data?) {
        guard token == id, let pending else { return }
        self.pending = nil
        if let data { pending.resume(returning: data) }
        else { pending.resume(throwing: Failure.speech) }
    }

    // Write sparse PCM directly to a temporary WAV. Even long sessions only
    // hold individual spoken clips in memory. Never truncate a spoken cue.
    func render(to url: URL) async throws -> PreparedWorkoutPlayback.Manifest {
        guard plan.valid else { throw Failure.invalidTrack }
        let frames = Int((plan.duration * Double(rate)).rounded())
        var header = Data()
        func tag(_ string: String) { header.append(contentsOf: string.utf8) }
        func number<T: FixedWidthInteger>(_ value: T) {
            withUnsafeBytes(of: value.littleEndian) { header.append(contentsOf: $0) }
        }
        tag("RIFF"); number(UInt32(36 + 2 * frames)); tag("WAVEfmt ")
        number(UInt32(16)); number(UInt16(1)); number(UInt16(1))
        number(UInt32(rate)); number(UInt32(rate * 2)); number(UInt16(2)); number(UInt16(16))
        tag("data"); number(UInt32(2 * frames))
        try header.write(to: url, options: [.completeFileProtectionUntilFirstUserAuthentication])
        let output = try FileHandle(forWritingTo: url)
        defer { try? output.close() }
        try output.truncate(atOffset: UInt64(44 + frames * 2))
        func write(_ data: Data, at frame: Int) throws {
            try output.seek(toOffset: UInt64(44 + 2 * frame))
            try output.write(contentsOf: data)
        }
        var cues: [PreparedWorkoutPlayback.Cue] = []
        for (index, clip) in plan.clips.enumerated() {
            guard !cancelled else { throw CancellationError() }
            let first = Int((clip.at * Double(rate)).rounded())
            let limit = Int((clip.until * Double(rate)).rounded())
            if let previous = cues.last, first - previous.endSample < rate * 7 / 10 {
                throw Failure.invalidTrack
            }
            var pcm = try await speech(clip.text)
            if first + pcm.count / 2 > limit, let fallback = clip.fallback {
                pcm = try await speech(fallback)
            }
            guard first + pcm.count / 2 <= limit else { throw Failure.invalidTrack }
            try write(pcm, at: first)
            cues.append(.init(name: "cue-\(index)", firstSample: first, endSample: first + pcm.count / 2))
        }
        for (times, frequency, length) in [(plan.ticks, 520.0, 0.07), (plan.chimes, 880.0, 0.12)] {
            let tone: [Int16] = (0..<Int(Double(rate) * length)).map { i in
                let t = Double(i) / Double(rate)
                return Int16(8000 * sin(2 * Double.pi * frequency * t) * exp(-40 * t))
            }
            let data = tone.withUnsafeBytes { Data($0) }
            for time in times {
                let first = Int(time * Double(rate))
                if !cues.contains(where: { first < $0.endSample && first + tone.count > $0.firstSample }) {
                    try write(data, at: first)
                }
            }
        }
        return .init(duration: plan.duration, cues: cues)
    }
}
