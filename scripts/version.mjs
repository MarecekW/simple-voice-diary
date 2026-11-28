#!/usr/bin/env node
// One version for the whole project: the server image, the phone app and the desktop app.
// Bumping it on `main` is the release (CI tags `v<version>` and publishes).
//
//   node scripts/version.mjs                       show the version and where it lives
//   node scripts/version.mjs bump [patch|minor|major] [--set-min] [--needs-server]
//   node scripts/version.mjs set <x.y.z> [--set-min] [--needs-server]
//
//   --set-min       the server refuses apps older than this version ("Update needed"):
//                   when the release changes what the apps must understand.
//   --needs-server  the apps need a server of at least this version ("Server needs updating"):
//                   when the apps rely on something new on the server.
//   node scripts/version.mjs check                 every place agrees (part of `npm run check`)
//   node scripts/version.mjs manifest              {"version","tag","build"} as JSON, for CI
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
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

function minimums() {
  return Object.values(MINIMUMS).map(({ what, places }) => ({
    what,
    value: places[0].read(text(places[0].file)),
  }));
}

function set(version, flags = []) {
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
  for (const place of [...PLACES, ...raised.flatMap((m) => m.places)]) {
    const before = text(place.file);
    if (place.read(before) === undefined) throw new Error(`${place.file}: version not found`);
    writeFileSync(resolve(ROOT, place.file), place.write(before, version));
  }
  const wrong = check();
  if (wrong.length > 0) throw new Error(`not all places changed:\n  ${wrong.join("\n  ")}`);
  console.log(`Version ${version} (build ${buildNumber(version)}).`);
  for (const { what, value } of minimums()) console.log(`  ${what}: ${value}`);
  console.log(`Merging this into main releases v${version}.`);
}

function bump(kind = "patch", flags = []) {
  const [, major, minor, patch] = current().match(SEMVER).map(Number);
  const next = {
    major: `${major + 1}.0.0`,
    minor: `${major}.${minor + 1}.0`,
    patch: `${major}.${minor}.${patch + 1}`,
  }[kind];
  if (next === undefined) throw new Error(`bump takes patch, minor or major, not "${kind}"`);
  set(next, flags);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith("--"));
  const [command, argument] = args.filter((a) => !a.startsWith("--"));
  try {
    if (command === undefined || command === "list") {
      console.log(`Version ${current()} (build ${buildNumber(current())})`);
      for (const { place, value } of found())
        console.log(`  ${place.label ?? place.file}: ${value}`);
      for (const { what, value } of minimums()) console.log(`  ${what}: ${value}`);
    } else if (command === "check") {
      const wrong = check();
      if (wrong.length > 0) {
        console.error(`Version ${current()} is not the same everywhere:\n  ${wrong.join("\n  ")}`);
        console.error("Set it with: node scripts/version.mjs set <x.y.z>");
        process.exit(1);
      }
      console.log(`Version ${current()} everywhere.`);
    } else if (command === "manifest") {
      const version = current();
      console.log(JSON.stringify({ version, tag: `v${version}`, build: buildNumber(version) }));
    } else if (command === "set") {
      set(argument ?? "", flags);
    } else if (command === "bump") {
      bump(argument, flags);
    } else {
      throw new Error(`unknown command "${command}"`);
    }
  } catch (error) {
    console.error(`version: ${error.message}`);
    process.exit(1);
  }
}
