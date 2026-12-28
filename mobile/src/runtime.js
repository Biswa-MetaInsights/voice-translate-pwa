import { Capacitor, registerPlugin } from '@capacitor/core';
import { createMobileFetch } from './network.js';
import { sharedAudioFile, applySharedFile } from './share.js';
import { createShareReceiver } from './share-receiver.js';
import { prepareMobilePresentation, mobileIcon } from './presentation.js';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { expiredExports, exportMp3 } from './export.js';
import './style.css';
import { installMobilePrivacy } from './privacy.js';
const share = registerPlugin('VoiceNoteShare');
const microphoneAccess = registerPlugin('MicrophoneAccess');
// Request the Android runtime permission only when capture was explicitly requested.
// Capacitor's WebChromeClient still controls the subsequent WebView media grant.
function installAndroidMicrophoneAccess() {
  if (Capacitor.getPlatform() !== 'android' || !navigator.mediaDevices?.getUserMedia) return;
  const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  let pendingPermission = null;
  navigator.mediaDevices.getUserMedia = async constraints => {
    if (!constraints?.audio) return capture(constraints);
    if (!pendingPermission) {
      pendingPermission = (async () => {
        let state = await microphoneAccess.checkPermissions();
        if (state.microphone === 'prompt' || state.microphone === 'prompt-with-rationale') {
          state = await microphoneAccess.requestPermissions();
        }
        if (state.microphone !== 'granted') throw new DOMException('Android microphone permission not granted', 'NotAllowedError');
      })().finally(() => { pendingPermission = null; });
    }
    await pendingPermission;
    try { return await capture(constraints); }
    catch (error) {
      if (error?.name === 'NotAllowedError') {
        const state = await microphoneAccess.checkPermissions();
        if (state.microphone === 'granted') throw new DOMException('Audio device unavailable despite Android permission', 'NotReadableError');
      }
      throw error;
    }
  };
}
const originalFetch = window.fetch.bind(window);
async function clearExpiredExports() {
  try {
    const { files } = await Filesystem.readdir({ directory: Directory.Cache, path: 'voice-translator-exports' });
    await Promise.all(expiredExports(files).map(file => Filesystem.deleteFile({ directory: Directory.Cache, path: 'voice-translator-exports/' + file.name })));
  } catch { /* The export directory does not exist before the first export. */ }
}
async function installNativeExport() {
  if (!Capacitor.isNativePlatform()) return;
  await clearExpiredExports();
  let exporting = false;
  document.addEventListener('click', async event => {
    const anchor = event.target.closest?.('a[download]');
    if (!anchor || !anchor.href.startsWith('blob:')) return;
    event.preventDefault();
    if (exporting) return;
    exporting = true;
    const status = document.getElementById('mp3Status');
    try {
      const blob = await (await originalFetch(anchor.href)).blob();
      await exportMp3(blob, { filesystem: Filesystem, share: Share, cache: Directory.Cache,
        encode: file => new Promise((resolve, reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(new Error('Could not prepare this MP3.')); reader.readAsDataURL(file);
        }) });
      if (status) status.textContent = 'Choose where to save or share your MP3. Temporary export copies are removed after ten minutes when the app next runs.';
    } catch { if (status) status.textContent = 'MP3 sharing was cancelled or unavailable. Try a shorter conversation and tap Save conversation MP3 to retry.'; }
    finally { exporting = false; }
  }, true);
  setInterval(() => { void clearExpiredExports(); }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void clearExpiredExports(); });
}
let receiver = null;
let shareListener = null;
let sharingUnavailable = false;
function showShareError() {
  const status = document.getElementById('voiceNoteStatus');
  if (status) status.textContent = 'Direct sharing is unavailable. Select one supported audio note smaller than 4 MB using the file picker.';
}
export function showStartupError() {
  const main = document.createElement('main'), title = document.createElement('h1'), text = document.createElement('p'), retry = document.createElement('button');
  title.textContent = 'VoiceTranslator could not start';
  text.textContent = 'Please reopen the app or contact metainsights.bv@gmail.com for an updated test build.';
  retry.textContent = 'Try again'; retry.onclick = () => location.reload();
  main.append(title, text, retry); document.body.replaceChildren(main);
}
export async function receivePendingAudio(ready = false) {
  if (sharingUnavailable) { showShareError(); return; }
  if (!receiver) return;
  return ready === true ? receiver.activate() : receiver.notify();
}
function showMobileNetworkFailure({ status }) {
  let banner = document.getElementById('mobile-network-error');
  if (!banner) {
    banner = document.createElement('aside');
    banner.id = 'mobile-network-error';
    banner.setAttribute('role', 'alert');
    banner.style.cssText = 'margin:12px auto;padding:12px;max-width:560px;border:1px solid #b45309;border-radius:12px;background:#fff7ed;color:#78350f;display:flex;gap:12px;align-items:center;';
    const message = document.createElement('span');
    message.style.flex = '1';
    const close = document.createElement('button');
    close.type = 'button'; close.textContent = 'Dismiss';
    close.addEventListener('click', () => banner.remove());
    banner.append(message, close);
    document.body.prepend(banner);
  }
  banner.firstElementChild.textContent = status === 503
    ? 'The mobile service is temporarily unavailable (503). Please try again later.'
    : status === 429 ? 'The mobile service is busy (429). Please wait before retrying.'
    : status === 401 || status === 403 ? 'Mobile service access was denied. Contact support.'
    : status === 0 ? 'Could not reach the mobile service. Check your connection or retry; contact support if it persists.'
    : 'A mobile service request failed (' + status + '). Please try again.';
}
export async function initializeMobile() {
  // A restored page has already disposed its native listeners and sensitive
  // session state. Recreate it rather than leave stale controls after Back.
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  const response = await originalFetch('/mobile-config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('This mobile build is missing its backend configuration.');
  const { backend } = await response.json();
  window.fetch = createMobileFetch({ backend, localOrigin: location.protocol + '//' + location.host, fetchImpl: originalFetch, onFailure: showMobileNetworkFailure });
  // Mobile-specific controls only; the PWA source and behavior are not modified.
  document.querySelectorAll('a[href="/voice-note.html"]').forEach(a => a.removeAttribute('target'));
  document.querySelectorAll('.installLink, .installSteps, .installMore, .feedbackForm').forEach(e => e.hidden = true);
  installAndroidMicrophoneAccess();
  prepareMobilePresentation();
  const nav = document.createElement('nav'); nav.className = 'mobile-tabs'; nav.setAttribute('aria-label', 'App sections');
  for (const [href, text, icon] of [['/', 'Speak', 'microphone'], ['/voice-note.html', 'Voice notes', 'note']]) {
    const a = document.createElement('a'); a.href = href;
    const label = document.createElement('span'); label.textContent = text;
    a.append(mobileIcon(icon), label);
    if ((href === '/' && location.pathname === '/') || href === location.pathname) a.setAttribute('aria-current', 'page');
    nav.append(a);
  }
  document.body.append(nav);
  installMobilePrivacy();
  await installNativeExport();
  if (Capacitor.getPlatform() === 'android') {
    receiver = createShareReceiver({
      plugin: share,
      isNoteScreen: () => location.pathname.endsWith('/voice-note.html'),
      navigateToNote: () => location.assign('/voice-note.html'),
      selectFile: payload => applySharedFile(sharedAudioFile(payload), document.getElementById('voiceNoteFile')),
      showError: showShareError,
    });
    try {
      shareListener = await share.addListener('shareAvailable', () => { void receivePendingAudio(); });
      if (!location.pathname.endsWith('/voice-note.html')) await receivePendingAudio();
    } catch {
      // Optional native receiving must not prevent live translation from starting.
      sharingUnavailable = true; receiver.dispose(); showShareError();
    }
    window.addEventListener('pagehide', () => {
      receiver?.dispose();
      void shareListener?.remove().catch(() => {});
    }, { once: true });
  }
  // Keep sensitive sessions in the foreground. Existing pagehide handlers clear
  // voice notes; a device lock pauses capture via its established stop control.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    const mic = document.getElementById('mic');
    if (mic?.classList.contains('listening')) mic.click();
    document.getElementById('cancelNote')?.click();
    document.getElementById('stopNotePlayback')?.click();
  });
}
