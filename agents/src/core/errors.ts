/**
 * Custom error hierarchy for JOURNEY AI Engine in TypeScript.
 */

export class JourneyError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details: Record<string, unknown>;

  constructor(
    message: string,
    code = 'INTERNAL_ERROR',
    statusCode = 500,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ConfigurationError extends JourneyError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, 'CONFIGURATION_ERROR', 500, details);
  }
}

export class DatabaseConnectionError extends JourneyError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, 'DATABASE_CONNECTION_ERROR', 503, details);
  }
}

export class AgentExecutionError extends JourneyError {
  constructor(agentName: string, message: string, details: Record<string, unknown> = {}) {
    super(`Agent '${agentName}' execution failed: ${message}`, 'AGENT_EXECUTION_ERROR', 500, {
      agentName,
      ...details,
    });
  }
}

export class AgentNotFoundError extends JourneyError {
  constructor(agentName: string) {
    super(`Agent '${agentName}' is not registered in the system.`, 'AGENT_NOT_FOUND', 404, {
      agentName,
    });
  }
}

export class ProviderUnavailableError extends JourneyError {
  constructor(providerName: string, message: string, statusCode = 503) {
    super(
      `External provider '${providerName}' unavailable: ${message}`,
      'PROVIDER_UNAVAILABLE',
      statusCode,
      {
        provider: providerName,
      },
    );
  }
}

export class AIQuotaExceededError extends JourneyError {
  public readonly retryDelaySeconds?: number;

  constructor(
    retryDelaySeconds?: number,
    message = 'AI inference quota exceeded',
    details: Record<string, unknown> = {},
  ) {
    super(message, 'AI_QUOTA_EXCEEDED', 429, {
      retryDelaySeconds,
      ...details,
    });
    this.retryDelaySeconds = retryDelaySeconds;
  }
}

export class AuthenticationError extends JourneyError {
  constructor(message = 'Unauthorized') {
    super(message, 'AUTHENTICATION_FAILED', 401);
  }
}

export class SessionError extends JourneyError {
  constructor(sessionId: string, message: string) {
    super(`Session '${sessionId}' error: ${message}`, 'SESSION_ERROR', 400, {
      sessionId,
    });
  }
}

export class ValidationError extends JourneyError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, 'VALIDATION_ERROR', 422, details);
  }
}

export class BadRequestError extends JourneyError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, 'BAD_REQUEST', 400, details);
  }
}

export class UnsupportedMediaTypeError extends JourneyError {
  constructor(message = 'Unsupported Media Type', details: Record<string, unknown> = {}) {
    super(message, 'UNSUPPORTED_MEDIA_TYPE', 415, details);
  }
}

export class PayloadTooLargeError extends JourneyError {
  constructor(message = 'Payload Too Large', details: Record<string, unknown> = {}) {
    super(message, 'FILE_TOO_LARGE', 413, details);
  }
}
