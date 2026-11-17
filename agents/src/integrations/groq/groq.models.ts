/**
 * Groq Model Catalog and Capabilities Registry.
 */

export interface GroqModelDefinition {
  id: string;
  name: string;
  category: 'text' | 'reasoning' | 'vision' | 'transcription';
  contextWindow: number;
  maxOutputTokens?: number;
  status: 'production' | 'preview';
  supportsVision: boolean;
  supportsJson: boolean;
  supportsTools: boolean;
  maxImageCount?: number;
  maxAudioSizeBytes?: number;
}

export const GROQ_MODELS: Record<string, GroqModelDefinition> = {
  // Production GPT-OSS Models
  'openai/gpt-oss-120b': {
    id: 'openai/gpt-oss-120b',
    name: 'OpenAI GPT-OSS 120B',
    category: 'text',
    contextWindow: 131072,
    maxOutputTokens: 32768,
    status: 'production',
    supportsVision: false,
    supportsJson: true,
    supportsTools: true,
  },
  'openai/gpt-oss-20b': {
    id: 'openai/gpt-oss-20b',
    name: 'OpenAI GPT-OSS 20B',
    category: 'text',
    contextWindow: 131072,
    maxOutputTokens: 8192,
    status: 'production',
    supportsVision: false,
    supportsJson: true,
    supportsTools: true,
  },

  // Production Text & Versatile Models
  'llama-3.3-70b-versatile': {
    id: 'llama-3.3-70b-versatile',
    name: 'Meta Llama 3.3 70B Versatile',
    category: 'text',
    contextWindow: 131072,
    maxOutputTokens: 32768,
    status: 'production',
    supportsVision: false,
    supportsJson: true,
    supportsTools: true,
  },
  'llama-3.1-8b-instant': {
    id: 'llama-3.1-8b-instant',
    name: 'Meta Llama 3.1 8B Instant',
    category: 'text',
    contextWindow: 131072,
    maxOutputTokens: 8192,
    status: 'production',
    supportsVision: false,
    supportsJson: true,
    supportsTools: true,
  },

  // Reasoning Models
  'deepseek-r1-distill-llama-70b': {
    id: 'deepseek-r1-distill-llama-70b',
    name: 'DeepSeek R1 Distill Llama 70B',
    category: 'reasoning',
    contextWindow: 131072,
    maxOutputTokens: 8192,
    status: 'production',
    supportsVision: false,
    supportsJson: true,
    supportsTools: false,
  },

  // Multimodal Vision / OCR Models
  'qwen/qwen3.8-27b': {
    id: 'qwen/qwen3.8-27b',
    name: 'Qwen 3.8 27B Vision',
    category: 'vision',
    contextWindow: 131072,
    maxOutputTokens: 8192,
    status: 'production',
    supportsVision: true,
    supportsJson: true,
    supportsTools: true,
    maxImageCount: 3,
  },
  'llama-3.2-11b-vision-preview': {
    id: 'llama-3.2-11b-vision-preview',
    name: 'Llama 3.2 11B Vision (Preview)',
    category: 'vision',
    contextWindow: 131072,
    maxOutputTokens: 8192,
    status: 'preview',
    supportsVision: true,
    supportsJson: true,
    supportsTools: true,
    maxImageCount: 5,
  },

  // Audio Speech Transcription Models
  'whisper-large-v3': {
    id: 'whisper-large-v3',
    name: 'OpenAI Whisper Large v3',
    category: 'transcription',
    contextWindow: 0,
    status: 'production',
    supportsVision: false,
    supportsJson: true,
    supportsTools: false,
    maxAudioSizeBytes: 100 * 1024 * 1024, // 100 MB
  },
  'whisper-large-v3-turbo': {
    id: 'whisper-large-v3-turbo',
    name: 'OpenAI Whisper Large v3 Turbo',
    category: 'transcription',
    contextWindow: 0,
    status: 'production',
    supportsVision: false,
    supportsJson: true,
    supportsTools: false,
    maxAudioSizeBytes: 100 * 1024 * 1024, // 100 MB
  },
};

export const DEFAULT_GROQ_TEXT_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_GROQ_REASONING_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';
export const DEFAULT_GROQ_TRANSCRIPTION_MODEL = 'whisper-large-v3';

