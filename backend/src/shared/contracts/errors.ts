export const errorStatus = {
  VALIDATION_FAILED: 400,
  TRIP_REQUIRED: 400,
  INVALID_SELECTION: 400,
  INVALID_AUDIO: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  NOT_TRIP_MEMBER: 403,
  TOOL_SCOPE_DENIED: 403,
  NOT_TRIP_OWNER: 403,
  CONSENT_REQUIRED: 403,
  LOCATION_NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  TRIP_NOT_FOUND: 404,
  USER_NOT_FOUND: 404,
  TOOL_NOT_FOUND: 404,
  STAGE_NOT_FOUND: 404,
  /** @deprecated Use JOURNEY_NOT_READY. */
  PLANS_NOT_READY: 409,
  JOURNEY_NOT_READY: 409,
  JOURNEY_BUSY: 409,
  TRIP_BUSY: 409,
  STAGE_LOCKED: 409,
  NOTHING_TO_UNDO: 409,
  LOCATION_SHARING_OFF: 409,
  /** An alternative run came back with the stage's own train or flight: there is no other option. */
  NO_ALTERNATIVE: 409,
  APPROVAL_EXPIRED: 409,
  APPROVAL_NOT_CONFIRMED: 409,
  COMMUNITY_TRIP_HELD: 409,
  EMAIL_TAKEN: 409,
  PHONE_TAKEN: 409,
  AUDIO_TOO_LARGE: 413,
  IDEMPOTENCY_KEY_REUSED: 422,
  CONTENT_REJECTED: 422,
  TOO_MANY_ATTEMPTS: 429,
  AI_SERVICE_FAILED: 502,
  AI_OUTPUT_INVALID: 502,
  PROVIDER_UNAVAILABLE: 503,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof errorStatus;

export class AppError extends Error {
  readonly statusCode: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.statusCode = errorStatus[code];
  }
}
