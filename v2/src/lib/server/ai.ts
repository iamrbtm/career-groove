import { getSetting } from "./settings";

export type AiProvider =
  | "openai"
  | "anthropic"
  | "ollama"
  | "kilo"
  | "groq"
  | "deepseek"
  | "gemini"
  | "mistral"
  | "openrouter";

export interface AiConfig {
  provider: AiProvider;
  model: string;
  apiKey: string;
  baseURL: string;
}

const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  ollama: "http://localhost:11434",
  kilo: "https://ai-gateway.kilo.ai/api/v1",
  groq: "https://api.groq.com/openai/v1",
  deepseek: "https://api.deepseek.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  mistral: "https://api.mistral.ai/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

export function defaultBaseURL(provider: AiProvider): string {
  return DEFAULT_BASE_URLS[provider];
}

export interface AiModel {
  id: string;
  name: string;
  free: boolean;
  pricing?: { prompt: number; completion: number } | null;
}

/** Heuristics for models known to be free / have a free tier. */
const FREE_PATTERNS: RegExp[] = [
  /^deepseek-chat$/,
  /^deepseek-r1/,
  /^gemma/,
  /^llama-3\.3-70b-versatile$/,
  /^llama-3\.1-8b-instant$/,
  /^llama-3\.2-1b-preview$/,
  /^llama-3\.2-3b-preview$/,
  /^llama-3\.2-11b-vision-preview$/,
  /^mixtral-8x7b-instruct/,
  /^mistral-small/,
  /^mistral-nemo/,
  /^qwen-2\.5-72b-instruct/,
  /^qwen-2\.5-7b-instruct/,
  /^qwen-2\.5-3b-instruct/,
  /^gpt-oss-20b$/,
  /^gpt-oss-120b$/,
  /^gemini-2\.0-flash/,
  /^gemini-1\.5-flash/,
  /^gemini-2\.5-flash-preview/,
  /^groq\/llama-3\.3-70b-versatile$/,
  /^groq\/llama-3\.1-8b-instant$/,
];

function looksFree(modelId: string, pricing?: { prompt: number; completion: number } | null): boolean {
  if (pricing && (pricing.prompt > 0 || pricing.completion > 0)) return false;
  const lower = modelId.toLowerCase();
  return FREE_PATTERNS.some((re) => re.test(lower));
}

function parsePricing(m: any): AiModel["pricing"] {
  if (!m?.pricing) return null;
  const p = parseFloat(m.pricing.prompt ?? "0");
  const c = parseFloat(m.pricing.completion ?? "0");
  if (isNaN(p) || isNaN(c)) return null;
  return { prompt: p, completion: c };
}

/** Trust explicit free signals first (e.g. Kilo's `isFree` flag and ":free" IDs),
 *  then fall back to the pattern heuristics for providers that don't provide them. */
function modelIsFree(id: string, model: any, pricing: AiModel["pricing"]): boolean {
  if (model?.isFree === true) return true;
  const lower = id.toLowerCase();
  if (lower.endsWith(":free") || lower.endsWith("/free")) return true;
  if (pricing && (pricing.prompt > 0 || pricing.completion > 0)) return false;
  return looksFree(id, pricing);
}

export async function fetchModels(
  provider: string,
  apiKey: string,
  baseURL: string,
): Promise<AiModel[]> {
  const base = (baseURL || defaultBaseURL(provider as AiProvider) || "").replace(/\/$/, "");
  if (!base) return [];

  try {
    if (provider === "ollama") {
      const res = await fetch(`${base}/api/tags`);
      if (!res.ok) return [];
      const data = await res.json();
      const models: AiModel[] = (data?.models ?? []).map((m: any) => ({
        id: m.name ?? m.model ?? "",
        name: m.name ?? m.model ?? "",
        free: true,
      }));
      return sortModels(models);
    }

    if (provider === "anthropic") {
      return sortModels([
        { id: "claude-opus-4-20250514", name: "Claude Opus 4", free: false },
        { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4", free: false },
        { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet", free: false },
        { id: "claude-3-5-haiku-20241022", name: "Claude 3.5 Haiku", free: false },
        { id: "claude-3-haiku-20240307", name: "Claude 3 Haiku", free: false },
      ]);
    }

    // OpenAI-compatible gateways expose a public /models listing. Sending the
    // key is harmless when the list is public (verified against Kilo, which
    // ignores the header) and required when the gateway restricts it.
    const res = await fetch(`${base}/models`, {
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        if (errBody?.error?.message) msg = errBody.error.message;
        else if (errBody?.error) msg = String(errBody.error);
        else if (errBody?.message) msg = errBody.message;
      } catch { /* ignore body parse failure */ }
      throw new Error(msg);
    }
    const data = await res.json();
    const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    const models: AiModel[] = raw.map((m: any) => {
      const id = m.id ?? "";
      const pricing = parsePricing(m);
      return { id, name: m.name ?? id, free: modelIsFree(id, m, pricing), pricing };
    });
    return sortModels(models);
  } catch (error) {
    throw error;
  }
}

function sortModels(models: AiModel[]): AiModel[] {
  return [...models].sort((a, b) => {
    if (a.free !== b.free) return a.free ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

export async function getAiConfig(): Promise<AiConfig | null> {
  const provider = (await getSetting("ai.provider")) as AiProvider | null;
  const model = await getSetting("ai.model");
  const apiKey = await getSetting("ai.apiKey");
  const baseURL = await getSetting("ai.baseURL");
  if (!provider || !model) return null;
  return {
    provider,
    model,
    apiKey: apiKey ?? "",
    baseURL: baseURL ?? "",
  };
}

export async function testConnection(): Promise<{ ok: boolean; error?: string }> {
  const config = await getAiConfig();
  if (!config) return { ok: false, error: "No AI provider configured." };
  return testConnectionWith(config.provider, config.model, config.apiKey, config.baseURL);
}

export async function testConnectionWith(
  provider: string,
  model: string,
  apiKey: string,
  baseURL: string,
): Promise<{ ok: boolean; error?: string }> {
  const base = (baseURL || defaultBaseURL(provider as AiProvider) || "").replace(/\/$/, "");
  if (!base) return { ok: false, error: "No base URL configured." };
  if (!model) return { ok: false, error: "No model selected." };

  try {
    if (provider === "ollama") {
      const res = await fetch(`${base}/api/tags`);
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      return { ok: true };
    }

    if (provider === "anthropic") {
      const res = await fetch(`${base}/v1/messages`, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const errBody = await res.json();
          if (errBody?.error?.message) msg = errBody.error.message;
          else if (errBody?.error) msg = String(errBody.error);
        } catch { /* ignore */ }
        return { ok: false, error: msg };
      }
      return { ok: true };
    }

    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        if (errBody?.error?.message) msg = errBody.error.message;
        else if (errBody?.error) msg = String(errBody.error);
        else if (errBody?.message) msg = errBody.message;
      } catch { /* ignore */ }
      return { ok: false, error: msg };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Connection failed." };
  }
}

export type AiCompletionResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

async function completeFromConfig(
  config: AiConfig,
  messages: Array<{ role: string; content: string }>,
  maxTokens: number,
): Promise<AiCompletionResult> {
  if (!config.baseURL) return { ok: false, error: "No base URL configured for the AI provider." };
  const base = config.baseURL.replace(/\/$/, "");
  try {
    if (config.provider === "ollama") {
      const res = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: config.model, messages, stream: false }),
      });
      if (!res.ok) return { ok: false, error: `AI provider returned HTTP ${res.status}.` };
      const data = await res.json();
      const text = data?.message?.content;
      return text ? { ok: true, text } : { ok: false, error: "The AI provider returned an empty response." };
    }
    if (config.provider === "anthropic") {
      const res = await fetch(`${base}/v1/messages`, {
        method: "POST",
        headers: {
          "x-api-key": config.apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({ model: config.model, max_tokens: maxTokens, messages }),
      });
      if (!res.ok) {
        let msg = `AI provider returned HTTP ${res.status}.`;
        try {
          const errBody = await res.json();
          if (errBody?.error?.message) msg = errBody.error.message;
        } catch { /* ignore */ }
        return { ok: false, error: msg };
      }
      const data = await res.json();
      const text = data?.content?.[0]?.text;
      return text ? { ok: true, text } : { ok: false, error: "The AI provider returned an empty response." };
    }
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: config.model, messages, max_tokens: maxTokens }),
    });
    if (!res.ok) {
      let msg = `AI provider returned HTTP ${res.status}.`;
      try {
        const errBody = await res.json();
        if (errBody?.error?.message) msg = errBody.error.message;
        else if (errBody?.error) msg = String(errBody.error);
        else if (errBody?.message) msg = errBody.message;
      } catch { /* ignore */ }
      return { ok: false, error: msg };
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (text) return { ok: true, text };
    // Reasoning models (e.g. Kilo's free models) spend tokens thinking before
    // answering; a null content with reasoning present usually means the
    // token budget ran out mid-thought.
    if (data?.choices?.[0]?.message?.reasoning || data?.choices?.[0]?.message?.reasoning_details) {
      return { ok: false, error: "The model produced no output — it likely ran out of its token budget (reasoning models need more). Try again." };
    }
    return { ok: false, error: "The AI provider returned an empty response." };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Connection failed." };
  }
}

export async function aiCompleteStrict(
  prompt: string,
  system?: string,
  maxTokens = 1500,
): Promise<AiCompletionResult> {
  const config = await getAiConfig();
  if (!config) return { ok: false, error: "No AI provider configured. Set one in Tools > Admin." };
  const messages = system
    ? [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ]
    : [{ role: "user", content: prompt }];
  return completeFromConfig(config, messages, maxTokens);
}

export async function aiComplete(
  prompt: string,
  system?: string,
  maxTokens = 1500,
): Promise<string | null> {
  const result = await aiCompleteStrict(prompt, system, maxTokens);
  return result.ok ? result.text : null;
}