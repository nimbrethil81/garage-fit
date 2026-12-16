import SwiftUI
import UIKit
import AVFoundation
import Capacitor
import WebKit

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        PickSetGoBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

private final class PickSetGoBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        installBuildInformation()
        bridge?.registerPluginInstance(WorkoutAudio())
        // Speech may use the host session while WebKit renders the cue clock.
        // Allow coexistence without activating or taking over WebKit's session.
        let audio = AVAudioSession.sharedInstance()
        do {
            try audio.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        } catch {
            NSLog("PickSetGo audio category setup failed: %@", error.localizedDescription)
        }
        NotificationCenter.default.addObserver(
            self, selector: #selector(sceneDeactivating(_:)),
            name: UIScene.willDeactivateNotification, object: nil
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(outputRouteChanged(_:)),
            name: AVAudioSession.routeChangeNotification, object: audio
        )
        if #available(iOS 27.0, *) {
            NotificationCenter.default.addObserver(
                self, selector: #selector(audioSessionBecameInactive(_:)),
                name: AVAudioSession.didBecomeInactiveNotification, object: audio
            )
        } else {
            NotificationCenter.default.addObserver(
                self, selector: #selector(audioSessionInterrupted(_:)),
                name: AVAudioSession.interruptionNotification, object: audio
            )
        }
    }

    private func installBuildInformation() {
        let bundle = Bundle.main
        guard let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
              let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String,
              let json = try? JSONEncoder().encode(["version": version, "build": build, "platform": "iOS"]) else { return }
        let source = "window.pickSetGoBuild = Object.freeze(\(String(decoding: json, as: UTF8.self)));"
        webView?.configuration.userContentController.addUserScript(
            WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
    }

    private func audioInterrupted(reason: UInt?) {
        guard viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive else {
            pauseForegroundWorkout("scene-inactive")
            return
        }
        // Only competing-session notifications can be ambiguous. Route loss,
        // unknown reasons and other explicit interruptions remain hard stops.
        guard reason == AVAudioSession.InterruptionReason.default.rawValue else {
            pauseForegroundWorkout("audio-interruption")
            return
        }
        webView?.evaluateJavaScript("window.pickSetGoNativeSafety?.verifyAudio()")
    }

    @objc nonisolated private func outputRouteChanged(_ note: Notification) {
        guard let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
        Task { @MainActor in self.pauseForegroundWorkout("audio-route-lost") }
    }

    @objc private func sceneDeactivating(_ note: Notification) {
        guard let scene = note.object as? UIWindowScene, scene === viewIfLoaded?.window?.windowScene else { return }
        pauseForegroundWorkout("scene-inactive")
    }

    private func pauseForegroundWorkout(_ reason: String) {
        webView?.evaluateJavaScript("window.pickSetGoNativeSafety?.interrupt('\(reason)')")
    }

    @available(iOS 27.0, *)
    @objc nonisolated private func audioSessionBecameInactive(_ note: Notification) {
        guard let context = note.userInfo?[AVAudioSession.deactivationContextKey]
            as? AVAudioSession.DeactivationContext, context.source == .system else { return }
        // WebKit manages playback and speech. Deactivation alone does not
        // establish that another app interrupted the foreground player.
        guard let reason = context.interruptionContext?.reason.rawValue else { return }
        Task { @MainActor in self.audioInterrupted(reason: reason) }
    }

    @objc nonisolated private func audioSessionInterrupted(_ note: Notification) {
        guard let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              type == AVAudioSession.InterruptionType.began.rawValue else { return }
        let reason = note.userInfo?[AVAudioSessionInterruptionReasonKey] as? UInt
        Task { @MainActor in self.audioInterrupted(reason: reason) }
    }
}
