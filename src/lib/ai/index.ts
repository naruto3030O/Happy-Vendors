import { GeminiProvider } from "./gemini";
import type { DocumentAIProvider } from "./provider";

export * from "./provider";
export * from "./structured";
export * from "./schemas";
export * from "./tasks";

/**
 * Provider factory. AI_PROVIDER selects the adapter (default "gemini").
 * Adding Claude later = one new adapter file + one case here; nothing else changes.
 */
export function getDocumentAI(): DocumentAIProvider {
  const provider = (process.env.AI_PROVIDER ?? "gemini").toLowerCase();
  switch (provider) {
    case "gemini": {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error("Missing GEMINI_API_KEY in .env.local");
      const fallbacks = process.env.GEMINI_FALLBACK_MODELS?.split(",").map((s) => s.trim()).filter(Boolean);
      return new GeminiProvider({ apiKey, model: process.env.GEMINI_MODEL || undefined, fallbackModels: fallbacks });
    }
    default:
      throw new Error(`Unknown AI_PROVIDER "${provider}". Supported: gemini`);
  }
}
