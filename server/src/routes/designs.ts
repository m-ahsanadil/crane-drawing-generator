import type { FastifyInstance } from "fastify";
import { CRANE_OPTIONS, deriveGeometry } from "../domain/crane.ts";
import { drawingFileName, renderDrawing } from "../domain/drawing.ts";
import type { DesignRepository, StoredDesign } from "../db/designs.ts";
import { designNotFound, parseOrThrow, versionConflict } from "../errors.ts";
import { createBody, encodeCursor, idParams, listQuery, previewBody, updateBody } from "../requests.ts";

function withGeometry(d: StoredDesign) {
  return { ...d, geometry: deriveGeometry(d.params) };
}

function notFound(id: number): never {
  throw designNotFound(id);
}

export function registerDesignRoutes(app: FastifyInstance, repo: DesignRepository) {
  // The UI reads its hints from here so the limits live only in domain/crane.ts.
  app.get("/api/crane-options", async () => CRANE_OPTIONS);

  app.get("/api/designs", async (req) => {
    const q = parseOrThrow(listQuery, req.query);
    const { items, next } = repo.list(q.limit ?? 50, q.cursor);
    return { items, nextCursor: next ? encodeCursor(next) : null };
  });

  app.post("/api/designs", async (req, reply) => {
    const body = parseOrThrow(createBody, req.body);
    const design = repo.create(body.name, body.params);
    return reply.code(201).header("location", `/api/designs/${design.id}`).send(withGeometry(design));
  });

  app.get("/api/designs/:id", async (req) => {
    const { id } = parseOrThrow(idParams, req.params);
    return withGeometry(repo.get(id) ?? notFound(id));
  });

  app.put("/api/designs/:id", async (req) => {
    const { id } = parseOrThrow(idParams, req.params);
    const body = parseOrThrow(updateBody, req.body);
    const result = repo.update(id, body.version, body.name, body.params);
    if (result.kind === "not_found") notFound(id);
    if (result.kind === "conflict") {
      throw versionConflict(id, result.currentVersion);
    }
    return withGeometry(result.design);
  });

  app.get("/api/designs/:id/drawing.svg", async (req, reply) => {
    const { id } = parseOrThrow(idParams, req.params);
    const d = repo.get(id) ?? notFound(id);
    const svg = renderDrawing({
      name: d.name,
      params: d.params,
      geometry: deriveGeometry(d.params),
      saved: { id: d.id, version: d.version },
    });
    return reply
      .type("image/svg+xml; charset=utf-8")
      .header("content-disposition", `attachment; filename="${drawingFileName(d.id, d.version)}"`)
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'")
      .send(svg);
  });

  app.post("/api/preview", async (req) => {
    const body = parseOrThrow(previewBody, req.body);
    const geometry = deriveGeometry(body.params);
    // The preview carries no user text, so a fixed name is used.
    return { geometry, svg: renderDrawing({ name: "Unsaved preview", params: body.params, geometry }) };
  });
}
