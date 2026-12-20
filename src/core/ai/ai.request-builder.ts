import type { AIRequest } from './ai.types';

import { loadConfig } from '../config/config.service';

/**
 * Centralized AIRequest construction.
 *
 * Ensures model/maxTokens from configuration are propagated consistently
 * into every provider call.
 */
export function buildAIRequest(
  params: Pick<AIRequest, 'systemPrompt' | 'userPrompt' | 'responseSchema'>,
): AIRequest {
  const config = loadConfig();

  return {
    ...params,
    model: config.model,
    maxTokens: config.maxTokens,
  };
}

