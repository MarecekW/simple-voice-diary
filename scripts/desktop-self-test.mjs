// Judges the desktop app's playback self-test report (apps/desktop/src/debug/self-test.ts).
// The stored `.m4a` must load its length, start without a click, play at 2× and while the
// window is hidden, and seek. The ADTS capture must play (its length is not asked for:
// engines only estimate it, so the app never lets a capture be skipped through).
import { readFileSync } from "node:fs";

const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
const problems = [];
for (const kind of ["adts", "m4a"]) {
  const r = report[kind];
  if (r.playWithoutClick !== "ok") problems.push(`${kind}: play() refused: ${r.playWithoutClick}`);
  if (r.error) problems.push(`${kind}: ${r.error}`);
  if (!(r.advanceIn3sAt2x > 4)) problems.push(`${kind}: 2× moved only ${r.advanceIn3sAt2x} s`);
  if (!(r.advanceIn3sHidden > 2)) problems.push(`${kind}: hidden moved ${r.advanceIn3sHidden} s`);
}
const m4a = report.m4a;
if (!(Math.abs(m4a.duration - 12) < 0.1)) problems.push(`m4a: duration ${m4a.duration}`);
if (!m4a.seeked || Math.abs(m4a.afterSeek - 2) > 0.1) problems.push(`m4a: seek ${m4a.afterSeek}`);
// The player's queue: the step to the second entry is the pause (a second), timed by its
// sound, with the window hidden.
const queue = report.queue;
if (!queue?.firstPlayed || !queue.secondPlayed) problems.push(`queue: ${JSON.stringify(queue)}`);
else if (!(queue.stepMs >= 900 && queue.stepMs < 4000))
  problems.push(`queue: step ${queue.stepMs} ms`);
// The sounds the app ships: the content policy must let each play.
for (const sound of ["key", "entry", "day", "silence"]) {
  const said = report.sounds?.[sound];
  if (said !== "ok") problems.push(`${sound} sound: ${said}`);
}
if (problems.length > 0) {
  console.error(`Playback self-test failed (${report.userAgent}):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log("Playback self-test passed.");
