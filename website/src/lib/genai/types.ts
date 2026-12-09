export type GenAIProviderId = "gemini" | "openai" | "anthropic" | "local";

export const GENAI_DEFAULT_TEMPERATURE = 0.4;

export interface GenAIImagePart {
  mimeType: string;
  base64: string;
}

export interface GenAIGenerateRequest {
  apiKey: string;
  model: string;
  prompt: string;
  temperature?: number;
  images?: GenAIImagePart[];
  baseUrl?: string;
}

export interface GenAIProviderInfo {
  id: GenAIProviderId;
  label: string;
  hint: string;
  keyPlaceholder: string;
  keyUrl: string;
  keyUrlLabel: string;
  defaultModel: string;
  requiresApiKey?: boolean;
  needsBaseUrl?: boolean;
  baseUrlPlaceholder?: string;
}

export interface GenAIModelOption {
  id: string;
  label: string;
}

export interface GenAIProvider {
  info: GenAIProviderInfo;
  generate(request: GenAIGenerateRequest): Promise<string>;
  listModels(apiKey: string, baseUrl?: string, signal?: AbortSignal): Promise<GenAIModelOption[]>;
}

export interface GenAISettings {
  enabled: boolean;
  provider: GenAIProviderId;
  keys: Partial<Record<GenAIProviderId, string>>;
  models: Partial<Record<GenAIProviderId, string>>;
  baseUrls: Partial<Record<GenAIProviderId, string>>;
}

export interface ResourceForAI {
  type: string;
  title?: string;
  caption?: string;
  text?: string;
  language?: string;
  imageDataUrl?: string;
}

export interface EntryForAI {
  title?: string;
  body?: string;
  date?: string;
  authors?: string[];
  phase?: string;
}

