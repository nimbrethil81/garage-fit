import Capacitor
import UIKit

@objc(WorkoutAudio)
public final class WorkoutAudio: CAPPlugin, CAPBridgedPlugin, @unchecked Sendable {
    public let identifier = "WorkoutAudio"
    public let jsName = "WorkoutAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "attach", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "command", returnType: CAPPluginReturnPromise)
    ]

    @MainActor private var documentID: String?
    @MainActor private var runID: String?
    @MainActor private var playback: PreparedWorkoutPlayback?
    @MainActor private var renderer: CoachingRenderer?

    @MainActor private func releaseRun() {
        renderer?.cancel()
        renderer = nil
        playback?.end()
        playback = nil
        runID = nil
    }

    @objc public func attach(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id = call.getString("document"), UUID(uuidString: id) != nil else {
                call.reject("Missing player identity.")
                return
            }
            if self.documentID != id { self.releaseRun() }
            self.documentID = id
            call.resolve()
        }
    }

    @objc public func command(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let document = call.getString("document"), document == self.documentID,
                  let id = call.getString("run"), UUID(uuidString: id) != nil,
                  let action = call.getString("action") else {
                call.reject("Inactive player document.")
                return
            }
            if action == "start" {
                guard self.runID == nil, let json = call.getString("track"), json.utf8.count <= 512_000,
                      let track = try? JSONDecoder().decode(CoachingTrack.self, from: Data(json.utf8)),
                      track.valid, UIApplication.shared.applicationState == .active else {
                    call.reject("Cannot prepare this audio segment.")
                    return
                }
                self.runID = id
                let renderer = CoachingRenderer(plan: track)
                self.renderer = renderer
                let file = FileManager.default.temporaryDirectory.appendingPathComponent("PSG-\(id).wav")
                do {
                    let manifest = try await renderer.render(to: file)
                    guard self.runID == id, self.renderer === renderer,
                          UIApplication.shared.applicationState == .active else { throw CancellationError() }
                    self.renderer = nil
                    let playback = PreparedWorkoutPlayback(file: file, manifest: manifest)
                    self.playback = playback
                    playback.begin()
                } catch {
                    try? FileManager.default.removeItem(at: file)
                    if self.runID == id { self.releaseRun() }
                    call.reject("Unable to prepare coaching audio.")
                    return
                }
            }
            guard self.runID == id else { call.reject("Inactive audio segment."); return }
            if action == "end" {
                self.releaseRun()
                call.resolve(["run": id, "status": "ended"])
                return
            }
            guard let playback = self.playback else { call.reject("Audio is preparing."); return }
            switch action {
            case "pause": playback.pause()
            case "resume": playback.resume()
            case "start", "status": break
            default: call.reject("Unknown audio command."); return
            }
            call.resolve([
                "run": id, "status": playback.state.rawValue, "position": playback.position,
                "replayingCue": playback.replayingCue, "reason": playback.reason
            ])
        }
    }
}
