# Design and measurements

How [llm.wasm](../README.md) works, why it is built this way, and how each number was measured.

- [What the page downloads](#what-the-page-downloads)
- [Browsers and threads](#browsers-and-threads)
- [Why wllama comes from jsDelivr](#why-wllama-comes-from-jsdelivr)
- [Images](#images)
- [Tools (MCP)](#tools-mcp)
- [How it works](#how-it-works)
- [The first screen](#the-first-screen)
- [Measurements](#measurements)
- [Not used, and why](#not-used-and-why)

## What the page downloads

The page lives at https://netbr3ak.github.io/llm.wasm/, a static host that sends no COOP and no COEP header. On the graphics chip that costs nothing. Where the model runs on the processor, `isolate.js` adds the two headers in the browser, so wllama gets several threads (see Browsers and threads). `npm start` runs the same page on your computer, with both headers.

The page is one HTML file, `dist/index.html`: 44,273 bytes, 16,652 bytes with gzip and 14,708 bytes with Brotli 11 (`node build.mjs` and node:zlib in Node.js 26, 2026-12-30). The model runs in [wllama](https://github.com/ngxson/wllama) 4.1.0, which is llama.cpp compiled to WebAssembly. It uses WebGPU in supported browsers and the processor on WebKit or when the browser has no usable GPU. wllama is third-party code from jsDelivr; the page checks each of its files against a sha384 hash before it runs it (see below). What you type stays in the tab, unless you connect a tool server: then the model can put parts of the chat into the arguments of a tool call, and the server receives them (see Tools).

What the page downloads (sizes on 2026-12-30, transfer sizes from curl). The model comes only after you press Download Qwen3.5-4B, 2.58 GB, and the image reader only with the first image:

| File | From | Size |
|---|---|---|
| The page | the host, or your computer with `npm start` | 44,273 bytes (2026-12-30) |
| wllama `esm/index.min.js` | jsDelivr | 117,737 bytes, 29,972 sent with Brotli |
| wllama `esm/wasm/wllama.wasm` | jsDelivr | 10,126,184 bytes, 2,289,556 sent with Brotli |
| wllama-compat `wasm/wllama.wasm`, instead of the file above in browsers without JSPI or relaxed SIMD | jsDelivr | 16,841,276 bytes, 3,425,013 sent with Brotli |
| `Qwen3.5-4B-Q4_0.gguf` | Hugging Face | 2,583,221,408 bytes |
| `Qwen3.5-2B-Q4_0.gguf`, on phones, by choice and for images | Hugging Face | 1,214,873,856 bytes |
| `mmproj-F16.gguf`, only with the first image | Hugging Face | 668,227,264 bytes |

The 4B comes from `unsloth/Qwen3.5-4B-GGUF` at revision `e87f176479d0855a907a41277aca2f8ee7a09523`, the 2B and the image reader from `unsloth/Qwen3.5-2B-GGUF` at revision `f6d5376be1edb4d416d56da11e5397a961aca8ae`. wllama keeps them in the browser's Origin Private File System (OPFS), so the next visit loads them from disk.

### Two models

Qwen3.5-4B answers by default. The page starts with Qwen3.5-2B on a phone, on a device that reports less than 8 GB of memory, where neither a usable graphics chip nor threads are available, and for a returning visitor who already stores only the 2B. Options has a switch between the two, and the choice stays in `localStorage` as `llm:model`. If the 4B does not start, or does not fit in the free storage, the page says so and offers the 2B.

The 2B reads the images, because its image reader (668 MB) was measured here and one reader is enough. A chat with an image goes to the 2B; the next chat without one goes back to the chosen model. The 4B has its own reader of 672 MB, not used. The chat template inside both GGUF files is the same text (compared on 2026-12-30), so one `template.jinja` serves both.

## Browsers and threads

wllama needs WebAssembly exceptions and SIMD. The page checks both before it starts and shows a card if one is missing. For browsers without JSPI or relaxed SIMD (Firefox: without relaxed SIMD), the page gives wllama its compat build (`@wllama/wllama-compat@4.1.0`, also from jsDelivr), with wllama's own test. A browser without WebGPU runs the model on the processor, and the page says so. WebKit and browsers on iOS use the processor for this model. On 2026-12-24 the public build loaded the actual model in both Chromium and WebKit. Chromium answered the question correctly, while WebKit with WebGPU streamed mostly punctuation. In the same WebKit profile with the same cached model, setting `n_gpu_layers: 0` restored a correct answer. The check used Playwright WebKit on an Apple M2 computer, not on an iPhone, with a window the size of an iPhone 13 and a fresh regular profile. The browser needs storage for the model. In private browsing, a blocked or smaller storage quota can prevent the download.

WebKit was checked again on 2026-12-30 with wllama 4.1.0: with WebGPU the 2B answered "888888…" at 12.9 tokens/s, so WebKit stays on the processor.

Threads need a cross-origin isolated page: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. GitHub Pages cannot send them. When the model has to run on the processor, the page registers `isolate.js`, a service worker of a few lines that adds the two headers to the page itself, and reloads once. A question typed in that moment survives the reload (it waits in `sessionStorage` and is deleted on arrival). The worker touches only page loads, never the engine or the model downloads. With a usable graphics chip nothing is registered. If the file is missing (someone copied only `index.html`) or the browser refuses it, the page works on one thread. If the 2B does not start on several threads, the page tries once more on one thread. `npm start` sends both headers, `PLAIN=1 npm start` serves without them.

What the threads give, 2026-12-30, Mac M2, Playwright 1.65.2, headless, 60 tokens after "Opowiedz krótko o historii Krakowa." (Firefox: 30 tokens after "Stolica Francji?"), one run each, other programs running:

| Browser, model | One thread, wrote / read | Four threads, wrote / read |
|---|---|---|
| WebKit, 2B | 6.6 / 9.8 tokens/s | 21.8 / 30.4 tokens/s |
| WebKit, 4B | not measured | 8.5 / 13.2 tokens/s |
| Firefox, 2B | 6.9 / 9.8 tokens/s | 22.2 / 32.3 tokens/s |
| Firefox, 4B, on the page | not measured | 8.9 to 10.7 / 13.0 to 13.7 tokens/s |

`navigator.storage.persist()` is called without waiting for its answer. Firefox asks the visitor about it, and until 2026-12-30 the page waited: a visitor who did not notice the question saw a button that did nothing.

## Why wllama comes from jsDelivr

The public demo ran on Vercel's free Hobby plan, which pauses a team for about 30 days after 100 GB of transfer in a month. The wasm is 2.35 MB with Brotli, so serving it from there would use up 100 GB at about 42,000 new visitors a month. jsDelivr serves npm packages for free, and the repository stays small.

The page fetches `index.min.js` and the wasm file (main or compat) with `fetch(url, { integrity })` and a sha384 hash written in `index.html`, then loads each from a blob URL. The browser refuses a file that does not match. Tested on 2026-12-07 with a changed copy of each file: with a changed script the page showed "The engine did not load."; with a changed wasm no wllama worker started and no request went to Hugging Face. The check matters for the wasm too: wllama 4.0.0 runs JavaScript from a section of the wasm file in its worker, on the page's origin.

## Images

Qwen3.5-2B reads images. Attach one with Options, Add an image, by paste or by drop. The image reader (`mmproj-F16.gguf`, 668 MB) is not in the first download. When you attach an image, the page names what is still missing: 668 MB with the 2B on the device, up to 1.88 GB without it. On Send it checks free space, downloads the files with a progress bar and loads the 2B with the reader. A chat without an image loads the model without the reader, also when the reader is stored, so it takes less memory.

The image decoder in llama.cpp (stb_image) does not read WebP or AVIF, so the page redraws every image as PNG, at most 1,024 px on its longer side. llama.cpp then gives each image at most 512 tokens (`image_max_tokens`). With 1,024 tokens a 1,024 x 1,024 photo took 38.3 s to read instead of 16.5 s, and the answer was one word (one run, below).

## Tools (MCP)

Tools, in the Options panel, connects the model to MCP servers over Streamable HTTP. Type a server's address and press Connect: the page sends `initialize`, lists the tools and passes them to wllama as OpenAI function tools (name, description, and the MCP `inputSchema` as parameters). When the model calls a tool, the page runs the call on the server, shows a "Used ..." note with the tool's name, its arguments (cut at 120 characters) and the result, and sends the result back as a `tool` message, at most 5 rounds for one question. A result longer than 4,000 characters is cut. A server whose tool list is longer than 8,000 characters as JSON, or longer than 20 pages, is refused. Closing the panel stops a connection that is still running. When a server answers 404 to a request that carries a session id, the session has expired: the page starts a new session once and sends the request again.

Nothing is stored. A server and its session id stay in the page until you close it or press Remove. There is no account and no key, so servers that need a login do not work. The browser talks to the server directly, so the server must allow this page's origin (CORS). On 2026-12-07 DeepWiki (`https://mcp.deepwiki.com/mcp`) did: asked about facebook/react, the model called `ask_wiki_question` and answered from its result, in headless Chromium. The client and the panel are `dist/mcp.js` (2,757 bytes with gzip, 2026-12-30). The page imports it only on the first click on Tools.

What a tool returns goes into the model's context as text. llama.cpp reads the whole prompt with special tokens turned on, so text that contains `<|im_start|>` or `<|im_end|>` could open or close a turn. The page puts a word joiner (U+2060) after the `<` of every `<|` in a message you type, in tool results and in the tool names, descriptions and schemas from a server (`neutral` in `history.js`). Tags that are plain text to the tokenizer, such as `<think>` and `<tool_call>`, are not changed, and a server can still write instructions into a result. Connect servers you trust.

## How it works

| File | Role |
|---|---|
| `index.html` | The page source, CSS and script inline: loads wllama, holds the chat, the images and the large number. No framework, no web font. |
| `model-file.js` | The sizes of the parts of the model file, and the picture of the file made from them (see The first screen). |
| `history.js` | Small functions: how many old turns to drop so the prompt fits, how to join streamed `tool_calls` pieces, `neutral`, which breaks special tokens in text (see Tools), `looping`, which finds an answer that repeats itself, and `listed` and `sections`, which find lists, tables and separators. |
| `template.jinja` | The chat template from the model file, with one change for the prompt cache (below). |
| `mcp.js` | MCP client over Streamable HTTP, MCP tools as OpenAI function tools, and the Tools panel. |
| `build.mjs` | Minifies the CSS and bundles the script with esbuild, then writes `dist/index.html`, `dist/mcp.js` and Brotli 11 copies of both. |
| `isolate.js` | Service worker that adds COOP and COEP to the page, only where the model runs on the processor (see Browsers and threads). |
| `serve.mjs` | Local server with COOP and COEP. |
| `vercel.json` | Configuration for hosting on Vercel, not used now. `deploymentEnabled: false` stops a push from starting a deployment; remove it to host there again. The headers (COOP and COEP; `frame-ancestors 'none'` and `X-Frame-Options: DENY`, so no other site can show the page in a frame; GitHub Pages cannot send these either) and the routes that send the Brotli copies. |

- Load settings: `n_ctx` 16384, `n_parallel` 1, `kv_unified` false. Flash attention, batch sizes and cache types stay at wllama's defaults. One chat needs one slot. With wllama's defaults (4 slots, one shared cache) llama.cpp warns that flash attention falls back to the processor; with one slot the warning is gone. The key-value cache in f16 takes 12 KiB per token on the 6 attention layers of this hybrid model, so 192 MiB at 16,384 tokens for the 2B. The 4B has 8 attention layers with twice the heads: 32 KiB per token, 512 MiB (from the GGUF metadata).
- Sampling without Think first, for text and images, is sent per request with the field names that llama-server reads: `temperature` 0.6, `top_p` 0.95, `top_k` 20, `min_p` 0, `presence_penalty` 0. The reason is measured, see "Answers in Polish" below.
- Without Think first the page adds DRY, a penalty on continuing a sequence that the answer already contains: `dry_multiplier` 0.8, `dry_base` 1.75, `dry_allowed_length` 2, `dry_penalty_last_n` 4096. The server in wllama refuses -1 (the value for the whole context) with "Value must be between 0 <= value <= 2147483647"; 4,096 covers the whole answer. Test on 2026-12-07: llama-server on a laptop processor under Linux, Q4_0, the 16 Polish questions below plus 8 that ask for long text, two seeds, answers of up to 1,500 tokens, 48 answers per setting. A loop is a 20-token sequence that occurs 3 or more times in the last 300 tokens of an answer cut at the limit, or a 50-character string repeated 4 times in a row. Without DRY 13 of 48 answers looped, with DRY 1 of 48 (Fisher exact test, p = 0.0008). Made-up words per 100 words rose from 1.36 (95% interval 0.85 to 2.00) to 2.05 (1.30 to 2.94); the intervals overlap, so the rise is not proven. The model card's text values gave 3.41 (2.89 to 4.08). DRY does not stop every loop: on the GPU, also on 2026-12-07, a story prompt ran twice to the 4,096-token limit, and both answers ended in repetition, one of a short line and one of a single word.
- Think first sends `chat_template_kwargs: { enable_thinking: true }`. The reasoning streams into a block above the answer, which folds when the answer starts. Only the answer goes into the history. Think first has its own sampling, the model card's values for thinking: `temperature` 1.0, `top_p` 0.95, `top_k` 20, `min_p` 0, `presence_penalty` 1.5, no DRY. It also sends a reasoning budget per request: `reasoning_budget_tokens` 1024 and `reasoning_budget_message` "Considering the limited time by the user, I have to give the solution based on the thinking directly now.\n". When the reasoning reaches 1,024 tokens, llama.cpp writes the message and closes the reasoning itself, so an answer follows. Test on 2026-12-07: llama-server on a laptop processor under Linux, Q4_0, 16 Polish prompts (8 that invite long reasoning, 8 ordinary questions), thinking on, two seeds, a 3,000-token limit, 32 answers per setting. Without a budget, 15 of 32 answers had visible text. With this setting, 32 of 32 did; 1 answer looped, and the answers had 2.46 made-up words per 100 words (95% interval 1.86 to 3.28). That is more than text mode without DRY (1.02 at 200 tokens, see Answers in Polish below), so Think first does not make the Polish better, and it costs up to about 1,000 tokens of reasoning before the answer. Check on the GPU on the same day, one question about the primes below 300: the request carried both budget fields, the reasoning stopped at 1,045 tokens with the message once at its end, no `<think>` or `</think>` showed in the reasoning or the answer, and a 1,241-token answer followed (the loop guard stopped it when it began to repeat).
- The page draws bold and italic text, headings, code, lists and checkboxes (`listed()` in `history.js` finds the items). A table becomes an HTML table, and a line made only of three or more `*`, `-` or `_` becomes a thin line (`sections()` in the same file). The system message says only "Reply in the user's language.", the message the measurements below were made with.
- Stop (the button or Escape) aborts the request through an `AbortController`. wllama checks the signal between steps, so the model stops after at most one more token or one prompt batch.
- Loop guard: while an answer streams, the page checks its text (not the reasoning) at most every 200 ms with `looping()` from `history.js`. It trips when the text ends in one unit of 6 to 100 characters repeated 4 or more times in a row, over at least 120 characters. The page then aborts the request, keeps the text up to the end of the first copy, and shows "Stopped: the answer started repeating itself." The cut text is what goes into the history. Limits, stated plainly: any answer that ends in such a run is stopped, for example a line of 120 dashes or a list of 4 or more identical items of 30 characters or more; a table separator, a short line repeated, or a few closing braces stay under 120 characters and pass. A request to repeat a line is stopped too: on the GPU, "Napisz 60 razy to samo zdanie, każde w nowym wierszu: Kompas jest stary." stopped after 44 tokens. The guard misses loops that change a word or a number in each copy, and loops with a unit longer than 100 characters. Checks on 2026-12-07: node tests with the ends of the two looping GPU stories (DRY, above), a word repeated, a 6-column table, Polish prose and a code block; a stubbed wllama that streams "Kompas jest." in a loop stopped after 19 of 300 chunks, with the cut text in the next request's history. On the full text of the second looping story the guard trips at character 7,110 of 10,372, after the text had already turned into a run of "tam tam" that changes from copy to copy (from character 3,930).
- llama.cpp keeps the prompt cache between turns, and the page sends earlier messages byte for byte the same each time. The model's own chat template ends the prompt with an empty `<think>` block but writes earlier answers without it, so the cache stopped matching where the last answer starts. `template.jinja` is that template with one change: every answer keeps its `<think>` block (empty when Think first was off). The model is hybrid, and its recurrent layers cannot step back, so on a mismatch llama.cpp goes back to its last checkpoint; in these runs that was 4 tokens before the end of the previous prompt. Two cases still miss: an answer that the tokenizer splits into other tokens than the model wrote (seen in long answers: one differed at its token 239, where the model had written two tokens for what the tokenizer reads as one), and an answer after Think first, whose reasoning is not in the history. Measured below.
- Answer limit: 1,536 tokens without Think first, 2,560 with it (`ANSWER`, `THINKING_ANSWER`: the reasoning budget of 1,024 plus 1,536 for the answer). Why 1,536: the DRY test above capped answers at 1,500 tokens and found 1 loop in 48. Both GPU stories that looped at the 4,096 limit went wrong past that point; the second turned into "tam tam" from character 3,930 of 10,372, about token 1,550 by the share of characters. Check on the GPU on 2026-12-07 with the limit (same Mac, same story prompt, twice): both stories stopped at 1,536 tokens (728 and 757 words), neither ended in an exact repeat, and the guard did not trip; the last lines of the first were already garbled ("Jan nie wiedział i że bus wsiągnął"). A short answer about Kraków (301 tokens) and a 7-row table with 6 columns (425 tokens) were not cut.
- Before each request, the page counts the tokens of every turn (wllama's tokenizer, 5 more per message for the template, 512 per image). It drops the oldest turns until the history fits in 16,384 tokens minus the system turn, the tool list and the answer limit. A single message that does not fit is refused, and its text and image go back into the input.
- Load uses `loadModelFromUrl` with the plain `resolve/<revision>/<file>` URLs. Before the first download the page asks for persistent storage (`navigator.storage.persist()`, without waiting) and checks free space (`navigator.storage.estimate()`). wllama writes a large file in parallel ranges, so its length on the disk says nothing about holes; the page counts only the unbroken beginning that wllama records. The part of the file that is already stored counts as free, because the download continues it or replaces it. While the model downloads, the start button is Cancel: it aborts the download through the `signal` option of wllama. The part that is already stored stays, the page says so, and wllama 4.0.0 continues from the last finished start of the file, which it saves every 256 MiB. "Remove the downloaded model" also works on such a part. It clears wllama's cache and reloads the page, but only on the second press: the first one turns the label into a question, and closing Options takes it back.
- One large number shows what is happening now: the gigabytes that have arrived, then the writing speed. When the answer ends, the last speed stays. The tokens written, the reading speed and the context used, from llama.cpp's `timings`, wait in Options.
- An error stands above the message field and takes the place of its button. What you typed stays in the field. The error says what failed and what still works, and it has one button with the next step.

## The first screen

The first screen is the chat itself. The message field stands at the bottom of the window from the start, and it stays there during the download, when the model is ready and in the chat. You can type or choose an example question at once. The button in the field downloads the model and names its size. Enter in the field only moves the focus to that button, so no download starts without it. If a question is in the field when you press the button, or if you press Send during the download, the question goes into the conversation and the model answers it when it is ready. If the download fails, the question goes back into the field.

The picture is the file of the chosen model, drawn to scale in the order of its bytes, row by row from the top left. The small block is the header with the tokenizer, the large one is the embedding table (521 MB of the 4B, one fifth of the file), and the rows below it are the tensors of the layers: 32 in the 4B, 24 in the 2B. The sizes come from the headers of the pinned files, read on 2026-12-30 and 2026-12-29. A tensor smaller than 0.2 MB is drawn as part of its neighbour: the 4B file holds 426 tensors, and the 201 of at least 0.2 MB have a block each; in the 2B it is 151 of 320. The picture takes at most a quarter of the window width, so the question field leads. A window narrower than 64rem does not show it. wllama downloads the file from the first byte to the last, so the blocks fill in the order in which the bytes arrive: the filled share is the share that has arrived. A new model file needs new sizes in `model-file.js`; a test compares their sum with the size of the file.

A reply can be copied or asked for again (Try again sends the same question; the old answer comes back if the new one is refused or stopped before its first word). Options saves the chat as a Markdown file with both sides of the talk, without the reasoning and the tool data. New chat asks once before it clears a chat. When a long chat no longer fits, a line in the chat marks the place above which the model no longer reads.

Nothing on the page moves on its own, so it has no motion switch. The switch in the corner sets the theme. The system setting (`prefers-color-scheme`) decides first, then the switch. The page keeps the choice in `localStorage` as `llm:theme` (`light` or `dark`), because every page of netbr3ak.github.io shares one storage.

## Measurements

Apple M2 (4 performance and 4 efficiency cores, 8 GB), headless Chromium (Playwright 1.64.1, chrome-headless-shell 1248) with `--enable-unsafe-webgpu --use-angle=metal --enable-features=Metal`, the model from OPFS.

### Settings sweep, 2026-12-06

Method: wllama 4.0.0 from jsDelivr, `n_ctx` 8192 (the cooled runs: 16384). Each run loaded the model, wrote a 128- or 256-token greedy answer to "Opowiedz krótko o historii Krakowa." and then read a 777-token prompt with a 64-token answer. Other work compiled Rust on the same Mac during the runs (load average 3 to 9.4).

- The Mac throttles. After 2 minutes of rest, the page's settings wrote 20.7 to 21.1 tokens/s and read 119 to 135 tokens/s. Under sustained load every setting settled at 13 to 16 and 76 to 90. Differences between settings were smaller than the spread between rounds of one setting.
- Interleaved medians of 3 rounds: Q4_0 wrote 14.4 to 14.6 tokens/s and read 81.6 to 86.9 tokens/s with different slot counts, batch sizes and flash attention settings. Q4_K_S wrote 13.1 and read 76.4; IQ4_NL wrote 13.5 and read 79.4. The page uses Q4_0.
- Without COOP and COEP (one thread) the GPU path was as fast: 21.3 tokens/s after a rest, against 20.7 with threads. `npm start` keeps the headers because threads should speed up the processor path (not measured).
- Speculative decoding with the MTP head (`unsloth/Qwen3.5-2B-MTP-GGUF`): greedy, 115 of 277 drafts were accepted; with the card's sampling, 71 of 365. Writing fell to 5.2 to 8.2 tokens/s, against 13 to 14 without it.
- Prompt cache: the second turn after the 777-token prompt reused 773 tokens and read 61 new ones. Its first token came after 1.1 to 1.6 s.
- Load from OPFS took 3.5 to 6 s. The first load with the 1.2 GB download took 21.7 to 23.4 s on this connection.

### The page, 2026-12-07

Method: `dist/` of this commit at `http://127.0.0.1:4320` with COOP and COEP (served through a Playwright route), one scripted visit, the model and the vision part already in OPFS. Load average 4.6 to 10.8 from other work on the Mac, and the GPU throttled within the first minute, so the speeds are below the sweep's.

| Step | Result |
|---|---|
| Load from OPFS, with the vision part | "Ready in 7.2 s." |
| "Opowiedz krótko o historii Krakowa." | First text after 1.2 s. Read 36 tokens at 53.3 tokens/s, wrote 670 at 14.8 tokens/s (the live speed started at 20.8 and fell). |
| Turn 2: "A co z Wawelem? Krótko." | Read 697 tokens at 83.3 tokens/s: the cache matched only the first 32 (context minus tokens read and written). Wrote 480. The cause is most likely that the first answer did not tokenize back to the same tokens; that cause was measured in a separate run (see How it works). |
| Turn 3: "Podsumuj to jednym zdaniem." | Read 504 tokens at 80.0 tokens/s, from the checkpoint at token 725, most likely for the same reason. |
| Think first: "Ile to jest 17 razy 23? Odpowiedz krótko." | Read 32 tokens: the cache matched the rest of the chat. Wrote 259 tokens with the reasoning at 14.0 tokens/s. Answer: 391, which is right. |
| Escape with the Tools panel open, during a long story | The first Escape closed the panel and the answer went on; the second stopped it, and the page was idle 0.4 s later. |
| New chat | Empty log, the intro back. |
| Image (1,024 x 1,024 photo) | 15.3 s from Send to the end of the answer, the vision part already loaded. Read 513 tokens at 34.8 tokens/s. |
| Two follow-ups on the image | Read 27 and 26 tokens: the image is not read again. |
| DeepWiki, asked about facebook/react | Connected with 3 tools. The model called `ask_wiki_question`, and the note showed the call's arguments. The last round read 311 tokens at 96.0 tokens/s. |

The console showed only llama.cpp's messages at warning level. One says that Qwen-VL models need at least 1,024 image tokens for grounding tasks (finding where things are in an image); the page caps images at 512 (below). Another says that the chat template keeps reasoning, which is the change in `template.jinja`. axe-core 4.14.0 found no violations at 1,280 and 375 px, in light and dark, with the chat and a tool note on screen. On 2026-12-24, after the redesign and with a stubbed engine, it found none at 1,280, 390 and 320 px, in light and dark, on the first screen, during the download, in the chat, in Options and in Tools.

The prompt cache before and after `template.jinja`: two scripted visits on the same day, one with each build, the same questions and the earlier sampling (the model card's values per mode), one run each. Each cell gives tokens from the cache, tokens read, and seconds to the first text.

| Step | Before | After |
|---|---|---|
| Turn 2 | 32, 450, 3.76 s | 32, 359, 3.03 s |
| Turn 3 | 478, 118, 1.57 s | 579, 22, 0.62 s |
| First follow-up on an image | 521, 48, 1.62 s | 552, 27, 0.63 s |
| Second follow-up on an image | 565, 52, 1.75 s | 613, 26, 0.62 s |

Turn 2 missed in both visits, most likely because the first answer (426 and 332 tokens) did not tokenize back to the same tokens.

Image tokens, in a separate run with a 1,024 x 1,024 photo (load average 6 to 11, so slower than above): with `image_max_tokens` 512 the prompt was 525 tokens and took 16.5 s to read. With 1,024 it was 1,065 tokens and took 38.3 s, and the answer was one word. The page uses 512.

### A plain static host, 2026-12-24

Question: does `dist/` work from a host that sends neither COOP nor COEP, such as GitHub Pages? Method: `python3 -m http.server` with the files under `/llm.wasm/`, Chrome through Playwright 1.65.2 (headless, `--use-angle=metal --enable-unsafe-webgpu`), an empty profile, Mac M2.

- It works. `crossOriginIsolated` was false, all three sources answered, and the page used WebGPU.
- First visit, with the 1.21 GB download: ready 89.9 s after the press on this connection (the build before the water). Later visits from OPFS: 2.4 s.
- Writing speed: 19.9 and 20.3 tokens/s for the build before the water, 19.6 to 20.0 for the first build with it. With both headers, on the same day: ready in 2.3 s, 19.7 tokens/s. First text came 0.8 to 1.5 s after the question.
- The page with the water seen from above, the same day and method, a new empty profile: ready 81.4 s after the page opened, with the 1.21 GB download; from OPFS 2.3 to 2.5 s. It wrote 20.1 to 20.7 tokens/s, and the first text came 0.9 to 1.0 s after the question.
- Not measured: github.io itself, and a browser without WebGPU on such a host. It runs the model on one processor thread.

### Answers in Polish, 2026-12-07

Qwen3.5-2B writes weak Polish, and the sampling setting changes how weak. Test on 2026-12-07: llama.cpp `llama-server` (build of 2026-12-06) on a laptop processor under Linux, 16 Polish questions, the page's system message, thinking off, 200 tokens per answer, two seeds per setting (one for greedy), 448 answers in total over four files. Metric: made-up words per 100 words. A made-up word is an all-lowercase word of 3 or more letters that `hunspell` with the pl_PL dictionary rejects. Words with non-Latin letters count as made-up, and the cut last word of an answer that hit the token limit is dropped. By one reading, about 4% of the flagged words were real words. The 95% intervals come from a bootstrap over answers. Results on Q4_0, the page's file:

| Setting | Made-up words per 100 words (95% interval) | Answers with at least one |
|---|---|---|
| Card text values: `temperature` 1.0, `top_p` 1.0, `top_k` 20, `min_p` 0, `presence_penalty` 2.0 | 2.84 (1.98 to 3.89) | 24 of 32 |
| The page: 0.6, 0.95, 20, 0, 0 | 1.02 (0.53 to 1.56) | 13 of 32 |
| Greedy (`temperature` 0) | 0.67 (0.22 to 1.29) | 6 of 16 |

The page's setting has about a third of the made-up words of the card's text values. Greedy scored lowest, but the page does not use it: the model card warns that greedy decoding can repeat endlessly. The metric does not catch wrong facts, or wrong word endings that are still real words. An earlier informal check (12 answers about Kraków at four other sampling settings, read by another language model, not blind) found wrong facts in most answers at every setting.

## Not used, and why

- MTP speculative decoding: measured slower (above).
- Q4_K_S and IQ4_NL: no faster than Q4_0 in the sweep (above).
- Reading ahead, as the hand-written engine of the earlier version did: it read a message while it was typed, and read the last answer again as soon as it ended. With wllama, Stop and a new message would wait for a whole prompt batch, and the gain was not measured.
- A worker of the page's own: wllama runs its own.
- Serving wllama from Vercel: the transfer limit (above).

The earlier version had its own WebAssembly engine (`llm.wat`, MiniCPM5 1B). Its design and measurements are in the README of commit 41acf8e.
