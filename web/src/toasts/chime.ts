/** Several toasts at once (a phone waking up) make one sound. */
const QUIET_MS = 2_000;
/** Browsers hold sound back until the page was clicked once; a chime that late would mislead. */
const LATE_MS = 1_000;
/** Two soft notes, E5 and A5: frequency in Hz and start in seconds. */
const NOTES = [
  [659.25, 0],
  [880, 0.14],
] as const;
const NOTE_S = 0.5;

let context: AudioContext | undefined;
let last = -Infinity;

/** The sound of a new toast, falling for an error; nothing where the browser allows none. */
export async function chime(error: boolean): Promise<void> {
  const asked = performance.now();
  if (typeof AudioContext === "undefined" || asked - last < QUIET_MS) return;
  last = asked;
  context ??= new AudioContext();
  if (context.state !== "running") await context.resume();
  if (performance.now() - asked > LATE_MS) return;
  for (const [frequency, offset] of NOTES) {
    const start = context.currentTime + (error ? NOTES[1][1] - offset : offset);
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.2, start + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.001, start + NOTE_S);
    tone.connect(volume).connect(context.destination);
    tone.start(start);
    tone.stop(start + NOTE_S);
  }
}
