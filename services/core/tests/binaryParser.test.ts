import { Readable } from "node:stream";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerBinaryParsers } from "../src/http/binaryParser.js";

describe("streaming binary request limits", () => {
  it("accepts bounded uploads and rejects oversized declared and chunked bodies", async () => {
    const app = Fastify({ bodyLimit: 4 });
    registerBinaryParsers(app, 4);
    app.post("/upload", async (request) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request.body as AsyncIterable<Buffer>) chunks.push(chunk);
      return { bytes: Buffer.concat(chunks).length };
    });
    app.post("/small", { bodyLimit: 2 }, async (request) => {
      for await (const _chunk of request.body as AsyncIterable<Buffer>) { /* consume stream */ }
      return { ok: true };
    });
    const headers = { "content-type": "application/octet-stream" };
    expect((await app.inject({ method: "POST", url: "/upload", headers, payload: Buffer.from("1234") })).json()).toEqual({ bytes: 4 });
    expect((await app.inject({ method: "POST", url: "/upload", headers, payload: Buffer.from("12345") })).statusCode).toBe(413);
    const chunked = await app.inject({ method: "POST", url: "/upload", headers: { ...headers, "transfer-encoding": "chunked" }, payload: Readable.from([Buffer.from("123"), Buffer.from("456")]) });
    expect(chunked.statusCode).toBe(413);
    expect((await app.inject({ method: "POST", url: "/small", headers, payload: Buffer.from("123") })).statusCode).toBe(413);
    await app.close();
  });
});
