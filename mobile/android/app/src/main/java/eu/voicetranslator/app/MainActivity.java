package eu.voicetranslator.app;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(VoiceNoteSharePlugin.class);
        registerPlugin(MicrophoneAccessPlugin.class);
        super.onCreate(state);
    }
}
