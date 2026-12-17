/**
 * Browser-only stand-in for the HTTP API, used when the app is built with
 * VITE_DEMO_MODE=true (the static public demo). It runs the server's own
 * schemas, geometry and drawing code, so inputs, errors and drawings match the
 * real API. Saved designs go to localStorage on this device instead of SQLite.
 *
 * Every call takes the same detour as a real request: the body is sent through
 * JSON (NaN becomes null, undefined is dropped) and the response is a fresh
 * JSON copy, so callers cannot tell the two apart.
 */
import { z } from "zod";
import { CRANE_OPTIONS, craneParamsSchema, deriveGeometry } from "../../server/src/domain/crane.ts";
import { drawingFileName, renderDrawing } from "../../server/src/domain/drawing.ts";
import {
  ApiError,
  BODY_LIMIT_BYTES,
  designNotFound,
  parseOrThrow,
  payloadTooLarge,
  versionConflict,
} from "../../server/src/errors.ts";
import {
  createBody,
  encodeCursor,
  idParams,
  listQuery,
  nameSchema,
  previewBody,
  updateBody,
} from "../../server/src/requests.ts";
import type { Api, CraneParams, Design, DesignSummary } from "./api.ts";
import { ApiRequestError } from "./apiError.ts";

const STORAGE_KEY = "crane-drawing-generator:demo-designs:v1";
/** Same page size the UI asks the API for. */
const PAGE_SIZE = "50";

/** The stored record has the same fields the API returns for a list item. */
const storedDesign = z.strictObject({
  id: z.int().min(1),
  name: nameSchema,
  params: craneParamsSchema,
  version: z.int().min(1),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

/** nextId is never reused, like SQLite AUTOINCREMENT: ids of earlier designs keep meaning one design. */
const storeSchema = z
  .strictObject({ nextId: z.int().min(1), designs: z.array(storedDesign) })
  .refine((s) => s.designs.every((d) => d.id < s.nextId) && new Set(s.designs.map((d) => d.id)).size === s.designs.length);

type Store = z.infer<typeof storeSchema>;

function storageError(message: string): ApiRequestError {
  return new ApiRequestError(500, "STORAGE_ERROR", message);
}

function storage(): Storage {
  try {
    return window.localStorage;
  } catch {
    throw storageError("This browser blocks storage for this site, so designs cannot be saved here.");
  }
}

/**
 * Data written by another version of the demo, or edited by hand, is refused instead of
 * repaired or overwritten: silently dropping someone's designs would be worse than an error.
 */
function readStore(): Store {
  let raw: string | null;
  try {
    raw = storage().getItem(STORAGE_KEY);
  } catch (err) {
    if (err instanceof ApiRequestError) throw err;
    throw storageError("This browser blocks storage for this site, so designs cannot be saved here.");
  }
  if (raw === null) return { nextId: 1, designs: [] };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    data = undefined;
  }
  const parsed = storeSchema.safeParse(data);
  if (!parsed.success) {
    throw storageError("Saved demo designs on this device cannot be read. Clear this site's data to start again.");
  }
  return parsed.data;
}

function writeStore(store: Store): void {
  try {
    storage().setItem(STORAGE_KEY, JSON.stringify(store));
  } catch (err) {
    if (err instanceof ApiRequestError) throw err;
    throw storageError("This device has no storage space left for the demo, so the design was not saved.");
  }
}

/** Simulates the wire: what the server would receive after fetch(JSON.stringify(body)). */
function send(body: unknown): unknown {
  const json = JSON.stringify(body);
  if (new TextEncoder().encode(json).length > BODY_LIMIT_BYTES) throw payloadTooLarge();
  return JSON.parse(json);
}

/** A fresh copy, like a parsed response body, so callers never share objects with the store. */
const reply = <T>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;

/** Runs one "request" and turns server-side errors into the client error the HTTP path throws. */
async function call<T>(handler: () => T, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  try {
    return handler();
  } catch (err) {
    if (err instanceof ApiRequestError) throw err;
    if (err instanceof ApiError) throw new ApiRequestError(err.statusCode, err.code, err.message, err.details);
    // The server logs and answers INTERNAL_ERROR without details; the console is this demo's log.
    console.error("Browser demo: unexpected error", err);
    throw new ApiRequestError(500, "INTERNAL_ERROR", "Unexpected error in the browser demo");
  }
}

const withGeometry = (d: DesignSummary): Design => ({ ...d, geometry: deriveGeometry(d.params) });

/** Same order as the API's list: newest change first, then highest id. */
const newestFirst = (a: DesignSummary, b: DesignSummary) =>
  a.updatedAt === b.updatedAt ? b.id - a.id : a.updatedAt < b.updatedAt ? 1 : -1;

function findOrThrow(store: Store, id: number): DesignSummary {
  const d = store.designs.find((x) => x.id === id);
  if (!d) throw designNotFound(id);
  return d;
}

function parseId(id: number): number {
  // The real path parameter is text, so the same id rules (and messages) apply.
  return parseOrThrow(idParams, { id: String(id) }).id;
}

export function createDemoApi(): Api {
  return {
    options: () => call(() => reply(CRANE_OPTIONS)),

    list: (cursor?: string) =>
      call(() => {
        // Same query the HTTP client builds: an empty cursor is left out.
        const q = parseOrThrow(listQuery, cursor ? { limit: PAGE_SIZE, cursor } : { limit: PAGE_SIZE });
        const limit = q.limit ?? 50;
        const after = q.cursor;
        const rows = readStore()
          .designs.filter((d) => !after || d.updatedAt < after.updatedAt || (d.updatedAt === after.updatedAt && d.id < after.id))
          .sort(newestFirst);
        const items = rows.slice(0, limit);
        const last = items.at(-1);
        const nextCursor = rows.length > limit && last ? encodeCursor({ updatedAt: last.updatedAt, id: last.id }) : null;
        return reply({ items, nextCursor });
      }),

    get: (id: number) =>
      call(() => {
        const n = parseId(id);
        return reply(withGeometry(findOrThrow(readStore(), n)));
      }),

    create: (name: string, params: CraneParams) =>
      call(() => {
        const body = parseOrThrow(createBody, send({ name, params }));
        const store = readStore();
        const ts = new Date().toISOString();
        const design: DesignSummary = {
          id: store.nextId,
          name: body.name,
          params: body.params,
          version: 1,
          createdAt: ts,
          updatedAt: ts,
        };
        writeStore({ nextId: store.nextId + 1, designs: [...store.designs, design] });
        return reply(withGeometry(design));
      }),

    /**
     * Optimistic concurrency as on the server. Read, check and write run in one synchronous
     * step, so calls in this tab cannot interleave; two tabs writing at the same instant are
     * not coordinated (localStorage has no transactions), an accepted limit for a demo.
     */
    update: (id: number, version: number, name: string, params: CraneParams) =>
      call(() => {
        const n = parseId(id);
        const body = parseOrThrow(updateBody, send({ name, params, version }));
        const store = readStore();
        const current = findOrThrow(store, n);
        if (current.version !== body.version) throw versionConflict(n, current.version);
        const design: DesignSummary = {
          ...current,
          name: body.name,
          params: body.params,
          version: current.version + 1,
          updatedAt: new Date().toISOString(),
        };
        writeStore({ ...store, designs: store.designs.map((d) => (d.id === n ? design : d)) });
        return reply(withGeometry(design));
      }),

    preview: (params: CraneParams, signal: AbortSignal) =>
      call(() => {
        const body = parseOrThrow(previewBody, send({ params }));
        const geometry = deriveGeometry(body.params);
        // The preview carries no user text, so a fixed name is used (same as the API).
        return reply({ geometry, svg: renderDrawing({ name: "Unsaved preview", params: body.params, geometry }) });
      }, signal),

    /**
     * The API serves this file from a URL; here the same SVG is built on the spot.
     * Only called for a design that was just saved or opened, so it is in the store.
     */
    drawingUrl: (id: number) => {
      try {
        const d = findOrThrow(readStore(), id);
        const svg = renderDrawing({
          name: d.name,
          params: d.params,
          geometry: deriveGeometry(d.params),
          saved: { id: d.id, version: d.version },
        });
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      } catch (err) {
        console.error("Browser demo: drawing could not be built", err);
        return "#";
      }
    },

    drawingFileName,
  };
}
