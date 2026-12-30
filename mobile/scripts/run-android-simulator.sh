#!/usr/bin/env bash
# Run from mobile/android while the CI emulator is still alive.
set -uo pipefail

# Avoid racing the first WebView launch with emulator/system initialization.
adb wait-for-device || exit 1
for attempt in $(seq 1 60); do
    if [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ] && adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME >/dev/null 2>&1; then
        break
    fi
    if [ "$attempt" -eq 60 ]; then
        echo "Android framework did not become ready" >&2
        exit 1
    fi
    sleep 2
done
adb shell input keyevent KEYCODE_WAKEUP || exit 1
adb shell wm dismiss-keyguard || exit 1

test_status=0
./gradlew --init-script ../scripts/ci-repositories.init.gradle :app:connectedDebugAndroidTest -Pandroid.injected.androidTest.leaveApksInstalledAfterRun=true --console=plain || test_status=$?

# Collect synthetic-content screenshots even when a later test fails.
mkdir -p app/build/reports/simulator-evidence
# This ephemeral emulator contains only synthetic test data and no credentials.
# Capture crash categories, without collecting general device/application logs.
adb logcat -d -v brief AndroidRuntime:E chromium:E '*:S' > app/build/reports/simulator-evidence/android-runtime.txt || test_status=1
# Preserve the actual crash buffer for native renderer/process exits as well.
adb logcat -b crash -d -v threadtime > app/build/reports/simulator-evidence/android-crash.txt || test_status=1
if adb shell test -d /sdcard/Android/data/eu.voicetranslator.app/files/simulator-evidence; then
    adb pull /sdcard/Android/data/eu.voicetranslator.app/files/simulator-evidence/. app/build/reports/simulator-evidence/ || test_status=1
fi

exit "$test_status"
