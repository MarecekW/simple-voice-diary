// Audio fixtures generated with ffmpeg, which is required to run the server's tests
// (the media job is the most important thing they cover).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function ffmpeg(args: string[]): void {
  const result = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { encoding: "utf8" });
  if (result.error !== undefined) {
    throw new Error(
      "ffmpeg is required to run the server tests. Install it (macOS: `brew install ffmpeg`).",
    );
  }
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr}`);
}

function generate(name: string, args: string[]): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "svd-fixture-"));
  try {
    const file = join(dir, name);
    ffmpeg([...args, file]);
    return new Uint8Array(readFileSync(file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const tone = (seconds: number, hz: number): string[] => [
  "-f",
  "lavfi",
  "-i",
  `sine=frequency=${hz}:duration=${seconds},volume=2`,
];

/** Crash-safe capture format: ADTS AAC, mono, 48 kHz, 64 kbps (the voice quality). */
export const adts = (seconds: number, hz = 440): Uint8Array =>
  generate("a.aac", [
    ...tone(seconds, hz),
    "-ac",
    "1",
    "-ar",
    "48000",
    "-c:a",
    "aac",
    "-b:a",
    "64k",
    "-f",
    "adts",
  ]);

/** The same in the Hi-Fi quality: noise, which uses the 192 kbps it is allowed. */
export const hifiAdts = (seconds: number): Uint8Array =>
  generate("a.aac", [
    "-f",
    "lavfi",
    "-i",
    `anoisesrc=d=${seconds}:c=pink:r=48000:a=0.5`,
    "-ac",
    "1",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-f",
    "adts",
  ]);

/** The encoded audio of a stored file, framed as ADTS again and not encoded again. */
export function asAdts(stored: Uint8Array): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "svd-fixture-"));
  try {
    const file = join(dir, "stored.m4a");
    writeFileSync(file, stored);
    return generate("a.aac", ["-i", file, "-c:a", "copy", "-f", "adts"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Something another client might send: stereo 44.1 kHz WAV. */
export const wav = (seconds: number): Uint8Array =>
  generate("a.wav", [...tone(seconds, 300), "-ac", "2", "-ar", "44100"]);

/** Silence as FLAC: tiny on disk for its length, so a re-encode makes far more. */
export const flacSilence = (seconds: number): Uint8Array =>
  generate("a.flac", [
    "-f",
    "lavfi",
    "-i",
    `anullsrc=r=48000:cl=mono`,
    "-t",
    String(seconds),
    "-c:a",
    "flac",
  ]);

export const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** Cuts a file mid-frame, like a recording interrupted by a crash. */
export const truncate = (bytes: Uint8Array, fraction: number): Uint8Array =>
  bytes.slice(0, Math.floor(bytes.length * fraction) + 37);

const SECRET = "SECRET-LOCATION-48.1486N";

/** A solid-colour image that carries a text comment, to prove metadata is stripped. */
export function image(format: "jpg" | "png", width: number, height: number): Uint8Array {
  const args = ["-f", "lavfi", "-i", `color=c=orange:s=${width}x${height}`, "-frames:v", "1"];
  if (format === "png") return generate("a.png", [...args, "-metadata", `comment=${SECRET}`]);
  // ffmpeg does not write comments into JPEG, so insert a COM segment right after the
  // start-of-image marker, where cameras put EXIF.
  const jpeg = generate("a.jpg", args);
  const text = new TextEncoder().encode(SECRET);
  const segment = new Uint8Array([
    0xff,
    0xfe,
    (text.length + 2) >> 8,
    (text.length + 2) & 0xff,
    ...text,
  ]);
  return new Uint8Array([...jpeg.slice(0, 2), ...segment, ...jpeg.slice(2)]);
}

/** Pixel size of an image, read with ffprobe. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } {
  const dir = mkdtempSync(join(tmpdir(), "svd-fixture-"));
  try {
    const file = join(dir, "probe");
    writeFileSync(file, bytes);
    const out = spawnSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", file],
      { encoding: "utf8" },
    );
    const [width, height] = out.stdout.trim().split(",").map(Number);
    return { width: width ?? 0, height: height ?? 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
