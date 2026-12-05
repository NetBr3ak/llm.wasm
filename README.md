# llm.wasm

Chat with Qwen3 0.6B in a browser tab. The whole app is one HTML file, `dist/index.html`: 30.8 KB, or 11.6 KB with Brotli (quality 11, as `build.mjs` prints it, 2026-12-05), so it fits the first round trip of a new connection. Inside are the page, the engine thread and 3,620 bytes of hand-written WebAssembly. The model (Qwen's own `Qwen3-0.6B-Q8_0.gguf`, 639,447,744 bytes) downloads once from Hugging Face and stays in the browser's Cache API. Nothing you type leaves the page.

```sh
npm ci
npm start        # builds dist/index.html, serves it at http://127.0.0.1:8080 with COOP and COEP
npm test         # build, then kernels, engine, tokenizer, model (reads the GGUF from LLM_WASM_MODEL), page
```

Needs WebAssembly relaxed SIMD and async iteration of streams: Chrome or Edge 124+, Firefox 145+. Safari has relaxed SIMD only behind a flag; the page says so instead of failing silently.

To publish, copy `dist/index.html` to any static host. Threads need a cross-origin isolated page, so the host must send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Without them (GitHub Pages, for example) the engine runs on one thread. `PLAIN=1 npm start` serves the page that way.

## How it works

| File | Role |
|---|---|
| `llm.wat` | All math: int8 matmul, quantisation, RMSNorm, RoPE, softmax, SwiGLU, Walsh-Hadamard. Assembled by `build.mjs` (wabt). |
| `engine.js` | Memory plan, GGUF streaming loader, the forward pass, sampling. |
| `worker.js` | The engine thread: as the leader it downloads the model, keeps the chat template and the KV cache, and samples; as a helper it only runs forward passes. |
| `gguf.js`, `tokenizer.js` | GGUF v3 parser; Qwen2 BPE, token for token equal to llama.cpp. |
| `index.html` | The page source, CSS and script inline. No framework, no web font, no request but the model. |
| `build.mjs` | Assembles `llm.wat`, bundles `worker.js` with the wasm (base64) and writes `dist/index.html`, everything minified (esbuild). |

- Weights stay Q8_0 (int8, one f16 scale per 32 values), and activations are quantised to int8 the same way. `i32x4.relaxed_dot_i8x16_i7x16_add_s` needs its second operand in 0..127, so the kernel passes `|x|` and moves the sign of `x` onto the weight (`(w ^ m) - m`). The result is exact and deterministic; on arm64 it is one `SDOT`.
- Every thread runs the same forward pass over one shared `WebAssembly.Memory`; threads exchange no messages. Matrix rows go out in chunks through `Atomics.add` counters, so fast cores take more. A barrier spins, then sleeps. Logits are bit-identical for 1 and 3 threads, and for batched and one-by-one prefill (tested).
- The KV cache is int8, at the quality of the q8_0 cache in llama.cpp (table below). Qwen3's `k_norm` has channels with gains up to 96, so a plain per-32 int8 block crushed the small key values (KLD 0.0376). Keys and queries are rotated by the same orthonormal Hadamard matrix before quantisation; scores do not change, and the outliers spread over all 128 dimensions. Values are rotated too, and the attention output is rotated back. This is the rotation idea of QuaRot (Ashkboos et al., 2024), applied at run time with no calibration.
- Tensors are repacked into their final place as bytes arrive; there is no second copy of the whole file in memory.
- The KV cache is reused up to the longest common prefix, so a follow-up message reads only its new tokens.
- The engine reads a message while it is typed: 300 ms after the last keystroke the page sends the draft, and the leader runs it through the model without logits. It also reads the last answer again right after it ends, because the next prompt carries that answer without its thinking. A newer draft or Send cuts a draft between two passes of 32 tokens; Stop is a message too, and the leader yields to its message queue after every pass.
- The page starts the engine thread from a Blob of its own inline script, and the leader starts the helpers from the same Blob URL.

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
| Chrome 158, single file build, 5 answers of 12 to 100 tokens | | 75.3 to 82.2 tokens/s |
| Chrome 158, page not isolated, so 1 thread, one answer of 92 tokens | | 44.3 tokens/s |
| Firefox 157 (Playwright build), 4 threads, one answer of 85 tokens | | 65.5 tokens/s |
| Firefox 157, page not isolated, so 1 thread, answers of 4 to 15 tokens | | 20.5 to 22.3 tokens/s |

Reading while typing, Chrome 158, 4 threads, time from Send to the first visible token: a message of 90 tokens sent at once read 90 tokens and showed its first token after 519 ms. A message of similar length set 2 s before Send, after one earlier exchange, read 9 tokens and showed its first token after 77 ms. Stop ended an answer 25 ms after Escape. The Long Animation Frames API reported no frame over 50 ms during these answers.

Decode is bound by memory bandwidth: each step reads about 633 MB of int8 weights and scales. In Node with 4 threads a step took 11.39 ms (median of 3 runs of 64 steps), so 55.6 GB/s, against about 63 GB/s for a plain read loop in WebAssembly on the same machine. The tied LM head is 3.31 ms of that step.

Load in Chrome: 9.8 s for the first visit including the 639 MB download (depends on the connection), 1.0 to 1.7 s from the browser cache.

## Not used, and why

Samsung's and DeepSeek's recent work on small and efficient models is mostly about training (TRM, NSA, DSA, MTP, Engram) or needs a draft model or calibration data (SpecVocab, AdaptiveSpec, BoA). None of it changes an existing 0.6B checkpoint at run time, so none is in the engine. What is in: block quantisation, a quantised KV cache, and rotation against outliers.

Web tuning advice we looked at and left out:

- Server, TCP and Linux tuning, and llm.asm itself: there is no server, and llm.asm is x86-64 NASM and NVIDIA SASS, which a browser cannot run. Its ideas (int8 matmul, fused passes, no framework) are in `llm.wat`.
- A service worker that adds COOP and COEP on hosts without headers: it must be a second file, and the page is one file. Those hosts get one thread.
- `overflow-anchor` to keep the chat at the bottom: in Chrome 158 the anchor did not hold from an empty log (`scrollTop` stayed 0), so the page scrolls in script.
- `content-visibility: auto` on messages: the 4,096-token context holds a few dozen messages, too little layout to gain from skipping it.
