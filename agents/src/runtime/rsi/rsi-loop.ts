import { sha256 } from '../../shared/utils/crypto.js';
import { RsiEvaluator, DomainValidator } from './rsi-evaluator.js';
import { repositoryContainer } from '../../data/container/container.js';
import { BaseAgentState } from '../langgraph/state.js';
import { logger } from '../../shared/logger/logger.js';

export type RsiDecision =
  | 'TERMINATE_SUCCESS'
  | 'TERMINATE_MAX_ITERATIONS'
  | 'TERMINATE_DEGRADATION'
  | 'TERMINATE_REPEATED_OUTPUT'
  | 'REFINE';

export interface RsiLoopDecisionResult {
  decision: RsiDecision;
  nextState: Partial<BaseAgentState>;
}

export class RsiLoopController {
  private readonly evaluator: RsiEvaluator;

  constructor(evaluator: RsiEvaluator) {
    this.evaluator = evaluator;
  }

  public async evaluateIteration<T extends Record<string, unknown>>(
    agent: string,
    state: BaseAgentState,
    domainValidators: DomainValidator<T>[] = []
  ): Promise<RsiLoopDecisionResult> {
    const startTime = Date.now();
    const currentIteration = state.iterationCount + 1;
    const candidate = state.candidateResult as T;

    // 1. Evaluate candidate
    const evaluation = await this.evaluator.evaluate<T>(
      agent,
      candidate,
      state.request,
      domainValidators
    );

    const candidateHash = sha256(JSON.stringify(candidate));
    const priorScore = state.qualityScore;
    const currentScore = evaluation.qualityScore;

    // 2. Track best candidate so far
    let bestCandidate = state.bestCandidateResult;
    let highestScore = state.qualityScore;

    if (currentScore >= highestScore || Object.keys(bestCandidate).length === 0) {
      bestCandidate = candidate;
      highestScore = currentScore;
    }

    // 3. Degradation detection: did score drop compared to previous iteration?
    const isDegrading = currentIteration > 1 && currentScore < priorScore - 0.05;

    // 4. Repeated output detection
    const priorHash = state.request.metadata?.lastCandidateHash as string | undefined;
    const isRepeated = priorHash !== undefined && priorHash === candidateHash;

    // 5. Persist evaluation record via repository abstraction
    const evaluationId = `eval_${state.request.requestId}_${currentIteration}`;
    await repositoryContainer.rsiEvaluationRepository.save({
      evaluationId,
      requestId: state.request.requestId,
      agent,
      iteration: currentIteration,
      qualityScore: currentScore,
      deficiencies: evaluation.deficiencies,
      refinementDirectives: evaluation.refinementDirectives,
      candidateSnapshot: candidate,
      executionDurationMs: Date.now() - startTime,
      converged: evaluation.converged,
      degradationDetected: isDegrading
    });

    // 6. Evaluate loop termination conditions
    let decision: RsiDecision;

    if (evaluation.converged) {
      decision = 'TERMINATE_SUCCESS';
    } else if (isDegrading) {
      logger.warn(
        { agent, currentScore, priorScore, iteration: currentIteration },
        'RSI degradation detected: score decreased. Halting loop and reverting to best prior result.'
      );
      decision = 'TERMINATE_DEGRADATION';
    } else if (isRepeated) {
      logger.warn(
        { agent, iteration: currentIteration },
        'RSI repeated output detected: agent produced identical candidate. Halting loop.'
      );
      decision = 'TERMINATE_REPEATED_OUTPUT';
    } else if (currentIteration >= state.maxIterations) {
      logger.info(
        { agent, maxIterations: state.maxIterations, iteration: currentIteration, finalScore: currentScore },
        'RSI max iteration limit reached. Finalizing with best candidate.'
      );
      decision = 'TERMINATE_MAX_ITERATIONS';
    } else {
      decision = 'REFINE';
    }

    const nextState: Partial<BaseAgentState> = {
      iterationCount: currentIteration,
      qualityScore: currentScore,
      priorScore: currentScore,
      deficiencies: evaluation.deficiencies,
      refinementDirectives: evaluation.refinementDirectives,
      degradationDetected: isDegrading,
      bestCandidateResult: bestCandidate,
      isTerminated: decision !== 'REFINE'
    };

    return { decision, nextState };
  }
}

