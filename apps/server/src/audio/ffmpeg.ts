import { spawn, type ChildProcess } from "node:child_process";

export type FfmpegResult = { code: number | null; stderr: string; stdoutBytes: number };

/** Runs ffmpeg, counting (not keeping) what it writes to stdout. Tracks the child so it can be killed. */
export class Ffmpeg {
  private child: ChildProcess | undefined;

  run(
    args: string[],
    timeoutMs = 10 * 60_000,
    binary: "ffmpeg" | "ffprobe" = "ffmpeg",
  ): Promise<FfmpegResult & { stdout: string }> {
    return new Promise((resolve, reject) => {
      const prefix = binary === "ffmpeg" ? ["-hide_banner", "-nostdin"] : ["-hide_banner"];
      const child = spawn(binary, [...prefix, ...args], { stdio: ["ignore", "pipe", "pipe"] });
      this.child = child;
      let stderr = "";
      let stdoutBytes = 0;
      let stdout = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      child.stdout.on("data", (chunk: Buffer) => {
        stdoutBytes += chunk.length;
        // Only the first bytes are kept (ffprobe's answer); decoded audio is just counted.
        if (stdout.length < 4000) stdout += chunk.toString("utf8", 0, 4000);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        // Keep the tail: the loudness summary and any errors are at the end.
        stderr = (stderr + chunk.toString("utf8")).slice(-20_000);
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(new Error(`Could not run ${binary}: ${error.message}`));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        this.child = undefined;
        resolve({ code, stderr, stdoutBytes, stdout });
      });
    });
  }

  kill(): void {
    this.child?.kill("SIGKILL");
  }
}

/**
 * An upload is read from its own file and nothing else. Without this, ffmpeg follows what a
 * file says: a playlist or manifest sent as "audio" names other files and addresses, and
 * ffmpeg would read another user's recording or call out to the network for it.
 */
export const LOCAL_ONLY = ["-protocol_whitelist", "file"];

/** The containers an upload may be, by what ffprobe calls them, and the demuxer to force. */
const DEMUXERS: Record<string, string> = {
  aac: "aac",
  "mov,mp4,m4a,3gp,3g2,mj2": "mov",
  "matroska,webm": "matroska",
  ogg: "ogg",
  wav: "wav",
  mp3: "mp3",
  flac: "flac",
  amr: "amr",
  caf: "caf",
};

/**
 * The demuxer for an upload, e.g. "aac" for ADTS, and the length ffprobe estimates (null
 * when it gives none). The format is empty when it is not audio in one of the containers
 * above: formats that only point at other files (DASH, HLS, concat) are refused here, and
 * the caller forces the demuxer it is given so ffmpeg cannot change its mind. The length is
 * only an estimate (for ADTS it is read from the bitrate) and is never trusted as a limit.
 */
export async function probeFormat(
  ffmpeg: Ffmpeg,
  path: string,
): Promise<{ format: string; durationMs: number | null }> {
  const result = await ffmpeg.run(
    [
      "-v",
      "error",
      ...LOCAL_ONLY,
      "-show_entries",
      "format=format_name,duration",
      "-of",
      "json",
      path,
    ],
    60_000,
    "ffprobe",
  );
  if (result.code !== 0) return { format: "", durationMs: null };
  try {
    const parsed = JSON.parse(result.stdout) as {
      format?: { format_name?: string; duration?: string };
    };
    const seconds = Number(parsed.format?.duration);
    return {
      format: DEMUXERS[parsed.format?.format_name ?? ""] ?? "",
      durationMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null,
    };
  } catch {
    return { format: "", durationMs: null };
  }
}
