// Server-side neural Text-to-Speech helper.
// Auto-detects ElevenLabs (best Nepali & English multilingual voice) -> OpenAI TTS -> browser fallback.
// Never log or expose API keys.

const DEFAULT_ELEVENLABS_VOICE_ID = "EXAVITQu4vr4xnSDxMaL"; // Sarah (clear multilingual default)
const DEFAULT_ELEVENLABS_MODEL_ID = "eleven_multilingual_v2";
const DEFAULT_OPENAI_TTS_MODEL = "tts-1";
const DEFAULT_OPENAI_TTS_VOICE = "nova";

export type VoiceTtsProvider = "elevenlabs" | "openai" | "browser";

let rejectedElevenLabsKey: string | null = null;
let elevenLabsWarningDetail: string | null = null;

function cleanEnv(val?: string): string | null {
  const trimmed = (val || "").trim();
  if (!trimmed) return null;
  if (/^(MY_|YOUR_|CHANGE_ME|PLACEHOLDER|REPLACE_)/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function getElevenLabsConfig(): {
  apiKey: string;
  voiceId: string;
  modelId: string;
} | null {
  const apiKey = cleanEnv(process.env.ELEVENLABS_API_KEY);
  if (!apiKey) return null;
  return {
    apiKey,
    voiceId: cleanEnv(process.env.ELEVENLABS_VOICE_ID) || DEFAULT_ELEVENLABS_VOICE_ID,
    modelId: cleanEnv(process.env.ELEVENLABS_MODEL_ID) || DEFAULT_ELEVENLABS_MODEL_ID,
  };
}

export function getOpenAiTtsConfig(): {
  apiKey: string;
  baseUrl: string;
  model: string;
  voice: string;
} | null {
  const apiKey = cleanEnv(process.env.OPENAI_API_KEY);
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (cleanEnv(process.env.OPENAI_BASE_URL) || "https://api.openai.com/v1").replace(/\/$/, ""),
    model: cleanEnv(process.env.OPENAI_TTS_MODEL) || DEFAULT_OPENAI_TTS_MODEL,
    voice: cleanEnv(process.env.OPENAI_TTS_VOICE) || DEFAULT_OPENAI_TTS_VOICE,
  };
}

export function isElevenLabsConfigured(): boolean {
  const cfg = getElevenLabsConfig();
  return cfg !== null && cfg.apiKey !== rejectedElevenLabsKey;
}

export function getVoiceTtsWarning(): string | null {
  const cfg = getElevenLabsConfig();
  if (cfg && cfg.apiKey === rejectedElevenLabsKey) {
    return elevenLabsWarningDetail;
  }
  return null;
}

export function getAvailableTtsProvider(): VoiceTtsProvider {
  if (isElevenLabsConfigured()) return "elevenlabs";
  if (getOpenAiTtsConfig()) return "openai";
  return "browser";
}

export async function synthesizeSpeechWithElevenLabs(params: {
  text: string;
  language?: "en" | "ne";
}): Promise<Buffer> {
  const cfg = getElevenLabsConfig();
  if (!cfg) {
    throw new Error(
      "ElevenLabs is not configured. Add ELEVENLABS_API_KEY to your .env file."
    );
  }

  const text = params.text.trim().slice(0, 600);
  if (!text) {
    throw new Error("Text is required for speech synthesis.");
  }

  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(cfg.voiceId)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "xi-api-key": cfg.apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: cfg.modelId,
        voice_settings: {
          stability: 0.45,
          similarity_boost: 0.75,
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (res.status === 401 || res.status === 403) {
        rejectedElevenLabsKey = cfg.apiKey;
        elevenLabsWarningDetail = /missing.*text_to_speech/i.test(errText)
          ? "ElevenLabs key is missing text_to_speech permission."
          : `ElevenLabs key rejected (${res.status}).`;
      }
      throw new Error(
        `ElevenLabs speech failed (${res.status}): ${errText.slice(0, 140) || "Request rejected"}`
      );
    }

    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeSpeechWithOpenAi(params: {
  text: string;
}): Promise<Buffer> {
  const cfg = getOpenAiTtsConfig();
  if (!cfg) {
    throw new Error("OpenAI TTS is not configured.");
  }
  const text = params.text.trim().slice(0, 600);
  if (!text) {
    throw new Error("Text is required for speech synthesis.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${cfg.baseUrl}/audio/speech`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: cfg.model,
        voice: cfg.voice,
        input: text,
        response_format: "mp3",
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `OpenAI speech failed (${res.status}): ${errText.slice(0, 140) || "Request rejected"}`
      );
    }
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeNaturalSpeech(params: {
  text: string;
  language?: "en" | "ne";
}): Promise<{ audio: Buffer; provider: "elevenlabs" | "openai" }> {
  if (isElevenLabsConfigured()) {
    try {
      const audio = await synthesizeSpeechWithElevenLabs(params);
      return { audio, provider: "elevenlabs" };
    } catch (err) {
      if (getOpenAiTtsConfig()) {
        const audio = await synthesizeSpeechWithOpenAi({ text: params.text });
        return { audio, provider: "openai" };
      }
      throw err;
    }
  }
  if (getOpenAiTtsConfig()) {
    const audio = await synthesizeSpeechWithOpenAi({ text: params.text });
    return { audio, provider: "openai" };
  }
  throw new Error("No neural voice provider configured. Add ELEVENLABS_API_KEY or OPENAI_API_KEY in .env.");
}
