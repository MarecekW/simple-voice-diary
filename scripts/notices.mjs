// Writes THIRD_PARTY_NOTICES.md: the license texts of every npm package and crate the apps
// ship. Never committed: CI writes it for the desktop builds, which pack it, and for each
// release; `npm run app:debug -w desktop` writes it before bundling.
//
// npm: from each shipped workspace, its dependencies (and non-optional peers) are followed
// through package-lock.json the way Node resolves them. A package named in BUILD_ONLY is never
// entered: it runs while the app is built and none of its code ships. Rust: the desktop app's
// resolve graph from `cargo metadata`, following normal edges only, for every target system.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const OUTPUT = join(root, "THIRD_PARTY_NOTICES.md");

const APPS = [
  { workspace: "apps/mobile", label: "phone" },
  { workspace: "apps/desktop", label: "desktop" },
  { workspace: "apps/server", label: "server" },
];

// Dependencies of shipped packages that only run on the developer's machine or in CI. Each
// subtree is cut here, so a package stays only if something shipped reaches it another way.
const BUILD_ONLY = {
  "@expo/cli": "Expo's command line: builds, serves and prebuilds",
  "@expo/config": "reads app.config at build time",
  "@expo/config-plugins": "rewrites the native projects at prebuild",
  "@expo/devtools": "talks to the dev tools of a development build",
  "@expo/fingerprint": "hashes the native project for build caching",
  "@expo/local-build-cache-provider": "build cache",
  "@expo/metro": "the bundler",
  "@expo/metro-config": "the bundler's configuration and transformer",
  "babel-preset-expo": "the bundler's compiler",
  "expo-build-properties": "a config plugin: sets Gradle and CocoaPods properties at prebuild",
  "expo-modules-autolinking": "links the native modules into Gradle and CocoaPods at build time",
  "expo-modules-cli": "Expo's module command line",
  "expo-modules-macros": "a Swift compiler plugin, run while the iOS app compiles",
  "@react-native/codegen": "generates the native module glue at build time",
  "@react-native/community-cli-plugin": "React Native's command line and bundler bridge",
  "@react-native/gradle-plugin": "Gradle plugin",
  "@react-native/metro-config": "the bundler's configuration",
  "flow-parser": "parses Flow sources for codegen",
  "hermes-compiler": "compiles the bundle to Hermes bytecode at build time",
  "metro-source-map": "source maps for the bundler and stack symbolication in development",
  "react-devtools-core": "React DevTools backend, only in development builds",
  yargs: "argument parsing for React Native's build scripts",
  tinyglobby: "file globbing for React Native's build scripts",
  ws: "the development server's socket",
  "@babel/core": "the bundler's compiler",
  "@babel/generator": "a Babel plugin's dependency",
  "@babel/helper-module-imports": "a Babel plugin's dependency",
  "@babel/traverse": "a Babel plugin's dependency",
  "@babel/types": "a Babel plugin's dependency",
  "@babel/preset-typescript": "a Babel plugin's dependency",
  "@babel/plugin-transform-arrow-functions": "the worklets Babel plugin's dependency",
  "@babel/plugin-transform-class-properties": "the worklets Babel plugin's dependency",
  "@babel/plugin-transform-classes": "the worklets Babel plugin's dependency",
  "@babel/plugin-transform-nullish-coalescing-operator": "the worklets Babel plugin's dependency",
  "@babel/plugin-transform-optional-chaining": "the worklets Babel plugin's dependency",
  "@babel/plugin-transform-shorthand-properties": "the worklets Babel plugin's dependency",
  "@babel/plugin-transform-template-literals": "the worklets Babel plugin's dependency",
  "@babel/plugin-transform-unicode-regex": "the worklets Babel plugin's dependency",
  "@jridgewell/remapping": "the worklets Babel plugin's source maps",
  "convert-source-map": "the worklets Babel plugin's source maps",
  tailwindcss: "NativeWind compiles the class names to styles while bundling",
  lightningcss: "NativeWind's CSS compiler, run while bundling",
  "comment-json": "NativeWind reads tsconfig at build time",
  "@expo/config-types": "types of app.config",
  "@expo/env": "expo-constants' config plugin: reads .env files at build time",
  "@expo/image-utils": "the config plugins' icon and splash image resizing",
  "@expo/plist": "the config plugins' Info.plist writer",
  "@expo/require-utils": "the config plugins' module loader",
  "@expo/schema-utils": "expo-router's config plugin validates its options",
  "@expo/spawn-async": "the config plugins' process runner",
  xml2js: "the config plugins' Android XML writer",
  "react-refresh": "Fast Refresh, only in development builds",
};

const LICENSE_FILE = /^(licen[cs]e|copying|notice)/i;

/** One text per file, with line endings and trailing spaces evened out so equal texts group. */
function licenseTexts(dir, extra = []) {
  const files = [];
  const add = (path) => {
    if (statSync(path).isDirectory()) {
      for (const f of readdirSync(path).sort()) add(join(path, f));
    } else if (!files.includes(path)) files.push(path);
  };
  for (const f of readdirSync(dir).sort()) if (LICENSE_FILE.test(f)) add(join(dir, f));
  for (const f of extra) if (existsSync(f)) add(f);
  return files
    .map((f) =>
      readFileSync(f, "utf8")
        .replace(/^﻿/, "")
        .split(/\r?\n|\r/)
        .map((l) => l.trimEnd())
        .join("\n")
        .trim(),
    )
    .filter((t) => t.length > 0);
}

function npmLicense(pkg) {
  // Older packages use a `licenses` array of { type } objects instead of an SPDX string.
  const listed = Array.isArray(pkg.licenses)
    ? pkg.licenses.map((l) => l.type).join(" OR ")
    : undefined;
  return typeof pkg.license === "string" ? pkg.license : (pkg.license?.type ?? listed ?? "UNKNOWN");
}

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages;
  const resolve = (from, name) => {
    let base = from;
    for (;;) {
      const path = `${base ? `${base}/` : ""}node_modules/${name}`;
      if (lock[path]) return path;
      if (!base) return null;
      const i = base.lastIndexOf("node_modules/");
      base = i < 0 ? "" : base.slice(0, i).replace(/\/$/, "");
    }
  };

  const found = new Map(); // lockfile path → set of app labels
  for (const { workspace, label } of APPS) {
    const queue = [workspace];
    const seen = new Set(queue);
    while (queue.length > 0) {
      let path = queue.shift();
      let meta = lock[path];
      if (meta.link) {
        path = meta.resolved;
        meta = lock[path];
      }
      const peers = Object.keys(meta.peerDependencies ?? {}).filter(
        (n) => !meta.peerDependenciesMeta?.[n]?.optional,
      );
      const names = [
        ...Object.keys(meta.dependencies ?? {}),
        ...Object.keys(meta.optionalDependencies ?? {}),
        ...peers,
      ];
      for (const name of names) {
        // Type declarations are erased when the code compiles.
        if (BUILD_ONLY[name] || name.startsWith("@types/")) continue;
        const dep = resolve(path, name);
        // An unresolved name is an optional or peer dependency nobody installed: not shipped.
        if (!dep || seen.has(dep)) continue;
        seen.add(dep);
        queue.push(dep);
        if (lock[dep].link) continue; // our own workspace packages
        if (!found.has(dep)) found.set(dep, new Set());
        found.get(dep).add(label);
      }
    }
  }

  const problems = [];
  const packages = [];
  for (const [path, apps] of found) {
    const meta = lock[path];
    // Installed only on some systems, so its text would make the file differ between machines.
    if (meta.os || meta.cpu) {
      problems.push(
        `${path}: platform-specific; cut its parent in BUILD_ONLY or ship it knowingly`,
      );
      continue;
    }
    const dir = join(root, path);
    if (!existsSync(join(dir, "package.json"))) {
      problems.push(`${path}: in the lockfile but not installed (run npm ci)`);
      continue;
    }
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    packages.push({
      name: pkg.name,
      version: pkg.version,
      license: npmLicense(pkg),
      apps: APPS.map((a) => a.label).filter((l) => apps.has(l)),
      texts: licenseTexts(dir),
    });
  }
  return { packages, problems };
}

function crates() {
  const manifest = join(root, "apps/desktop/src-tauri/Cargo.toml");
  let metadata;
  try {
    metadata = JSON.parse(
      execFileSync("cargo", ["metadata", "--format-version", "1", "--manifest-path", manifest], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } catch (error) {
    console.error(String(error.stderr ?? error));
    console.error("Notices: cargo metadata failed.");
    process.exit(1);
  }
  const byId = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set([metadata.resolve.root]);
  const queue = [metadata.resolve.root];
  while (queue.length > 0) {
    for (const dep of nodes.get(queue.shift()).deps) {
      if (!dep.dep_kinds.some((k) => k.kind === null) || seen.has(dep.pkg)) continue;
      seen.add(dep.pkg);
      queue.push(dep.pkg);
    }
  }
  return [...seen]
    .map((id) => byId.get(id))
    .filter((p) => p.source !== null) // our own crates
    .map((p) => {
      const dir = dirname(p.manifest_path);
      return {
        name: p.name,
        version: p.version,
        license: (p.license ?? (p.license_file ? "see its license file" : "UNKNOWN")).replaceAll(
          /\s*\/\s*/g,
          " OR ",
        ),
        apps: ["desktop"],
        texts: licenseTexts(dir, p.license_file ? [join(dir, p.license_file)] : []),
      };
    });
}

const byKey = (a, b) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1;

const npm = npmPackages();
if (npm.problems.length > 0) {
  console.error("Notices: cannot list the shipped npm packages:");
  for (const p of npm.problems.sort()) console.error(`  ${p}`);
  process.exit(1);
}
const sections = [
  { title: "npm packages", items: npm.packages.sort(byKey) },
  { title: "Rust crates (desktop app)", items: crates().sort(byKey) },
];

// Equal texts are printed once and numbered in order of first use.
const textIds = new Map();
const users = [];
for (const { items } of sections)
  for (const item of items) {
    item.ids = item.texts.map((t) => {
      if (!textIds.has(t)) {
        textIds.set(t, textIds.size + 1);
        users.push([]);
      }
      const id = textIds.get(t);
      users[id - 1].push(`${item.name} ${item.version}`);
      return id;
    });
  }

const out = [];
out.push(`# Third-party notices

Simple Voice Diary is MIT-licensed. Its apps and its server image include the third-party
software listed here, each under its own license. This file is generated by
\`npm run notices:generate\`; do not edit it by hand.

It covers:

- the npm packages in the phone app (Android, iOS), the desktop app (macOS, Windows, Linux)
  and the server, following each app's production dependencies (packages that only run while
  an app is built are left out);
- the Rust crates the desktop app depends on, for every system any of them targets (a little
  more than any one build links);
- the fonts the phone app ships, Inter and Geist Mono (SIL Open Font License 1.1), whose
  notices come with their \`@expo-google-fonts\` packages below.
- the two transition sounds both apps play between entries, credited below.

It does not cover:

- the server image's Alpine Linux system packages, among them Node.js and ffmpeg (GPL), which
  run as separate programs; their licenses are in the image and their sources in Alpine's
  aports (https://gitlab.alpinelinux.org/alpine/aports);
- the Android and iOS native libraries that Expo and React Native pull in through Gradle and
  CocoaPods: they are listed here by the npm package that brings them;
- on Linux, the system libraries the desktop app links (WebKitGTK, GStreamer), which are not
  bundled.
`);

out.push(`## Transition sounds

The two transition sounds, in both apps (\`apps/mobile/assets/sounds/\`) are cut from
"Tape Recorder, Insert/Eject | Sound Effect" by Don Larkin Sounds
(https://www.youtube.com/watch?v=epUgGzOvBpk), which its author offers as a free sound effect.
It comes with no formal licence text; it is used on the strength of that offer, with this
credit.
`);

for (const { title, items } of sections) {
  out.push(`## ${title}\n`);
  for (const item of items) {
    const texts =
      item.ids.length > 0
        ? item.ids.map((id) => `[text ${id}](#text-${id})`).join(", ")
        : "no license text ships with the package";
    out.push(`- ${item.name} ${item.version}: ${item.license} (${item.apps.join(", ")}); ${texts}`);
  }
  out.push("");
}

const bare = sections.flatMap((s) => s.items).filter((i) => i.ids.length === 0);
if (bare.length > 0) {
  out.push("## Packages without a license file\n");
  out.push("These packages declare a license but ship no copy of its text.\n");
  const byLicense = Map.groupBy(bare, (i) => i.license);
  for (const license of [...byLicense.keys()].sort()) {
    out.push(`### ${license}\n`);
    for (const i of byLicense.get(license)) out.push(`- ${i.name} ${i.version}`);
    out.push("");
  }
}

out.push("## License texts\n");
for (const [text, id] of textIds) {
  const fence = "`".repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((m) => m.length + 1)));
  out.push(`### Text ${id}\n`);
  out.push(`Used by: ${users[id - 1].join(", ")}.\n`);
  out.push(`${fence}text\n${text}\n${fence}\n`);
}

const result = `${out.join("\n").trimEnd()}\n`;
writeFileSync(OUTPUT, result);
console.log(
  `Wrote THIRD_PARTY_NOTICES.md (${sections[0].items.length} npm packages, ${sections[1].items.length} crates, ${textIds.size} texts).`,
);
