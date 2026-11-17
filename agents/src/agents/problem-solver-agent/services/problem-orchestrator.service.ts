/**
 * Problem Orchestrator Service.
 * Conditionally coordinates specialized agents (Disruption, Safety, Translator)
 * with strict failure isolation, timeouts, and structured aggregation.
 */

import { getLogger } from '../../../core/logger.js';
import { alternativeRouteService } from '../../disruption-agent/services/alternative-route.service.js';
import { flightMonitorService } from '../../disruption-agent/services/flight-monitor.service.js';
import { emergencyContactsService } from '../../safety-agent/services/emergency-contacts.service.js';
import { translationService } from '../../translator-agent/services/translation.service.js';
import { ProblemUnderstanding, SpecialistCoordinationResult } from '../types.js';

const logger = getLogger('ProblemOrchestratorService');

export class ProblemOrchestratorService {
  public async coordinateSpecialists(
    understanding: ProblemUnderstanding,
    context?: {
      userLocation?: string;
      flightNumber?: string;
      bookingReferences?: string[];
      targetLanguage?: string;
      origin?: string;
      destination?: string;
    },
  ): Promise<Record<string, SpecialistCoordinationResult>> {
    const results: Record<string, SpecialistCoordinationResult> = {};
    const promises: Array<Promise<void>> = [];

    // Extract potential flight code from context.flightNumber, bookingReferences, or description
    let flightCode = context?.flightNumber;
    if (!flightCode && context?.bookingReferences && context.bookingReferences.length > 0) {
      for (const ref of context.bookingReferences) {
        const match = ref.match(/\b([A-Z0-9]{2}\s?\d{2,4})\b/i);
        if (match) {
          flightCode = match[1].replace(/\s+/g, '').toUpperCase();
          break;
        }
      }
    }
    if (!flightCode) {
      const match = understanding.description.match(/\b([A-Z0-9]{2}\s?\d{2,4})\b/i);
      if (match) flightCode = match[1].replace(/\s+/g, '').toUpperCase();
    }

    // Extract route if not provided
    let routeOrigin = context?.origin;
    let routeDestination = context?.destination;
    if (!routeOrigin || !routeDestination) {
      const routeMatch = understanding.description.match(
        /\b(?:from|between)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+(?:to|and)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)\b/i,
      );
      if (routeMatch) {
        if (!routeOrigin) routeOrigin = routeMatch[1].trim();
        if (!routeDestination) routeDestination = routeMatch[2].trim();
      }
    }

    // 1. Disruption Specialist (Flight / Transit / Alternatives)
    if (understanding.specialistAgents.includes('disruption_agent')) {
      promises.push(
        (async () => {
          const start = Date.now();
          try {
            if (flightCode) {
              const flight = await flightMonitorService.lookupFlight(flightCode);
              results['disruption_agent'] = {
                agentName: 'disruption_agent',
                status: 'success',
                data: { flight },
                summary: `Flight ${flight.flightNumber} status: ${flight.status} (${flight.airline || 'Airline'}). Delay: ${flight.delayMinutes ?? 'unknown'} min.`,
                sources: [flight.sourceMetadata?.provider || 'AviationDataNetwork'],
                executionTimeMs: Date.now() - start,
              };
            } else if (routeOrigin && routeDestination) {
              const altResult = await alternativeRouteService.findAlternatives({
                origin: routeOrigin,
                destination: routeDestination,
              });
              results['disruption_agent'] = {
                agentName: 'disruption_agent',
                status: 'success',
                data: { alternatives: altResult.alternatives },
                summary: `Retrieved ${altResult.alternatives.length} verified alternative corridors between ${routeOrigin} and ${routeDestination}.`,
                sources: ['Corridor Schedule Integrator'],
                executionTimeMs: Date.now() - start,
              };
            } else {
              results['disruption_agent'] = {
                agentName: 'disruption_agent',
                status: 'skipped',
                summary:
                  'Disruption specialist stood by: missing required flight number (e.g. NH880) or route corridor (origin/destination). Specify a flight number or route to retrieve live disruption status.',
                sources: [],
                executionTimeMs: Date.now() - start,
              };
            }
          } catch (err) {
            const errMsg = (err as Error).message || '';
            const isUnavailable =
              errMsg.includes('timeout') ||
              errMsg.includes('unavailable') ||
              errMsg.includes('network') ||
              errMsg.includes('503');
            logger.warn(`Disruption agent execution failed (isolated): ${errMsg}`);
            results['disruption_agent'] = {
              agentName: 'disruption_agent',
              status: isUnavailable ? 'unavailable' : 'failed',
              summary: isUnavailable
                ? 'Disruption specialist provider is currently unavailable or timed out.'
                : 'Disruption specialist encountered an execution error.',
              sources: [],
              executionTimeMs: Date.now() - start,
              error: errMsg,
            };
          }
        })(),
      );
    }

    // 2. Safety Specialist (Emergency Contacts & Consular Assistance)
    if (understanding.specialistAgents.includes('safety_agent')) {
      promises.push(
        (async () => {
          const start = Date.now();
          try {
            const loc = context?.userLocation || understanding.userLocation || 'Japan';
            const contactsData = await emergencyContactsService.getContactsForDestination(loc);

            if (contactsData.contacts.length === 0) {
              results['safety_agent'] = {
                agentName: 'safety_agent',
                status: 'unavailable',
                data: {
                  contacts: [],
                  immediateActionNotice: contactsData.immediateActionNotice,
                },
                summary: `Official emergency contacts directory is unavailable for location: ${loc}.`,
                sources: ['Official Emergency Contacts Directory'],
                executionTimeMs: Date.now() - start,
              };
            } else {
              results['safety_agent'] = {
                agentName: 'safety_agent',
                status: 'success',
                data: {
                  contacts: contactsData.contacts,
                  immediateActionNotice: contactsData.immediateActionNotice,
                },
                summary: `Retrieved ${contactsData.contacts.length} official emergency contacts for ${loc}.`,
                sources: ['Official Emergency Contacts Directory'],
                executionTimeMs: Date.now() - start,
              };
            }
          } catch (err) {
            logger.warn(`Safety agent execution failed (isolated): ${(err as Error).message}`);
            results['safety_agent'] = {
              agentName: 'safety_agent',
              status: 'failure',
              summary: 'Safety specialist failed to retrieve emergency directory.',
              sources: [],
              executionTimeMs: Date.now() - start,
              error: (err as Error).message,
            };
          }
        })(),
      );
    }

    // 3. Translator Specialist (Emergency & Local Communication Phrases)
    if (understanding.specialistAgents.includes('translator_agent')) {
      promises.push(
        (async () => {
          const start = Date.now();
          try {
            const targetLang = context?.targetLanguage || 'JA';
            const phrase = 'Please help me, I have lost my documents and need assistance.';
            const trans = await translationService.translateText(phrase, {
              targetLanguage: targetLang,
              sourceLanguage: 'EN',
              includePronunciation: false,
            });

            results['translator_agent'] = {
              agentName: 'translator_agent',
              status: 'success',
              data: { translation: trans },
              summary: `Emergency localized phrase translated into ${targetLang}: "${trans.translatedText}".`,
              sources: [trans.providerUsed || 'DeepL'],
              executionTimeMs: Date.now() - start,
            };
          } catch (err) {
            logger.warn(`Translator agent execution failed (isolated): ${(err as Error).message}`);
            results['translator_agent'] = {
              agentName: 'translator_agent',
              status: 'failure',
              summary: 'Translator specialist temporarily unavailable.',
              sources: [],
              executionTimeMs: Date.now() - start,
              error: (err as Error).message,
            };
          }
        })(),
      );
    }

    // Wait for all coordinated specialists in parallel
    await Promise.all(promises);

    return results;
  }
}

export const problemOrchestratorService = new ProblemOrchestratorService();
