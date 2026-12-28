// Permission checks are separate from WebView capture; never request on startup.
export function createAndroidMicrophoneCapture({ capture, permission }) {
  let pendingPermission = null;
  return async constraints => {
    if (!constraints?.audio) return capture(constraints);
    if (!pendingPermission) {
      pendingPermission = (async () => {
        let state = await permission.checkPermissions();
        if (state.microphone === 'prompt' || state.microphone === 'prompt-with-rationale') {
          state = await permission.requestPermissions();
        }
        if (state.microphone !== 'granted') throw new DOMException('Android microphone permission not granted', 'NotAllowedError');
      })().finally(() => { pendingPermission = null; });
    }
    await pendingPermission;
    try { return await capture(constraints); }
    catch (error) {
      if (error?.name === 'NotAllowedError') {
        const state = await permission.checkPermissions();
        if (state.microphone === 'granted') throw new DOMException('Audio device unavailable despite Android permission', 'NotReadableError');
      }
      throw error;
    }
  };
}
