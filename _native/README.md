# PickSetGo personal iOS build

Build 5 uses the shared workout engine. This directory is excluded from the default Jekyll site by its leading underscore. Keep it out of any alternative site publishing pipeline. No changes to the browser build are needed.

From a clean checkout of the desired commit, with Python 3.9+, Git, tar and Node 22+:

    cd _native
    python3 prepare-capacitor.py
    python3 assemble-native.py
    python3 verify-native.py
    open ios/App/App.xcodeproj

The first command also accepts `--archive PATH` to an offline copy of the pinned npm tarball. Assembly and verification default to the enclosing checkout's committed `HEAD`; an old `_native/upstream` clone has no effect unless deliberately supplied with `--source PATH` on both commands. The shared web assets and focused tests come from committed Git files. The adapter patch, native scripts and Swift project come from the native checkout's working tree. Restage after changing the selected revision or adapter; don't edit the generated `public` directory.

The `sharedRevision` in `native-dependencies.json` records the original Build 5 baseline. To compare against it, pass its SHA as a positional argument to **both** assembly and verification. Verification resolves its expected revision from Git independently of the staged bundle. Xcode checks the same revision before packaging, on every build. To package a deliberately selected historical revision, set the Xcode build setting `PICKSETGO_NATIVE_REVISION` to the same SHA. If you chose a different shared checkout, also set `PICKSETGO_NATIVE_SOURCE` to its absolute path. Omit both for normal builds and restage back to `HEAD` after comparing.

The adapter currently applies `native-overlay/index.patch` to the staged `index.html` and `js/workouts-ui.js`. Keep the workout engine, manual confirmation, Coach credit, history and backup handling shared. Recheck the adapter whenever player timing or callbacks change. A patch conflict must stop the build.

Supported timed playback with the phone locked is not the same as closing the app or its page. On native page closure the adapter interrupts ordinary guidance or releases native playback, and bypasses the shared browser `pagehide` checkpoint, including for Coach EMOM and density sections. Return to the player to reconcile progress and use **Exit** to save recorded work explicitly. Force-quit or unexpected termination can lose unreconciled progress. The app does not infer repetitions, mark work complete or change Coach credit on page closure.

For device signing use Xcode (baseline Xcode 27.2) and an ignored ios/App/LocalSigning.xcconfig containing DEVELOPMENT_TEAM = YOUR_TEAM_ID. Use the PickSetGo Personal Beta scheme. Preserve the original team, bundle ID and capacitor://localhost origin for updates. Increment the build number for a new device release. Before installation verify a separate backup and record History and Coach state. Update in place, check persistence after relaunch, and test locked timed playback, music, interruption, manual confirmation and exit. Never commit signing material, personal data or device logs.
