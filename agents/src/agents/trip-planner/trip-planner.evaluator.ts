import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';
import { TripPlannerAgentState } from './trip-planner.state.js';

export interface EvaluationResult {
  qualityScore: number;
  deficiencies: IDeficiency[];
  refinementDirectives: string[];
  converged: boolean;
}

export class TripPlannerEvaluator {
  public async evaluate(state: TripPlannerAgentState): Promise<EvaluationResult> {
    const deficiencies: IDeficiency[] = [];
    const refinementDirectives: string[] = [];

    // 1. Missing Critical Details Check
    if (state.clarificationNeeded && state.clarificationQuestions.length === 0) {
      deficiencies.push({
        category: 'LOGICAL',
        description: 'Clarification required flag is set but no clarification questions generated.',
        fieldPath: 'clarificationQuestions',
        severity: 'BLOCKING',
      });
      refinementDirectives.push('Generate clear, focused clarification questions.');
    }

    // 2. Proposal Count Check
    if (!state.clarificationNeeded && state.proposals.length < 3) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Expected exactly 3 differentiated proposals (Recommended, Budget, Comfort) but found ${state.proposals.length}.`,
        fieldPath: 'proposals',
        severity: 'WARNING',
      });
      refinementDirectives.push('Ensure 3 distinct proposals (Recommended, Budget, Comfort) are generated when data permits.');
    }

    // 3. Hard Budget Cap Check
    if (state.budgetCap && state.budgetCap > 0) {
      for (const p of state.proposals) {
        if (p.planType === 'BUDGET' && p.estimatedTotalBudget > state.budgetCap) {
          deficiencies.push({
            category: 'CONSTRAINT',
            description: `Budget plan cost (${p.estimatedTotalBudget}) exceeds user hard budget cap (${state.budgetCap}).`,
            fieldPath: `proposals.${p.planId}.estimatedTotalBudget`,
            severity: 'BLOCKING',
          });
          refinementDirectives.push(`Constrain budget plan cost under ${state.budgetCap}.`);
        }
      }
    }

    // 4. Critical Event Buffer Check
    if (state.eventCriticality) {
      const minBuffer = typeof (state.eventCriticality as any)?.minimumArrivalBufferMinutes === 'number'
        ? ((state.eventCriticality as any).minimumArrivalBufferMinutes as number)
        : 120;
      for (const p of state.proposals) {
        const arrivalDay = p.dayWiseItinerary[0];
        if (arrivalDay && arrivalDay.schedule.length > 0) {
          const firstActivity = arrivalDay.schedule[0];
          const buffer = firstActivity.bufferMinutes ?? 0;
          if (buffer < minBuffer) {
            deficiencies.push({
              category: 'CONSTRAINT',
              description: `Mandatory arrival buffer of ${minBuffer} mins not respected in plan '${p.planId}' (has ${buffer} mins).`,
              fieldPath: `proposals.${p.planId}.dayWiseItinerary[0].schedule[0].bufferMinutes`,
              severity: 'WARNING',
            });
            refinementDirectives.push(`Increase buffer time for critical arrival in plan '${p.planId}'.`);
          }
        }
      }
    }

    // 5. Calculate Score
    let score = 1.0;
    for (const d of deficiencies) {
      if (d.severity === 'BLOCKING') {
        score -= 0.35;
      } else {
        score -= 0.1;
      }
    }
    score = Math.max(0.1, Math.min(1.0, Number(score.toFixed(2))));

    const converged = deficiencies.every(d => d.severity !== 'BLOCKING') && score >= 0.85;

    return {
      qualityScore: score,
      deficiencies,
      refinementDirectives,
      converged,
    };
  }
}
