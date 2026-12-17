// Type-only imports are erased at build time. The normal bundle takes one tiny pure helper
// (drawingFileName) from the server; the demo build (VITE_DEMO_MODE=true) runs its domain code.
import type { CraneGeometry, CraneParams } from "../../server/src/domain/crane.ts";
import type { ErrorBody, ErrorDetail } from "../../server/src/errors.ts";
import { drawingFileName } from "../../server/src/domain/drawing.ts";
import { ApiRequestError } from "./apiError.ts";

/**
 * Build-time switch for the static public demo. Vite replaces the value while building, so in
 * a normal build the demo branch below is dead code and the demo module (with zod and the
 * server's domain code) is never bundled. A static import would keep their module-level code.
 */
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";

export type { CraneGeometry, CraneParams, ErrorDetail };
export { ApiRequestError };

export interface Design {
  id: number;
  name: string;
  params: CraneParams;
  version: number;
  createdAt: string;
  updatedAt: string;
  geometry: CraneGeometry;
}

export type DesignSummary = Omit<Design, "geometry">;

export interface CraneOptions {
  capacitiesKg: number[];
  limits: {
    spanMm: { min: number; max: number };
    railHeightMm: { min: number; max: number };
    liftingHeightMm: { min: number };
  };
  hookTopBelowRailMm: number;
}

async function request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      signal,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiRequestError(0, "NETWORK_ERROR", "Cannot reach the server. Is it running?");
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const e = (data as ErrorBody | undefined)?.error;
    if (e) throw new ApiRequestError(res.status, e.code, e.message, e.details);
    throw new ApiRequestError(res.status, "NETWORK_ERROR", `Server responded ${res.status}. Is the API running?`);
  }
  return data as T;
}

const httpApi = {
  options: () => request<CraneOptions>("GET", "/api/crane-options"),
  list: (cursor?: string) =>
    request<{ items: DesignSummary[]; nextCursor: string | null }>(
      "GET",
      `/api/designs?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    ),
  get: (id: number) => request<Design>("GET", `/api/designs/${id}`),
  create: (name: string, params: CraneParams) => request<Design>("POST", "/api/designs", { name, params }),
  update: (id: number, version: number, name: string, params: CraneParams) =>
    request<Design>("PUT", `/api/designs/${id}`, { name, params, version }),
  preview: (params: CraneParams, signal: AbortSignal) =>
    request<{ geometry: CraneGeometry; svg: string }>("POST", "/api/preview", { params }, signal),
  drawingUrl: (id: number) => `/api/designs/${id}/drawing.svg`,
  // Same name the server's Content-Disposition header gives; the demo has only this attribute.
  drawingFileName,
};

export type Api = typeof httpApi;

export const api: Api = DEMO_MODE ? (await import("./demoApi.ts")).createDemoApi() : httpApi;
