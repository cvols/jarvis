export class JarvisError extends Error {
  readonly code: string;

  constructor(message: string, code: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "JarvisError";
    this.code = code;
  }
}

export class NotFoundError extends JarvisError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, "not_found", options);
    this.name = "NotFoundError";
  }
}

export class ValidationError extends JarvisError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, "validation", options);
    this.name = "ValidationError";
  }
}

export class ConflictError extends JarvisError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, "conflict", options);
    this.name = "ConflictError";
  }
}

export class StaleSpecError extends JarvisError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, "stale_spec", options);
    this.name = "StaleSpecError";
  }
}

export class AuthError extends JarvisError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, "auth", options);
    this.name = "AuthError";
  }
}
