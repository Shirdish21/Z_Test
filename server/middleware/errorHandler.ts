import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export function attachRequestId(req: Request, res: Response, next: NextFunction): void {
  const requestId = crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  res.on('finish', () => {
    if (!req.path.startsWith('/api')) return;
    const duration = Date.now() - start;
    // Never log authorization headers, cookies, or request bodies
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: duration,
      })
    );
  });
  next();
}

export function apiNotFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `API endpoint not found: ${req.method} ${req.path}`,
      requestId: req.requestId,
    },
  });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : 500;

  const isSyntaxError = err instanceof SyntaxError && 'body' in err;
  const effectiveStatus = isSyntaxError ? 400 : status;
  const message = isSyntaxError
    ? 'Malformed JSON request body.'
    : effectiveStatus >= 500
      ? 'An unexpected server error occurred.'
      : err instanceof Error
        ? err.message
        : 'Request failed.';

  if (effectiveStatus >= 500) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        requestId: req.requestId,
        error: err instanceof Error ? err.message : 'Unknown error',
      })
    );
  }

  res.status(effectiveStatus).json({
    error: {
      code: isSyntaxError ? 'INVALID_JSON' : effectiveStatus >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
      message,
      requestId: req.requestId,
    },
  });
}
