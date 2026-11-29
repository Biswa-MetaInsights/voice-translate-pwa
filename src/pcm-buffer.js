const MAX_BUFFER_BYTES = 25 * 24_000 * 2;
const MAX_STARTUP_REPLAY_BYTES = 6 * 24_000 * 2;

// Hold unsent PCM outside the network stream so cancelling a socket reader
// doesn't discard the audio captured while the next connection is opening.
export function createPcmBuffer(onOverflow, maxBytes = MAX_BUFFER_BYTES) {
  let frames = [];
  let bytes = 0;
  let receiver;
  let waiting = false;
  let reportedOverflow = false;
  let finished = false;
  let replay = null;
  let replayBytes = 0;
  let replayTruncated = false;

  function readFrame() {
    const frame = frames.shift();
    bytes -= frame.byteLength;
    return frame;
  }

  function deliver(controller, frame) {
    if (replay) {
      replay.push(frame);
      replayBytes += frame.byteLength;
      while (replayBytes > Math.min(maxBytes, MAX_STARTUP_REPLAY_BYTES)) {
        replayBytes -= replay.shift().byteLength;
        replayTruncated = true;
      }
    }
    controller.enqueue(frame);
  }

  function reportOverflow() {
    if (reportedOverflow) return;
    reportedOverflow = true;
    onOverflow();
  }

  function confirmSpeech() {
    replay = null;
    replayBytes = 0;
    replayTruncated = false;
  }

  function disconnect({ replayStartup = false } = {}) {
    const current = receiver;
    receiver = undefined;
    waiting = false;
    current?.close();
    if (replayStartup && replay?.length && !finished) {
      frames = replay.concat(frames);
      bytes += replayBytes;
      while (bytes > maxBytes) {
        readFrame();
        replayTruncated = true;
      }
      if (replayTruncated) reportOverflow();
    }
    confirmSpeech();
  }

  return {
    push(frame) {
      if (finished) return;
      if (waiting) {
        waiting = false;
        deliver(receiver, frame);
        return;
      }
      frames.push(frame);
      bytes += frame.byteLength;
      if (bytes <= maxBytes) return;
      while (bytes > maxBytes) readFrame();
      reportOverflow();
    },
    open(onFirstPull, { replayUntilSpeech = false } = {}) {
      disconnect();
      if (replayUntilSpeech) replay = [];
      let owner;
      return new ReadableStream({
        start(controller) { owner = receiver = controller; },
        pull(controller) {
          onFirstPull?.();
          onFirstPull = undefined;
          if (frames.length) deliver(controller, readFrame());
          else if (finished) disconnect();
          else waiting = true;
        },
        cancel() {
          if (receiver === owner) {
            receiver = undefined;
            waiting = false;
          }
        },
      }, { highWaterMark: 0 });
    },
    finish() {
      finished = true;
      if (waiting) disconnect();
    },
    confirmSpeech,
    disconnect,
  };
}
