/**
 * Logger
 *
 * A unified logging system that works both locally and in production.
 * - In development: Logs appear in the terminal
 * - In production: Logs appear in the Cloudflare dashboard
 *
 * Uses structured JSON format for consistent parsing and filtering.
 */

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
    for (const key of [
      'retryNum',
      'retryReason',
      'deletedCount',
      'linkIndex',
      'status',
      'durationMs',
      'linkCount',
      'foundLinks',
      'contextResponses',
      'unfurlCount',
    ]) {
      const value = meta?.[key];
      if (typeof value === 'number' || typeof value === 'string') logData[key] = value;
    }
    if (typeof meta?.['threaded'] === 'boolean') logData['threaded'] = meta['threaded'];
    if (error) {
      logData['errorType'] = [
        'TypeError',
        'SyntaxError',
        'AbortError',
        'TimeoutError',
        'MissingScopeError',
      ].includes(error.name)
        ? error.name
        : 'Error';
    }
    console.log(JSON.stringify(logData));
  }
}
