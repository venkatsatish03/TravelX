import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { logger } from '../../shared/logger/logger.js';

export interface DomainValidator<T = Record<string, unknown>> {
  validatorName: string;
  validate(candidate: T, request: AgentRequest): Promise<IDeficiency[]>;
}

export interface RsiEvaluationResult {
  qualityScore: number;
  deficiencies: IDeficiency[];
  refinementDirectives: string[];
  converged: boolean;
}

export class RsiEvaluator {
  private readonly geminiProvider: GeminiProvider;
  private readonly qualityThreshold: number;

  constructor(geminiProvider: GeminiProvider, qualityThreshold: number = 0.85) {
    this.geminiProvider = geminiProvider;
    this.qualityThreshold = qualityThreshold;
  }

  public async evaluate<T extends Record<string, unknown>>(
    agent: string,
    candidate: T,
    request: AgentRequest,
    domainValidators: DomainValidator<T>[] = []
  ): Promise<RsiEvaluationResult> {
    const deficiencies: IDeficiency[] = [];

    // 1. Run deterministic domain validators FIRST (cannot be overridden by LLM)
    for (const validator of domainValidators) {
      try {
        const issues = await validator.validate(candidate, request);
        deficiencies.push(...issues);
      } catch (err) {
        logger.error({ validator: validator.validatorName, err }, 'Domain validator encountered an error');
        deficiencies.push({
          category: 'LOGICAL',
          description: `Internal validator check failed: ${(err as Error).message}`,
          fieldPath: 'validator',
          severity: 'WARNING'
        });
      }
    }

    // 2. Compute base score from deterministic deficiencies
    // Any BLOCKING deficiency immediately caps score below threshold
    const blockingCount = deficiencies.filter((d) => d.severity === 'BLOCKING').length;
    const warningCount = deficiencies.filter((d) => d.severity === 'WARNING').length;

    let baseScore = 1.0 - blockingCount * 0.4 - warningCount * 0.1;
    baseScore = Math.max(0.0, Math.min(1.0, baseScore));

    // 3. If there are blocking errors, we don't need expensive LLM critique
    if (blockingCount > 0) {
      const refinementDirectives = this.generateDirectivesFromDeficiencies(deficiencies);
      return {
        qualityScore: Math.min(baseScore, 0.5),
        deficiencies,
        refinementDirectives,
        converged: false
      };
    }

    // 4. LLM-based critique for subtleties (clarity, constraint satisfaction, tone)
    try {
      const critiquePrompt = `
You are an expert AI Agent Output Evaluator for the JOURNEY travel platform.
Agent being evaluated: ${agent}
User Request: "${request.userMessage}"
Trip Constraints: ${JSON.stringify(request.relevantTripContext)}

Candidate Output:
${JSON.stringify(candidate, null, 2)}

Existing deterministic deficiencies found:
${JSON.stringify(deficiencies, null, 2)}

Evaluate the candidate output critically against:
1. Factual groundedness (no fabricated claims, valid times/costs).
2. Logical flow and event buffer protection.
3. Constraint compliance (dietary, mobility, party size).

Return your response in STRICT JSON format:
{
  "qualityScore": <number between 0.0 and 1.0>,
  "additionalDeficiencies": [
    {
      "category": "FACTUAL" | "LOGICAL" | "CONSTRAINT",
      "description": "<specific problem>",
      "fieldPath": "<json path>",
      "severity": "WARNING" | "BLOCKING"
    }
  ],
  "refinementDirectives": [
    "<clear, actionable instruction on how to fix the output>"
  ]
}
`;

      const critiqueResponse = await this.geminiProvider.generateStructured<{
        qualityScore: number;
        additionalDeficiencies: IDeficiency[];
        refinementDirectives: string[];
      }>(critiquePrompt, {
        modelName: this.geminiProvider.getDefaultFlashModelName(),
        temperature: 0.1,
        timeoutMs: 4000
      });

      const llmResult = critiqueResponse.data;
      if (llmResult.additionalDeficiencies && Array.isArray(llmResult.additionalDeficiencies)) {
        deficiencies.push(...llmResult.additionalDeficiencies);
      }

      // Recompute combined score (deterministic rules take precedence)
      const totalBlocking = deficiencies.filter((d) => d.severity === 'BLOCKING').length;
      const totalWarning = deficiencies.filter((d) => d.severity === 'WARNING').length;

      let finalScore = (baseScore + (llmResult.qualityScore ?? baseScore)) / 2;
      if (totalBlocking > 0) {
        finalScore = Math.min(finalScore, 0.45);
      } else if (totalWarning > 0) {
        finalScore = Math.min(finalScore, 0.85);
      }

      finalScore = Math.round(finalScore * 100) / 100;
      const converged = finalScore >= this.qualityThreshold && totalBlocking === 0;

      const directives = [
        ...this.generateDirectivesFromDeficiencies(deficiencies),
        ...(llmResult.refinementDirectives ?? [])
      ];

      return {
        qualityScore: finalScore,
        deficiencies,
        refinementDirectives: Array.from(new Set(directives)),
        converged
      };
    } catch (err) {
      logger.warn({ err }, 'LLM critique failed, falling back to deterministic score');
      const converged = baseScore >= this.qualityThreshold && blockingCount === 0;
      return {
        qualityScore: baseScore,
        deficiencies,
        refinementDirectives: this.generateDirectivesFromDeficiencies(deficiencies),
        converged
      };
    }
  }

  private generateDirectivesFromDeficiencies(deficiencies: IDeficiency[]): string[] {
    return deficiencies.map((d) => `Fix ${d.category.toLowerCase()} deficiency at '${d.fieldPath}': ${d.description}`);
  }
}

export const rsiEvaluator = new RsiEvaluator(geminiProvider);

