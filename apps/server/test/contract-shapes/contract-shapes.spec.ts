import "reflect-metadata";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import { buildOpenApiDocument } from "../../src/openapi.js";
import { ShapesController } from "./shapes.js";

const FIXTURE = fileURLToPath(
  new URL("../../../../spec/api/contract-shapes.json", import.meta.url),
);

@Module({ controllers: [ShapesController] })
class ShapesModule {}

async function generate(): Promise<string> {
  const app = await NestFactory.create(ShapesModule, { logger: false });
  await app.init();
  const doc = `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`;
  await app.close();
  return doc;
}

describe("contract shapes fixture", () => {
  // UPDATE_FIXTURES=1 npm run test:unit -w server   rewrites the committed fixture.
  it("matches what @nestjs/swagger emits for the shape DTOs", async () => {
    const doc = await generate();
    if (process.env.UPDATE_FIXTURES === "1") writeFileSync(FIXTURE, doc);
    expect(readFileSync(FIXTURE, "utf8")).toBe(doc);
  });

  it("is OpenAPI 3.1.x and says null as a JSON Schema type, never `nullable`", async () => {
    const doc = await generate();
    expect((JSON.parse(doc) as { openapi: string }).openapi).toMatch(/^3\.1\./);
    expect(doc).toContain('"null"');
    expect(doc).not.toContain('"nullable"');
  });
});
