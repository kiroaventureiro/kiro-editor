/// <reference types="vite/client" />
import { env, pipeline } from "@huggingface/transformers";
import ortMjs from "../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url";
import ortWasm from "../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url";

import type { SpeechRequest } from "./transcription";

env.allowLocalModels = false;
// A single WASM thread works without cross-origin isolation on Safari/iOS.
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  env.backends.onnx.wasm.wasmPaths = {
    mjs: new URL(ortMjs, self.location.href).href,
    wasm: new URL(ortWasm, self.location.href).href,
  };
}

self.onmessage = async ({ data: { pcm, quality } }: MessageEvent<SpeechRequest>) => {
  let stage: "download" | "working" = "download";
  try {
    self.postMessage({ status: stage });
    const accurate = quality === "accurate";
    const model = accurate ? "onnx-community/whisper-base" : "onnx-community/whisper-tiny";
    const recognize = await pipeline("automatic-speech-recognition", model, {
      revision: accurate ? "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c" : "ff4177021cc41f7db950912b73ea4fdf7d01d8e7",
      device: "wasm",
      dtype: "q8",
    });
    stage = "working";
    self.postMessage({ status: stage });
    const result = await recognize(pcm, {
      language: "portuguese", task: "transcribe", return_timestamps: true,
      chunk_length_s: 25, stride_length_s: 4, no_repeat_ngram_size: 3,
    });
    self.postMessage({ status: "done", chunks: Array.isArray(result) ? result[0]?.chunks ?? [] : result.chunks ?? [] });
  } catch (error) {
    console.error("Não foi possível transcrever", error);
    self.postMessage({ status: "error", stage });
  }
};
