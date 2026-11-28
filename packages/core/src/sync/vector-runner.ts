// Runs one conformance vector against a sync engine. The rules implemented here are the meaning
// of the vector format; the Rust runner implements the same rules.
import {
  NetworkError,
  type SyncEngine,
  type SyncEngineDeps,
  type SyncRequest,
  type SyncResponse,
  type SyncTransport,
} from "./engine";
import {
  isNetworkStep,
  type Expect,
  type ExpectedRequest,
  type LocalState,
  type ServerRule,
  type SyncVector,
} from "./vector";

class VectorFailure extends Error {
  constructor(vector: string, step: number, problems: string[]) {
    super(`${vector}, step ${step}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "VectorFailure";
  }
}

const SET_KEYS = new Set(["tags", "tagsAdd", "tagsRemove"]);

/** Canonical form for comparison: sorted object keys, set-like arrays sorted, undefined dropped. */
function canonical(value: unknown, key?: string): unknown {
  if (Array.isArray(value)) {
    const items = value.map((v) => canonical(v));
    return key !== undefined && SET_KEYS.has(key) ? [...items].sort() : items;
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v, k)]),
    );
  }
  return value;
}

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const show = (v: unknown): string => JSON.stringify(canonical(v));

/** Outbox items compare equal when empty `fields`/`tagsAdd`/`tagsRemove` are absent. */
function normalizeOutboxItem(item: Record<string, unknown>): Record<string, unknown> {
  const isEmpty = (v: unknown): boolean =>
    v === undefined ||
    (Array.isArray(v) && v.length === 0) ||
    (v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
  const optional = new Set(["fields", "tagsAdd", "tagsRemove"]);
  // `parked: false` and no `parked` mean the same.
  const kept = Object.entries(item).filter(
    ([k, v]) => !(optional.has(k) && isEmpty(v)) && !(k === "parked" && v !== true),
  );
  return canonical(Object.fromEntries(kept)) as Record<string, unknown>;
}

const byKey =
  <T>(key: (t: T) => string) =>
  (a: T, b: T): number =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

/** Compares the engine's state with a step's expectation. Returns one line per mismatch. */
export function checkExpect(actual: LocalState, expect: Expect): string[] {
  const problems: string[] = [];
  if (expect.auth !== undefined && actual.auth !== expect.auth) {
    problems.push(`auth: expected ${expect.auth}, got ${actual.auth}`);
  }
  if (expect.cursor !== undefined && !same(actual.cursor, expect.cursor)) {
    problems.push(`cursor: expected ${show(expect.cursor)}, got ${show(actual.cursor)}`);
  }
  if (expect.entries !== undefined) {
    const wantIds = expect.entries.map((e) => e.id).sort();
    const gotIds = actual.entries.map((e) => e.id).sort();
    if (!same(wantIds, gotIds)) {
      problems.push(`entries: expected ids ${show(wantIds)}, got ${show(gotIds)}`);
    }
    for (const want of expect.entries) {
      const got = actual.entries.find((e) => e.id === want.id);
      if (got === undefined) continue;
      for (const [field, value] of Object.entries(want)) {
        const gotValue = (got as Record<string, unknown>)[field];
        if (!same(canonical(value, field), canonical(gotValue, field))) {
          problems.push(
            `entry ${want.id}.${field}: expected ${show(canonical(value, field))}, got ${show(canonical(gotValue, field))}`,
          );
        }
      }
    }
  }
  if (expect.tags !== undefined) {
    const sort = byKey<{ name: string }>((t) => t.name);
    if (!same([...expect.tags].sort(sort), [...actual.tags].sort(sort))) {
      problems.push(`tags: expected ${show(expect.tags)}, got ${show(actual.tags)}`);
    }
  }
  if (expect.outbox !== undefined) {
    const want = expect.outbox.map(normalizeOutboxItem);
    const got = actual.outbox.map(normalizeOutboxItem);
    if (!same(want, got)) problems.push(`outbox: expected ${show(want)}, got ${show(got)}`);
  }
  if (expect.audio !== undefined) {
    const sort = byKey<{ entryId: string }>((a) => a.entryId);
    if (!same([...expect.audio].sort(sort), [...actual.audio].sort(sort))) {
      problems.push(`audio: expected ${show(expect.audio)}, got ${show(actual.audio)}`);
    }
  }
  return problems;
}

/** The server for one network step: answers from its rules and records what was sent. */
export class ScriptedServer implements SyncTransport {
  readonly sent: SyncRequest[] = [];
  readonly problems: string[] = [];
  private readonly used: boolean[];

  constructor(private readonly rules: ServerRule[]) {
    this.used = rules.map(() => false);
  }

  async send(request: SyncRequest): Promise<SyncResponse> {
    this.sent.push(request);
    const line = `${request.method} ${request.path}`;
    const index = this.rules.findIndex((rule, i) => this.used[i] !== true && rule.on === line);
    const rule = this.rules[index];
    if (rule === undefined) {
      this.problems.push(`unexpected request: ${line}`);
      throw new NetworkError(`no scripted reply for ${line}`);
    }
    this.used[index] = true;
    if ("fail" in rule) throw new NetworkError();
    return { status: rule.reply.status, body: rule.reply.body };
  }

  /** Rules the engine never triggered: the vector expected a request that was not sent. */
  unusedRules(): string[] {
    return this.rules.filter((_, i) => this.used[i] !== true).map((r) => r.on);
  }
}

function matches(sent: SyncRequest, want: ExpectedRequest): boolean {
  if (`${sent.method} ${sent.path}` !== want.request) return false;
  if (!same(sent.query ?? {}, want.query ?? {})) return false;
  if (!same(sent.body, want.body)) return false;
  const headers = Object.fromEntries(
    Object.entries(sent.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return Object.entries(want.headers ?? {}).every(([k, v]) => headers[k.toLowerCase()] === v);
}

/**
 * Checks the requests an engine sent in one step: exactly the expected ones, in any order
 * except where `before` pairs demand one. Returns one line per mismatch.
 */
export function checkRequests(
  sent: SyncRequest[],
  expected: ExpectedRequest[],
  before: [number, number][] = [],
): string[] {
  const problems: string[] = [];
  // position[i] = index in `sent` of expected request i. Found by backtracking, so an
  // expected request that lists fewer headers cannot steal the match of a stricter one.
  const assign = (i: number, taken: Set<number>): (number | undefined)[] | undefined => {
    const want = expected[i];
    if (want === undefined) return [];
    for (const [j, s] of sent.entries()) {
      if (taken.has(j) || !matches(s, want)) continue;
      const rest = assign(i + 1, new Set(taken).add(j));
      if (rest !== undefined) return [j, ...rest];
    }
    return undefined;
  };
  let position = assign(0, new Set());
  if (position === undefined) {
    // No complete assignment: fall back to a greedy one so the report names what is missing.
    const taken = new Set<number>();
    position = expected.map((want) => {
      const at = sent.findIndex((s, j) => !taken.has(j) && matches(s, want));
      if (at === -1) {
        problems.push(`request not sent: ${show(want)}`);
        return undefined;
      }
      taken.add(at);
      return at;
    });
  }
  const used = new Set(position);
  sent.forEach((s, j) => {
    if (!used.has(j)) problems.push(`request not expected: ${show(s)}`);
  });
  for (const [first, second] of before) {
    const a = position[first];
    const b = position[second];
    if (a !== undefined && b !== undefined && a >= b) {
      problems.push(`order: request ${first} must be sent before request ${second}`);
    }
  }
  return problems;
}

/** Runs every step of a vector. Throws `VectorFailure` at the first step with a mismatch. */
export type VectorEngineFactory = (deps: Omit<SyncEngineDeps, "openStore">) => SyncEngine;

export async function runVector(vector: SyncVector, factory: VectorEngineFactory): Promise<void> {
  const ids = [...vector.mutationIds];
  let server = new ScriptedServer([]);
  const engine = factory({
    transport: { send: (request) => server.send(request) },
    nextMutationId: () => {
      const id = ids.shift();
      if (id === undefined)
        throw new Error("the engine asked for more mutation ids than the vector provides");
      return id;
    },
    now: () => vector.clock,
  });
  await engine.load(structuredClone(vector.initial));

  for (const [index, step] of vector.steps.entries()) {
    const problems: string[] = [];
    if (isNetworkStep(step)) {
      server = new ScriptedServer(step.server);
      try {
        await engine[step.action]();
      } catch (error) {
        // Engines resolve on failed or refused requests; a rejection is an engine bug.
        problems.push(
          `${step.action}() rejected: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      problems.push(...server.problems);
      problems.push(...server.unusedRules().map((on) => `scripted reply never requested: ${on}`));
      problems.push(...checkRequests(server.sent, step.requests, step.before));
    } else {
      server = new ScriptedServer([]);
      const { expect: _expect, ...action } = step;
      await engine.apply(action);
      problems.push(...server.problems);
    }
    if (step.expect !== undefined)
      problems.push(...checkExpect(await engine.snapshot(), step.expect));
    if (problems.length > 0) throw new VectorFailure(vector.name, index, problems);
  }
}
