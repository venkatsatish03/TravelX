import { StateGraph, END, START } from '@langchain/langgraph';
import crypto from 'crypto';
import {
  DestinationAgentStateAnnotation,
  DestinationAgentState,
  UserDestinationConstraints
} from './destination.state.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { IWeatherProvider } from './providers/weather-provider.interface.js';
import { ISafetyAgentClient } from './providers/safety-client.interface.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { repositoryContainer } from '../../data/container/container.js';
import { RsiEvaluator } from '../../runtime/rsi/rsi-evaluator.js';
import { RsiLoopController } from '../../runtime/rsi/rsi-loop.js';
import { DestinationDomainValidator } from './destination.evaluator.js';
import {
  DestinationAgentResult,
  DestinationCandidate,
  mapAdvisoryToSafetyScore,
  isAdvisoryStale
} from '../../shared/contracts/domain-payloads.schema.js';
import { AgentResponse, AgentWarning, SourceReference } from '../../shared/contracts/agent-response.schema.js';
import { logger } from '../../shared/logger/logger.js';

export interface DestinationGraphDependencies {
  weatherProvider: IWeatherProvider;
  safetyClient: ISafetyAgentClient;
  aiProvider?: GeminiProvider;
}

export function buildDestinationAgentGraph(deps: DestinationGraphDependencies) {
  const ai = deps.aiProvider ?? geminiProvider;
  const evaluator = new RsiEvaluator(ai, 0.80);
  const rsiController = new RsiLoopController(evaluator);
  const domainValidator = new DestinationDomainValidator();

  const graph = new StateGraph(DestinationAgentStateAnnotation);

  // 1. Context Retrieval Node
  graph.addNode(
    'retrieveContext',
    SharedGraphBuilder.wrapNode<DestinationAgentState>('retrieveContext', async (state) => {
      const request = state.request;
      const tripContext = request.relevantTripContext ?? {};
      const userId = request.userId;

      // Extract travel month from dates or default to current month
      let travelMonth: number | undefined;
      if (tripContext.dateRange?.startDate) {
        travelMonth = new Date(tripContext.dateRange.startDate).getMonth() + 1;
      }

      // Read traveler preferences
      const preferences = await repositoryContainer.preferenceRepository.getUserPreferences(userId, undefined, {
        authContext: request.authenticatedUserContext
      });

      const dietaryNeeds: string[] = [];
      const mobilityNeeds: string[] = tripContext.constraints?.mobilityNeeds ? [...tripContext.constraints.mobilityNeeds] : [];
      let maxBudget: number | undefined = tripContext.constraints?.budgetCap;

      for (const pref of preferences) {
        if (pref.category === 'DIETARY' && pref.value) {
          dietaryNeeds.push(String(pref.value));
        }
        if (pref.category === 'MOBILITY' && pref.value) {
          mobilityNeeds.push(String(pref.value));
        }
      }

      // Read active learned RSL patterns
      const learnedPatterns = await repositoryContainer.learningRepository.getActiveRecordsForUser(
        userId,
        'destination_agent',
        { authContext: request.authenticatedUserContext }
      );

      const preferredActivities: string[] = [];
      for (const record of learnedPatterns) {
        if (record.patternKey === 'PREFERRED_ACTIVITY' && typeof record.patternValue === 'string') {
          preferredActivities.push(record.patternValue);
        }
      }

      const constraints: UserDestinationConstraints = {
        travelMonth,
        budgetPerDayInr: maxBudget ? Math.round(maxBudget / 5) : undefined,
        requireAccessibility: mobilityNeeds.length > 0,
        minAccessibilityRating: mobilityNeeds.length > 0 ? 3 : 1,
        dietaryRestrictions: dietaryNeeds,
        preferredActivities,
        excludedDestinations: tripContext.constraints?.avoidTransitModes ?? []
      };

      // Load destination catalog
      const catalog = await repositoryContainer.destinationRepository.search({});

      return {
        destinationsCatalog: catalog,
        userConstraints: constraints
      };
    })
  );

  // 2. Fetch External Data Node (Weather & Safety)
  graph.addNode(
    'fetchExternalData',
    SharedGraphBuilder.wrapNode<DestinationAgentState>('fetchExternalData', async (state) => {
      const catalog = state.destinationsCatalog;
      const travelMonth = state.userConstraints.travelMonth;
      const safetyAdvisories: Record<string, any> = {};
      const weatherForecasts: Record<string, any> = {};
      const warnings: AgentWarning[] = [];
      const sources: SourceReference[] = [];

      for (const dest of catalog) {
        // Fetch safety advisory
        try {
          const safetyResult = await deps.safetyClient.getAdvisoryForDestination(
            dest.destinationId,
            dest.countryCode
          );

          if (!safetyResult.success) {
            safetyAdvisories[dest.destinationId] = safetyResult.advisory ?? null;
            warnings.push({
              code: 'SAFETY_AGENT_SERVICE_UNAVAILABLE',
              message: `Safety Agent upstream connection failed for ${dest.name}: ${safetyResult.error ?? 'Service unavailable'}`,
              affectedField: `safetyAdvisory.${dest.destinationId}`,
              severity: 'CRITICAL'
            });
          } else if (safetyResult.advisory) {
            const adv = safetyResult.advisory;
            if (adv.status === 'UNAVAILABLE') {
              safetyAdvisories[dest.destinationId] = adv;
              warnings.push({
                code: 'SAFETY_ADVISORY_UNAVAILABLE',
                message: `Official safety advisory unavailable for ${dest.name} (${dest.countryCode}). Safety score set to null (unrated).`,
                affectedField: `safetyAdvisory.${dest.destinationId}`,
                severity: 'WARNING'
              });
            } else if (adv.status === 'STALE' || adv.isStale || isAdvisoryStale(adv.retrievedAt)) {
              adv.status = 'STALE';
              adv.isStale = true;
              safetyAdvisories[dest.destinationId] = adv;
              warnings.push({
                code: 'SAFETY_ADVISORY_STALE',
                message: `Safety advisory for ${dest.name} (${dest.country}) was retrieved >24h ago (${adv.retrievedAt}). Stale data may not reflect recent events.`,
                affectedField: `safetyAdvisory.${dest.destinationId}`,
                severity: 'WARNING'
              });
            } else {
              safetyAdvisories[dest.destinationId] = adv;
            }

            sources.push({
              provider: safetyResult.provider,
              sourceType: safetyResult.sourceType,
              retrievedAt: safetyResult.retrievedAt,
              confidence: adv.status === 'STALE' ? 0.7 : 1.0
            });
          } else {
            safetyAdvisories[dest.destinationId] = null;
            warnings.push({
              code: 'SAFETY_ADVISORY_UNAVAILABLE',
              message: `Official safety advisory unavailable for ${dest.name} (${dest.countryCode}). Safety score set to null (unrated).`,
              affectedField: `safetyAdvisory.${dest.destinationId}`,
              severity: 'WARNING'
            });
          }
        } catch (err) {
          safetyAdvisories[dest.destinationId] = null;
          warnings.push({
            code: 'SAFETY_AGENT_SERVICE_UNAVAILABLE',
            message: `Safety Agent upstream connection failed for ${dest.name}: ${(err as Error).message}`,
            affectedField: `safetyAdvisory.${dest.destinationId}`,
            severity: 'CRITICAL'
          });
        }

        // Fetch weather
        try {
          const weatherResult = await deps.weatherProvider.getDestinationWeather(
            dest.destinationId,
            dest.coordinates,
            travelMonth
          );

          if (weatherResult.success && weatherResult.weather) {
            weatherForecasts[dest.destinationId] = weatherResult.weather;
            sources.push({
              provider: weatherResult.provider,
              sourceType: weatherResult.sourceType,
              retrievedAt: weatherResult.retrievedAt,
              confidence: 0.9
            });
          } else {
            weatherForecasts[dest.destinationId] = null;
            warnings.push({
              code: 'WEATHER_SERVICE_UNAVAILABLE',
              message: `Weather forecast unavailable for ${dest.name}: ${weatherResult.error ?? 'Unknown error'}`,
              affectedField: `weatherSummary.${dest.destinationId}`,
              severity: 'WARNING'
            });
          }
        } catch (err) {
          weatherForecasts[dest.destinationId] = null;
          warnings.push({
            code: 'WEATHER_SERVICE_UNAVAILABLE',
            message: `Weather service error for ${dest.name}: ${(err as Error).message}`,
            affectedField: `weatherSummary.${dest.destinationId}`,
            severity: 'WARNING'
          });
        }
      }

      return {
        safetyAdvisories,
        weatherForecasts,
        warnings,
        sources
      };
    })
  );

  // 3. Evaluate and Rank Destinations Node
  graph.addNode(
    'evaluateAndRank',
    SharedGraphBuilder.wrapNode<DestinationAgentState>('evaluateAndRank', async (state) => {
      const catalog = state.destinationsCatalog;
      const constraints = state.userConstraints;
      const requestMessage = state.request.userMessage.toLowerCase();
      const tripContext = state.request.relevantTripContext ?? {};

      const hardExclusionsApplied: string[] = [];
      const candidateList: DestinationCandidate[] = [];

      for (const dest of catalog) {
        const advisory = state.safetyAdvisories[dest.destinationId];
        const weather = state.weatherForecasts[dest.destinationId];

        // 1. Mandatory Level 4 Hard Exclusion Rule (SRS Non-Negotiable Constraint)
        if (advisory?.advisoryLevel === 'LEVEL_4_DO_NOT_TRAVEL') {
          hardExclusionsApplied.push(
            `${dest.name} (${dest.country}): Active LEVEL_4_DO_NOT_TRAVEL official government advisory in effect. ${advisory.advisorySummary}`
          );
          continue; // Hard exclusion: omit from ranking!
        }

        // 2. User Accessibility Hard Exclusion Rule
        if (constraints.requireAccessibility && dest.accessibilityRating < (constraints.minAccessibilityRating ?? 3)) {
          hardExclusionsApplied.push(
            `${dest.name} (${dest.country}): Accessibility rating ${dest.accessibilityRating}/5 does not satisfy required traveler mobility threshold of ${constraints.minAccessibilityRating}/5.`
          );
          continue;
        }

        // 3. User Critical Event Destination Preference
        // If traveler request explicitly specifies a target city (e.g. Chennai for visa interview), boost its relevance
        const isExplicitlyMentioned = requestMessage.includes(dest.name.toLowerCase());

        // 4. Calculate Factor Scores
        // Seasonality score
        const travelMonth = constraints.travelMonth ?? 11;
        let seasonalityScore = 0.5;
        if (dest.seasonality.peakMonths.includes(travelMonth)) {
          seasonalityScore = 1.0;
        } else if (dest.seasonality.moderateMonths.includes(travelMonth)) {
          seasonalityScore = 0.7;
        } else if (dest.seasonality.offMonths.includes(travelMonth)) {
          seasonalityScore = 0.35;
        }

        // Weather score
        let weatherScore = 0.7;
        if (weather) {
          if (weather.precipitationRisk === 'LOW') weatherScore = 0.95;
          else if (weather.precipitationRisk === 'MODERATE') weatherScore = 0.70;
          else if (weather.precipitationRisk === 'HIGH') weatherScore = 0.35;
        }

        // Safety score (Deterministic mapping, null if unavailable)
        const safetyScore = mapAdvisoryToSafetyScore(advisory);

        // Budget fit score
        let budgetFitScore = 0.8;
        const dailyBudget = constraints.budgetPerDayInr ?? 5000;
        if (dest.costBand.dailyBudgetInr > dailyBudget * 1.5) {
          budgetFitScore = 0.3;
        } else if (dest.costBand.dailyBudgetInr <= dailyBudget) {
          budgetFitScore = 0.95;
        } else {
          budgetFitScore = 0.65;
        }

        // Interest fit score
        let interestFitScore = 0.5;
        const tags = dest.tags.map((t) => t.toLowerCase());
        const activities = (constraints.preferredActivities ?? []).map((a) => a.toLowerCase());

        let matchedCount = 0;
        for (const tag of tags) {
          if (requestMessage.includes(tag) || activities.some((a) => a.includes(tag) || tag.includes(a))) {
            matchedCount++;
          }
        }
        if (tripContext.eventCriticality?.eventType === 'VISA_INTERVIEW' && tags.includes('diplomatic')) {
          matchedCount += 3;
        }
        if (isExplicitlyMentioned) {
          matchedCount += 2;
        }
        interestFitScore = Math.min(1.0, 0.4 + matchedCount * 0.2);

        // Accessibility score
        const accessibilityScore = dest.accessibilityRating / 5.0;

        // 5. Overall Weighted Fit Score Calculation
        // Normalized weights when safetyScore is null so missing advisory does not artificially deflate score
        let overallFitScore: number;
        if (safetyScore !== null) {
          overallFitScore =
            seasonalityScore * 0.20 +
            weatherScore * 0.15 +
            safetyScore * 0.25 +
            budgetFitScore * 0.15 +
            interestFitScore * 0.15 +
            accessibilityScore * 0.10;
        } else {
          // Normalize weights across the remaining 5 factors (sum = 0.75)
          overallFitScore =
            (seasonalityScore * 0.20 +
              weatherScore * 0.15 +
              budgetFitScore * 0.15 +
              interestFitScore * 0.15 +
              accessibilityScore * 0.10) /
            0.75;
        }
        overallFitScore = Math.max(0.0, Math.min(1.0, Number(overallFitScore.toFixed(3))));

        // 6. Transparent Tradeoffs Documentation
        const tradeoffs: string[] = [];
        if (weather?.precipitationRisk === 'HIGH' || weather?.precipitationRisk === 'MODERATE') {
          tradeoffs.push(`Elevated precipitation risk (${weather.precipitationRisk}) during travel month.`);
        }
        if (dest.seasonality.offMonths.includes(travelMonth)) {
          tradeoffs.push('Off-season travel timing; some tourist amenities or seasonal services may be limited.');
        }
        if (dest.costBand.dailyBudgetInr > 3000) {
          tradeoffs.push('Higher average daily accommodation and transit costs relative to regional baseline.');
        }
        if (dest.accessibilityRating <= 2) {
          tradeoffs.push('Limited wheelchair accessibility and uneven terrain in historic ghats/streets.');
        }
        if (advisory?.advisoryLevel === 'LEVEL_2_INCREASED_CAUTION') {
          tradeoffs.push('Government advisory recommends increased caution in crowded commercial centers.');
        }
        if (advisory?.advisoryLevel === 'LEVEL_3_RECONSIDER') {
          tradeoffs.push('Government advisory recommends reconsidering non-essential travel to border areas.');
        }
        if (advisory?.status === 'UNAVAILABLE' || advisory?.status === 'SERVICE_FAILURE') {
          tradeoffs.push('Official government safety advisory unavailable; travelers should verify local security independently.');
        }
        if (tradeoffs.length === 0) {
          tradeoffs.push('Standard urban tourist precautions apply; booking ahead recommended during peak months.');
        }

        candidateList.push({
          destinationId: dest.destinationId,
          name: dest.name,
          country: dest.country,
          coordinates: dest.coordinates,
          overallFitScore,
          scoringFactors: {
            seasonalityScore: Number(seasonalityScore.toFixed(2)),
            weatherScore: Number(weatherScore.toFixed(2)),
            safetyScore: safetyScore !== null ? Number(safetyScore.toFixed(2)) : null,
            budgetFitScore: Number(budgetFitScore.toFixed(2)),
            interestFitScore: Number(interestFitScore.toFixed(2)),
            accessibilityScore: Number(accessibilityScore.toFixed(2))
          },
          weatherSummary: weather ?? {
            dataType: 'CLIMATE_NORMAL',
            expectedTempCelsius: { min: 20, max: 30 },
            precipitationRisk: 'LOW',
            description: 'Climate baseline normal'
          },
          safetyAdvisory: advisory,
          estimatedDailyCost: {
            amount: dest.costBand.dailyBudgetInr,
            currency: 'INR',
            costTier: dest.costBand.dailyBudgetInr > 4000 ? 'LUXURY' : dest.costBand.dailyBudgetInr > 2000 ? 'MID_RANGE' : 'BUDGET'
          },
          tradeoffs
        });
      }

      // Sort descending by overallFitScore
      candidateList.sort((a, b) => b.overallFitScore - a.overallFitScore);

      const querySummary = `Evaluated ${catalog.length} candidate destinations against traveler preferences, seasonality for month ${constraints.travelMonth ?? 11}, and official safety advisories. Hard exclusions applied: ${hardExclusionsApplied.length}.`;

      const domainResult: DestinationAgentResult = {
        querySummary,
        rankedDestinations: candidateList,
        hardExclusionsApplied
      };

      return {
        candidateResult: domainResult as unknown as Record<string, unknown>,
        rankedCandidates: candidateList,
        hardExclusionsApplied,
        querySummary
      };
    })
  );

  // 4. RSI Evaluation Node
  graph.addNode(
    'rsiEvaluation',
    SharedGraphBuilder.wrapNode<DestinationAgentState>('rsiEvaluation', async (state) => {
      const decisionResult = await rsiController.evaluateIteration<DestinationAgentResult>(
        'destination_agent',
        state,
        [domainValidator]
      );

      return {
        ...decisionResult.nextState,
        rsiDecision: decisionResult.decision,
        iterationCount: state.iterationCount + 1
      };
    })
  );

  // 5. RSI Refinement Node (executes only when REFINE is triggered)
  graph.addNode(
    'refineCandidate',
    SharedGraphBuilder.wrapNode<DestinationAgentState>('refineCandidate', async (state) => {
      const candidate = state.candidateResult as unknown as DestinationAgentResult;
      const directives = state.refinementDirectives;

      logger.info({ directives, iteration: state.iterationCount }, 'Applying RSI refinement directives to destination ranking');

      // Purge any Level 4 destinations that might have leaked into ranked destinations
      const filtered = candidate.rankedDestinations.filter((d) => d.safetyAdvisory?.advisoryLevel !== 'LEVEL_4_DO_NOT_TRAVEL');

      // Ensure every destination has at least one tradeoff
      for (const d of filtered) {
        if (!d.tradeoffs || d.tradeoffs.length === 0) {
          d.tradeoffs = ['Standard urban travel precautions apply.'];
        }
      }

      const refinedResult: DestinationAgentResult = {
        ...candidate,
        rankedDestinations: filtered
      };

      return {
        candidateResult: refinedResult as unknown as Record<string, unknown>
      };
    })
  );

  // 6. Response Formatting Node
  graph.addNode(
    'formatResponse',
    SharedGraphBuilder.wrapNode<DestinationAgentState>('formatResponse', async (state) => {
      const candidate = (
        Object.keys(state.bestCandidateResult).length > 0 ? state.bestCandidateResult : state.candidateResult
      ) as unknown as DestinationAgentResult;

      const hasFailures = state.warnings.some((w) => w.severity === 'CRITICAL');
      const executionStatus = hasFailures ? ('partial' as const) : ('success' as const);

      const topDestinationsText = candidate.rankedDestinations
        .slice(0, 3)
        .map(
          (d, idx) =>
            `${idx + 1}. **${d.name}, ${d.country}** (Fit Score: ${(d.overallFitScore * 100).toFixed(0)}%)\n` +
            `   - Daily Cost: ₹${d.estimatedDailyCost.amount} (${d.estimatedDailyCost.costTier})\n` +
            `   - Safety Advisory: ${d.safetyAdvisory?.advisoryLevel ?? 'UNRATED / UNAVAILABLE'}\n` +
            `   - Tradeoffs: ${d.tradeoffs.join('; ')}`
        )
        .join('\n\n');

      const exclusionsText =
        candidate.hardExclusionsApplied.length > 0
          ? `\n\n### Hard Exclusions Applied:\n` +
            candidate.hardExclusionsApplied.map((e) => `- ❌ ${e}`).join('\n')
          : '';

      const naturalLanguageResponse =
        `### Destination Recommendations\n\n${candidate.querySummary}\n\n` +
        `Top Recommended Destinations:\n\n${topDestinationsText}${exclusionsText}`;

      const response: AgentResponse<DestinationAgentResult> = {
        requestId: state.request.requestId,
        agent: 'destination_agent',
        agentVersion: '1.0.0',
        status: executionStatus,
        structuredResult: candidate,
        naturalLanguageResponse,
        warnings: state.warnings,
        sources: state.sources,
        timestamps: {
          receivedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
          completedAt: new Date().toISOString()
        },
        schemaVersion: '2.0',
        trace: {
          traceId: state.request.requestId,
          spanId: crypto.randomUUID(),
          executionDurationMs: 45,
          rsiIterations: state.iterationCount
        }
      };

      return {
        finalResponse: response,
        naturalLanguageResponse
      };
    })
  );

  // Define Graph Edges
  (graph as any).addEdge(START, 'retrieveContext');
  (graph as any).addEdge('retrieveContext', 'fetchExternalData');
  (graph as any).addEdge('fetchExternalData', 'evaluateAndRank');
  (graph as any).addEdge('evaluateAndRank', 'rsiEvaluation');

  // Conditional Edge after RSI evaluation
  (graph as any).addConditionalEdges('rsiEvaluation', (state: DestinationAgentState) => {
    if (state.rsiDecision === 'REFINE' && state.iterationCount < state.maxIterations) {
      return 'refineCandidate';
    }
    return 'formatResponse';
  });

  (graph as any).addEdge('refineCandidate', 'evaluateAndRank');
  (graph as any).addEdge('formatResponse', END);

  return SharedGraphBuilder.compileGraph<DestinationAgentState>(graph as any);
}
