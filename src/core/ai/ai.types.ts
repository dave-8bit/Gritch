export interface AIRequest {
  systemPrompt: string;
  userPrompt: string;
  /**
   * Model selection hint. Providers may ignore if not supported.
   */
  model?: string;
  /**
   * Provider/vendor-specific generation tuning.
   * Kept optional to avoid breaking when different providers are introduced.
   */
  maxTokens?: number;
  /** JSON Schema for providers that support structured output. */
  responseSchema?: Record<string, unknown>;
}

export interface AIUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface AIResponseMetadata {
  /**
   * Provider identifier (e.g., "groq").
   * Intentionally provider-agnostic.
   */
  provider?: string;
  model?: string;
  finishReason?: string;
  usage?: AIUsage;
  /**
   * Elapsed wall-clock time (milliseconds) of the provider request lifecycle,
   * measured with a monotonic/high-resolution timer. Present on successful
   * provider responses. Non-negative.
   */
  responseTimeMs?: number;
}

export interface AIResponse {
  /** Main content returned by the provider. */
  content: string;
  metadata?: AIResponseMetadata;
}

