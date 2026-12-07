import { Transform } from "node:stream";
import type { FastifyInstance } from "fastify";

const binaryTypes = [
  "application/octet-stream", "application/pdf", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain", "text/markdown", "text/csv", "image/png", "image/jpeg", "image/jpg",
  "image/gif", "image/webp", "image/svg+xml",
];

/** Preserve streaming while enforcing the same limit for declared and chunked bodies. */
export function registerBinaryParsers(app: FastifyInstance, maxBytes: number) {
  for (const type of binaryTypes) {
    app.addContentTypeParser(type, (request, payload, done) => {
      const tooLarge = () => Object.assign(new Error("Request body too large"), { statusCode: 413 });
      const limit = Math.min(maxBytes, request.routeOptions.bodyLimit);
      if (Number(request.headers["content-length"]) > limit) return done(tooLarge(), undefined);
      let size = 0;
      const limited = new Transform({
        transform(chunk, _encoding, callback) {
          size += chunk.length;
          if (size > limit) callback(tooLarge());
          else callback(null, chunk);
        },
      });
      // A request may be rejected before its handler starts consuming the stream.
      limited.on("error", () => {});
      payload.on("error", (error) => limited.destroy(error));
      payload.pipe(limited);
      done(null, limited);
    });
  }
}
