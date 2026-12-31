import { translateVoiceNote, translateVoiceNoteTranscript, voiceNoteClipboardText } from './voice-note-client.js';
import { voiceNoteMime, VOICE_NOTE_LANGUAGES, VOICE_NOTE_MAX_BYTES } from '../lib/voice-note-format.js';
import { splitPhrases } from './translation-client.js';
const el = id => document.getElementById(id);
const status = text => { el('voiceNoteStatus').textContent = text; };
const translatedAudio = el('translatedNoteAudio');
const audioParts = el('noteAudioPart');
const listenButton = el('playNoteTranslation');
let audioURLs = [], noteResult = null;
let selectedFile = null, originalURL = '', controller = null, playbackController = null, generation = 0, selectedLanguage = '', translatedText = '', reviewRequired = false;
for (const [code, name] of Object.entries(VOICE_NOTE_LANGUAGES)) {
  for (const id of ['voiceNoteSource','voiceNoteTarget']) { const o = document.createElement('option'); o.value = code; o.textContent = name; el(id).append(o); }
}
const auto = document.createElement('option'); auto.value = 'auto'; auto.textContent = 'Auto-detect'; el('voiceNoteSource').append(auto);
el('voiceNoteSource').value = 'ar-SA'; el('voiceNoteTarget').value = 'en-US';
function playbackStatus(text) {
  const message = el('notePlaybackStatus');
  message.textContent = text;
  message.hidden = !text;
}
function resetPlayback() {
  playbackController?.abort(); playbackController = null;
  translatedAudio.pause(); translatedAudio.removeAttribute('src'); translatedAudio.load(); translatedAudio.hidden = true;
  for (const url of audioURLs) URL.revokeObjectURL(url);
  audioURLs = [];
  audioParts.replaceChildren();
  el('noteAudioParts').hidden = true;
  listenButton.hidden = true;
  listenButton.disabled = false;
  playbackStatus('');
}
function invalidate() {
  generation++; controller?.abort(); controller = null; resetPlayback();
  noteResult = null; translatedText = ''; reviewRequired = false; el('noteTranscript').textContent = ''; el('noteTranslation').textContent = ''; el('noteResults').hidden = true;
  el('translationHeading').textContent = 'Translation';
  el('noteTranslationReview').hidden = true; el('noteTranslationReview').textContent = '';
  el('copyNoteTranslation').disabled = true;
  el('copyNoteTranslation').textContent = 'Copy translation';
  el('cancelNote').hidden = true; refresh();
}
function refresh() {
  el('translateNote').disabled = !selectedFile || !el('voiceNoteConsent').checked || Boolean(controller);
  el('translateNote').textContent = noteResult?.failedSections.length ? 'Retry missing sections' : 'Translate voice note';
  el('clearNote').disabled = !selectedFile;
}
function clearNote(preserveInput = false) {
  invalidate(); selectedFile = null; if (preserveInput !== true) el('voiceNoteFile').value = ''; el('voiceNoteConsent').checked = false;
  const audio = el('originalNoteAudio'); audio.pause(); audio.removeAttribute('src'); audio.load(); audio.hidden = true;
  if (originalURL) URL.revokeObjectURL(originalURL); originalURL = '';
  el('selectedNote').textContent = 'No voice note selected.'; status('Choose a voice note to begin.'); refresh();
}
async function selectFile(file) {
  clearNote(true); if (!file) return;
  const version = generation;
  try {
    if (!file.size || file.size > VOICE_NOTE_MAX_BYTES) throw new Error('Choose a voice note smaller than 4 MB.');
    const mime = voiceNoteMime(new Uint8Array(await file.slice(0, 512).arrayBuffer()), file.size);
    if (version !== generation) return;
    // A generic name avoids sending the personal filename to the server.
    selectedFile = new File([file], 'voice-note', { type: mime });
    el('selectedNote').textContent = `${file.name || 'Shared voice note'} · ${(file.size / 1_000_000).toFixed(2)} MB`;
    originalURL = URL.createObjectURL(selectedFile); el('originalNoteAudio').src = originalURL; el('originalNoteAudio').hidden = false;
    status('Ready. Choose the languages and confirm audio processing.'); refresh();
  } catch (error) { status(error.message); }
}
el('voiceNoteFile').addEventListener('change', e => { void selectFile(e.target.files?.[0]); });
el('voiceNoteConsent').addEventListener('change', () => {
  if (!el('voiceNoteConsent').checked) { invalidate(); status('Processing cancelled. Confirm again to translate.'); } refresh();
});
for (const id of ['voiceNoteSource','voiceNoteTarget']) el(id).addEventListener('change', () => { invalidate(); status('Language changed. Tap Translate voice note to translate again.'); });
el('clearNote').addEventListener('click', clearNote);
el('cancelNote').addEventListener('click', () => {
  if (noteResult?.failedSections.length) { generation++; controller?.abort(); controller = null; el('cancelNote').hidden = true; refresh(); status('Retry cancelled. Previously translated sections are preserved.'); }
  else { invalidate(); status('Cancelled. Your selected note is ready to try again.'); }
});
el('translateNote').addEventListener('click', async () => {
  if (!selectedFile || !el('voiceNoteConsent').checked) return;
  const previous = noteResult?.failedSections.length ? noteResult : null;
  if (!previous) invalidate();
  const version = ++generation; controller = new AbortController(); refresh(); el('cancelNote').hidden = false;
  const sourceLanguage = el('voiceNoteSource').value, targetLanguage = el('voiceNoteTarget').value;
  try {
    const options = { sourceLanguage, targetLanguage, consent: true, signal: controller.signal,
      onStage: text => { if (version === generation) status(text); },
      onTranscript: text => { if (version === generation) { el('noteResults').hidden = false; el('noteTranscript').textContent = text; } },
    };
    const result = previous ? await translateVoiceNoteTranscript(previous.transcript, { ...options, previous }) : await translateVoiceNote(selectedFile, options);
    if (version !== generation) return;
    noteResult = result;
    translatedText = result.translation; selectedLanguage = targetLanguage; reviewRequired = result.needsReview === true;
    el('noteResults').hidden = false; el('noteTranslation').textContent = translatedText || 'Translation unavailable. Retry missing sections to try again without uploading the audio.';
    el('translationHeading').textContent = `${reviewRequired ? 'Draft translation' : 'Translation'} · ${VOICE_NOTE_LANGUAGES[targetLanguage]}`;
    const review = el('noteTranslationReview');
    review.hidden = !reviewRequired;
    review.textContent = [result.failedSections.length ? 'Incomplete translation. Missing sections: ' + result.failedSections.join(', ') + '. Retry missing sections.' : '', result.reviewSections.length ? 'Unclear speech in sections: ' + result.reviewSections.join(', ') + '.' : '', reviewRequired ? 'Check the original audio, especially names, dates, numbers and instructions.' : ''].filter(Boolean).join(' ');
    el('copyNoteTranslation').disabled = !translatedText.trim();
    el('copyNoteTranslation').textContent = reviewRequired ? 'Copy draft with warning' : 'Copy translation';
    listenButton.hidden = reviewRequired || !translatedText;
    el('resultTitle').focus();
    status(result.failedSections.length ? 'Translation incomplete. Retry missing sections without uploading again.' : reviewRequired ? 'Draft translation available. Review the unclear sections before relying on it.' : 'Translation ready. Review the important details against the original voice note.');
  } catch (error) {
    if (version === generation) {
      status(error.name === 'AbortError' ? 'Processing cancelled. You can try again.' : error.message);
      if (!previous && !el('noteResults').hidden) el('noteTranslation').textContent = 'Translation unavailable. Your original transcript is preserved. Tap Translate voice note to retry.';
    }
  } finally { if (version === generation) { controller = null; el('cancelNote').hidden = true; refresh(); } }
});
el('copyNoteTranslation').addEventListener('click', async () => {
  const text = voiceNoteClipboardText(translatedText, reviewRequired);
  if (!text) return;
  try { await navigator.clipboard.writeText(text); status(reviewRequired ? 'Draft translation copied with review warning.' : 'Translation copied.'); }
  catch {
    const field = document.createElement('textarea'); field.value = text; field.readOnly = true;
    field.setAttribute('aria-label', 'Translation with review warning'); el('noteTranslation').after(field); field.select();
    let copied = false; try { copied = document.execCommand('copy'); } catch {}
    if (copied) { field.remove(); status('Translation copied.'); }
    else { field.addEventListener('blur', () => field.remove(), { once: true }); status('Select and copy the text in the field.'); }
  }
});
async function playPart(index) {
  audioParts.value = String(index);
  translatedAudio.src = audioURLs[index];
  try {
    await translatedAudio.play();
  } catch (error) {
    // Safari can require a fresh tap after preparing the audio or changing parts.
    if (!translatedAudio.hidden && error.name === 'NotAllowedError') playbackStatus('Tap Play to listen.');
  }
}
translatedAudio.addEventListener('play', () => playbackStatus(''));
translatedAudio.addEventListener('error', () => {
  if (!translatedAudio.hidden) playbackStatus('This audio could not be played. You can still read the translation.');
});
translatedAudio.addEventListener('ended', () => {
  const next = Number(audioParts.value) + 1;
  if (next < audioURLs.length) void playPart(next);
  else if (audioURLs.length > 1) {
    audioParts.value = '0';
    translatedAudio.src = audioURLs[0];
  }
});
audioParts.addEventListener('change', () => { void playPart(Number(audioParts.value)); });
listenButton.addEventListener('click', async () => {
  if (reviewRequired || !translatedText || playbackController || audioURLs.length) return;
  const playback = new AbortController();
  playbackController = playback;
  listenButton.disabled = true;
  playbackStatus('Preparing translated audio…');
  const clips = [];
  try {
    for (const text of splitPhrases(translatedText, 2400)) {
      const response = await fetch('/api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, language: selectedLanguage }),
        signal: AbortSignal.any([playback.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) throw new Error('Audio unavailable');
      const clip = await response.blob();
      playback.signal.throwIfAborted();
      clips.push(clip);
    }
    audioURLs = clips.map(clip => URL.createObjectURL(clip));
    for (let index = 0; index < audioURLs.length; index++) {
      audioParts.add(new Option(`Part ${index + 1} of ${audioURLs.length}`, String(index)));
    }
    el('noteAudioParts').hidden = audioURLs.length < 2;
    translatedAudio.hidden = false;
    listenButton.hidden = true;
    playbackStatus('');
    void playPart(0);
  } catch {
    if (!playback.signal.aborted) playbackStatus('Translated audio is unavailable. Tap Listen to try again.');
  } finally {
    if (playbackController === playback) {
      playbackController = null;
      listenButton.disabled = false;
    }
  }
});
window.addEventListener('pagehide', clearNote);
async function receiveShare() {
  const hash = new URLSearchParams(location.hash.slice(1)), token = hash.get('share');
  const sharedError = hash.get('share-error');
  if (!token && !sharedError) return;
  history.replaceState(null, '', location.pathname);
  if (sharedError || !('serviceWorker' in navigator)) { status('The shared file could not be opened. Save the note and choose the audio file here.'); return; }
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Sharing is unavailable. Save the note and choose the file here.')), 4000)),
    ]);
    const file = await new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => { channel.port1.close(); reject(new Error('Sharing timed out. Save the note and select the audio file here.')); }, 4000);
      channel.port1.onmessage = e => { clearTimeout(timer); channel.port1.close(); e.data?.file ? resolve(e.data.file) : reject(new Error('The shared note expired. Share it again or select the saved file.')); };
      reg.active.postMessage({ type: 'voice-note-share', token }, [channel.port2]);
    });
    await selectFile(file);
  } catch (error) { status(error.message); }
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(() => receiveShare()).catch(() => status('You can choose a saved voice note here. Direct sharing is unavailable.'));
}
