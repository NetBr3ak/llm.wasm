# llm.wasm

Chat with Qwen3.5-2B (Alibaba Qwen) in a browser tab: https://llm-wasm.vercel.app/

The page is one HTML file, `dist/index.html`: 17,473 bytes, 7,221 bytes with gzip and 6,261 bytes with Brotli 11 (`node build.mjs` and node:zlib, 2026-12-07). Vercel sends the Brotli copy to every browser that accepts Brotli (`vercel.json`). The model runs in [wllama](https://github.com/ngxson/wllama) 4.0.0, which is llama.cpp compiled to WebAssembly. It uses the GPU through WebGPU when the browser has it, and the processor when it does not. Nothing you type leaves the page, unless you connect a tool server (see Tools).

What a first visit downloads (sizes on 2026-12-07, transfer sizes from curl):

| File | From | Size |
|---|---|---|
| The page | Vercel | 6,261 bytes with Brotli |
| wllama `esm/index.min.js` | jsDelivr | 119,399 bytes, 30,420 sent with Brotli |
| wllama `esm/wasm/wllama.wasm` | jsDelivr | 10,838,652 bytes, 2,348,721 sent with Brotli |
| `Qwen3.5-2B-Q4_0.gguf` | Hugging Face | 1,214,873,856 bytes |
| `mmproj-F16.gguf`, only with the first image | Hugging Face | 668,227,264 bytes |

Both model files come from `unsloth/Qwen3.5-2B-GGUF` at revision `f6d5376be1edb4d416d56da11e5397a961aca8ae`. wllama keeps them in the browser's Origin Private File System (OPFS), so the next visit loads them from disk.

```sh
npm ci
npm start        # builds dist/, serves it at http://127.0.0.1:8080 with COOP and COEP
npm test         # build, then the page size and URL checks and the helper tests (no network)
```

wllama needs WebAssembly exceptions and SIMD. The page checks both before it starts and shows a card if one is missing. For browsers without JSPI or relaxed SIMD, wllama loads its compat build (`@wllama/wllama-compat@4.0.0`, also from jsDelivr). A browser without WebGPU runs the model on the processor, and the page says that answers will come slowly. Only Chromium was tested (below).

Threads need a cross-origin isolated page: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Vercel sends both (`vercel.json`), and jsDelivr and Hugging Face send the CORS headers that `require-corp` asks for. A host without the two headers gets one thread. A push to `main` deploys: Vercel runs `npm ci` and `node build.mjs`. `PLAIN=1 npm start` serves without the headers.

## Why wllama comes from jsDelivr

The page is on Vercel's free Hobby plan. A Hobby team that sends more than 100 GB in a month is paused for about 30 days, and the same team serves the company site. The wasm is 2.35 MB with Brotli, so serving it from Vercel would use up 100 GB at about 42,000 new visitors a month. jsDelivr serves npm packages for free.

An import map pins `index.min.js` by its sha384 hash, and the browser refuses a file that does not match: with a wrong hash the page showed "The engine did not load." (tested 2026-12-06). The wasm is loaded by URL at the exact version.

## Images

Qwen3.5-2B reads images. Attach one with the Image button, by paste or by drop. The vision part of the model (`mmproj-F16.gguf`, 668 MB) is not in the first download. When you attach the first image, the page says that sending it starts a 668 MB download. On Send it checks free space, downloads the file with a progress bar and loads the model again with the vision part; the weights come back from OPFS. Later visits load both.

The image decoder in llama.cpp (stb_image) does not read WebP or AVIF, so the page redraws every image as PNG, at most 1,024 px on its longer side. llama.cpp then gives each image at most 512 tokens (`image_max_tokens`). With 1,024 tokens a large photo took more than twice as long to read and the answer was no better (measured below).

## Tools (MCP)

Tools connects the model to MCP servers over Streamable HTTP. Type a server's address and press Connect: the page sends `initialize`, lists the tools and passes them to wllama as OpenAI function tools (name, description, and the MCP `inputSchema` as parameters). When the model calls a tool, the page runs the call on the server, shows the result in a "Used ..." note and sends it back as a `tool` message, at most 5 rounds for one question. A result longer than 4,000 characters is cut. A server whose tool list is longer than 8,000 characters as JSON is refused.

Nothing is stored. A server and its session id stay in the page until you close it or press Remove. There is no account and no key, so servers that need a login do not work. The browser talks to the server directly, so the server must allow this page's origin (CORS). On 2026-12-07 DeepWiki (`https://mcp.deepwiki.com/mcp`) did: asked about facebook/react, the model called `read_wiki_structure` and answered from its result, in headless Chromium. The client and the panel are `dist/mcp.js` (2,263 bytes with gzip). The page imports it only on the first click on Tools.

What a tool returns goes into the model's context as text. llama.cpp reads the whole prompt with special tokens turned on, so a tool result, or a message you type, that contains `<|im_start|>` or `<|im_end|>` can open or close a turn. A server can also write instructions into a result. Connect servers you trust.

## How it works

| File | Role |
|---|---|
| `index.html` | The page source, CSS and script inline: loads wllama, holds the chat, the images and the speed line. No framework, no web font. |
| `history.js` | Two small functions: how many old turns to drop so the prompt fits, and how to join streamed `tool_calls` pieces. |
| `mcp.js` | MCP client over Streamable HTTP, MCP tools as OpenAI function tools, and the Tools panel. |
| `build.mjs` | Minifies the CSS and bundles the script with esbuild, then writes `dist/index.html`, `dist/mcp.js` and Brotli 11 copies of both. |
| `serve.mjs` | Local server with COOP and COEP. |
| `vercel.json` | The two headers and the routes that send the Brotli copies. |

- Load settings: `n_ctx` 16384, `n_parallel` 1, `kv_unified` false. Flash attention, batch sizes and cache types stay at wllama's defaults. One chat needs one slot. With wllama's defaults (4 slots, one shared cache) llama.cpp warns that flash attention falls back to the processor; with one slot the warning is gone. The key-value cache in f16 takes 12 KiB per token on the 6 attention layers of this hybrid model, so 192 MiB at 16,384 tokens (from the GGUF metadata).
- Sampling is one setting for text, images and Think first, sent per request with the OpenAI field names that llama-server reads: `temperature` 0.6, `top_p` 0.95, `top_k` 20, `min_p` 0, `presence_penalty` 0. The reason is measured, see "Answers in Polish" below.
- Think first sends `chat_template_kwargs: { enable_thinking: true }`. The reasoning streams into a block above the answer, which folds when the answer starts. Only the answer goes into the history.
- Stop (the button or Escape) aborts the request through an `AbortController`. wllama checks the signal between steps, so the model stops after at most one more token or one prompt batch.
- llama.cpp keeps the prompt cache between turns, and the page sends earlier messages byte for byte the same each time. A new turn still reads the previous answer again: the chat template ends the prompt with an empty `<think>` block, but writes earlier answers without it, so the cache stops matching where the last answer starts.
- Before each request, the page counts the tokens of every turn (wllama's tokenizer, 5 more per message for the template, 512 per image). It drops the oldest turns until the history fits in 16,384 tokens minus the system turn, the tool list and 4,096 for the answer. A single message that does not fit is refused, and its text and image go back into the input.
- Load uses `loadModelFromUrl` with the plain `resolve/<revision>/<file>` URLs. Before the first download the page asks for persistent storage (`navigator.storage.persist()`) and checks free space (`navigator.storage.estimate()`). "Remove the downloaded model" clears wllama's cache and reloads the page.
- The speed line shows the live writing speed. After each answer it shows the tokens written, the writing and reading speed and the context used, from llama.cpp's `timings`.

## Measurements

Apple M2 (4 performance and 4 efficiency cores, 8 GB), headless Chromium (Playwright 1.64.1, chrome-headless-shell 1248) with `--enable-unsafe-webgpu --use-angle=metal --enable-features=Metal`, the model from OPFS.

### Settings sweep, 2026-12-06

Method: wllama 4.0.0 from jsDelivr. Each run loaded the model, wrote a 128- or 256-token greedy answer to "Opowiedz krótko o historii Krakowa." and then read a 777-token prompt with a 64-token answer. Another session compiled Rust on the same Mac during the runs (load average 3 to 9.4).

- The Mac throttles. After 2 minutes of rest, the page's settings wrote 20.7 to 21.1 tokens/s and read 119 to 135 tokens/s. Under sustained load every setting settled at 13 to 16 and 76 to 90. Differences between settings were smaller than the spread between rounds of one setting.
- Interleaved medians of 3 rounds: Q4_0 wrote 14.4 to 14.6 tokens/s and read 81.6 to 86.9 tokens/s with different slot counts, batch sizes and flash attention settings. Q4_K_S wrote 13.1 and read 76.4; IQ4_NL wrote 13.5 and read 79.4. The page uses Q4_0.
- Without COOP and COEP (one thread) the GPU path was as fast: 21.3 tokens/s after a rest, against 20.7 with threads. The page keeps the headers because threads speed up the processor path.
- Speculative decoding with the MTP head (`unsloth/Qwen3.5-2B-MTP-GGUF`): greedy, 115 of 277 drafts were accepted; with the card's sampling, 71 of 365. Writing fell to 5.2 to 8.2 tokens/s, against 13 to 14 without it.
- Prompt cache: the second turn after the 777-token prompt reused 773 tokens and read 61 new ones. Its first token came after 1.1 to 1.6 s.
- Load from OPFS took 3.5 to 6 s. The first load with the 1.2 GB download took 21.7 to 23.4 s on this connection.

### The page, 2026-12-07

Method: `dist/` of this commit at `http://127.0.0.1:4320` with COOP and COEP, one scripted visit. Load average 4 to 6.5: another session's browser and a code indexer were using the processor, so the speeds are below the sweep's.

| Step | Result |
|---|---|
| Load from OPFS | "Ready in 4.7 s." |
| "Opowiedz krótko o historii Krakowa." | First text after 1.2 s. Read 36 tokens at 50.8 tokens/s, wrote 172 at 10.5 tokens/s (the live speed started at 18.3 and fell). |
| Think first: "Ile to jest 17 razy 23? Odpowiedz krótko." | Read 201 tokens at 51.9 tokens/s (3.9 s; the previous answer again, see How it works). Wrote 1,123 tokens with the reasoning at 11.6 tokens/s, 101 s in all. Answer: 391, which is right. |
| Escape during a long story | The page was idle at the first check after the key, 0.4 s later. |
| New chat | Empty log, the intro back. |
| First image (300 x 241 px) | 20.9 s from Send to the end of the answer, with the 668 MB download and the reload. Read 113 tokens at 54.8 tokens/s, wrote 48 at 19.9 tokens/s. |
| Follow-up on the image | Read 69 tokens at 78.1 tokens/s, wrote 106 at 16.2 tokens/s. |
| DeepWiki, asked about facebook/react | Connected with 3 tools. The model called `read_wiki_structure` and answered from it; the last round read 452 tokens at 112.6 tokens/s. |

The console showed only llama.cpp's load messages. One of them says that Qwen-VL models need at least 1,024 image tokens for grounding tasks (finding where things are in an image); the page caps images at 512 (below). axe-core 4.14.0 found no violations at 1,280 and 375 px with the chat and a tool note on screen.

Image tokens, in a separate run with a 1,024 x 1,024 photo (load average 6 to 11, so slower than above): with `image_max_tokens` 512 the prompt was 525 tokens and took 16.5 s to read. With 1,024 it was 1,065 tokens and took 38.3 s, and the answer was one word. The page uses 512.

### Answers in Polish, 2026-12-07

Qwen3.5-2B writes weak Polish, and the sampling setting changes how weak. Test on 2026-12-07: llama.cpp `llama-server` (build of 2026-12-06) on a laptop processor under Linux, 16 Polish questions, the page's system message, thinking off, 200 tokens per answer, two seeds per setting (one for greedy), 448 answers in total over four files. Metric: made-up words per 100 words. A made-up word is an all-lowercase word of 3 or more letters that `hunspell` with the pl_PL dictionary rejects. The 95% intervals come from a bootstrap over answers. Results on Q4_0, the page's file:

| Setting | Made-up words per 100 words (95% interval) | Answers with at least one |
|---|---|---|
| Card text values: `temperature` 1.0, `top_p` 1.0, `top_k` 20, `min_p` 0, `presence_penalty` 2.0 | 2.84 (1.98 to 3.89) | 24 of 32 |
| The page: 0.6, 0.95, 20, 0, 0 | 1.02 (0.53 to 1.56) | 13 of 32 |
| Greedy (`temperature` 0) | 0.67 (0.22 to 1.29) | 6 of 16 |

The page's setting has about a third of the made-up words of the card's text values. Greedy scored lowest, but the page does not use it: the model card warns that greedy decoding can repeat endlessly. The metric does not catch wrong facts, or wrong word endings that are still real words. An earlier read-through (one reader, Claude Opus 5.5, not blind, 12 answers) found wrong facts about Kraków in most answers at every setting.

## Not used, and why

- MTP speculative decoding: measured slower (above).
- Q4_K_S and IQ4_NL: measured slower than Q4_0 (above).
- Reading ahead, as the hand-written engine of the earlier version did: it read a message while it was typed, and read the last answer again as soon as it ended. With wllama, Stop and a new message would wait for a whole prompt batch, and the gain was not measured.
- A worker of the page's own: wllama runs its own.
- Serving wllama from Vercel: the transfer limit (above).

The earlier version had its own WebAssembly engine (`llm.wat`, MiniCPM5 1B). Its design and measurements are in the README of commit 41acf8e.
