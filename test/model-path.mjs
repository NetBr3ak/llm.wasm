// The model is large and never committed; tests read it from LLM_WASM_MODEL or the default download path.
export const MODEL = process.env.LLM_WASM_MODEL ?? '/Volumes/Projekty-Mac/Models/qwen3-0.6b/Qwen3-0.6B-Q8_0.gguf'
