# llm.wasm

Chat with MiniCPM5 1B (OpenBMB) in a browser tab: https://netbr3ak.github.io/llm.wasm/

The app is one HTML file, `dist/index.html`: 30,858 bytes, or 14,356 bytes with gzip -9 (node:zlib, 2026-12-06; GitHub Pages sends gzip, not Brotli). Inside are the page, the engine thread and 4,674 bytes of hand-written WebAssembly. The model (OpenBMB's own `MiniCPM5-1B-Q8_0.gguf`, 1,153,529,216 bytes, pinned to one revision of the repository) downloads once from Hugging Face and stays in the browser's Cache API. Nothing you type leaves the page, unless you connect a tool server (see Tools).

```sh
npm ci
npm start        # builds dist/index.html, serves it at http://127.0.0.1:8080 with COOP and COEP
npm test         # build, then kernels, engine, tokenizer, chat template, the model (LLM_WASM_MODEL), page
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
| `gguf.js`, `tokenizer.js` | GGUF v3 parser; BPE with the Llama 3 pre-tokenizer of MiniCPM5, tested token for token against Hugging Face tokenizers. |
| `chat.js` | The MiniCPM5 chat template as token ids, without a Jinja engine. |
| `mcp.js` | MCP client over Streamable HTTP, the template's tools block, the model's tool calls and the Tools panel. |
| `index.html` | The page source, CSS and script inline. No framework, no web font, no request but the model until you open Tools. |
| `build.mjs` | Assembles `llm.wat`, bundles `worker.js` with the wasm (deflated, then base64) and writes `dist/index.html` and `dist/mcp.js`, minified by esbuild, then terser. |

- Weights stay Q8_0 (int8, one f16 scale per 32 values), and activations are quantised to int8 the same way. `i32x4.relaxed_dot_i8x16_i7x16_add_s` needs its second operand in 0..127, so the kernel passes `|x|` and moves the sign of `x` onto the weight (`(w ^ m) - m`). The result is exact and deterministic.
- Every thread runs the same forward pass over one shared `WebAssembly.Memory`; threads exchange no messages. Matrix rows go out in chunks through `Atomics.add` counters, so fast cores take more. A barrier spins, then sleeps. Logits are bit-identical for 1 and 3 threads, and for batched and one-by-one prefill (`test/minicpm5.test.mjs`).
- The KV cache is int8. On mean KLD it is 2 % below the q8_0 cache of llama.cpp (table below). The rotation came with Qwen3 0.6B, the first model: its `k_norm` had channels with gains up to 96, so a plain per-32 int8 block crushed the small key values (KLD 0.0376, against 0.00565 with the rotation). Keys and queries are rotated by the same orthonormal Hadamard matrix before quantisation; scores do not change, and the outliers spread over all 128 dimensions. Values are rotated too, and the attention output is rotated back. This is the rotation idea of QuaRot (Ashkboos et al., 2024), applied at run time with no calibration.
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

Speed, 4 threads, Node 26, `node bench/ab.mjs . . 3`: the same checkout as both versions, so each row has two medians of 3 runs. Decode uses the page's TOP head. Load average 3.4 to 6.8 (other work on the machine):

| Case | Tokens/s |
|---|---|
| Prefill, 17 tokens | 122 and 143 |
| Prefill, 500 tokens | 128 and 121 |
| Prefill, 1,500 tokens | 89 and 92 |
| Decode, 64 tokens after 100 | 47 and 59 |
| Decode, 64 tokens after 2,000 | 39 and 37 |

Earlier Node runs, during a cargo build, read prompts at 65 to 81 tokens/s. In the browser, first MiniCPM5 build: Chromium 156 (Playwright) wrote 5 answers of 25 to 118 tokens at 31.1 to 61.5 tokens/s and read a tool result of 1,525 tokens at 72 tokens/s; Firefox 157 wrote answers of 502 and 625 tokens at 22.1 to 32.7 tokens/s. Their machine load was not recorded.

Attention goes out by query head (16 work units), not by KV head: MiniCPM5 has only 2 KV heads, so before the split 2 of 4 threads attended and 2 waited. Both versions in one process on one set of weights, passes alternating (`node bench/ab.mjs <worktree of the commit before> . 5`, 2026-12-06, load average 4 to 11): decode with the TOP head at 2,000 tokens of context went from 21.1 to 30.9 tokens/s (median of 5 paired ratios +45 %; a second run +40 %). The run of the table above is the control: the same code against itself gave paired ratios of 0.94 to 1.08 for that row, so the gain is real. Prefill of 1,500 tokens was faster in all 6 pairs (median +9.7 %), but the control spread for that row is 0.87 to 1.26; prompts of 17 and 500 tokens and decode at 100 tokens changed inside the noise.

Load: first visit with the 1.15 GB download, 18.2 s in Chromium 156 and 16.3 s in Firefox 157 (depends on the connection); from the browser cache 1.7 to 2.3 s in Chromium and 5.5 s in Firefox. Both on 4 threads, axe-core with no violations at 1280 and 375 px (Tools panel open too), no console errors.

### Chat quality, 2026-12-06

A user chat went wrong: "Hi!" got a reply in Chinese, and "Kim jesteś?" ("Who are you?") got "Hi! 😊". The engine is not the cause: the prompt ids match those of llama.cpp (llama-server, same GGUF) and so do the first-token probabilities. MiniCPM5 1B is trained on English and Chinese only (model card), so it drifts into Chinese and writes poor Polish.

Test: `node bench/chat.mjs <out.jsonl>` writes 39 answers per setup: 13 questions (10 in Polish or in a Polish chat, 3 in English) in 9 conversations, each with 3 seeds, the page's sampling and TOP head. Two Claude Opus 5.5 judges scored each answer alone, blind (answers shuffled, setup hidden): reply in the user's language (0 or 1), right answer (0 to 2), fluency (0 to 2). They gave the same three scores to 184 to 195 of 195 answers in round 1 and to 115 of 117 in round 2. Setup C was judged in both rounds: answer 0.71, then 0.72.

| Setup | Answer | Fluency | Language | Answers with Chinese | Tokens per answer |
|---|---|---|---|---|---|
| A: no system prompt, as before | 0.50 | 0.95 | 0.62 | 8 of 39 | 81 |
| B: Chinese, Japanese and Korean tokens blocked | 0.46 | 1.03 | 0.77 | 0 | 78 |
| C: B and a long prompt (S1) | 0.71 | 1.24 | 0.62 | 0 | 61 |
| C3: B and a short prompt, the page now | 0.67 | 1.18 | 0.72 | 0 | 44 |
| C4: B and the short prompt without "Reply in the user's language" | 0.71 | 1.38 | 0.56 | 0 | 68 |

The prompts are in `bench/chat.mjs`. S1 made the page 14,604 bytes with gzip, over the budget, so the page has C3. With thinking on (S1, T 0.9) the answer score was 0.67 and answers took 266 tokens; a prompt with only the language rule scored 0.53.

English questions got 2.00 of 2 in C, D, E and C3, 1.94 in C4, 1.56 in A. Polish questions got 0.08 to 0.33 in every setup: the model often answers them in English (round 1: 0.35 for those answers) or in broken Polish (0.07). A blocked token is only allowed when the user writes Chinese, Japanese or Korean characters.

### Repeats, 2026-12-06

Another user chat went wrong. The model answered "dgf" with "I'm sorry, but I don't have any information about "dgf". Could you please provide more details?", gave the same answer with only the quoted word changed to "Siemka", "Co?" and "Do you speak polish?", and copied it word for word for "Nie" and "no". MiniCPM5 copies its own earlier answers.

The page now holds it back with DRY (p-e-w, text-generation-webui pull request 5677, with the values its author recommends): a token that would extend a run of n >= 2 tokens already written in an answer loses 0.8 x 1.75^(n - 2) of its logit. It reads only the model's answers (the earlier ones and the one being written), so quoting the user costs nothing, and it changes only the 512 candidates of the TOP head. It adds nothing inside a code block, while thinking, or when tools are connected (below).

Test: `node bench/repeats.mjs <out.jsonl> [setup ...]` runs 10 chats of 3 to 6 turns (the two user chats, this one and the one of Chat quality, and 8 more, 2 of them in Polish), 3 seeds each, with the page's system prompt, token block, sampling and cache reuse: 111 answers per setup, 81 of them after an earlier answer. `node bench/repeats.mjs score <file.jsonl> ...` counts the copies: answers equal to an earlier answer of their chat, and the share of an answer's 4-word runs found in earlier answers. The two judges of Chat quality scored four setups blind with its rubric, where an answer that repeats an earlier one gets answer 0. They gave the same three scores to 386 of 444 answers. The committed bench gave the same 111 answers for R0 and for DRYA as the experiment's script.

| Setup | Exact copies (of 81) | 4-word runs copied | Answer | Fluency | Language | Tokens per answer |
|---|---|---|---|---|---|---|
| R0: no penalty, as before | 19 | 46 % | 0.86 | 1.64 | 0.77 | 43.6 |
| P15: presence penalty 1.5 | 6 | 15 % | 1.03 | 1.57 | 0.82 | 44.0 |
| DRY over the whole context | 0 | 7 % | 1.08 | 1.60 | 0.75 | 35.0 |
| DRYA: DRY over the answers only, the page | 0 | 6 % | 1.09 | 1.63 | 0.78 | 36.3 |

Not judged: presence penalty 0.5 and 1.0 (18 and 13 exact copies), repetition penalty 1.2 (no copies, but answers grew to 58 tokens and 8 of 111 stopped at the limit of 160) and temperature 0.9 without a penalty (20 copies).

With DRYA, answers after the first turn went from 0.62 to 0.93; first answers stayed at 1.50. English questions went from 1.17 to 1.46 and Polish ones from 0.24 to 0.31: the penalty stops the copies, not the poor Polish.

What it costs:

- A repeat the user asks for. `bench/repeats.mjs` also runs 2 chats that ask for one, 3 seeds each; `score` leaves them out. Asked to show a function again "unchanged", R0 kept it in 3 of 3 seeds and DRYA in 0 of 3 (renamed, reformatted, or turned into broken TypeScript). So the page adds no penalty inside a code block (setup DRYC: 3 of 3). No answer of the 10 chats has a code block, so there DRYC gives the same answers as DRYA. Asked to say a list or an answer again, word for word, R0 copied 84 % of the earlier 4-word runs and the page 19 %: such a repeat comes back reworded.
- Tool calls. `node bench/tools-repeats.mjs <out.jsonl>` runs 2 chats with three fake DeepWiki tools, 5 seeds each, 25 turns. Without the penalty, 25 of 25 turns called the right tool for the right repository. With DRYA, 21 did: in 4 turns the model wrote about the tool of the turn before, was held back from its name, and called `read_wiki_contents` instead of `read_wiki_structure`. 2 of its 26 calls were malformed (a repository with a leading space, a tool name with an extra "s"). With no penalty after the first `<function` token, 0 of 28 calls were malformed, but still only 21 turns were right. So the page adds no penalty when tools are connected.
- Thinking: not measured, and the answer after thinking restates its draft, so no penalty there either.
- Bytes: the penalty and its exceptions add 154 bytes with gzip. Shorter texts on the page, more names shortened by the minifiers, two terser options and three tags fewer in the head (`<meta name="color-scheme">`, which the stylesheet sets, `og:image:alt` and the JSON-LD `description`) paid for them: the page went from 14,564 to 14,356 bytes.

### Qwen3 0.6B, the first model, until 2026-12-06

The engine ran Qwen3 0.6B before MiniCPM5. Its measurements (quality, speed in Node, Chrome and Firefox, load) are in the README of commit 16c133a.

## Not used, and why

Recent work on small and efficient models is mostly about training (TRM, NSA, DSA, MTP, Engram) or needs a draft model or calibration data (SpecVocab, AdaptiveSpec, BoA). None of it changes an existing 1B checkpoint at run time, so none is in the engine. What is in: block quantisation, a quantised KV cache, and rotation against outliers.

Web performance techniques considered and left out:

- Server, TCP and Linux tuning: there is no server. [llm.asm](https://github.com/alesha-pro/llm.asm) is x86-64 NASM and NVIDIA SASS, which a browser cannot run. Its ideas (int8 matmul, fused passes, no framework) are in `llm.wat`.
- `overflow-anchor` to keep the chat at the bottom: in Chrome 158 the anchor did not hold from an empty log (`scrollTop` stayed 0), so the page scrolls in script.
- `content-visibility: auto` on messages: the 4,096-token context holds a few dozen messages, too little layout to gain from skipping it.
- A BYOB reader that streams the download straight into the wasm memory: `read(view)` rejects a view of shared memory, and the loader repacks every block through a staging buffer anyway.
- A preconnect to Hugging Face: the model URL redirects to a CDN host, and one saved handshake is under 1 % of the 16.3 s first load.
- A matmul kernel for 2 rows x 2 tokens per inner loop, which shares each weight, sign and activation load between two dot products: 14 to 19 % more multiply-adds per second on one core with the same bits (a scratch benchmark outside the repository, 2026-12-06), but it adds 2,435 bytes of wasm and makes the page 15,104 bytes with gzip, over the 14,599 of the first flight.
- Brotli: GitHub Pages sends only gzip (curl, 2026-12-05). Brotli at quality 11 makes the page 12,537 bytes instead of 14,356, but only a host that serves precompressed files gets that size to the browser.
