/**
 * Custom Error classes for the Problem Solver Agent.
 */

export class InvalidStateTransitionError extends Error {
  public readonly code = 'INVALID_STATE_TRANSITION';
  public readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'InvalidStateTransitionError';
  }
}

export class InvalidOptionIdError extends Error {
  public readonly code = 'INVALID_OPTION_ID';
  public readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'InvalidOptionIdError';
  }
}

