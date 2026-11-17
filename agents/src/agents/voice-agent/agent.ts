/**
 * Agent 13: Voice Agent (voice_agent).
 * Complete LangGraph implementation supporting conversational speech intelligence,
 * action categorization, confirmation safeguards, and multimodal voice/UI output.
 */

import { AgentExecutionStatus, AgentName } from '../../config/constants.js';
import { getLogger } from '../../core/logger.js';
import { AbstractBaseAgent } from '../../orchestration/registry.js';
import { AgentResponse } from '../../orchestration/schemas.js';
import { TravelState } from '../../orchestration/state.js';
import { VoiceInputSchema, VoiceOutput, VoiceOutputSchema } from './schemas.js';
import { textToSpeechService } from './services/text-to-speech.service.js';
import { voiceConversationService } from './services/voice-conversation.service.js';

const logger = getLogger('VoiceAgent');

export class VoiceAgent extends AbstractBaseAgent {
  readonly agentName = AgentName.VOICE;
  readonly description =
    'Handles real-time conversational voice interactions, speech processing, and audio dialog turns.';
  readonly supportedIntents = [
    'voice_session',
    'voice_turn',
    'voice_action',
    'voice_command',
  ];
  readonly inputSchema = VoiceInputSchema;
  readonly outputSchema = VoiceOutputSchema;

  async execute(state: TravelState): Promise<AgentResponse> {
    logger.info(`Executing ${this.agentName} (Conversational Voice Intelligence)`);

    try {
      const sessionId = state.sessionId || `voice_sess_${Date.now()}`;
      const userId = state.userId || 'anonymous';
      const transcript = state.query || 'Hello';

      const turnResult = await voiceConversationService.processTurn({
        sessionId,
        userId,
        transcript,
      });

      // Synthesize spoken text to authentic WAV audio
      const synthesis = await textToSpeechService.synthesize(turnResult.spokenText, {
        language: turnResult.language,
        sessionId,
        userId,
      });

      const output: VoiceOutput = {
        spokenText: turnResult.spokenText,
        uiPayload: turnResult.uiPayload,
        intent: turnResult.intent,
        targetAgent: turnResult.targetAgent,
        audioStreamUrl: `/api/v1/voice/synthesize?sessionId=${sessionId}`,
        audioBase64: synthesis.audioBase64,
        endOfTurn: true,
        requiresConfirmation: turnResult.requiresConfirmation,
        actionType: turnResult.category,
      };

      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.SUCCESS,
        result: output,
        confidence: 0.95,
        sources: [this.agentName, turnResult.targetAgent],
        retrievedAt: new Date().toISOString(),
        warnings: [],
        requiresUserAction: turnResult.requiresConfirmation,
        error: null,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      logger.error({ error: msg }, 'Voice Agent execution failure');

      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0.0,
        sources: [this.agentName],
        retrievedAt: new Date().toISOString(),
        warnings: [msg],
        requiresUserAction: false,
        error: msg,
      };
    }
  }
}
