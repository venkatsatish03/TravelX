/**
 * Multilingual Voice Intelligence Service for Voice Agent.
 * Handles language detection, dynamic language switching, and multilingual responses.
 */

import { getLogger } from '../../../core/logger.js';

const logger = getLogger('VoiceMultilingualService');

export interface LanguageDetectionResult {
  languageCode: string;
  confidence: number;
  isSwitchRequested: boolean;
  requestedLanguage?: string;
  source: 'script_analysis' | 'keyword_match' | 'explicit_switch' | 'whisper_detection' | 'default';
}

export const SUPPORTED_VOICE_LANGUAGES: Record<string, { name: string; nativeName: string; defaultVoice: string }> = {
  'en-US': { name: 'English (US)', nativeName: 'English', defaultVoice: 'Puck' },
  'es-ES': { name: 'Spanish', nativeName: 'Español', defaultVoice: 'Kore' },
  'fr-FR': { name: 'French', nativeName: 'Français', defaultVoice: 'Kore' },
  'de-DE': { name: 'German', nativeName: 'Deutsch', defaultVoice: 'Fenrir' },
  'ja-JP': { name: 'Japanese', nativeName: '日本語', defaultVoice: 'Aoede' },
  'hi-IN': { name: 'Hindi', nativeName: 'हिन्दी', defaultVoice: 'Zephyr' },
  'te-IN': { name: 'Telugu', nativeName: 'తెలుగు', defaultVoice: 'Zephyr' },
  'ta-IN': { name: 'Tamil', nativeName: 'தமிழ்', defaultVoice: 'Zephyr' },
  'it-IT': { name: 'Italian', nativeName: 'Italiano', defaultVoice: 'Aoede' },
};

const LANGUAGE_SWITCH_PATTERNS: Array<{ regex: RegExp; targetCode: string; targetName: string }> = [
  { regex: /(?:\b(?:switch to|speak in|talk in|change language to)\s+hindi|हिंदी में बोलो|हिंदी में बात करो)/i, targetCode: 'hi-IN', targetName: 'Hindi' },
  { regex: /(?:\b(?:switch to|speak in|talk in|change language to)\s+telugu|తెలుగులో మాట్లాడు)/i, targetCode: 'te-IN', targetName: 'Telugu' },
  { regex: /(?:\b(?:switch to|speak in|talk in|change language to)\s+tamil|தமிழில் பேசு)/i, targetCode: 'ta-IN', targetName: 'Tamil' },
  { regex: /(?:\b(?:switch to|speak in|talk in|change language to)\s+(?:spanish|español)|habla en español|cambiar a español)/i, targetCode: 'es-ES', targetName: 'Spanish' },
  { regex: /(?:\b(?:switch to|speak in|talk in|change language to)\s+(?:french|français)|parle en français|changer en français)/i, targetCode: 'fr-FR', targetName: 'French' },
  { regex: /(?:\b(?:switch to|speak in|talk in|change language to)\s+(?:german|deutsch)|sprich deutsch|auf deutsch umstellen)/i, targetCode: 'de-DE', targetName: 'German' },
  { regex: /(?:\b(?:switch to|speak in|talk in|change language to)\s+(?:japanese|日本語)|日本語で話して|日本語に切り替えて)/i, targetCode: 'ja-JP', targetName: 'Japanese' },
  { regex: /\b(?:switch to|speak in|talk in|change language to)\s+(?:english)\b/i, targetCode: 'en-US', targetName: 'English' },
];

export class VoiceMultilingualService {
  /**
   * Normalizes a 2-letter or custom language code to a standard BCP-47 locale.
   */
  public normalizeLanguageCode(code: string): string {
    const trimmed = (code || '').trim().toLowerCase();
    if (trimmed.startsWith('hi')) return 'hi-IN';
    if (trimmed.startsWith('te')) return 'te-IN';
    if (trimmed.startsWith('ta')) return 'ta-IN';
    if (trimmed.startsWith('es')) return 'es-ES';
    if (trimmed.startsWith('fr')) return 'fr-FR';
    if (trimmed.startsWith('de')) return 'de-DE';
    if (trimmed.startsWith('ja')) return 'ja-JP';
    if (trimmed.startsWith('it')) return 'it-IT';
    if (trimmed.startsWith('en')) return 'en-US';
    return 'en-US';
  }

  /**
   * Detects language and checks for explicit dynamic language switching requests.
   */
  public detectLanguage(text: string, whisperDetectedLang?: string): LanguageDetectionResult {
    const trimmed = (text || '').trim();
    if (!trimmed) {
      return {
        languageCode: 'en-US',
        confidence: 1.0,
        isSwitchRequested: false,
        source: 'default',
      };
    }

    // 1. Check for explicit switch commands
    for (const pattern of LANGUAGE_SWITCH_PATTERNS) {
      if (pattern.regex.test(trimmed)) {
        logger.info({ requestedLang: pattern.targetCode, text: trimmed }, 'Detected dynamic language switch request');
        return {
          languageCode: pattern.targetCode,
          confidence: 0.99,
          isSwitchRequested: true,
          requestedLanguage: pattern.targetCode,
          source: 'explicit_switch',
        };
      }
    }

    // 2. Unicode script detection
    // Telugu script: \u0C00-\u0C7F
    if (/[\u0C00-\u0C7F]/.test(trimmed)) {
      return { languageCode: 'te-IN', confidence: 0.98, isSwitchRequested: false, source: 'script_analysis' };
    }

    // Tamil script: \u0B80-\u0BFF
    if (/[\u0B80-\u0BFF]/.test(trimmed)) {
      return { languageCode: 'ta-IN', confidence: 0.98, isSwitchRequested: false, source: 'script_analysis' };
    }

    // Devanagari (Hindi): \u0900-\u097F
    if (/[\u0900-\u097F]/.test(trimmed)) {
      return { languageCode: 'hi-IN', confidence: 0.98, isSwitchRequested: false, source: 'script_analysis' };
    }

    // Japanese (Hiragana, Katakana, CJK): \u3040-\u309F, \u30A0-\u30FF, \u4E00-\u9FAF
    if (/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF]/.test(trimmed)) {
      return { languageCode: 'ja-JP', confidence: 0.98, isSwitchRequested: false, source: 'script_analysis' };
    }

    // 3. Keyword / phrase detection for Western languages
    if (/\b(?:hola|gracias|buenos días|por favor|dónde está|vuelo|hotel)\b/i.test(trimmed)) {
      return { languageCode: 'es-ES', confidence: 0.92, isSwitchRequested: false, source: 'keyword_match' };
    }

    if (/\b(?:bonjour|merci|s'il vous plaît|où est|vol|chambre|hôtel)\b/i.test(trimmed)) {
      return { languageCode: 'fr-FR', confidence: 0.92, isSwitchRequested: false, source: 'keyword_match' };
    }

    if (/\b(?:guten tag|danke|bitte|wo ist|flug|bahnhof)\b/i.test(trimmed)) {
      return { languageCode: 'de-DE', confidence: 0.92, isSwitchRequested: false, source: 'keyword_match' };
    }

    if (/\b(?:ciao|grazie|per favore|dov'è|volo|albergo)\b/i.test(trimmed)) {
      return { languageCode: 'it-IT', confidence: 0.92, isSwitchRequested: false, source: 'keyword_match' };
    }

    // 4. Whisper detected language if passed
    if (whisperDetectedLang) {
      const normalized = this.normalizeLanguageCode(whisperDetectedLang);
      return {
        languageCode: normalized,
        confidence: 0.88,
        isSwitchRequested: false,
        source: 'whisper_detection',
      };
    }

    return {
      languageCode: 'en-US',
      confidence: 0.90,
      isSwitchRequested: false,
      source: 'default',
    };
  }

  /**
   * Generates a confirmation message for language switching.
   */
  public getLanguageSwitchAcknowledgment(targetLang: string): string {
    const norm = this.normalizeLanguageCode(targetLang);
    switch (norm) {
      case 'es-ES':
        return 'He cambiado el idioma a español. ¿En qué te puedo ayudar hoy?';
      case 'fr-FR':
        return 'Je suis passé en français. Comment puis-je vous aider aujourd\'hui ?';
      case 'de-DE':
        return 'Ich habe auf Deutsch umgestellt. Wie kann ich Ihnen heute helfen?';
      case 'ja-JP':
        return '日本語に切り替えました。本日のご旅行について何をお手伝いしましょうか？';
      case 'hi-IN':
        return 'मैंने भाषा बदलकर हिंदी कर दी है। आज आपकी यात्रा में मैं क्या मदद कर सकता हूँ?';
      case 'te-IN':
        return 'నేను భాషను తెలుగులోకి మార్చాను. ఈరోజు మీ ప్రయాణంలో నేను ఎలా సహాయపడగలను?';
      case 'ta-IN':
        return 'நான் மொழியை தமிழுக்கு மாற்றிவிட்டேன். இன்று உங்கள் பயணத்திற்கு நான் எவ்வாறு உதவ முடியும்?';
      default:
        return 'I have switched the language to English. How can I help you with your journey today?';
    }
  }

  public getDefaultVoiceForLanguage(languageCode: string): string {
    const norm = this.normalizeLanguageCode(languageCode);
    return SUPPORTED_VOICE_LANGUAGES[norm]?.defaultVoice || 'Puck';
  }
}

export const voiceMultilingualService = new VoiceMultilingualService();
