package eu.voicetranslator.app;

import android.Manifest;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/** Explicit native permission state; Capacitor supplies checkPermissions/requestPermissions.
 * No recording, permission bypass, or permission request at startup. */
@CapacitorPlugin(name = "MicrophoneAccess", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
})
public class MicrophoneAccessPlugin extends Plugin {}
