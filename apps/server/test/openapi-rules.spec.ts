// The contract's rules that can be checked mechanically, applied to the committed contract
// and to the contract-shapes fixture. A rule broken by a new DTO fails here, not in a client.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

type Property = { type?: string | string[]; anyOf?: { type?: string }[] };
type Schema = { properties?: Record<string, Property>; required?: string[] };

const isNullable = (p: Property): boolean =>
  (Array.isArray(p.type) && p.type.includes("null")) ||
  (p.anyOf ?? []).some((alt) => alt.type === "null");
type Doc = {
  openapi: string;
  paths: Record<
    string,
    Record<
      string,
      {
        operationId?: string;
        responses?: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }>;
      }
    >
  >;
  components?: { schemas?: Record<string, Schema> };
};

const SPEC_DIR = fileURLToPath(new URL("../../../spec/api/", import.meta.url));
const docs = ["openapi.json", "contract-shapes.json"].map(
  (file) => [file, readFileSync(SPEC_DIR + file, "utf8")] as const,
);

describe.each(docs)("contract rules: %s", (_file, text) => {
  const doc = JSON.parse(text) as Doc;

  it("is OpenAPI 3.1.x, saying null as a JSON Schema type", () => {
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(text).not.toContain('"nullable"');
  });

  it("gives every operation an operationId", () => {
    const missing = Object.entries(doc.paths).flatMap(([path, methods]) =>
      Object.entries(methods)
        .filter(([, op]) => typeof op.operationId !== "string" || op.operationId === "")
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );
    expect(missing).toEqual([]);
  });

  it("makes every nullable property required (the Rust types read null and absent alike)", () => {
    const offenders = Object.entries(doc.components?.schemas ?? {}).flatMap(([name, schema]) =>
      Object.entries(schema.properties ?? {})
        .filter(([prop, p]) => isNullable(p) && !(schema.required ?? []).includes(prop))
        .map(([prop]) => `${name}.${prop}`),
    );
    expect(offenders).toEqual([]);
  });

  it("uses the shared error shape for every error response", () => {
    const wrong = Object.entries(doc.paths).flatMap(([path, methods]) =>
      Object.entries(methods).flatMap(([method, op]) =>
        Object.entries(op.responses ?? {})
          .filter(([status]) => Number(status) >= 400)
          .filter(
            ([, r]) =>
              r.content?.["application/json"]?.schema?.$ref !== "#/components/schemas/ErrorDto",
          )
          .map(([status]) => `${method.toUpperCase()} ${path} ${status}`),
      ),
    );
    expect(wrong).toEqual([]);
  });
});
