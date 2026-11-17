/**
 * Master Problem Case Lifecycle Service.
 * Manages problem creation, specialist orchestration, user clarification follow-ups,
 * action confirmation with idempotency, and status transitions.
 */

import { getLogger } from '../../../core/logger.js';
import { InvalidOptionIdError, InvalidStateTransitionError } from '../errors.js';
import { problemCaseRepository } from '../repositories/problem-case.repository.js';
import { problemEventRepository } from '../repositories/problem-event.repository.js';
import { resolutionRepository } from '../repositories/resolution.repository.js';
import {
  ActionConfirmationStatus,
  ProblemCaseRecord,
  ProblemCaseStatus,
  ProblemCategory,
  ProblemEventRecord,
  ProblemUnderstanding,
  ResolutionOption,
} from '../types.js';
import { problemContextService } from './problem-context.service.js';
import { problemNotificationService } from './problem-notification.service.js';
import { problemOrchestratorService } from './problem-orchestrator.service.js';
import { problemResolutionService } from './problem-resolution.service.js';
import { problemUnderstandingService } from './problem-understanding.service.js';

const logger = getLogger('ProblemCaseService');

export interface CreateCaseParams {
  userId: string;
  description: string;
  userLocation?: string;
  travelDateTime?: string;
  bookingReferences?: string[];
  itinerary?: Record<string, unknown>;
  preferences?: Record<string, unknown>;
}

export class ProblemCaseService {
  private readonly executedIdempotencyKeys = new Set<string>();

  public async createCase(params: CreateCaseParams): Promise<{
    problemCase: ProblemCaseRecord;
    understanding: ProblemUnderstanding;
    resolutionOptions: ResolutionOption[];
  }> {
    const { userId, description, userLocation, travelDateTime, bookingReferences, itinerary } =
      params;

    const problemId = `PRB-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const now = new Date().toISOString();

    // 1. Retrieve Traveler Context
    const context = await problemContextService.retrieveContext(
      userId,
      itinerary,
      bookingReferences,
    );

    // 2. Problem Understanding & Triage
    const understanding = await problemUnderstandingService.understand({
      userId,
      description,
      userLocation,
      travelDateTime,
      bookingReferences,
      itinerary: context.itinerary,
    });

    // 3. Coordinate Specialists
    const specialistData = await problemOrchestratorService.coordinateSpecialists(understanding, {
      userLocation,
      bookingReferences,
      origin: (context.itinerary as { origin?: string })?.origin,
      destination: context.activeTripDestination,
    });

    // 4. Generate Resolution Options
    const resolutionOptions = problemResolutionService.generateOptions(
      understanding,
      specialistData,
    );

    // Determine initial status
    let initialStatus: ProblemCaseStatus = 'OPEN';
    if (understanding.isInformationMissing) {
      initialStatus = 'WAITING_FOR_USER';
    } else if (resolutionOptions.some(o => o.requiresConfirmation)) {
      initialStatus = 'ACTION_REQUIRED';
    } else {
      initialStatus = 'ANALYZING';
    }

    const title = `${understanding.category.toUpperCase()}: ${understanding.subtype.replace(/_/g, ' ')}`;

    const problemCase: ProblemCaseRecord = {
      _id: problemId,
      problemId,
      userId,
      category: understanding.category,
      subtype: understanding.subtype,
      title,
      description: understanding.description,
      urgency: understanding.urgency,
      severity: understanding.severity,
      status: initialStatus,
      userLocation,
      affectedItinerary: context.itinerary,
      bookingReferences: bookingReferences || [],
      currentResolutionOptions: resolutionOptions,
      executedActions: [],
      clarificationPending: understanding.isInformationMissing,
      clarificationQuestions: understanding.clarificationQuestions,
      specialistOutputs: specialistData,
      createdAt: now,
      updatedAt: now,
    };

    // 5. Persist Case, Options, and Initial Audit Event
    await problemCaseRepository.save(problemCase);
    await resolutionRepository.saveMany(problemId, resolutionOptions);

    await problemEventRepository.save({
      _id: `EVT-${Date.now()}-1`,
      eventId: `EVT-${Date.now()}-1`,
      problemId,
      userId,
      eventType: 'CREATED',
      description: `Problem case opened: ${title}`,
      agent: 'problem_solver_agent',
      metadata: { urgency: understanding.urgency, severity: understanding.severity },
      timestamp: now,
    });

    if (understanding.isInformationMissing) {
      await problemEventRepository.save({
        _id: `EVT-${Date.now()}-2`,
        eventId: `EVT-${Date.now()}-2`,
        problemId,
        userId,
        eventType: 'CLARIFICATION_REQUESTED',
        description: `Requested ${understanding.clarificationQuestions.length} clarifying details from traveler`,
        agent: 'problem_solver_agent',
        metadata: { questions: understanding.clarificationQuestions },
        timestamp: now,
      });
    }

    // 6. Notify
    await problemNotificationService.notifyCaseCreated(problemCase);

    logger.info({ problemId, userId, category: understanding.category }, 'Problem case created');

    return {
      problemCase,
      understanding,
      resolutionOptions,
    };
  }

  public async getCase(problemId: string, userId: string): Promise<ProblemCaseRecord | null> {
    return problemCaseRepository.findById(problemId, userId);
  }

  public async listCases(
    userId: string,
    page = 1,
    limit = 20,
    status?: ProblemCaseStatus,
    category?: ProblemCategory,
  ): Promise<{ items: ProblemCaseRecord[]; total: number }> {
    return problemCaseRepository.findByUser(userId, page, limit, status, category);
  }

  public async getTimeline(problemId: string, userId: string): Promise<ProblemEventRecord[]> {
    const existing = await problemCaseRepository.findById(problemId, userId);
    if (!existing) {
      throw new Error(`Problem case '${problemId}' not found or access denied.`);
    }

    return problemEventRepository.findByProblemId(problemId, userId);
  }

  public validateStateTransition(currentStatus: ProblemCaseStatus, newStatus: ProblemCaseStatus): void {
    if (currentStatus === newStatus) return;

    if (currentStatus === 'RESOLVED') {
      if (newStatus !== 'CLOSED' && newStatus !== 'IN_PROGRESS') {
        throw new InvalidStateTransitionError(
          `Cannot transition problem case from 'RESOLVED' to '${newStatus}'. The case must be reopened first.`,
        );
      }
    }

    if (currentStatus === 'CLOSED') {
      if (newStatus !== 'IN_PROGRESS') {
        throw new InvalidStateTransitionError(
          `Cannot transition problem case from 'CLOSED' to '${newStatus}'. The case must be reopened first.`,
        );
      }
    }
  }

  public async continueCase(params: {
    problemId: string;
    userId: string;
    additionalInformation: string;
    selectedOptionId?: string;
    confirmAction?: boolean;
  }): Promise<ProblemCaseRecord> {
    const { problemId, userId, additionalInformation, selectedOptionId, confirmAction } = params;

    const existing = await problemCaseRepository.findById(problemId, userId);
    if (!existing) {
      throw new Error(`Problem case '${problemId}' not found or access denied.`);
    }

    // State transition check: cannot continue closed or resolved cases without reopening
    if (existing.status === 'RESOLVED' || existing.status === 'CLOSED') {
      throw new InvalidStateTransitionError(
        `Cannot update case '${problemId}' from '${existing.status}' status. The case must be reopened first.`,
      );
    }

    // Validate selectedOptionId if provided
    if (selectedOptionId) {
      if (selectedOptionId.includes('{{') || selectedOptionId.includes('}}')) {
        throw new InvalidOptionIdError(
          `Invalid option ID '${selectedOptionId}': unresolved template placeholder detected.`,
        );
      }
      const validOption = existing.currentResolutionOptions?.some(
        o => o.optionId === selectedOptionId,
      );
      if (!validOption) {
        throw new InvalidOptionIdError(
          `Option ID '${selectedOptionId}' is not among the valid resolution options for case '${problemId}'.`,
        );
      }
      existing.selectedOptionId = selectedOptionId;
    }

    const now = new Date().toISOString();

    // Re-evaluate description with additional information appended
    const updatedDescription = `${existing.description}. Additional context: ${additionalInformation}`;
    const understanding = await problemUnderstandingService.understand({
      userId,
      description: updatedDescription,
      userLocation: existing.userLocation,
      bookingReferences: existing.bookingReferences,
      itinerary: existing.affectedItinerary,
    });

    existing.description = updatedDescription;
    existing.urgency = understanding.urgency;
    existing.severity = understanding.severity;
    existing.clarificationPending = understanding.isInformationMissing;
    existing.clarificationQuestions = understanding.clarificationQuestions;
    existing.updatedAt = now;

    if (existing.clarificationPending) {
      existing.status = 'WAITING_FOR_USER';
    } else if (confirmAction && selectedOptionId) {
      existing.status = 'IN_PROGRESS';
    } else {
      existing.status = 'ACTION_REQUIRED';
    }

    await problemCaseRepository.save(existing);

    await problemEventRepository.save({
      _id: `EVT-${Date.now()}`,
      eventId: `EVT-${Date.now()}`,
      problemId,
      userId,
      eventType: 'CLASSIFIED',
      description: `Traveler provided additional details. Updated status to ${existing.status}`,
      agent: 'problem_solver_agent',
      metadata: { additionalInformation, selectedOptionId },
      timestamp: now,
    });

    return existing;
  }

  public async confirmAction(params: {
    problemId: string;
    userId: string;
    optionId: string;
    actionName: string;
    idempotencyKey: string;
    parameters?: Record<string, unknown>;
  }): Promise<{
    success: boolean;
    actionStatus: ActionConfirmationStatus;
    executionStatus: 'EXECUTION_PENDING' | 'EXECUTED' | 'EXECUTION_FAILED';
    providerExecutionIntegrated: boolean;
    problemCase: ProblemCaseRecord;
    actionResult: string;
    isDuplicate: boolean;
  }> {
    const { problemId, userId, optionId, actionName, idempotencyKey } = params;

    // Validate template placeholders
    if (optionId.includes('{{') || optionId.includes('}}')) {
      throw new InvalidOptionIdError(
        `Invalid option ID '${optionId}': unresolved template placeholder detected.`,
      );
    }
    if (idempotencyKey.includes('{{') || idempotencyKey.includes('}}')) {
      throw new InvalidOptionIdError(
        `Invalid idempotency key '${idempotencyKey}': unresolved template placeholder detected.`,
      );
    }

    // Idempotency check: prevent duplicate requests
    if (this.executedIdempotencyKeys.has(idempotencyKey)) {
      const existing = await problemCaseRepository.findById(problemId, userId);
      return {
        success: true,
        actionStatus: 'CONFIRMED',
        executionStatus: 'EXECUTION_PENDING',
        providerExecutionIntegrated: false,
        problemCase: existing!,
        actionResult: `Action '${actionName}' was already confirmed via idempotency key '${idempotencyKey}'. Execution remains pending external provider connectivity.`,
        isDuplicate: true,
      };
    }

    const existing = await problemCaseRepository.findById(problemId, userId);
    if (!existing) {
      throw new Error(`Problem case '${problemId}' not found or access denied.`);
    }

    if (existing.executedActions?.some(a => a.includes(idempotencyKey))) {
      this.executedIdempotencyKeys.add(idempotencyKey);
      return {
        success: true,
        actionStatus: 'CONFIRMED',
        executionStatus: 'EXECUTION_PENDING',
        providerExecutionIntegrated: false,
        problemCase: existing,
        actionResult: `Action '${actionName}' was already confirmed via idempotency key '${idempotencyKey}'. Execution remains pending external provider connectivity.`,
        isDuplicate: true,
      };
    }

    // State transition check: cannot confirm action on closed or resolved cases
    if (existing.status === 'RESOLVED' || existing.status === 'CLOSED') {
      throw new InvalidStateTransitionError(
        `Cannot confirm action on case '${problemId}' from '${existing.status}' status. The case must be reopened first.`,
      );
    }

    // Validate that optionId exists on the case
    const matchedOption = existing.currentResolutionOptions?.find(o => o.optionId === optionId);
    if (!matchedOption) {
      throw new InvalidOptionIdError(
        `Option ID '${optionId}' is not among the valid resolution options for case '${problemId}'.`,
      );
    }

    this.executedIdempotencyKeys.add(idempotencyKey);
    const now = new Date().toISOString();

    // Honest action execution lifecycle:
    // Case transitions to WAITING_FOR_PROVIDER because external GDS/airline/hotel/payment integrations
    // are unintegrated in this reference/testing environment.
    existing.status = 'WAITING_FOR_PROVIDER';
    existing.selectedOptionId = optionId;
    existing.executedActions.push(`${actionName}:${idempotencyKey}:CONFIRMED`);
    existing.updatedAt = now;

    await problemCaseRepository.save(existing);
    await resolutionRepository.updateOptionStatus(problemId, optionId, 'confirmed');

    await problemEventRepository.save({
      _id: `EVT-ACT-${Date.now()}`,
      eventId: `EVT-ACT-${Date.now()}`,
      problemId,
      userId,
      eventType: 'ACTION_CONFIRMED',
      description: `Traveler authorized and confirmed action: ${actionName} (Option: ${optionId})`,
      agent: 'problem_solver_agent',
      metadata: {
        optionId,
        actionName,
        idempotencyKey,
        actionStatus: 'CONFIRMED',
        executionStatus: 'EXECUTION_PENDING',
        providerExecutionIntegrated: false,
      },
      timestamp: now,
    });

    return {
      success: true,
      actionStatus: 'CONFIRMED',
      executionStatus: 'EXECUTION_PENDING',
      providerExecutionIntegrated: false,
      problemCase: existing,
      actionResult: `Action '${actionName}' confirmed by traveler. External provider integration (GDS/airline/hotel/refund) is not connected in reference mode; execution status is EXECUTION_PENDING. Case transitioned to WAITING_FOR_PROVIDER.`,
      isDuplicate: false,
    };
  }

  public async reopenCase(params: {
    problemId: string;
    userId: string;
    reason: string;
  }): Promise<ProblemCaseRecord> {
    const { problemId, userId, reason } = params;

    const existing = await problemCaseRepository.findById(problemId, userId);
    if (!existing) {
      throw new Error(`Problem case '${problemId}' not found or access denied.`);
    }

    if (existing.status !== 'RESOLVED' && existing.status !== 'CLOSED') {
      throw new InvalidStateTransitionError(
        `Cannot reopen case '${problemId}' in status '${existing.status}'. Only RESOLVED or CLOSED cases can be reopened.`,
      );
    }

    const now = new Date().toISOString();
    existing.status = 'IN_PROGRESS';
    existing.resolvedAt = undefined;
    existing.closedAt = undefined;
    existing.updatedAt = now;

    await problemCaseRepository.save(existing);

    const eventId = `EVT-REOPEN-${Date.now()}`;
    await problemEventRepository.save({
      _id: eventId,
      eventId,
      problemId,
      userId,
      eventType: 'REOPENED',
      description: `Problem case reopened. Reason: ${reason}`,
      agent: 'problem_solver_agent',
      metadata: { reason },
      timestamp: now,
    });

    return existing;
  }

  public async closeCase(problemId: string, userId: string): Promise<boolean> {
    const existing = await problemCaseRepository.findById(problemId, userId);
    if (!existing) {
      return false;
    }

    existing.status = 'CLOSED';
    existing.updatedAt = new Date().toISOString();
    existing.closedAt = new Date().toISOString();

    await problemCaseRepository.save(existing);

    await problemEventRepository.save({
      _id: `EVT-CLS-${Date.now()}`,
      eventId: `EVT-CLS-${Date.now()}`,
      problemId,
      userId,
      eventType: 'CLOSED',
      description: 'Problem case manually closed by user or customer support.',
      agent: 'problem_solver_agent',
      metadata: {},
      timestamp: new Date().toISOString(),
    });

    return true;
  }
}

export const problemCaseService = new ProblemCaseService();
