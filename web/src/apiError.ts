import type { ErrorDetail } from "../../server/src/errors.ts";

// Its own module so demoApi.ts can use it without importing api.ts, which loads demoApi.ts
// with a top-level await: a cycle there would wait on itself and the app would never start.

/**
 * Any failed request. `code` is the server's stable error code, or NETWORK_ERROR.
 * The browser demo adds STORAGE_ERROR when this device cannot read or write its saved designs.
 */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ErrorDetail[];

  constructor(status: number, code: string, message: string, details: ErrorDetail[] = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
