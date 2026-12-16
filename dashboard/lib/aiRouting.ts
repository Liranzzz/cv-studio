/**
 * Task-based AI routing: which provider + model runs each task, and the cost-safe recommendation for the providers the
 * user has actually connected. Pure and client-safe (Settings shows it; the server stores the choice in .env.local).
 *
 *   cv_tailoring         CV tailoring, cover letter / outreach note, validation (= AI_PROVIDER / AI_MODEL)
 *   audio_transcription  interview audio → transcript (Gemini direct audio / OpenAI transcribe / local browser Whisper)
 *   interview_analysis   Interview Prep + Post-Interview Review from a transcript
 *
 * Never recommends a premium model (opus / fable / astra / pro / cyber).
 */
import { costTier, nameHas } from "./aiKeys";

export type RouteProvider = "anthropic" | "openai" | "gemini" | "ollama";
export type AudioEngine = "gemini" | "openai" | "local";
export type TaskId = "cv_tailoring" | "audio_transcription" | "interview_analysis";
export type Connected = Partial<Record<RouteProvider, boolean>>;
export type ModelLists = Partial<Record<RouteProvider, string[]>>;
/** provider "manual" = No-AI copy-paste mode. */
export type TaskChoice = { provider: RouteProvider | "manual"; model: string; why: string };
export type AudioChoice = { engine: AudioEngine; model: string; why: string };
export type Routing = { cv_tailoring: TaskChoice; audio_transcription: AudioChoice; interview_analysis: TaskChoice };

export const PROVIDER_NAMES: Record<RouteProvider | "manual", string> = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Gemini", ollama: "Ollama", manual: "No-AI (copy-paste)" };
export const AUDIO_ENGINE_NAMES: Record<AudioEngine, string> = { gemini: "Gemini Direct Audio", openai: "OpenAI Transcribe", local: "Local Browser Whisper (free)" };
export const OPENAI_TRANSCRIBE_MODEL = "gpt-4o-transcribe-diarize";
export const LOCAL_WHISPER = "auto";

const safe = (m: string) => costTier(m) !== "premium";
/** Newest model (lists arrive newest first) whose name has one of the words, never premium; tried in word order. */
function newest(models: string[] | undefined, ...wordSets: string[][]): string | null {
  for (const words of wordSets) {
    const hit = (models ?? []).find((m) => nameHas(m, ...words) && safe(m) && !(words.includes("flash") && nameHas(m, "lite")));
    if (hit) return hit;
  }
  // Flash-Lite is still a Flash: accept it when no full Flash is listed.
  for (const words of wordSets) {
    const hit = (models ?? []).find((m) => nameHas(m, ...words) && safe(m));
    if (hit) return hit;
  }
  return null;
}

/** Recommended routing from what is connected and the model lists available for those providers. */
export function getRecommendedRouting(connected: Connected, models: ModelLists): Routing {
  const on = (p: RouteProvider) => Boolean(connected[p]);
  const ollamaFirst = models.ollama?.find(Boolean) ?? null;

  const cv = ((): TaskChoice => {
    const sonnet = on("anthropic") && newest(models.anthropic, ["sonnet"]);
    if (sonnet) return { provider: "anthropic", model: sonnet, why: "Sonnet keeps CV edits faithful to your Master CV at a balanced price." };
    const oai = on("openai") && newest(models.openai, ["sol"], ["mini"]);
    if (oai) return { provider: "openai", model: oai, why: "A balanced OpenAI model: accurate structured edits without frontier pricing." };
    const flash = on("gemini") && newest(models.gemini, ["flash"]);
    if (flash) return { provider: "gemini", model: flash, why: "Flash is fast and very cheap, and handles structured CV edits well." };
    if (on("ollama") && ollamaFirst) return { provider: "ollama", model: ollamaFirst, why: "Runs offline on this computer for free." };
    return { provider: "manual", model: "", why: "No provider connected: copy the prompt into any free AI chat." };
  })();

  const audio = ((): AudioChoice => {
    if (on("gemini")) return { engine: "gemini", model: newest(models.gemini, ["flash"]) ?? "gemini-2.5-flash", why: "Gemini hears the audio directly: speaker-separated transcript in one cheap pass." };
    if (on("openai")) return { engine: "openai", model: OPENAI_TRANSCRIBE_MODEL, why: "OpenAI's diarizing transcription separates the two speakers accurately." };
    return { engine: "local", model: LOCAL_WHISPER, why: "Free and private: Whisper runs in your browser. A Gemini or OpenAI key enables faster cloud transcription." };
  })();

  const analysis = ((): TaskChoice => {
    const flash = on("gemini") && newest(models.gemini, ["flash"]);
    if (flash) return { provider: "gemini", model: flash, why: "Flash reads long transcripts plus your CV and the JD cheaply (large context, low price)." };
    const haiku = on("anthropic") && newest(models.anthropic, ["haiku"]);
    if (haiku) return { provider: "anthropic", model: haiku, why: "Haiku is the most affordable Claude and strong at structured feedback." };
    const sonnet = on("anthropic") && newest(models.anthropic, ["sonnet"]);
    if (sonnet) return { provider: "anthropic", model: sonnet, why: "Sonnet gives detailed, grounded feedback at a balanced price." };
    const oai = on("openai") && newest(models.openai, ["mini"], ["sol"]);
    if (oai) return { provider: "openai", model: oai, why: "A cost-efficient OpenAI model for long-form feedback." };
    if (on("ollama") && ollamaFirst) return { provider: "ollama", model: ollamaFirst, why: "Runs offline on this computer for free." };
    return { provider: "manual", model: "", why: "No provider connected: copy the prompt into any free AI chat." };
  })();

  return { cv_tailoring: cv, audio_transcription: audio, interview_analysis: analysis };
}

/** A connected provider can also do audio (Anthropic and Ollama can't hear audio). */
export const hasAudioProvider = (connected: Connected) => Boolean(connected.gemini || connected.openai);
