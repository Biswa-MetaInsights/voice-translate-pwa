import { voiceNoteMime, VOICE_NOTE_MAX_BYTES, VOICE_NOTE_LANGUAGES } from '../lib/voice-note-format.js';
import { requestTranslation, splitPhrases } from './translation-client.js';
export async function translateVoiceNote(file, { sourceLanguage = 'ar-SA', targetLanguage = 'en-US', consent = false, signal, onStage = () => {}, onTranscript = () => {}, fetchImpl = fetch, translate = requestTranslation } = {}) {
  if (!consent) throw new Error('Confirm audio processing before translating.');
  if (!Object.hasOwn(VOICE_NOTE_LANGUAGES, targetLanguage) || (sourceLanguage !== 'auto' && !Object.hasOwn(VOICE_NOTE_LANGUAGES, sourceLanguage))) throw new Error('Choose a supported language.');
  if (!file || !file.size || file.size > VOICE_NOTE_MAX_BYTES) throw new Error('Choose an audio file smaller than 4 MB.');
  signal?.throwIfAborted();
  const header = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  const mime = voiceNoteMime(header, file.size);
  onStage('Transcribing the voice note…');
  const controller = new AbortController(), combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), 40_000);
  let result;
  try {
    const r = await fetchImpl('/api/transcribe-audio', { method: 'POST', headers: { 'Content-Type': mime, 'X-Source-Language': sourceLanguage, 'X-VoiceTranslator-Consent': 'audio-v1' }, body: file, signal: combined });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Could not transcribe this voice note.');
    if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 12_000) throw new Error('No clear speech was returned.');
    result = data;
  } finally { clearTimeout(timer); }
  signal?.throwIfAborted(); onTranscript(result.text);
  onStage('Translating the voice note…');
  return translateVoiceNoteTranscript(result.text, { sourceLanguage, targetLanguage, signal, onStage, fetchImpl, translate });
}

export async function translateVoiceNoteTranscript(transcript, { sourceLanguage, targetLanguage, signal, onStage = () => {}, fetchImpl = fetch, translate = requestTranslation, previous } = {}) {
  if (typeof transcript !== 'string' || !transcript.trim() || transcript.length > 12_000) throw new Error('No clear speech was returned.');
  if (!Object.hasOwn(VOICE_NOTE_LANGUAGES, targetLanguage) || (sourceLanguage !== 'auto' && !Object.hasOwn(VOICE_NOTE_LANGUAGES, sourceLanguage))) throw new Error('Choose a supported language.');
  const chunks = splitPhrases(transcript, 2400);
  const reusable = previous?.transcript === transcript && previous?.sourceLanguage === sourceLanguage && previous?.targetLanguage === targetLanguage;
  const sections = [];
  for (const [index, text] of chunks.entries()) {
    signal?.throwIfAborted();
    onStage('Translating section ' + (index + 1) + ' of ' + chunks.length + '…');
    const saved = reusable ? previous.sections?.[index] : null;
    if (saved?.translation && !saved.failed) { sections.push(saved); continue; }
    try {
      const translated = await translate({ text, sourceLanguage, targetLanguage, quality: 'accurate', context: chunks.slice(Math.max(0,index-3),index).map(value=>value.slice(-600)), voiceNote: true }, { signal, fetchImpl });
      signal?.throwIfAborted();
      if (typeof translated.translation !== 'string' || !translated.translation.trim()) throw new Error('Empty translation');
      sections.push({ translation: translated.translation.trim(), needsReview: translated.needsReview === true });
    } catch (error) {
      signal?.throwIfAborted();
      // The request helper also uses AbortError for its own timeout. Only the user's signal cancels the note.
      // A timed-out section remains recoverable, like other section failures.
      sections.push({ translation: '', failed: true });
    }
  }
  signal?.throwIfAborted();
  const failedSections = sections.flatMap((section,index)=>section.failed?[index+1]:[]);
  const reviewSections = sections.flatMap((section,index)=>section.needsReview?[index+1]:[]);
  const translation = sections.some(section=>section.translation) ? sections.map((section,index)=>section.translation || '[Section '+(index+1)+' not translated]').join('\n\n') : '';
  return { transcript, sourceLanguage, targetLanguage, sections, translation, failedSections, reviewSections, needsReview: reviewSections.length > 0 || failedSections.length > 0 };
}

// Keep the review warning attached when a user copies a draft into another app.
export function voiceNoteClipboardText(translation, needsReview = false) {
  if (typeof translation !== 'string' || !translation.trim()) return '';
  return needsReview ? 'DRAFT TRANSLATION — REVIEW REQUIRED. Check unclear speech, names, dates, numbers and instructions against the original audio.\n\n' + translation : translation;
}
