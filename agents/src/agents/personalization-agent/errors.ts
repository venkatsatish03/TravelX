/**
 * Domain errors for Agent 12 — Personalization Agent.
 */

import { JourneyError } from '../../core/errors.js';

export class ProfileNotFoundError extends JourneyError {
  constructor(userId: string) {
    super(`Traveler profile for user '${userId}' was not found.`, 'PROFILE_NOT_FOUND', 404, {
      userId,
    });
    this.name = 'ProfileNotFoundError';
  }
}

export class PreferenceNotFoundError extends JourneyError {
  constructor(preferenceKey: string, userId: string) {
    super(
      `Preference '${preferenceKey}' was not found for user '${userId}'.`,
      'PREFERENCE_NOT_FOUND',
      404,
      { preferenceKey, userId },
    );
    this.name = 'PreferenceNotFoundError';
  }
}

export class PreferenceConflictError extends JourneyError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'PREFERENCE_CONFLICT', 409, details);
    this.name = 'PreferenceConflictError';
  }
}

export class PersonalizationDisabledError extends JourneyError {
  constructor(userId: string) {
    super(
      `Personalization is currently disabled for user '${userId}'.`,
      'PERSONALIZATION_DISABLED',
      403,
      { userId },
    );
    this.name = 'PersonalizationDisabledError';
  }
}

export class SensitiveInferenceBlockedError extends JourneyError {
  constructor(trait: string) {
    super(
      `Inference of sensitive personal characteristic '${trait}' is strictly prohibited.`,
      'SENSITIVE_INFERENCE_PROHIBITED',
      400,
      { trait },
    );
    this.name = 'SensitiveInferenceBlockedError';
  }
}

export class InvalidPreferenceError extends JourneyError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'INVALID_PREFERENCE', 400, details);
    this.name = 'InvalidPreferenceError';
  }
}
