// Fails when a production dependency has a license outside the permissive allow-list.
// Dev-only npm dependencies are not shipped and are not checked. npm: the lockfile lists the
// installed packages and each package.json gives its license. Rust: `cargo metadata` lists every
// crate of the desktop app's workspace on any system, build tools included, with its license.
// scripts/notices.mjs writes the license texts the apps ship with.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ALLOWED = new Set([
  "MIT",
  "MIT-0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "Apache-2.0",
  "CC0-1.0",
  "Unlicense",
  "BlueOak-1.0.0",
  "Python-2.0",
  "PSF-2.0",
  // The SIL Open Font License: fonts may be embedded and redistributed with their notice.
  // Inter and Geist Mono ship inside the apps under it.
  "OFL-1.1",
  "Zlib",
  // Unicode's data licence (unicode-ident and the ICU crates), Boost's, and the Linux
  // Foundation's permissive data licence (the web PKI roots): all permissive.
  "Unicode-3.0",
  "BSL-1.0",
  "CDLA-Permissive-2.0",
]);

// Exceptions need a reason. Key: package name. Value: why it is acceptable.
const EXCEPTIONS = JSON.parse(
  readFileSync(new URL("./license-exceptions.json", import.meta.url), "utf8"),
);

const root = fileURLToPath(new URL("..", import.meta.url));
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));

/**
 * Evaluates an SPDX expression against the allow-list. AND binds tighter than OR, and
 * parentheses group: `GPL-3.0 AND (MIT OR ISC)` is rejected, `MIT OR GPL-3.0` is accepted.
 */
function allowed(expr) {
  const tokens = expr.match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const atom = () => {
    if (tokens[i] === "(") {
      i += 1;
      const value = or();
      i += 1; // ")"
      return value;
    }
    const id = tokens[i++];
    if (tokens[i] === "WITH") i += 2; // an exception clause does not make a license less permissive
    return ALLOWED.has(id);
  };
  const and = () => {
    let value = atom();
    while (tokens[i] === "AND") {
      i += 1;
      value = atom() && value;
    }
    return value;
  };
  const or = () => {
    let value = and();
    while (tokens[i] === "OR") {
      i += 1;
      value = and() || value;
    }
    return value;
  };
  return tokens.length > 0 && or();
}

const problems = [];
let checked = 0;
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path.includes("node_modules/") || meta.dev || meta.link) continue;
  const pkgFile = join(root, path, "package.json");
  if (!existsSync(pkgFile)) {
    // Only an optional dependency (a binary for another platform) may be absent.
    if (!meta.optional)
      problems.push(`${path}: listed in the lockfile but not installed, so its license is unknown`);
    continue;
  }
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
  // Older packages use a `licenses` array of { type } objects instead of an SPDX string.
  const listed = Array.isArray(pkg.licenses)
    ? pkg.licenses.map((l) => l.type).join(" OR ")
    : undefined;
  const license =
    typeof pkg.license === "string" ? pkg.license : (pkg.license?.type ?? listed ?? "UNKNOWN");
  checked += 1;
  if (allowed(license) || EXCEPTIONS[pkg.name]) continue;
  problems.push(`${pkg.name}@${pkg.version}: ${license}`);
}

// Crates name an older form "MIT/Apache-2.0" for "MIT OR Apache-2.0".
const metadata = JSON.parse(
  execFileSync(
    "cargo",
    [
      "metadata",
      "--format-version",
      "1",
      "--manifest-path",
      join(root, "apps/desktop/src-tauri/Cargo.toml"),
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  ),
);
let crates = 0;
for (const pkg of metadata.packages) {
  if (pkg.source === null) continue; // our own crates
  crates += 1;
  const license = (pkg.license ?? "UNKNOWN").replaceAll(/\s*\/\s*/g, " OR ");
  if (allowed(license) || EXCEPTIONS[`crate:${pkg.name}`]) continue;
  problems.push(`crate ${pkg.name}@${pkg.version}: ${license}`);
}

if (problems.length > 0) {
  console.error(`License check failed for ${problems.length} production package(s):`);
  for (const p of [...new Set(problems)].sort()) console.error(`  ${p}`);
  console.error(
    "Replace the dependency, or add it to scripts/license-exceptions.json with a reason.",
  );
  process.exit(1);
}
console.log(`License check passed (${checked} production npm packages, ${crates} crates).`);
