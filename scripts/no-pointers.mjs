#!/usr/bin/env node
// Code, scripts and data never point at a document: a reader of the code can't follow the
// pointer, and documents move and go. The reason is said in place instead. The documents
// themselves and the guides for contributors may name each other.
import { execFileSync } from "node:child_process";

const POINTER = String.raw`SPEC\.md|SPEC §|\bADRs?\b|CLAUDE\.md|REVIEW\.md|README\.md|\bdocs/[\w./-]+`;
const DOCUMENTS = [
  "docs",
  "CLAUDE.md",
  "REVIEW.md",
  "README.md",
  "SECURITY.md",
  ".claude",
  ".github/pull_request_template.md",
  "LICENSE",
  "package-lock.json",
  "scripts/no-pointers.mjs",
];

let found = "";
try {
  found = execFileSync(
    "git",
    ["grep", "-n", "-I", "-P", POINTER, "--", ".", ...DOCUMENTS.map((path) => `:!${path}`)],
    { encoding: "utf8" },
  );
} catch (error) {
  // git grep exits 1 when nothing matches.
  if (error.status !== 1) throw error;
}

if (found !== "") {
  console.error("A pointer to a document in code, scripts or data. Say the reason in place:");
  console.error(found.trimEnd().replace(/^/gm, "  "));
  process.exit(1);
}
