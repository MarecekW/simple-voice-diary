#!/usr/bin/env node
// Fails on a critical vulnerability; only warns when the registry can't be asked.
// `npm audit` exits 1 for both, so the verdict is read from its --json report: one that
// ran carries metadata.vulnerabilities, a failed one an HTTP status or a network errno
// (npm 11 gives the errno only inside its message).
// Anything else fails: an audit we cannot explain is not a pass.
import { spawnSync } from "node:child_process";

const NETWORK_ERRNOS = new Set([
  "ENOTFOUND",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENETUNREACH",
  "ENETDOWN",
  "EHOSTUNREACH",
  "ERR_SOCKET_TIMEOUT",
]);

const run = spawnSync("npm", ["audit", "--json"], {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error(
    `audit: npm audit gave no report. ${run.error?.message ?? run.stderr ?? ""}`.trim(),
  );
  process.exit(1);
}

const counts = report.metadata?.vulnerabilities;
const status = report.statusCode;
const errno = [...NETWORK_ERRNOS].find((code) =>
  new RegExp(`\\b${code}\\b`).test(`${report.error?.code} ${report.message}`),
);

if (Number.isInteger(counts?.critical)) {
  if (counts.critical > 0) {
    console.error(
      `audit: ${counts.critical} critical vulnerabilities. Run \`npm audit\` for detail.`,
    );
    process.exit(1);
  }
  console.log(`audit: no critical vulnerabilities (${counts.total} of lower severity)`);
} else if (status >= 500 || status === 429 || errno !== undefined) {
  console.warn(
    `audit: SKIPPED, the registry could not be asked (${status ?? errno}). Run \`npm audit\` later.`,
  );
} else {
  console.error(
    `audit: unrecognised npm audit report: ${report.message ?? report.error?.summary ?? run.stdout}`,
  );
  process.exit(1);
}
