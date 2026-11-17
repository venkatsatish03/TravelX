/**
 * Production Problem Solver Agent for JOURNEY AI Engine in TypeScript.
 * Identifies, diagnoses, coordinates, and resolves real-world travel crises.
 */

import { AgentExecutionStatus, AgentName } from '../../config/constants.js';
import { getLogger } from '../../core/logger.js';
import { AbstractBaseAgent } from '../../orchestration/registry.js';
import { AgentResponse } from '../../orchestration/schemas.js';
import { TravelState } from '../../orchestration/state.js';
import { ProblemSolverInputSchema, ProblemSolverOutputSchema } from './schemas.js';
import { problemCaseService } from './services/problem-case.service.js';

const logger = getLogger('ProblemSolverAgent');

export class ProblemSolverAgent extends AbstractBaseAgent {
  readonly agentName = AgentName.PROBLEM_SOLVER;
  readonly description =
    'Provides actionable triage, step-by-step resolution, and specialist coordination for on-trip travel crises.';
  readonly supportedIntents = [
    'problem_solving',
    'travel_problem',
    'missed_flight',
    'missed_connection',
    'lost_baggage',
    'lost_luggage',
    'hotel_problem',
    'booking_problem',
    'refund_problem',
    'payment_problem',
    'lost_document',
    'lost_passport',
    'emergency_assistance',
    'transport_problem',
    'travel_complaint',
    'general_travel_support',
  ];
  readonly inputSchema = ProblemSolverInputSchema;
  readonly outputSchema = ProblemSolverOutputSchema;

  async execute(state: TravelState): Promise<AgentResponse> {
    const query = state.query || 'I have encountered a travel problem';
    const userId = state.userId || 'anonymous-user';
    const tripContext = (state.tripContext as Record<string, unknown>) || {};
    const userLocation =
      (tripContext.destination as string) || (tripContext.location as string) || undefined;

    logger.info({ userId, query }, 'Executing ProblemSolverAgent workflow');

    try {
      const { problemCase, understanding, resolutionOptions } = await problemCaseService.createCase(
        {
          userId,
          description: query,
          userLocation,
          itinerary: tripContext.itinerary as Record<string, unknown> | undefined,
          bookingReferences: tripContext.bookingId
            ? [String(tripContext.bookingId)]
            : tripContext.flightNumber
              ? [String(tripContext.flightNumber)]
              : undefined,
        },
      );

      const triageAssessment =
        `Problem Category: ${understanding.category.toUpperCase()} (${understanding.subtype.replace(/_/g, ' ')}). ` +
        `Urgency: ${understanding.urgency}. ${understanding.userImpact}`;

      const stepByStepGuide: string[] = [
        ...understanding.immediateActions,
        'Review the resolution options below and confirm your preferred course of action.',
        'JOURNEY will track this problem until fully confirmed and settled.',
      ];

      const contactEntities: Array<Record<string, unknown>> = [];
      if (
        problemCase.specialistOutputs &&
        (problemCase.specialistOutputs as Record<string, unknown>)['safety_agent']
      ) {
        const safetySpecialist = (
          problemCase.specialistOutputs as Record<string, { data?: { contacts?: unknown[] } }>
        )['safety_agent'];
        if (safetySpecialist?.data?.contacts && Array.isArray(safetySpecialist.data.contacts)) {
          contactEntities.push(
            ...(safetySpecialist.data.contacts as Array<Record<string, unknown>>),
          );
        }
      }

      const documentChecklist: string[] = [];
      if (understanding.category === 'flight') {
        documentChecklist.push(
          'Original E-Ticket / Boarding Pass',
          'Booking Reference (PNR)',
          'Photo ID / Passport',
        );
      } else if (understanding.category === 'baggage') {
        documentChecklist.push(
          'Baggage Claim Tag Stub',
          'Property Irregularity Report (PIR)',
          'Flight Ticket',
        );
      } else if (understanding.category === 'documents') {
        documentChecklist.push(
          'Police Loss Certificate',
          'Proof of Citizenship',
          'Passport-size Photos',
        );
      } else if (understanding.category === 'accommodation') {
        documentChecklist.push('Hotel Confirmation Voucher', 'Proof of Payment / Bank Statement');
      }

      const structuredResult = {
        problemId: problemCase.problemId,
        triageAssessment,
        category: understanding.category,
        subtype: understanding.subtype,
        urgency: understanding.urgency,
        severity: understanding.severity,
        status: problemCase.status,
        immediateActions: understanding.immediateActions,
        stepByStepGuide,
        resolutionOptions,
        contactEntities,
        documentChecklist,
        specialistCoordination: problemCase.specialistOutputs,
        requiresUserAction: resolutionOptions.some(o => o.requiresConfirmation),
        legalDisclaimer: understanding.legalDisclaimer,
        emergencyNotice: understanding.emergencyNotice,
      };

      const sources = [
        'JOURNEY Problem Classification Engine',
        'Deterministic Severity Matrix',
        ...(problemCase.specialistOutputs
          ? Object.keys(problemCase.specialistOutputs).map(k => `Specialist: ${k}`)
          : []),
      ];

      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.SUCCESS,
        result: structuredResult,
        confidence: understanding.confidence,
        sources,
        retrievedAt: new Date().toISOString(),
        warnings: understanding.isInformationMissing ? understanding.clarificationQuestions : [],
        requiresUserAction: structuredResult.requiresUserAction,
        error: null,
      };
    } catch (err) {
      logger.error(`ProblemSolverAgent failed: ${(err as Error).message}`);
      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: ['Failed to analyze problem case'],
        requiresUserAction: false,
        error: (err as Error).message,
      };
    }
  }
}
