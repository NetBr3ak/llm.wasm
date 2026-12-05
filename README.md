# llm.wasm

Chat with Qwen3 0.6B in a browser tab. The engine is 3,620 bytes of hand-written WebAssembly; the whole page is 43.0 KB (17.1 KB with gzip -9 per file). The model (Qwen's own `Qwen3-0.6B-Q8_0.gguf`, 639,447,744 bytes) downloads once from Hugging Face and stays in the browser's Cache API. Nothing you type leaves the page.

```sh
npm ci
npm start        # builds llm.wasm, serves http://127.0.0.1:8080 with COOP and COEP
npm test         # kernels, tokenizer, model (the model test reads the GGUF from LLM_WASM_MODEL)
```

Needs WebAssembly relaxed SIMD and a cross-origin isolated page: Chrome or Edge 114+, Firefox 145+. Safari has relaxed SIMD only behind a flag; the page says so instead of failing silently.

## How it works

| File | Role |
|---|---|
| `llm.wat` | All math: int8 matmul, quantisation, RMSNorm, RoPE, softmax, SwiGLU, Walsh-Hadamard. Assembled by `build.mjs` (wabt). |
| `engine.js` | Memory plan, GGUF streaming loader, the forward pass, sampling. |
| `worker.js`, `helper.js` | Leader thread (download, chat template, KV reuse) and helper threads. |
| `gguf.js`, `tokenizer.js` | GGUF v3 parser; Qwen2 BPE, token for token equal to llama.cpp. |
| `index.html`, `main.js`, `style.css` | The page. No framework, no web font, no bundler. |

- Weights stay Q8_0 (int8, one f16 scale per 32 values), and activations are quantised to int8 the same way. `i32x4.relaxed_dot_i8x16_i7x16_add_s` needs its second operand in 0..127, so the kernel passes `|x|` and moves the sign of `x` onto the weight (`(w ^ m) - m`). The result is exact and deterministic; on arm64 it is one `SDOT`.
- Every thread runs the same forward pass over one shared `WebAssembly.Memory`; threads exchange no messages. Matrix rows go out in chunks through `Atomics.add` counters, so fast cores take more. A barrier spins, then sleeps. Logits are bit-identical for 1 and 3 threads, and for batched and one-by-one prefill (tested).
- The KV cache is int8, at the quality of the q8_0 cache in llama.cpp (table below). Qwen3's `k_norm` has channels with gains up to 96, so a plain per-32 int8 block crushed the small key values (KLD 0.0376). Keys and queries are rotated by the same orthonormal Hadamard matrix before quantisation; scores do not change, and the outliers spread over all 128 dimensions. Values are rotated too, and the attention output is rotated back. This is the rotation idea of QuaRot (Ashkboos et al., 2024), applied at run time with no calibration.
- Tensors are repacked into their final place as bytes arrive; there is no second copy of the whole file in memory.
- The KV cache is reused up to the longest common prefix, so a follow-up message reads only its new tokens.

## Measurements

Apple M2 (4 performance and 4 efficiency cores, 8 GB), 2026-12-05.

Quality against the BF16 model: wikitext-2 test, 20 chunks of 512 tokens, 5,100 tokens scored, base file from `llama-perplexity --kl-divergence-base`. Ours with `node bench/kld.mjs base.kld 4`; llama.cpp (build 10964) with `llama-perplexity --kl-divergence -ngl 0 --no-op-offload -fa on` on the same base file.

| Engine | Weights | KV cache | Mean KLD | Same top token | PPL ratio |
|---|---|---|---|---|---|
| llama.cpp CPU | Q8_0 | f16 | 0.00380 | 96.31 % | 1.0094 |
| llama.cpp CPU | Q8_0 | q8_0 | 0.00561 | 95.77 % | 1.0093 |
| llm.wasm | Q8_0 | int8, Hadamard | 0.00565 | 95.63 % | 1.0105 |
| llm.wasm, before rotation | Q8_0 | int8 | 0.0376 | 91.2 % | 1.024 |

Why 8-bit weights: at 0.6B, 4-bit costs too much (llama.cpp, same base file, Metal): Q4_K_M KLD 0.0624 (86.9 % same top token), IQ4_NL 0.0931, Q4_0 0.138; Q8_0 0.0022.

Speed, 4 threads (more threads land on efficiency cores and run slower):

| Where | Prefill | Decode |
|---|---|---|
| Node 26, 23-token prompt, 47 tokens written, 3 runs | 201 to 204 tokens/s | 90.0 to 92.7 tokens/s |
| Chrome 158 (Playwright), 6 answers of 14 to 869 tokens | | 77.9 to 84.5 tokens/s |

Load in Chrome: 9.8 s for the first visit including the 639 MB download (depends on the connection), 1.3 to 1.7 s from the browser cache.

## Not used, and why

Samsung's and DeepSeek's recent work on small and efficient models is mostly about training (TRM, NSA, DSA, MTP, Engram) or needs a draft model or calibration data (SpecVocab, AdaptiveSpec, BoA). None of it changes an existing 0.6B checkpoint at run time, so none is in the engine. What is in: block quantisation, a quantised KV cache, and rotation against outliers.
