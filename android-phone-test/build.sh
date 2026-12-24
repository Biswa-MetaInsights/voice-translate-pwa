#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
SDK="$ANDROID_HOME/platforms/android-36/android.jar"
BT="$ANDROID_HOME/build-tools/36.0.0"
mkdir -p build/src/eu/voicetranslator/test build/res/drawable build/classes build/dex
cat > build/AndroidManifest.xml <<'EOF'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="eu.voicetranslator.test" android:versionCode="1" android:versionName="1.0-phone-test">
 <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
 <uses-permission android:name="android.permission.INTERNET"/>
 <uses-permission android:name="android.permission.RECORD_AUDIO"/>
 <uses-feature android:name="android.hardware.microphone" android:required="false"/>
 <application android:label="VoiceTranslator Test" android:icon="@drawable/ic_launcher" android:allowBackup="false" android:usesCleartextTraffic="false" android:theme="@android:style/Theme.Material.Light.NoActionBar">
  <activity android:name=".MainActivity" android:exported="true" android:configChanges="orientation|screenSize|keyboardHidden">
   <intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
  </activity>
 </application>
</manifest>
EOF
cat > build/res/drawable/ic_launcher.xml <<'EOF'
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
 <path android:fillColor="#087F79" android:pathData="M0,0 L108,0 L108,108 L0,108 Z"/>
 <path android:fillColor="#FFFFFF" android:pathData="M54,23 C46,23 40,29 40,37 L40,54 C40,62 46,68 54,68 C62,68 68,62 68,54 L68,37 C68,29 62,23 54,23 Z"/>
 <path android:strokeColor="#FFFFFF" android:strokeWidth="5" android:strokeLineCap="round" android:fillColor="#00000000" android:pathData="M31,51 L31,55 C31,68 41,77 54,77 C67,77 77,68 77,55 L77,51 M54,77 L54,87 M44,87 L64,87"/>
</vector>
EOF
cat > build/src/eu/voicetranslator/test/MainActivity.java <<'EOF'
package eu.voicetranslator.test;
import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.util.Arrays;

public final class MainActivity extends Activity {
    private static final String HOME = "https://voicetranslator.eu/";
    private WebView web;
    private PermissionRequest pendingMic;
    private ValueCallback<Uri[]> pendingFile;
    private boolean errorShowing;
    private static boolean trusted(Uri uri) {
        if (uri == null) return false;
        String host = uri.getHost();
        return "https".equals(uri.getScheme()) &&
            ("voicetranslator.eu".equalsIgnoreCase(host) ||
             "www.voicetranslator.eu".equalsIgnoreCase(host)) &&
            (uri.getPort() == -1 || uri.getPort() == 443) && uri.getUserInfo() == null;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                         insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        web = new WebView(this);
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri uri = request.getUrl();
                if (trusted(uri)) return false;
                if ("https".equals(uri.getScheme()) || "mailto".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (Exception e) { Toast.makeText(MainActivity.this,"Cannot open link",Toast.LENGTH_SHORT).show(); }
                }
                return true;
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame() && !errorShowing && !isFinishing()) {
                    errorShowing = true;
                    new AlertDialog.Builder(MainActivity.this).setTitle("Connection unavailable")
                        .setMessage("Check your internet connection and try again.")
                        .setPositiveButton("Retry", (d,w) -> web.loadUrl(HOME))
                        .setNegativeButton("Close", (d,w) -> finish())
                        .setOnDismissListener(d -> errorShowing = false).show();
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    if (!trusted(request.getOrigin()) ||
                        !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                        request.deny(); return;
                    }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        if (pendingMic != null) { request.deny(); return; }
                        pendingMic = request;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 10);
                    }
                });
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingMic == request) pendingMic = null;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (!trusted(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) {
                    cb.onReceiveValue(null); return true;
                }
                if (pendingFile != null) pendingFile.onReceiveValue(null);
                pendingFile = cb;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("audio/*");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try { startActivityForResult(i, 11); }
                catch (Exception e) { pendingFile.onReceiveValue(null); pendingFile = null; }
                return true;
            }
        });
        web.setDownloadListener((url, agent, disposition, mime, size) -> {
            Toast.makeText(this,"For file exports, open VoiceTranslator in Chrome.",Toast.LENGTH_LONG).show();
        });
        root.addView(web, new FrameLayout.LayoutParams(-1,-1));
        setContentView(root);
        web.loadUrl(HOME);
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != 10 || pendingMic == null) return;
        PermissionRequest request = pendingMic; pendingMic = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED && trusted(request.getOrigin()))
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else request.deny();
    }
    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        if (requestCode == 11 && pendingFile != null) {
            Uri uri = data == null ? null : data.getData();
            pendingFile.onReceiveValue(resultCode == RESULT_OK && uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
            pendingFile = null;
        }
    }
    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
    @Override protected void onDestroy() {
        if (pendingMic != null) { pendingMic.deny(); pendingMic = null; }
        if (pendingFile != null) { pendingFile.onReceiveValue(null); pendingFile = null; }
        if (web != null) { web.stopLoading(); web.destroy(); }
        super.onDestroy();
    }
}
EOF
"$BT/aapt2" compile --dir build/res -o build/res.zip
"$BT/aapt2" link -I "$SDK" --manifest build/AndroidManifest.xml -o build/base.apk build/res.zip
javac --release 8 -classpath "$SDK" -d build/classes build/src/eu/voicetranslator/test/MainActivity.java
"$BT/d8" --min-api 26 --lib "$SDK" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../base.apk classes.dex)
"$BT/zipalign" -f -p 4 build/base.apk build/aligned.apk
keytool -genkeypair -keystore build/test-only.jks -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=VoiceTranslator Test,O=MetaInsights BV,C=BE" -noprompt
"$BT/apksigner" sign --ks build/test-only.jks --ks-pass pass:android --key-pass pass:android --out build/VoiceTranslator-phone-test.apk build/aligned.apk
"$BT/apksigner" verify --verbose --print-certs build/VoiceTranslator-phone-test.apk
"$BT/zipalign" -c -p 4 build/VoiceTranslator-phone-test.apk
"$BT/aapt" dump badging build/VoiceTranslator-phone-test.apk | tee build/apk-metadata.txt
(cd build && sha256sum VoiceTranslator-phone-test.apk > SHA256SUMS.txt)
