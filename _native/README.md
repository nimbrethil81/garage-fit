# PickSetGo personal iOS build

Build 5 uses the shared workout engine. This directory is excluded from the default Jekyll site by its leading underscore. Keep it out of any alternative site publishing pipeline. No changes to the browser build are needed.

From a clean checkout of the desired commit, with Python 3.9+, Git, tar and Node 22+:

    cd _native
    python3 prepare-capacitor.py
    python3 assemble-native.py
    python3 verify-native.py
    open ios/App/App.xcodeproj

The first command also accepts --archive PATH to an offline copy of the pinned npm tarball. The assembler defaults to committed HEAD. The sharedRevision in native-dependencies.json records the original Build 5 baseline. Pass that SHA to assemble-native.py for a baseline comparison with the original adapter. Reassemble and verify after changing source or switching branches. Do not edit the generated public directory.

The adapter currently applies native-overlay/index.patch to the staged index.html and js/workouts-ui.js. Keep the workout engine, manual confirmation, Coach credit, history and backup handling shared. Recheck the adapter whenever player timing or callbacks change. A patch conflict must stop the build. The native scripts and Swift playback handle audio and lifecycle events. Interactive sections may require foreground input. Return to the player to reconcile progress before force-quitting.

For device signing use Xcode (baseline Xcode 27.2) and an ignored ios/App/LocalSigning.xcconfig containing DEVELOPMENT_TEAM = YOUR_TEAM_ID. Use the PickSetGo Personal Beta scheme. Preserve the original team, bundle ID and capacitor://localhost origin for updates. Increment the build number for a new device release. Before installation verify a separate backup and record History and Coach state. Update in place, check persistence after relaunch, and test locked timed playback, music, interruption, manual confirmation and exit. Never commit signing material, personal data or device logs.
