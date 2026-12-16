/// <reference lib="webworker" />
/**
 * Local speech-to-text for Interview Review (task audio_transcription = Local Browser Whisper): Whisper in the browser
 * through transformers.js, on WebGPU when available (else WebAssembly on the CPU). The audio never leaves this computer;
 * only the model weights are downloaded once from Hugging Face (cached by the browser).
 *
 * Multilingual models only (never a ".en" model, which can only output English). "auto" picks:
 *   Hebrew + WebGPU → ivrit-ai/whisper-large-v3-turbo-onnx (Whisper fine-tuned on Hebrew)
 *   anything else   → Xenova/whisper-small
 * Every call passes {language, task: "transcribe", chunk_length_s: 30, stride_length_s: 5}, so the spoken language is
 * never mis-detected and never translated to English.
 *
 * in:  {type: "run", model: "auto" | <repo id>, language: "auto" | ISO code, channels: Float32Array[] (16 kHz; 2 = stereo speakers)}
 * out: {type: "ready", model, device, dtype} · {type: "status", stage: "load", progress 0..1}
 *      {type: "status", stage: "transcribe", done, total} · {type: "done", segs, model, device} · {type: "error", message}
 */
import { env, pipeline } from "@huggingface/transformers";

env.allowLocalModels = false;

const HEBREW_MODEL = "ivrit-ai/whisper-large-v3-turbo-onnx";
const DEFAULT_MODEL = "Xenova/whisper-small";

type Seg = { speaker?: string; text: string; start: number };
type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>;
type Dtype = string | Record<string, string>;

const RATE = 16000;
const WINDOW_S = 120; // progress unit; Whisper's own chunking (30 s, 5 s stride) runs inside each window
const SILENCE_RMS = 0.004;
// Whisper's classic hallucinations on silence / noise.
const JUNK = /^\s*(\[[^\]]*\]|\([^)]*\)|thank you\.?|thanks for watching!?|you|\.+|…|bye\.?|תודה רבה\.?|תודה שצפיתם\.?|כתוביות[^.]*\.?)\s*$/i;

let asr: Asr | null = null;
let loadedKey = "";
let device: "webgpu" | "wasm" = "wasm";
let dtypeLabel = "";

const post = (m: unknown) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

async function gpuInfo(): Promise<{ ok: boolean; f16: boolean }> {
  const nav = navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } };
  const adapter = nav.gpu ? await nav.gpu.requestAdapter().catch(() => null) : null;
  return { ok: Boolean(adapter), f16: Boolean(adapter?.features?.has("shader-f16")) };
}

/** Quantization per model and device: q4 / fp16 on the GPU (fast, small), 8-bit on the CPU. */
function dtypeFor(model: string, dev: "webgpu" | "wasm", f16: boolean): Dtype {
  if (model === HEBREW_MODEL) return f16 && dev === "webgpu" ? { encoder_model: "q4f16", decoder_model_merged: "q4f16" } : { encoder_model: "q4", decoder_model_merged: "q4" };
  if (dev === "webgpu") return f16 && model.startsWith("Xenova/") ? { encoder_model: "fp16", decoder_model_merged: "q4f16" } : { encoder_model: "fp32", decoder_model_merged: "q4" };
  return "q8";
}
const describe = (d: Dtype) => (typeof d === "string" ? d : `${d.encoder_model}/${d.decoder_model_merged}`);

async function load(requested: string, language: string) {
  const gpu = await gpuInfo();
  const model = requested === "auto" ? (language === "he" && gpu.ok ? HEBREW_MODEL : DEFAULT_MODEL) : requested;
  const key = `${model}|${gpu.ok}`;
  if (asr && loadedKey === key) return model;
  asr = null;
  post({ type: "status", stage: "load", progress: 0 });
  const make = (dev: "webgpu" | "wasm") => {
    const dtype = dtypeFor(model, dev, gpu.f16);
    dtypeLabel = describe(dtype);
    return pipeline("automatic-speech-recognition", model, {
      device: dev,
      dtype: dtype as never,
      progress_callback: (p: { status: string; progress?: number }) => {
        if (p.status === "progress_total" && typeof p.progress === "number") post({ type: "status", stage: "load", progress: Math.min(1, p.progress / 100) });
      },
    }) as unknown as Promise<Asr>;
  };
  device = gpu.ok ? "webgpu" : "wasm";
  try {
    asr = await make(device);
  } catch (e) {
    if (device !== "webgpu") throw e;
    device = "wasm"; // some GPUs advertise WebGPU but fail on these kernels
    asr = await make(device);
  }
  loadedKey = key;
  post({ type: "ready", model, device, dtype: dtypeLabel });
  return model;
}

const rms = (a: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, a.length));
};

/**
 * When the speech in [start, end] really begins. Whisper stamps a segment that follows silence from the silence's start
 * (in a stereo channel the first answer often gets 0 s), which would sort it before the other speaker's question; the
 * first 50 ms frame with sound fixes the order.
 */
function onset(chunk: Float32Array, start: number, end: number | null): number {
  const frame = RATE / 20;
  const stop = Math.min(chunk.length, Math.round((end ?? chunk.length / RATE) * RATE));
  for (let at = Math.round(start * RATE); at + frame <= stop; at += frame) if (rms(chunk.subarray(at, at + frame)) >= SILENCE_RMS * 2) return at / RATE;
  return start;
}

/** Window ends at the quietest 100 ms in its last 10 s, so words are not cut between windows. */
function windowEnd(data: Float32Array, start: number): number {
  const max = start + WINDOW_S * RATE;
  if (max >= data.length) return data.length;
  const frame = RATE / 10;
  let best = max;
  let bestE = Infinity;
  for (let at = max - 10 * RATE; at + frame <= max; at += frame) {
    const e = rms(data.subarray(at, at + frame));
    if (e < bestE) {
      bestE = e;
      best = at + frame / 2;
    }
  }
  return Math.round(best);
}

async function run(requested: string, language: string, channels: Float32Array[]) {
  const model = await load(requested, language);
  const windows = channels.map((data) => {
    const w: [number, number][] = [];
    for (let at = 0; at < data.length; ) {
      const end = windowEnd(data, at);
      w.push([at, end]);
      at = end;
    }
    return w;
  });
  const total = windows.reduce((n, w) => n + w.length, 0);
  let done = 0;
  const segs: Seg[] = [];
  post({ type: "status", stage: "transcribe", done, total });
  for (let ch = 0; ch < channels.length; ch++) {
    const speaker = channels.length > 1 ? `S${ch + 1}` : undefined;
    for (const [from, to] of windows[ch]) {
      const chunk = channels[ch].subarray(from, to);
      // Skip silence (in a stereo recording each channel is silent while the other person talks).
      if (chunk.length > RATE / 2 && rms(chunk) >= SILENCE_RMS) {
        const out = await asr!(chunk, {
          task: "transcribe",
          chunk_length_s: 30,
          stride_length_s: 5,
          return_timestamps: true,
          ...(language !== "auto" ? { language } : {}),
        });
        const parts = out.chunks?.length ? out.chunks : [{ timestamp: [0, null] as [number, number | null], text: out.text }];
        for (const p of parts) {
          const text = p.text.trim();
          if (text && !JUNK.test(text)) segs.push({ speaker, text, start: from / RATE + onset(chunk, p.timestamp[0] ?? 0, p.timestamp[1]) });
        }
      }
      post({ type: "status", stage: "transcribe", done: ++done, total });
    }
  }
  segs.sort((a, b) => a.start - b.start);
  post({ type: "done", segs, model, device, dtype: dtypeLabel });
}

self.onmessage = async (e: MessageEvent<{ type: "run"; model: string; language: string; channels: Float32Array[] }>) => {
  if (e.data?.type !== "run") return;
  try {
    await run(e.data.model, e.data.language, e.data.channels);
  } catch (err) {
    post({ type: "error", message: (err as Error)?.message ?? String(err) });
  }
};
