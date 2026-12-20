import type { AIProvider } from '../../core/ai/ai.provider';
import type { ProviderCapabilities } from '../../core/ai/ai.capabilities';
import type { AIRequest, AIResponse } from '../../core/ai/ai.types';

import { assembleAIResponse } from '../../core/ai/helpers/response';
import { throwFetchHttpError } from '../../core/ai/helpers/http-error';
import { fetchWithTimeout } from '../../core/ai/helpers/http-timeout';
import {
  buildChatMessages,
  buildOpenAICompatibleMetadata,
  extractOpenAICompatibleContent,
  type OpenAICompatibleResponse,
} from '../../core/ai/helpers/openai-compatible';
import { createNetworkError, createTimeoutError } from '../../core/ai/helpers/provider-error';
import { withResponseTiming } from '../../core/ai/helpers/response-timing';
import {
  probeProviderHealth,
  type ProviderHealthResult,
} from '../../core/ai/helpers/provider-health';

// Ollama runs a local OpenAI-compatible API.
// No API key is required for local inference.
const OLLAMA_BASE_URL = 'http://localhost:11434';
// The request includes loading the local model on a cold start.
const OLLAMA_CHAT_TIMEOUT_MS = 120_000;

export class OllamaProvider implements AIProvider {
  readonly capabilities: ProviderCapabilities = { chat: 'supported' };

  async chat(request: AIRequest): Promise<AIResponse> {
    try {
      return await withResponseTiming(async () => {
        const response = await fetchWithTimeout(
          `${OLLAMA_BASE_URL}/v1/chat/completions`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: request.model ?? 'llama3',
              max_tokens: request.maxTokens ?? 1024,
              messages: buildChatMessages(request.systemPrompt, request.userPrompt),
              ...(request.responseSchema && {
                // Keep the completion budget available for the structured answer.
                reasoning_effort: 'none',
                response_format: {
                  type: 'json_schema',
                  json_schema: { name: 'response', schema: request.responseSchema },
                },
              }),
            }),
          },
          OLLAMA_CHAT_TIMEOUT_MS,
        );

        if (!response.ok) {
          await throwFetchHttpError({
            response,
            prefix: 'Ollama request failed',
            provider: 'ollama',
          });
        }

        const json = (await response.json()) as OpenAICompatibleResponse;
        const content = extractOpenAICompatibleContent(json);
        const metadata = buildOpenAICompatibleMetadata('ollama', json);

        return assembleAIResponse(content, metadata);
      });
    } catch (error) {
      if (error instanceof Error) {
        const message = error.message.toLowerCase();

        if (message.includes('timed out') || message.includes('timeout') || message.includes('abort')) {
          throw createTimeoutError({
            provider: 'ollama',
            message: error.message,
          });
        }

        if (message.includes('econnrefused') ||
            message.includes('enotfound') ||
            message.includes('network')) {
          throw createNetworkError({
            provider: 'ollama',
            message: error.message,
            originalError: error,
          });
        }
      }

      throw error;
    }
  }

  async health(): Promise<ProviderHealthResult> {
    // Ollama requires no API key; probe its local tags endpoint directly.
    return probeProviderHealth({
      provider: 'ollama',
      url: `${OLLAMA_BASE_URL}/api/tags`,
    });
  }
}
