/**
 * Typed error classes for the Groq integration layer.
 */

import { JourneyError } from '../../core/errors.js';

export class GroqError extends JourneyError {
  constructor(
    message: string,
    code = 'GROQ_ERROR',
    statusCode = 500,
    details: Record<string, unknown> = {},
  ) {
    super(message, code, statusCode, details);
  }
}

export class GroqAuthenticationError extends GroqError {
  constructor(
    message = 'Groq authentication failed: invalid or missing API key',
    details: Record<string, unknown> = {},
  ) {
    super(message, 'GROQ_AUTHENTICATION_ERROR', 401, details);
  }
}

export class GroqRateLimitError extends GroqError {
  public readonly retryDelaySeconds?: number;

  constructor(
    retryDelaySeconds?: number,
    message = 'Groq rate limit exceeded (HTTP 429)',
    details: Record<string, unknown> = {},
  ) {
    super(message, 'GROQ_RATE_LIMIT_ERROR', 429, {
      retryDelaySeconds,
      ...details,
    });
    this.retryDelaySeconds = retryDelaySeconds;
  }
}

export class GroqModelUnavailableError extends GroqError {
  constructor(
    modelName: string,
    reason = 'Model not found, deprecated or access restricted',
    statusCode = 404,
  ) {
    super(
      `Groq model '${modelName}' is unavailable: ${reason}`,
      'GROQ_MODEL_UNAVAILABLE',
      statusCode,
      { modelName, reason },
    );
  }
}

export class GroqTimeoutError extends GroqError {
  constructor(timeoutMs: number, operation = 'Inference') {
    super(`Groq ${operation} timed out after ${timeoutMs}ms`, 'GROQ_TIMEOUT_ERROR', 504, {
      timeoutMs,
      operation,
    });
  }
}

export class GroqVisionError extends GroqError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(`Groq Vision OCR failed: ${message}`, 'GROQ_VISION_ERROR', 422, details);
  }
}

export class GroqTranscriptionError extends GroqError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(
      `Groq Whisper transcription failed: ${message}`,
      'GROQ_TRANSCRIPTION_ERROR',
      422,
      details,
    );
  }
}
