// The model is large and never committed; tests read it from LLM_WASM_MODEL or models/ (a copy or a link).
export const MODEL = process.env.LLM_WASM_MODEL ?? new URL('../models/Qwen3-0.6B-Q8_0.gguf', import.meta.url).pathname
export const MINICPM5 = process.env.LLM_WASM_MINICPM5 ?? new URL('../models/MiniCPM5-1B-Q8_0.gguf', import.meta.url).pathname
