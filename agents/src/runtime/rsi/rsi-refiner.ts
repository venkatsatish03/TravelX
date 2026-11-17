import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';

export interface RefinementPayload {
  iteration: number;
  directives: string[];
  priorDeficiencies: IDeficiency[];
  formattedInstructions: string;
}

export class RsiRefiner {
  public static buildRefinementInstructions(
    iteration: number,
    directives: string[],
    deficiencies: IDeficiency[]
  ): RefinementPayload {
    const formattedLines: string[] = [
      `### RECURSIVE REFINEMENT INSTRUCTIONS (Iteration ${iteration})`,
      'The prior generation failed one or more evaluation checks. Please address the following issues precisely:'
    ];

    directives.forEach((dir, idx) => {
      formattedLines.push(`${idx + 1}. ${dir}`);
    });

    if (deficiencies.length > 0) {
      formattedLines.push('\nDeficiency Breakdown:');
      deficiencies.forEach((def) => {
        formattedLines.push(`- [${def.severity}] ${def.category}: ${def.description} (Target: ${def.fieldPath})`);
      });
    }

    formattedLines.push('\nEnsure the regenerated output strictly satisfies all stated constraints without introducing new errors.');

    return {
      iteration,
      directives,
      priorDeficiencies: deficiencies,
      formattedInstructions: formattedLines.join('\n')
    };
  }
}

