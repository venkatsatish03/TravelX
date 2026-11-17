export type AgentErrorCode =
  | 'CONTRACT_VALIDATION_ERROR'
  | 'UNAUTHORIZED_USER_ACCESS'
  | 'INSUFFICIENT_CONSENT_SCOPE'
  | 'PROVIDER_RATE_LIMIT_EXCEEDED'
  | 'PROVIDER_AUTHENTICATION_FAILED'
  | 'PROVIDER_SERVICE_UNAVAILABLE'
  | 'APPROVAL_TOKEN_EXPIRED'
  | 'TERMS_HASH_MISMATCH'
  | 'RESOURCE_NOT_FOUND'
  | 'RSI_CONVERGENCE_FAILURE'
  | 'DATABASE_OPERATION_ERROR'
  | 'INTERNAL_EXECUTION_ERROR';

export class AgentError extends Error {
  public readonly code: AgentErrorCode;
  public readonly isRetryable: boolean;
  public readonly details?: unknown;
  public readonly statusCode: number;

  constructor(options: {
    message: string;
    code: AgentErrorCode;
    isRetryable?: boolean;
    details?: unknown;
    statusCode?: number;
  }) {
    super(options.message);
    this.name = 'AgentError';
    this.code = options.code;
    this.isRetryable = options.isRetryable ?? false;
    this.details = options.details;
    this.statusCode = options.statusCode ?? 500;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ValidationError extends AgentError {
  constructor(message: string, details?: unknown) {
    super({
      message,
      code: 'CONTRACT_VALIDATION_ERROR',
      isRetryable: false,
      details,
      statusCode: 400
    });
    this.name = 'ValidationError';
  }
}

export class OwnershipError extends AgentError {
  constructor(message: string = 'Access denied: caller does not own the requested resource') {
    super({
      message,
      code: 'UNAUTHORIZED_USER_ACCESS',
      isRetryable: false,
      statusCode: 403
    });
    this.name = 'OwnershipError';
  }
}

export class ProviderError extends AgentError {
  constructor(message: string, isRetryable: boolean = true, details?: unknown) {
    super({
      message,
      code: 'PROVIDER_SERVICE_UNAVAILABLE',
      isRetryable,
      details,
      statusCode: 502
    });
    this.name = 'ProviderError';
  }
}

export class RsiConvergenceError extends AgentError {
  constructor(message: string, details?: unknown) {
    super({
      message,
      code: 'RSI_CONVERGENCE_FAILURE',
      isRetryable: false,
      details,
      statusCode: 422
    });
    this.name = 'RsiConvergenceError';
  }
}

