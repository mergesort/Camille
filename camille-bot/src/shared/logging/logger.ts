import { SlackHttpError } from '../slack/errors';

export enum LogLevel {
  DEBUG = 'DEBUG',
  INFO = 'INFO',
  WARN = 'WARN',
  ERROR = 'ERROR',
}

export interface Logger {
  forEvent?(eventId: string): Logger;
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, error?: Error, meta?: Record<string, unknown>): void;
}

const numericFields = [
  'retryNum',
  'requestedCount',
  'appliedCount',
  'deletedCount',
  'linkIndex',
  'status',
  'durationMs',
  'linkCount',
  'foundLinks',
  'contextResponses',
  'unfurlCount',
];
const outcomes = new Set(['success', 'partial', 'uncertain', 'error']);
const retryReasons = new Set([
  'http_timeout',
  'http_error',
  'connection_failed',
  'ssl_error',
  'too_many_redirects',
  'unknown_error',
]);
export function safeRetryReason(reason: unknown) {
  return typeof reason === 'string' && retryReasons.has(reason) ? reason : undefined;
}

const errorTypes = new Set([
  'TypeError',
  'SyntaxError',
  'AbortError',
  'TimeoutError',
  'MissingScopeError',
  'SlackHttpError',
  'SlackRejection',
]);

export class CloudflareLogger implements Logger {
  constructor(
    private readonly context: string,
    private readonly eventId?: string,
  ) {}

  forEvent(eventId: string): CloudflareLogger {
    return new CloudflareLogger(this.context, eventId);
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.log(LogLevel.DEBUG, message, undefined, meta);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.log(LogLevel.INFO, message, undefined, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.log(LogLevel.WARN, message, undefined, meta);
  }

  error(message: string, error?: Error, meta?: Record<string, unknown>): void {
    this.log(LogLevel.ERROR, message, error, meta);
  }

  private log(
    level: LogLevel,
    message: string,
    error?: Error,
    meta?: Record<string, unknown>,
  ): void {
    // Only emit diagnostic fields we control. Errors may contain request bodies or URLs.
    const logData: Record<string, unknown> = {
      level,
      context: this.context,
      eventId: this.eventId,
      message,
      timestamp: new Date().toISOString(),
    };
    for (const key of numericFields) {
      const value = meta?.[key];
      if (typeof value === 'number' && Number.isFinite(value)) logData[key] = value;
    }
    const outcome = meta?.['outcome'];
    if (typeof outcome === 'string' && outcomes.has(outcome)) logData['outcome'] = outcome;
    logData['retryReason'] = safeRetryReason(meta?.['retryReason']);
    if (error instanceof SlackHttpError) logData['status'] = error.status;
    if (typeof meta?.['threaded'] === 'boolean') logData['threaded'] = meta['threaded'];
    if (error) logData['errorType'] = errorTypes.has(error.name) ? error.name : 'Error';
    console.log(JSON.stringify(logData));
  }
}
