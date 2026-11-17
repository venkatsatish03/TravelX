import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { logger } from '../../shared/logger/logger.js';

export interface PersonalizationOptions {
  preferredLanguage?: string;
  verbosity?: 'CONCISE' | 'DETAILED';
  tone?: 'PROFESSIONAL' | 'WARM_AND_SUPPORTIVE';
  includeUncertaintyDisclosures?: boolean;
}

export class PersonalizationService {
  private readonly provider: GeminiProvider;

  constructor(provider: GeminiProvider = geminiProvider) {
    this.provider = provider;
  }

  public async generatePersonalizedResponse<T extends Record<string, unknown>>(
    agent: string,
    userMessage: string,
    validatedDomainResult: T,
    options?: PersonalizationOptions
  ): Promise<string> {
    const language = options?.preferredLanguage || 'English';
    const verbosity = options?.verbosity || 'CONCISE';
    const tone = options?.tone || 'WARM_AND_SUPPORTIVE';

    const prompt = `
You are the natural language voice for '${agent}' in the JOURNEY agentic travel platform.

STRICT INSTRUCTIONS:
1. Ground your response entirely on the VALIDATED DOMAIN RESULT provided below.
2. DO NOT change, invent, or contradict any numbers, times, locations, fares, or factual claims from the domain result.
3. Keep the response ${verbosity.toLowerCase()} and ${tone.toLowerCase()}.
4. Tone Guidelines:
   - Provide genuine, calm, and reassuring empathy if the traveler has an important appointment or expresses urgency.
   - DO NOT exaggerate emotional distress or infer medical, psychological, or legal certainty.
   - Clearly explain any assumptions, estimates, or uncertain buffers (e.g. airport/consulate security buffer).
5. Output Language: Respond in ${language}.

USER INQUIRY:
"${userMessage}"

VALIDATED DOMAIN RESULT:
${JSON.stringify(validatedDomainResult, null, 2)}

Provide your natural conversational response now:
`;

    try {
      if (typeof this.provider?.generateText === 'function') {
        const modelName = typeof this.provider?.getDefaultFlashModelName === 'function'
          ? this.provider.getDefaultFlashModelName()
          : 'openai/gpt-oss-120b';
        const responseText = await this.provider.generateText(prompt, {
          modelName,
          temperature: 0.3,
          maxOutputTokens: 1024
        });
        return responseText.trim();
      }
      return `Here are the validated details for your travel request: ${JSON.stringify(validatedDomainResult)}`;
    } catch (err) {
      logger.warn({ agent, err }, 'Personalization generation failed, falling back to structured summary');
      return `Here are the validated details for your travel request: ${JSON.stringify(validatedDomainResult)}`;
    }
  }
}

export const personalizationService = new PersonalizationService();

