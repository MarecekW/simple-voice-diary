#!/usr/bin/env node
// One version for the whole project: the server image, the phone app and the desktop app.
// Bumping it on `main` is the release (CI tags `v<version>` and publishes).
//
// `npm run version:bump` without arguments says how to use it. CI calls the file itself, for
// `check` (part of `npm run check` too) and `manifest`.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
const API = "spec/api/openapi.json";
const USAGE = `
Usage:
  npm run version:bump -- patch|minor|major [--set-min] [--needs-server]
  npm run version:bump -- set <x.y.z>       [--set-min] [--needs-server]
  npm run version:bump                      the version and every place it is written

  --set-min       The server refuses apps older than this version ("Update needed").
                  When an older app would get a changed answer or rule wrong.
  --needs-server  The apps refuse a server older than this version ("Server too old").
                  When the apps call or expect something new on the server.`;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** The phone's build number (Android's versionCode, iOS's build): always higher for a later version. */
function buildNumber(version) {
  const [, major, minor, patch] = version.match(SEMVER).map(Number);
  if (minor > 99 || patch > 99) throw new Error(`${version}: minor and patch must stay under 100`);
  return major * 10000 + minor * 100 + patch;
}

const json = (file, field) => ({
  file,
  read: (text) => JSON.parse(text)[field],
  write: (text, value) => {
    const data = JSON.parse(text);
    data[field] = value;
    return JSON.stringify(data, null, 2) + "\n";
  },
});
const pattern = (file, regex) => ({
  file,
  read: (text) => text.match(regex)?.[2],
  write: (text, v) => text.replace(regex, (_m, before, _old, after) => before + v + after),
});
const lockfile = (workspace) => ({
  file: "package-lock.json",
  label: `package-lock.json (${workspace})`,
  read: (text) => JSON.parse(text).packages[workspace].version,
  write: (text, value) => {
    const data = JSON.parse(text);
    data.packages[workspace].version = value;
    return JSON.stringify(data, null, 2) + "\n";
  },
});

/** One of our own crates' lines in the desktop app's Cargo.lock: `name = "…"` then its version. */
const crateLock = (name) => ({
  ...pattern(
    "apps/desktop/src-tauri/Cargo.lock",
    new RegExp(`(name = "${name}"\\nversion = ")([^"]*)(")`),
  ),
  label: `apps/desktop/src-tauri/Cargo.lock (${name})`,
});

/** Every place the version is written. */
const PLACES = [
  json("apps/server/package.json", "version"),
  json("apps/mobile/package.json", "version"),
  lockfile("apps/server"),
  lockfile("apps/mobile"),
  // The desktop app: its package.json is also what tauri.conf.json reads the version from.
  json("apps/desktop/package.json", "version"),
  lockfile("apps/desktop"),
  pattern("apps/desktop/src-tauri/Cargo.toml", /(\[workspace\.package\]\nversion = ")([^"]*)(")/),
  ...["simple-voice-diary", "diary-api", "diary-audio", "diary-sync"].map(crateLock),
  pattern("apps/server/src/version.ts", /(SERVER_VERSION = ")([^"]*)(")/),
  pattern("apps/mobile/app.config.ts", /(const VERSION = ")([^"]*)(")/),
];

/** The two minimums, raised only when asked (`--set-min`, `--needs-server`). */
const MINIMUMS = {
  "--set-min": {
    what: "oldest app the server accepts",
    places: [pattern("apps/server/src/version.ts", /(MIN_CLIENT_VERSION = ")([^"]*)(")/)],
  },
  "--needs-server": {
    what: "oldest server the apps work with",
    places: [
      pattern("apps/mobile/src/lib/release.ts", /(MIN_SERVER_VERSION = ")([^"]*)(")/),
      pattern(
        "apps/desktop/src-tauri/crates/diary-api/src/release.rs",
        /(MIN_SERVER_VERSION: &str = ")([^"]*)(")/,
      ),
    ],
  },
};

const text = (file) => readFileSync(resolve(ROOT, file), "utf8");
const current = () => PLACES[0].read(text(PLACES[0].file));

function found() {
  return PLACES.map((place) => ({ place, value: place.read(text(place.file)) }));
}

function check() {
  const version = current();
  if (!SEMVER.test(version ?? "")) return [`${PLACES[0].file}: "${version}" is not x.y.z`];
  const wrong = found()
    .filter(({ value }) => value !== version)
    .map(({ place, value }) => `${place.label ?? place.file}: ${value ?? "not found"}`);
  // A minimum is a version that exists: never above the current one, the same in each app.
  for (const { what, places } of Object.values(MINIMUMS)) {
    const values = places.map((place) => place.read(text(place.file)));
    if (values.some((v) => !SEMVER.test(v ?? "") || compare(v, version) > 0))
      wrong.push(`${what}: ${values.join(", ")} (must be x.y.z, at most ${version})`);
    else if (new Set(values).size > 1) wrong.push(`${what}: ${values.join(" and ")} differ`);
  }
  return wrong;
}

function compare(a, b) {
  const [pa, pb] = [a, b].map((v) => v.split(".").map(Number));
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
}

function set(version, flags) {
  if (!SEMVER.test(version)) throw new Error(`"${version}" is not x.y.z`);
  buildNumber(version);
  const raised = flags.map((flag) => {
    if (!(flag in MINIMUMS)) throw new Error(`unknown option "${flag}"`);
    return MINIMUMS[flag];
  });
  // Below a minimum that is not being set too, the apps and the server would refuse each other.
  for (const { what, places } of Object.values(MINIMUMS).filter((m) => !raised.includes(m))) {
    const value = places[0].read(text(places[0].file));
    if (compare(value, version) > 0)
      throw new Error(`the ${what} is ${value}, above ${version}; set it with the version`);
  }
  console.log(`${current()} → ${version} (build ${buildNumber(version)})\n`);
  for (const place of [...PLACES, ...raised.flatMap((m) => m.places)]) {
    const before = text(place.file);
    const old = place.read(before);
    if (old === undefined) throw new Error(`${place.file}: version not found`);
    writeFileSync(resolve(ROOT, place.file), place.write(before, version));
    console.log(`  ✓ ${place.label ?? place.file} (${old} → ${version})`);
  }
  const wrong = check();
  if (wrong.length > 0) throw new Error(`not all places changed:\n  ${wrong.join("\n  ")}`);
  regenerate();
  sinceLastRelease(raised);
  console.log(`\nCommit all of it together. Merging it into main releases v${version}.`);
}

/** The API document carries the version, so what is generated from the server follows it. */
function regenerate() {
  const steps = [
    [
      "spec/api/contract-shapes.json",
      ["exec", "-w", "server", "--", "vitest", "run", "test/contract-shapes"],
    ],
    [`${API} and the TypeScript client`, ["run", "-s", "openapi:generate"]],
  ];
  for (const [what, args] of steps) {
    try {
      execFileSync("npm", args, {
        cwd: ROOT,
        env: { ...process.env, UPDATE_FIXTURES: "1" },
        stdio: "pipe",
      });
    } catch (error) {
      throw new Error(
        `${what} could not be generated. Fix this and run the same version again with "set":\n${error.stdout ?? ""}${error.stderr ?? error.message}`,
      );
    }
    console.log(`  ✓ ${what} (generated)`);
  }
}

const git = (...args) =>
  execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: "pipe",
  }).trim();

/** What the choice of the minimums rests on. It is shown, never decided here. */
function sinceLastRelease(raised) {
  let tag;
  try {
    tag = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*");
  } catch {
    console.log("\nNo release tag here to compare with (git fetch --tags).");
  }
  if (tag !== undefined) {
    const migrations = git("diff", "--name-only", tag, "--", "apps/server/drizzle/*.sql");
    const lists = {
      "Database migrations": migrations.split("\n").filter(Boolean),
      "API changes": apiChanges(JSON.parse(git("show", `${tag}:${API}`)), JSON.parse(text(API))),
    };
    console.log(`\nSince ${tag}:`);
    for (const [what, lines] of Object.entries(lists)) {
      console.log(`  ${what}: ${lines.length === 0 ? "none" : ""}`.trimEnd());
      for (const line of lines) console.log(`    ${line}`);
    }
  }
  console.log("\nMinimums:");
  for (const [flag, minimum] of Object.entries(MINIMUMS)) {
    const value = minimum.places[0].read(text(minimum.places[0].file));
    const note = raised.includes(minimum) ? "raised" : `not raised; ${flag} raises it`;
    console.log(`  ${minimum.what}: ${value} (${note})`);
  }
}

/** Operations and schemas that were added, removed or changed. */
function apiChanges(before, after) {
  const parts = ({ paths, components }) =>
    new Map([
      ...Object.entries(paths).flatMap(([path, operations]) =>
        Object.entries(operations).map(([method, operation]) => [
          `${method.toUpperCase()} ${path}`,
          JSON.stringify(operation),
        ]),
      ),
      ...Object.entries(components.schemas).map(([name, schema]) => [name, JSON.stringify(schema)]),
    ]);
  const [old, now] = [parts(before), parts(after)];
  return [
    ...[...old.keys()].filter((name) => !now.has(name)).map((name) => `removed  ${name}`),
    ...[...now]
      .filter(([name, part]) => old.has(name) && old.get(name) !== part)
      .map(([name]) => `changed  ${name}`),
    ...[...now.keys()].filter((name) => !old.has(name)).map((name) => `added    ${name}`),
  ];
}

function bump(kind, flags) {
  const [, major, minor, patch] = current().match(SEMVER).map(Number);
  set(
    {
      major: `${major + 1}.0.0`,
      minor: `${major}.${minor + 1}.0`,
      patch: `${major}.${minor}.${patch + 1}`,
    }[kind],
    flags,
  );
}

/** npm 11 keeps a flag written before its `--` for itself, and the minimum would silently stay. */
function refuseSwallowedFlags(flags) {
  for (const flag of Object.keys(MINIMUMS)) {
    const name = `npm_config_${flag.slice(2).replaceAll("-", "_")}`;
    if (process.env[name] !== undefined && !flags.includes(flag))
      throw new Error(`npm took ${flag} for itself: write "npm run version:bump -- … ${flag}"`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith("--"));
  const [command, argument, ...rest] = args.filter((a) => !a.startsWith("--"));
  try {
    refuseSwallowedFlags(flags);
    if (command === undefined && flags.length === 0) {
      console.log(`Version ${current()} (build ${buildNumber(current())})`);
      for (const { place, value } of found())
        console.log(`  ${place.label ?? place.file}: ${value}`);
      for (const { what, places } of Object.values(MINIMUMS))
        console.log(`  ${what}: ${places[0].read(text(places[0].file))}`);
      console.log(USAGE);
    } else if (command === "check") {
      const wrong = check();
      if (wrong.length > 0) {
        console.error(`Version ${current()} is not the same everywhere:\n  ${wrong.join("\n  ")}`);
        console.error("Set it with: npm run version:bump -- set <x.y.z>");
        process.exit(1);
      }
      console.log(`Version ${current()} everywhere.`);
    } else if (command === "manifest") {
      const version = current();
      console.log(JSON.stringify({ version, tag: `v${version}`, build: buildNumber(version) }));
    } else if (command === "set" && rest.length === 0) {
      set(argument ?? "", flags);
    } else if (["patch", "minor", "major"].includes(command) && argument === undefined) {
      bump(command, flags);
    } else {
      throw new Error(`say patch, minor, major or set <x.y.z>, not "${args.join(" ")}"${USAGE}`);
    }
  } catch (error) {
    console.error(`version: ${error.message}`);
    process.exit(1);
  }
}
