/**
 * Custom error classes for the MoonStomper codebase.
 * Enables callers to distinguish recoverable vs fatal errors without parsing strings.
 */

export class FatalDbError extends Error {
  constructor(msg, { code = 'FATAL_DB', detail = '' } = {}) {
    super(msg);
    this.name = 'FatalDbError';
    this.code = code;
    this.detail = detail;
  }
}

export class RetryableError extends Error {
  constructor(msg, { retryAfterMs = 5000, detail = '' } = {}) {
    super(msg);
    this.name = 'RetryableError';
    this.retryAfterMs = retryAfterMs;
    this.detail = detail;
  }
}
