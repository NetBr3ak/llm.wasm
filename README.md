# llm.wasm

Chat with MiniCPM5 1B (OpenBMB) in a browser tab: https://netbr3ak.github.io/llm.wasm/

The app is one HTML file, `dist/index.html`: 31,911 bytes, or 14,565 bytes with gzip -9 (node:zlib, 2026-12-06; GitHub Pages sends gzip, not Brotli). Inside are the page, the engine thread and 4,674 bytes of hand-written WebAssembly. The model (OpenBMB's own `MiniCPM5-1B-Q8_0.gguf`, 1,153,529,216 bytes, pinned to one revision of the repository) downloads once from Hugging Face and stays in the browser's Cache API. Nothing you type leaves the page, unless you connect a tool server (see Tools).

```sh
npm ci
npm start        # builds dist/index.html, serves it at http://127.0.0.1:8080 with COOP and COEP
npm test         # build, then kernels, engine, tokenizers, chat template, both models (LLM_WASM_MODEL, LLM_WASM_MINICPM5), page
```

Needs WebAssembly relaxed SIMD and async iteration of streams: Chrome or Edge 124+, Firefox 145+. Safari has relaxed SIMD only behind a flag; the page says so instead of failing silently. The engine takes 1.21 GB of memory (from its memory plan in `engine.js`), nearly all of it the weights: MiniCPM5 has 2 key-value heads, so the int8 KV cache for 4,096 tokens is 53 MB.

Threads need a cross-origin isolated page: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. GitHub Pages cannot send headers, so `dist/sw.js` (340 bytes) adds them: the first visit registers it and reloads once, and from then on the page runs on several threads. A host that sends the two headers itself does not need `sw.js`. Where neither works, the engine runs on one thread. `npm run deploy` tests, builds and pushes `dist/` to the `gh-pages` branch; `PLAIN=1 npm start` serves without headers, like GitHub Pages.

## Tools (MCP)

Tools connects the model to MCP servers over Streamable HTTP. Type a server's address and press Connect: the page sends `initialize`, lists the tools and puts them in the system turn, as the MiniCPM5 chat template does. When an answer holds a call (`<function name="...">`), the page runs it on the server, shows the result in a "Used ..." note and lets the model read it, at most 5 rounds for one question. A result longer than 4,000 characters is cut, and a server whose tool descriptions would take more than 8,000 characters (about half the context) is refused.

Nothing is stored. A server and its session id stay in the page until you close it or press Remove. There is no account and no key, so servers that need a login do not work. The browser talks to the server directly, so the server must allow this page's origin (CORS). On 2026-12-06 DeepWiki (`https://mcp.deepwiki.com/mcp`) did: asked about facebook/react, the model called `read_wiki_structure` and answered from its result, in Chromium 156 and Firefox 157. The client and the panel are `dist/mcp.js` (2,891 bytes with gzip); the page imports it only on the first click on Tools.

What a tool returns goes into the model's context. It is encoded as text, so it cannot open or close a turn, but a server can still write instructions into a result. Connect servers you trust.

## How it works

| File | Role |
|---|---|
| `llm.wat` | All math: int8 matmul, quantisation, RMSNorm, RoPE, softmax, SwiGLU, Walsh-Hadamard. Assembled by `build.mjs` (wabt). |
| `engine.js` | Memory plan, GGUF streaming loader, the forward pass, sampling. |
| `worker.js` | The engine thread: as the leader it downloads the model, keeps the chat template and the KV cache, and samples; as a helper it only runs forward passes. |
| `gguf.js`, `tokenizer.js` | GGUF v3 parser; BPE with the Qwen2 and the Llama 3 (MiniCPM5) pre-tokenizer, tested token for token against llama.cpp (Qwen3) and Hugging Face tokenizers (MiniCPM5). |
| `chat.js` | The MiniCPM5 chat template as token ids, without a Jinja engine. |
| `mcp.js` | MCP client over Streamable HTTP, the template's tools block, the model's tool calls and the Tools panel. |
| `index.html` | The page source, CSS and script inline. No framework, no web font, no request but the model until you open Tools. |
| `build.mjs` | Assembles `llm.wat`, bundles `worker.js` with the wasm (deflated, then base64) and writes `dist/index.html` and `dist/mcp.js`, minified by esbuild, then terser. |

- Weights stay Q8_0 (int8, one f16 scale per 32 values), and activations are quantised to int8 the same way. `i32x4.relaxed_dot_i8x16_i7x16_add_s` needs its second operand in 0..127, so the kernel passes `|x|` and moves the sign of `x` onto the weight (`(w ^ m) - m`). The result is exact and deterministic.
- Every thread runs the same forward pass over one shared `WebAssembly.Memory`; threads exchange no messages. Matrix rows go out in chunks through `Atomics.add` counters, so fast cores take more. A barrier spins, then sleeps. Logits are bit-identical for 1 and 3 threads, and for batched and one-by-one prefill (`test/model.test.mjs`).
- The KV cache is int8. On mean KLD it is within 1 % of the q8_0 cache of llama.cpp for Qwen3 and 2 % below it for MiniCPM5 (tables below). Qwen3's `k_norm` has channels with gains up to 96, so a plain per-32 int8 block crushed the small key values (KLD 0.0376). Keys and queries are rotated by the same orthonormal Hadamard matrix before quantisation; scores do not change, and the outliers spread over all 128 dimensions. Values are rotated too, and the attention output is rotated back. This is the rotation idea of QuaRot (Ashkboos et al., 2024), applied at run time with no calibration.
- Tensors are repacked into their final place as bytes arrive; there is no second copy of the whole file in memory.
- The LM head has two stages. An approximate pass scores all 130,560 rows from the high 4 bits of each weight; the 512 best rows then get their exact logits, the same bits a full pass gives. Sampling keeps the top 50, and over 1,000 positions of English text from three project documents the exact top 50 ranked at most 268th in the approximate order (`node bench/head.mjs --top 50`, 2026-12-06). In Node the head took 0.64 to 0.92 ms per token with 512 rows and 0.12 to 0.26 ms with 128.
- The KV cache is reused up to the longest common prefix, so a follow-up message reads only its new tokens.
- The engine reads a message while it is typed: after each finished word, or 300 ms after the last keystroke, the page sends the draft, and the leader runs the whole prompt that Send would make (history, message, template tail) through the model without computing logits. If you pause before Send, Send then reads only one new token. It also reads the last answer again right after it ends, because the next prompt carries that answer without its thinking. A newer draft or Send cuts a draft between two passes of 32 tokens; Stop is a message too, and the leader yields to its message queue after every pass.
- The page starts the engine thread from a Blob of its own inline script, and the leader starts the helpers from the same Blob URL.

## Measurements

Apple M2 (4 performance and 4 efficiency cores, 8 GB).

### MiniCPM5 1B, 2026-12-06

Quality against the F16 model (OpenBMB's `MiniCPM5-1B-F16.gguf`): wikitext-2 test, 20 chunks of 512 tokens, 5,100 tokens scored, base file from `llama-perplexity --kl-divergence-base`. Ours with `node bench/kld.mjs base.kld 4`; llama.cpp (build 10964) with `llama-perplexity --kl-divergence -ngl 0 --no-op-offload -fa on -t 4` on the same base file.

| Engine | Weights | KV cache | Mean KLD | Same top token | PPL ratio |
|---|---|---|---|---|---|
| llama.cpp CPU | Q8_0 | f16 | 0.00194 | 96.94 % | 1.0047 |
| llama.cpp CPU | Q8_0 | q8_0 | 0.00232 | 96.37 % | 1.0021 |
| llm.wasm | Q8_0 | int8, Hadamard | 0.00227 | 96.61 % | 1.0031 |

Speed, 4 threads. Other work ran on the machine during some runs (a cargo build during the Node runs), so the ranges are wide:

| Where | Prefill | Decode |
|---|---|---|
| Node 26, prompts of 17 and 500 tokens, 47 tokens written, 3 runs each | 64.9 to 81.1 tokens/s | 46.4 to 55.2 tokens/s |
| Node 26, 96 tokens written after a short prompt, 6 runs | | 56.8 to 70.6 tokens/s |
| Chromium 156 (Playwright), 5 answers of 25 to 118 tokens | | 31.1 to 61.5 tokens/s |
| Chromium 156, after reading a tool result of 1,525 tokens | 72 tokens/s | 38.8 tokens/s |
| Firefox 157 (Playwright), answers of 502 and 625 tokens | | 22.1 to 32.7 tokens/s |

Prefill is barely faster than decode for this model, while Qwen3 0.6B read prompts 2.2 times faster than it wrote (below). Why is not measured yet.

Load: first visit with the 1.15 GB download, 18.2 s in Chromium 156 and 16.3 s in Firefox 157 (depends on the connection); from the browser cache 1.7 to 2.3 s in Chromium and 5.5 s in Firefox. Both on 4 threads, axe-core with no violations at 1280 and 375 px (Tools panel open too), no console errors.

### Qwen3 0.6B, the first model, 2026-12-05

Quality against the BF16 model: wikitext-2 test, 20 chunks of 512 tokens, 5,100 tokens scored, base file from `llama-perplexity --kl-divergence-base`. Ours with `node bench/kld.mjs base.kld 4`; llama.cpp (build 10964) with `llama-perplexity --kl-divergence -ngl 0 --no-op-offload -fa on` on the same base file.

| Engine | Weights | KV cache | Mean KLD | Same top token | PPL ratio |
|---|---|---|---|---|---|
| llama.cpp CPU | Q8_0 | f16 | 0.00380 | 96.31 % | 1.0094 |
| llama.cpp CPU | Q8_0 | q8_0 | 0.00561 | 95.77 % | 1.0093 |
| llm.wasm | Q8_0 | int8, Hadamard | 0.00565 | 95.63 % | 1.0105 |
| llm.wasm, before rotation | Q8_0 | int8 | 0.0376 | 91.2 % | 1.024 |

Why 8-bit weights: at 0.6B, 4-bit costs too much (llama.cpp, same base file, Metal): Q4_K_M KLD 0.0624 (86.9 % same top token), IQ4_NL 0.0931, Q4_0 0.138; Q8_0 0.0022 on Metal, against 0.00380 on CPU in the table above.

Speed, 4 threads unless the row says 1 (more threads land on efficiency cores and run slower):

| Where | Prefill | Decode |
|---|---|---|
| Node 26, 23-token prompt, 47 tokens written, 3 runs | 201 to 204 tokens/s | 90.0 to 92.7 tokens/s |
| Chrome 158 (Playwright), earlier build of several files, 6 answers of 14 to 869 tokens | | 77.9 to 84.5 tokens/s |
| Chrome 158, single file build, 5 answers of 12 to 100 tokens | | 75.3 to 82.2 tokens/s |
| Chrome 158, page not isolated, so 1 thread, one answer of 92 tokens | | 44.3 tokens/s |
| Firefox 157 (Playwright build), 4 threads, one answer of 85 tokens | | 65.5 tokens/s |
| Firefox 157, page not isolated, so 1 thread, answers of 4 to 15 tokens | | 20.5 to 22.3 tokens/s |
| Live site, Chromium 156 (Playwright), after the service-worker reload, one answer of 96 tokens | | 76.0 tokens/s |
| Live site, Firefox 157 (Playwright build), after the service-worker reload, one answer of 91 tokens | | 57.6 tokens/s |

Reading while typing, Chrome 158, 4 threads, time from Send to the first visible token: a message of 90 tokens sent at once read 90 tokens and showed its first token after 519 ms. A message of similar length entered in one go 2 s before Send, after one earlier exchange, read 9 tokens and showed its first token after 77 ms. Stop ended an answer 25 ms after Escape. The Long Animation Frames API reported no frame over 50 ms during these answers.

Decode is bound by memory bandwidth: each step reads about 633 MB of int8 weights and scales. In Node with 4 threads a step took 11.39 ms (median of 3 runs of 64 steps), so 55.6 GB/s, against about 63 GB/s for a plain read loop in WebAssembly on the same machine (a one-off test, not in the repository). The tied LM head is 3.31 ms of that step.

Load in Chrome: 9.8 s for the first visit including the 639 MB download (depends on the connection), 1.0 to 1.7 s from the browser cache. On the live site, first visit with a fresh profile: 9.7 s in Chromium 156 and 9.5 s in Firefox 157, both on 4 threads, axe-core with no violations at 1280 and 375 px, no console errors.

## Not used, and why

Recent work on small and efficient models is mostly about training (TRM, NSA, DSA, MTP, Engram) or needs a draft model or calibration data (SpecVocab, AdaptiveSpec, BoA). None of it changes an existing 0.6B checkpoint at run time, so none is in the engine. What is in: block quantisation, a quantised KV cache, and rotation against outliers.

Web performance techniques considered and left out:

- Server, TCP and Linux tuning: there is no server. [llm.asm](https://github.com/alesha-pro/llm.asm) is x86-64 NASM and NVIDIA SASS, which a browser cannot run. Its ideas (int8 matmul, fused passes, no framework) are in `llm.wat`.
- `overflow-anchor` to keep the chat at the bottom: in Chrome 158 the anchor did not hold from an empty log (`scrollTop` stayed 0), so the page scrolls in script.
- `content-visibility: auto` on messages: the 4,096-token context holds a few dozen messages, too little layout to gain from skipping it.
- A BYOB reader that streams the download straight into the wasm memory: `read(view)` rejects a view of shared memory, and the loader repacks every block through a staging buffer anyway.
- A preconnect to Hugging Face: the model URL redirects to a CDN host, and one saved handshake is under 1 % of the 9.8 s first load.
- Brotli: GitHub Pages sends only gzip (curl, 2026-12-05). Brotli at quality 11 makes the page 12,712 bytes instead of 14,565, but only a host that serves precompressed files gets that size to the browser.
