/**
 * Builds a staff-reviewable transcript draft. Does not write health records.
 * Original speech text is retained beside the translation to support review.
 */
export function buildIntoCareDraft(turns, { createdAt = new Date().toISOString() } = {}) {
  if (!Array.isArray(turns) || turns.length < 1 || turns.length > 100) {
    throw new TypeError('Expected between 1 and 100 turns');
  }
  if (!Number.isFinite(Date.parse(createdAt))) throw new TypeError('Invalid timestamp');
  let characters = 0;
  const entries = turns.map((turn, i) => {
    const locale = value => typeof value === 'string' && /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(value);
    if (![1, 2].includes(turn?.speaker) || !locale(turn.sourceLanguage)
      || !locale(turn.targetLanguage) || typeof turn.original !== 'string'
      || !turn.original.trim() || typeof turn.translation !== 'string') {
      throw new TypeError('Invalid turn at index ' + i);
    }
    const original = turn.original.trim(), translation = turn.translation.trim();
    characters += original.length + translation.length;
    if (characters > 50000) throw new RangeError('Care note draft too large');
    return {
      speaker: turn.speaker, sourceLanguage: turn.sourceLanguage,
      targetLanguage: turn.targetLanguage, original, translation,
      needsReview: turn.unclear === true || turn.needsReview === true || !translation
    };
  });
  return {
    version: 1, kind: 'translated-care-conversation',
    status: 'requires-staff-review', createdAt, entries,
    disclaimer: 'Draft translation only. Verify against original speech before clinical documentation.'
  };
}
