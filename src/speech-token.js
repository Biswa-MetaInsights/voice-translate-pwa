// Retry only a transient token transport failure. The caller owns the overall
// timeout and keeps the same microphone buffer open throughout both attempts.
export async function requestSpeechToken(url, { signal, fetchImpl = fetch } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted();
    try {
      const response = await fetchImpl(url, { method: 'POST', signal });
      const data = await response.json().catch(error => {
        signal?.throwIfAborted();
        // A successful response with an unreadable body is a transport failure.
        if (response.ok) throw error;
        return {};
      });
      signal?.throwIfAborted();
      const retryable = [502, 503, 504].includes(response.status) &&
        ![401, 403, 429].includes(data.upstreamStatus);
      if (!response.ok || !data.token) {
        if (attempt === 0 && retryable) continue;
        throw new Error('The speech service is temporarily unavailable. Please try again.');
      }
      return data;
    } catch (error) {
      signal?.throwIfAborted();
      if (attempt === 0 && (error instanceof TypeError || error instanceof SyntaxError)) continue;
      throw error;
    }
  }
}
