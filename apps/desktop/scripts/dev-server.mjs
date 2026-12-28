#!/usr/bin/env node
// A local server with a few days of sample entries, and the desktop app's Dev build signed
// into it under a home folder of its own:
//
//   node apps/desktop/scripts/dev-server.mjs <folder>
//
// Then start it with HOME=<folder>/home, so it never touches the real one's data:
//   macOS:  HOME=<folder>/home "…/Simple Voice Diary Dev.app/Contents/MacOS/simple-voice-diary"
//   Linux:  env -u XDG_DATA_HOME HOME=<folder>/home …/simple-voice-diary
// Windows keeps app data under %LOCALAPPDATA%, which HOME does not move: not supported there.
// The server runs until this script is stopped. Needs `npm run build -w server` and ffmpeg.
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";

// Where the Dev build keeps its data under a home folder.
const DATA_DIRS = {
  darwin: "Library/Application Support/dev.simplevoicediary.desktop.dev",
  linux: ".local/share/dev.simplevoicediary.desktop.dev",
};
const dataDir = DATA_DIRS[process.platform];
if (dataDir === undefined) {
  console.error("Only on macOS and Linux: elsewhere HOME does not move the app's data.");
  process.exit(1);
}
const platform = process.platform === "darwin" ? "macos" : "linux";

const folder = resolve(process.argv[2] ?? "dev-server");
// A free port, so a server of another project on a usual one is never disturbed.
const port = await new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port: free } = probe.address();
    probe.close(() => done(free));
  });
});
const base = `http://127.0.0.1:${port}`;
const root = resolve(import.meta.dirname, "../../..");
const { version } = JSON.parse(readFileSync(join(root, "apps/desktop/package.json"), "utf8"));
mkdirSync(join(folder, "data"), { recursive: true });

const server = spawn("node", [join(root, "apps/server/dist/main.js")], {
  env: {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    DATA_DIR: join(folder, "data"),
    LOG_LEVEL: "warn",
  },
  stdio: "inherit",
});
process.on("SIGINT", () => server.kill());

async function call(method, path, body, token, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body instanceof Uint8Array ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "X-Client-Version": version,
      ...headers,
    },
    body: body instanceof Uint8Array ? body : body && JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

for (let i = 0; ; i += 1) {
  try {
    await call("GET", "/healthz");
    break;
  } catch (error) {
    if (i > 50) throw error;
    await new Promise((done) => setTimeout(done, 200));
  }
}

const account = { username: "dev", password: "dev-password-1", displayName: "Dev" };
const status = await call("GET", "/api/v1/setup/status");
const first = status.needsSetup
  ? await call("POST", "/api/v1/setup/register", {
      ...account,
      deviceName: "Seed",
      platform: "linux",
    })
  : await call("POST", "/api/v1/auth/login", {
      username: account.username,
      password: account.password,
      deviceName: "Seed",
      platform: "linux",
    });

if (status.needsSetup) {
  const tones = [330, 440, 550, 660];
  const titles = ["Morning walk", null, "Bus home", "Before sleep", "Coffee with a friend", null];
  const notes = ["Cold, clear, the river was loud.", null, null, "Three things that went well."];
  const tags = [["walk"], [], ["work", "bus"], ["evening"], ["friends"], []];
  const now = Date.now();
  // This computer's zone, as a recording made here would have.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (let n = 0; n < 12; n += 1) {
    const id = randomUUID().replace(/^(.{14})./, "$17");
    const at = new Date(now - Math.floor(n / 3) * 86_400_000 - (n % 3) * 3_600_000 - 600_000);
    const pinned = at.toISOString();
    await call(
      "PUT",
      `/api/v1/entries/${id}`,
      {
        mutationId: randomUUID(),
        fields: {
          pinnedAt: pinned,
          pinnedTz: zone,
          recordedAt: pinned,
          recordedTz: zone,
          title: titles[n % titles.length],
          note: notes[n % notes.length],
        },
        tagsAdd: tags[n % tags.length],
      },
      first.token,
    );
    const seconds = 4 + (n % 5) * 3;
    const file = join(folder, `tone-${n}.aac`);
    execFileSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${tones[n % 4]}:duration=${seconds}`,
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
      file,
    ]);
    const audio = readFileSync(file);
    await call("PUT", `/api/v1/entries/${id}/audio`, new Uint8Array(audio), first.token, {
      "Content-Type": "audio/aac",
      "X-Content-SHA256": createHash("sha256").update(audio).digest("hex"),
      "X-Duration-Ms": String(seconds * 1000),
    });
  }
  // Two strong colours and a pale one, so a screenshot shows tinted cards of both kinds.
  for (const [name, color] of [
    ["walk", "ocean"],
    ["evening", "rust"],
    ["friends", "sage"],
  ])
    await call("POST", "/api/v1/tags/color", { name, color }, first.token);
}

// Signed in as the app would sign in, as a device of its own.
const health = await call("GET", "/healthz");
{
  const signedIn = await call("POST", "/api/v1/auth/login", {
    username: account.username,
    password: account.password,
    deviceName: "Dev desktop",
    platform,
  });
  const me = signedIn.me;
  const target = join(folder, "home", dataDir);
  mkdirSync(target, { recursive: true });
  writeFileSync(
    join(target, "session.json"),
    JSON.stringify({
      serverUrl: base,
      instanceId: health.instanceId,
      token: signedIn.token,
      userId: me.user.id,
      username: me.user.username,
      displayName: me.user.displayName,
      isAdmin: me.user.role === "admin",
      mustChangePassword: false,
      limits: me.limits,
    }),
    { mode: 0o600 },
  );
}
console.log(`Server on ${base}; the app signed in under ${join(folder, "home")}. Ctrl+C stops it.`);
