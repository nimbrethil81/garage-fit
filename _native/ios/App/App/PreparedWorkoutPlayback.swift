import AVFoundation
import SwiftUI

// MOB4 media transport. The web player owns every exercise and tracker decision.
@MainActor
final class PreparedWorkoutPlayback: NSObject, AVAudioPlayerDelegate {
    enum State: String {
        case ready, playing, paused, finished, failed, ended
    }

    private(set) var state = State.ready
    private(set) var reason = ""
    var logText: String { events.suffix(8).joined(separator: "\n") }

    private let audio = AVAudioSession.sharedInstance()
    private var player: AVAudioPlayer?
    private var audioActive = false
    private var observers: [NSObjectProtocol] = []
    private var events: [String] = []
    private let clock = ContinuousClock()
    private var start: ContinuousClock.Instant?
    private let dateFormatter = ISO8601DateFormatter()
    private let launchID = String(UUID().uuidString.prefix(8))
    private var bookmark: TimeInterval = 0

    struct Cue: Decodable {
        let name: String
        let firstSample: Int
        let endSample: Int

        var start: TimeInterval { Double(firstSample) / 16_000 }
        var end: TimeInterval { Double(endSample) / 16_000 }
    }

    struct Manifest: Decodable {
        let duration: TimeInterval
        let cues: [Cue]
    }

    private let duration: TimeInterval
    private let cues: [Cue]
    private var lastPosition: TimeInterval = 0
    private var missedCue = false
    private var replayUntil: TimeInterval?
    var replayingCue: Bool { replayUntil != nil && state == .playing }

    var position: TimeInterval {
        if state == .finished { return duration }
        return min(duration, max(lastPosition, bookmark))
    }

    private let releasePadding: TimeInterval = 0.10
    private var duckLead: TimeInterval = 0.20
    private var nextCueIndex = 0
    private var nextCheckpoint: TimeInterval = 15
    private var playbackStart: ContinuousClock.Instant?
    private var playbackStartPosition: TimeInterval = 0
    private var cueTimer: Timer?
    private var duckedCue: Int?
    private var duckingDisabled = false
    private var lastSample: (time: ContinuousClock.Instant, position: TimeInterval)?
    private var continuityIssue = false

    private var currentOutput: String {
        audio.currentRoute.outputs.map { $0.portType.rawValue }.sorted().joined(separator: ",")
    }
    private let file: URL

    init(file: URL, manifest: Manifest) {
        self.file = file
        duration = manifest.duration
        cues = manifest.cues
        super.init()
        dateFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        watch(UIApplication.didBecomeActiveNotification) { [weak self] _ in
            self?.sceneChanged(.active)
        }
        watch(UIApplication.didEnterBackgroundNotification) { [weak self] _ in
            self?.sceneChanged(.background)
        }
        if #available(iOS 27.0, *) {
            watch(AVAudioSession.didBecomeInactiveNotification) { [weak self] note in
                guard let context = note.userInfo?[AVAudioSession.deactivationContextKey]
                    as? AVAudioSession.DeactivationContext, context.source == .system,
                      context.interruptionContext != nil else { return }
                self?.pauseForInterruption("System audio interruption")
            }
            watch(AVAudioSession.resumptionRecommendationNotification) { [weak self] _ in
                self?.interruptionEnded()
            }
        } else {
            watch(AVAudioSession.interruptionNotification) { [weak self] note in
                guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
                if raw == AVAudioSession.InterruptionType.began.rawValue {
                    self?.pauseForInterruption("System audio interruption")
                } else if raw == AVAudioSession.InterruptionType.ended.rawValue {
                    self?.interruptionEnded()
                }
            }
        }
        watch(AVAudioSession.routeChangeNotification) { [weak self] note in
            let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                self?.pauseForInterruption("Audio output disconnected")
            }
        }
        watch(AVAudioSession.mediaServicesWereResetNotification) { [weak self] _ in
            self?.pauseForInterruption("Media services reset")
        }
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    private func watch(_ name: Notification.Name, _ action: @escaping @MainActor @Sendable (Notification) -> Void) {
        observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { note in
            MainActor.assumeIsolated { action(note) }
        })
    }

    private func record(_ event: String, _ detail: String = "") {
        let moment: String
        if let start {
            let span = start.duration(to: clock.now).components
            let ms = Int((Double(span.seconds) + Double(span.attoseconds) / 1e18) * 1000)
            moment = "+\(ms)ms"
        } else {
            moment = "before-start"
        }
        events.append("\(dateFormatter.string(from: Date())) | \(launchID) | \(moment) | \(event)\(detail.isEmpty ? "" : " | " + detail)")
        if events.count > 160 { events.removeFirst(events.count - 160) }
    }

    private func errorDetail(_ error: Error) -> String {
        let system = error as NSError
        return "domain=\(system.domain) code=\(system.code)"
    }

    func begin() {
        guard state == .ready, UIApplication.shared.applicationState == .active else { return }
        start = clock.now
        bookmark = 0
        let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
        guard modes.contains("audio") else {
            fail("Installed app lacks its audio background mode.")
            return
        }
        play(from: 0)
    }

    func resume() {
        guard state == .paused, UIApplication.shared.applicationState == .active else { return }
        record("explicit-resume", "media-ms=\(Int(bookmark * 1000))")
        guard let index = cues.firstIndex(where: { $0.start <= bookmark && bookmark < $0.end }) else {
            // The timer may have applied ducking just before speech began.
            if nextCueIndex > 0, bookmark < cues[nextCueIndex - 1].start {
                play(from: bookmark, replaying: nextCueIndex - 1)
                return
            }
            play(from: bookmark)
            return
        }

        // Rewind only the media. Keep the workout clock at the pause bookmark
        // until playback reaches that position again.
        replayUntil = bookmark
        let start = max(0, cues[index].start - duckLead)
        record("cue-replay-requested", "cue=\(cues[index].name) seek-ms=\(milliseconds(start)) workout-ms=\(milliseconds(bookmark))")
        play(from: start, replaying: index)
    }

    private func play(from position: TimeInterval, replaying index: Int? = nil) {
        let next: AVAudioPlayer
        do {
            next = try AVAudioPlayer(contentsOf: file)
        } catch {
            record("audio-load-error", errorDetail(error))
            fail("The bundled audio could not be opened.")
            return
        }
        guard abs(next.duration - duration) < 0.001 else {
            record("audio-duration-mismatch", "duration-ms=\(milliseconds(next.duration))")
            fail("The bundled audio does not match the prepared cue schedule.")
            return
        }
        do {
            try audio.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            record("audio-session-configured", "category=playback mode=default options=mixWithOthers")
            try audio.setActive(true)
            audioActive = true
            record("audio-session-activated")
        } catch {
            record("audio-session-error", errorDetail(error))
            fail("Audio could not start.")
            return
        }

        next.delegate = self
        next.numberOfLoops = 0
        next.currentTime = position < next.duration ? position : 0
        player = next
        if let index {
            guard next.prepareToPlay(), next.currentTime < cues[index].start,
                  changeDucking(for: index, enabled: true, player: next), !missedCue else {
                fail("Unable to prepare the interrupted cue. Workout paused.")
                return
            }
            duckedCue = index
            nextCueIndex = index + 1
        }
        playbackStartPosition = next.currentTime
        playbackStart = clock.now
        nextCheckpoint = playbackStartPosition + 15
        guard next.play() else {
            fail("The audio player could not start.")
            return
        }
        state = .playing
        reason = ""
        record("playing", "media-ms=\(Int(next.currentTime * 1000)) duration-ms=\(Int(next.duration * 1000)) output-types=\(currentOutput)")
        monitorPlayback(next)
        guard state == .playing else { return }
        let timer = Timer(timeInterval: 0.05, repeats: true) { [weak self, weak next] timer in
            MainActor.assumeIsolated {
                if let self, let next {
                    self.monitorPlayback(next)
                } else {
                    timer.invalidate()
                }
            }
        }
        cueTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func milliseconds(_ seconds: TimeInterval) -> Int {
        Int((seconds * 1000).rounded())
    }

    private func seconds(_ duration: Duration) -> TimeInterval {
        let parts = duration.components
        return Double(parts.seconds) + Double(parts.attoseconds) / 1e18
    }

    private func monitorPlayback(_ current: AVAudioPlayer) {
        guard state == .playing, player === current else { return }
        // Allow the finish delegate to arrive before treating a stop as an interruption.
        guard current.isPlaying else {
            if let lastSample, seconds(lastSample.time.duration(to: clock.now)) > 0.75 {
                pauseForInterruption("Playback stopped")
            }
            return
        }
        let position = current.currentTime
        if let replayUntil, position >= replayUntil {
            self.replayUntil = nil
            record("cue-replay-caught-up", "media-ms=\(milliseconds(position)) workout-ms=\(milliseconds(lastPosition))")
        }
        let now = clock.now
        if let lastSample {
            let elapsed = seconds(lastSample.time.duration(to: now))
            let advance = position - lastSample.position
            if !continuityIssue, abs(advance - elapsed) > 0.25 {
                continuityIssue = true
                record("playback-clock-discrepancy", "media-ms=\(milliseconds(position)) advanced-ms=\(milliseconds(advance)) elapsed-ms=\(milliseconds(elapsed))")
                fail("Coaching audio lost timing. Workout paused.")
                return
            }
        }
        lastPosition = max(lastPosition, position)
        lastSample = (now, position)

        if position >= nextCheckpoint, let playbackStart {
            let drift = position - playbackStartPosition - seconds(playbackStart.duration(to: now))
            record("playback-checkpoint", "media-ms=\(milliseconds(position)) media-minus-wall-ms=\(milliseconds(drift)) playing=true")
            nextCheckpoint = position + 15
        }

        if let previous = duckedCue {
            guard position >= cues[previous].end + releasePadding else { return }
            guard changeDucking(for: previous, enabled: false, player: current) else {
                duckingDisabled = true
                _ = changeDucking(for: previous, enabled: false, player: current)
                fail("Normal music volume could not be verified. Workout paused.")
                return
            }
            duckedCue = nil
            return
        }

        guard nextCueIndex < cues.count else { return }
        let index = nextCueIndex
        if position >= cues[index].end {
            missedCue = true
            record("ducking-cue-missed", "cue=\(cues[index].name) media-ms=\(milliseconds(position))")
            fail("A coaching cue was missed. Workout paused.")
            return
        }
        guard position >= cues[index].start - duckLead else { return }
        guard changeDucking(for: index, enabled: true, player: current), !missedCue else {
            duckingDisabled = true
            fail("Unable to duck music in time for a coaching cue. Workout paused.")
            return
        }
        duckedCue = index
        nextCueIndex += 1
    }

    private func changeDucking(for index: Int, enabled: Bool, player: AVAudioPlayer) -> Bool {
        let cue = cues[index]
        let target = enabled ? cue.start - duckLead : cue.end + releasePadding
        let position = player.currentTime
        let direction = enabled ? "on" : "off"
        let detail = "cue=\(cue.name) request=\(direction) target-ms=\(milliseconds(target)) media-ms=\(milliseconds(position))"
        let began = clock.now
        var failure: String?
        do {
            // Keep the category, mode and activation state of the continuous player.
            let options: AVAudioSession.CategoryOptions = enabled ? [.mixWithOthers, .duckOthers] : [.mixWithOthers]
            try audio.setCategory(.playback, mode: .default, options: options)
        } catch {
            failure = errorDetail(error)
        }
        let latency = seconds(began.duration(to: clock.now))
        let after = player.currentTime
        if enabled, after >= cue.end { missedCue = true }
        let configured = audio.categoryOptions.contains(.duckOthers)
        // Allow for timer jitter and mixer response, and bound the pre-cue duck.
        duckLead = min(0.45, max(duckLead, latency + 0.10))
        let boundary = enabled ? cue.start : cue.end
        let snapshot = "\(detail) after-ms=\(milliseconds(after)) config-ms=\(milliseconds(latency)) after-minus-boundary-ms=\(milliseconds(after - boundary)) next-lead-ms=\(milliseconds(duckLead)) playing=\(player.isPlaying) configured-duck=\(configured) output-types=\(currentOutput)"
        if let failure {
            record("ducking-change-error", "\(snapshot) \(failure)")
            return false
        }
        guard configured == enabled else {
            record("ducking-option-mismatch", snapshot)
            return false
        }
        record("ducking-option-applied", snapshot)
        return true
    }

    private func retainPlayhead() {
        guard let player else { return }
        let position = max(lastPosition, player.currentTime)
        if position.isFinite && position > 0 && position < player.duration {
            bookmark = position
            lastPosition = position
        }
    }

    func pause() {
        guard state == .playing, let player else { return }
        guard player.isPlaying else {
            pauseForInterruption("Playback stopped")
            return
        }
        player.pause()
        retainPlayhead()
        state = .paused
        stopPlayback()
        record("paused-by-user", "media-ms=\(milliseconds(bookmark))")
    }

    private func pauseForInterruption(_ explanation: String) {
        guard state == .playing else { return }
        // iOS may stop the output before delivering the notification.
        // Never seek past the last observed frame or award time spent paused.
        if player?.isPlaying == true { retainPlayhead() }
        bookmark = max(bookmark, lastPosition)
        state = .paused
        reason = explanation
        stopPlayback()
        record("interruption-observed", explanation)
    }

    private func interruptionEnded() {
        if state == .paused { record("system-resumption-reported", "awaiting-explicit-action") }
    }

    private func fail(_ explanation: String) {
        if let player, player.isPlaying {
            player.pause()
            bookmark = lastPosition
        }
        state = .failed
        reason = explanation
        stopPlayback()
        record("guidance-failed", "\(explanation) resume-ms=\(Int(bookmark * 1000))")
    }

    func end() {
        guard state != .ended else { return }
        state = .ended
        stopPlayback()
        try? FileManager.default.removeItem(at: file)
        record("ended-by-user")
    }

    private func stopPlayback() {
        cueTimer?.invalidate()
        cueTimer = nil
        replayUntil = nil
        lastSample = nil
        duckedCue = nil
        if let player {
            player.delegate = nil
            player.stop()
        }
        player = nil
        guard audioActive else { return }
        audioActive = false
        do {
            try audio.setActive(false, options: [.notifyOthersOnDeactivation])
            record("audio-session-released")
        } catch {
            record("audio-release-error", errorDetail(error))
        }
    }

    func sceneChanged(_ phase: ScenePhase) {
        guard start != nil else { return }
        switch phase {
        case .inactive:
            if player?.isPlaying == true { retainPlayhead() }
            record("scene-inactive", "checkpoint-ms=\(Int(bookmark * 1000))")
        case .background:
            record("scene-background")
        case .active:
            let reported = player?.currentTime ?? 0
            record("scene-active", "player-position-ms=\(Int(reported * 1000))")
            guard state == .playing, let current = player else { return }
            // A finish delegate may be queued during foreground return. This
            // foreground-only check cannot start audio or unblock confirmation.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self, weak current] in
                guard let self, let current, self.state == .playing, self.player === current else { return }
                if !current.isPlaying { self.fail("Playback ended without a verified finish.") }
            }
        @unknown default:
            break
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ source: AVAudioPlayer, successfully flag: Bool) {
        DispatchQueue.main.async { [weak self, weak source] in
            guard let self, let source, self.state == .playing, self.player === source else { return }
            guard flag else {
                self.fail("The audio player reported an incomplete finish.")
                return
            }
            let elapsed = self.playbackStart.map { self.seconds($0.duration(to: self.clock.now)) } ?? 0
            self.record("audio-finish-reported", "duration-ms=\(self.milliseconds(source.duration)) start-media-ms=\(self.milliseconds(self.playbackStartPosition)) elapsed-ms=\(self.milliseconds(elapsed)) clock-discrepancy=\(self.continuityIssue)")
            guard !self.continuityIssue, !self.duckingDisabled, !self.missedCue,
                  self.nextCueIndex == self.cues.count, self.duckedCue == nil else {
                self.fail("The timed segment ended with an unverified cue or playback gap.")
                return
            }
            self.lastPosition = self.duration
            self.state = .finished
            self.stopPlayback()
            self.record("prepared-segment-finished", "manual-progression-owned-by-web-player")
        }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ source: AVAudioPlayer, error: Error?) {
        let system = error.map { $0 as NSError }
        let detail = system.map { "domain=\($0.domain) code=\($0.code)" } ?? ""
        DispatchQueue.main.async { [weak self, weak source] in
            guard let self, let source, self.state == .playing, self.player === source else { return }
            self.record("audio-decode-error", detail)
            self.fail("The coaching audio stopped.")
        }
    }
}
