import type { z } from "zod";

/** Stable, documented error codes. Clients should branch on these, never on messages. */
export type ErrorCode =
  | "VALIDATION_FAILED"
  | "MALFORMED_REQUEST"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "DESIGN_NOT_FOUND"
  | "ROUTE_NOT_FOUND"
  | "VERSION_CONFLICT"
  | "HOST_NOT_ALLOWED"
  | "BAD_REQUEST"
  | "INTERNAL_ERROR";

export interface ErrorDetail {
  path: string;
  message: string;
}

export interface ErrorBody {
  error: { code: ErrorCode; message: string; details?: ErrorDetail[] };
}

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details: ErrorDetail[] | undefined;

  constructor(statusCode: number, code: ErrorCode, message: string, details?: ErrorDetail[]) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/** Parses untrusted input or throws a 400 with one detail per failing field. */
export function parseOrThrow<S extends z.ZodType>(schema: S, input: unknown, prefix = ""): z.infer<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details: ErrorDetail[] = [];
  const seen = new Set<string>();
  for (const issue of result.error.issues) {
    const path = [prefix, ...issue.path.map(String)].filter(Boolean).join(".");
    // Several checks can fail for one value with the same message (e.g. 1e308 is neither an int nor <= max).
    const key = `${path}\u0000${issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    details.push({ path, message: issue.message });
  }
  throw new ApiError(400, "VALIDATION_FAILED", "Request validation failed", details);
}

export function designNotFound(id: number): ApiError {
  return new ApiError(404, "DESIGN_NOT_FOUND", `Design ${id} does not exist`);
}

export function versionConflict(id: number, currentVersion: number): ApiError {
  return new ApiError(
    409,
    "VERSION_CONFLICT",
    `Design ${id} was changed by someone else (now version ${currentVersion}). Reload it and apply your edit again.`,
  );
}

/** Request bodies are small JSON documents; anything bigger is rejected early. */
export const BODY_LIMIT_BYTES = 16 * 1024;

export function payloadTooLarge(): ApiError {
  return new ApiError(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${BODY_LIMIT_BYTES} bytes`);
}
