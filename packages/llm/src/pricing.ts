/**
 * LLM model pricing (USD per 1M tokens).
 * Updated periodically — add new models as needed.
 */
export interface ModelPricing {
  input: number;   // USD per 1M input tokens
  output: number;  // USD per 1M output tokens
}

const PRICING: Record<string, ModelPricing> = {
  // OpenAI
  "gpt-4.1": { input: 2, output: 8 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "gpt-4o": { input: 2.5, output: 10 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  "o3": { input: 10, output: 40 },
  "o4-mini": { input: 1.1, output: 4.4 },

  // Google
  "gemini-2.5-flash": { input: 0.15, output: 0.6 },
  "gemini-2.5-pro": { input: 1.25, output: 10 },
  "gemini-2.0-flash": { input: 0.1, output: 0.4 },

  // Groq (pricing approximate)
  "llama-3.3-70b-versatile": { input: 0.59, output: 0.79 },
  "mixtral-8x7b-32768": { input: 0.24, output: 0.24 },

  // Sarvam
  "sarvam-m": { input: 0.6, output: 2.4 },

  // Ollama (local — free)
  "llama3.2": { input: 0, output: 0 },
};

/**
 * Calculate the cost of an LLM call in USD.
 * Returns 0 if the model is not in the pricing table.
 */
export function calculateCost(model: string, inputTokens: number, outputTokens: number): number {
  // Try exact match first, then try prefix match (for versioned model names)
  let pricing = PRICING[model];
  if (!pricing) {
    const key = Object.keys(PRICING).find((k) => model.startsWith(k) || k.startsWith(model));
    if (key) pricing = PRICING[key];
  }
  if (!pricing) return 0;
  return (inputTokens * pricing.input + outputTokens * pricing.output) / 1_000_000;
}
