/**
 * Domain error classes for Agent 13: Voice Agent.
 */

export class VoiceAgentBaseError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number = 500, code: string = 'VOICE_ERROR') {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class VoiceSessionNotFoundError extends VoiceAgentBaseError {
  constructor(sessionId: string) {
    super(`Voice session not found: ${sessionId}`, 404, 'VOICE_SESSION_NOT_FOUND');
  }
}

export class VoiceSessionUnauthorizedError extends VoiceAgentBaseError {
  constructor(sessionId: string, userId: string) {
    super(`User '${userId}' is not authorized to access voice session '${sessionId}'`, 403, 'VOICE_SESSION_UNAUTHORIZED');
  }
}

export class InvalidAudioError extends VoiceAgentBaseError {
  constructor(reason: string) {
    super(`Invalid audio payload: ${reason}`, 400, 'INVALID_AUDIO');
  }
}

export class AudioTooLargeError extends VoiceAgentBaseError {
  constructor(sizeBytes: number, maxBytes: number) {
    super(`Audio size ${sizeBytes} bytes exceeds maximum limit of ${maxBytes} bytes`, 413, 'AUDIO_TOO_LARGE');
  }
}

export class AudioDurationExceededError extends VoiceAgentBaseError {
  constructor(durationSeconds: number, maxSeconds: number) {
    super(`Audio duration ${durationSeconds.toFixed(1)}s exceeds maximum limit of ${maxSeconds}s`, 400, 'AUDIO_DURATION_EXCEEDED');
  }
}

export class UnsupportedAudioFormatError extends VoiceAgentBaseError {
  constructor(formatOrMime: string) {
    super(`Unsupported audio format or mime-type: ${formatOrMime}`, 415, 'UNSUPPORTED_AUDIO_FORMAT');
  }
}

export class SttProviderError extends VoiceAgentBaseError {
  constructor(message: string, originalError?: unknown) {
    super(`Speech-to-text provider failure: ${message}`, 502, 'STT_PROVIDER_ERROR');
    if (originalError && originalError instanceof Error) {
      this.stack = `${this.stack}\nCaused by: ${originalError.stack}`;
    }
  }
}

export class TtsProviderError extends VoiceAgentBaseError {
  constructor(message: string, originalError?: unknown) {
    super(`Text-to-speech provider failure: ${message}`, 500, 'TTS_PROVIDER_ERROR');
    if (originalError && originalError instanceof Error) {
      this.stack = `${this.stack}\nCaused by: ${originalError.stack}`;
    }
  }
}

export class VoiceRateLimitError extends VoiceAgentBaseError {
  constructor(message: string = 'Voice service rate limit exceeded') {
    super(message, 429, 'VOICE_RATE_LIMIT');
  }
}

