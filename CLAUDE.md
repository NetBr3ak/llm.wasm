# llm.wasm

Qwen3.5-4B chat in the browser (Qwen3.5-2B on phones and for images), with optional MCP tools: wllama 4.1.0 (llama.cpp in WebAssembly, WebGPU when the browser has it), no framework. Public repository `NetBr3ak/llm.wasm`, with a paused Vercel project (`llm-wasm`) and Git deployments off in `vercel.json`: a push to `main` publishes nothing. The page lives at https://netbr3ak.github.io/llm.wasm/ (branch `gh-pages`), a host without COOP and COEP. Run it with `npm start`. docs/design-and-measurements.md has the design and the measured numbers (each with method and date).

## Commands

```sh
npm test            # build, then node --test test/ (no network, no model)
npm start           # build, serve dist/ with COOP and COEP on 127.0.0.1:8080
PLAIN=1 npm start   # the same without the headers, like GitHub Pages: isolate.js adds them when the page needs threads
```

There is no automated browser test. Before a deploy, load the page in a browser with WebGPU and ask one question; heavy GPU runs one at a time on the 8 GB Mac.

## Traps

- `dist/index.html` (English) and `dist/pl/index.html` (Polish) are the product, both built from the one `index.html`: `build.mjs` keeps the texts of one language in each (source text English, Polish in `data-pl`) (inline `<style>` and `<script type="module">`; esbuild bundles the script with `history.js`, `model-file.js`, `template.js` and `fork.js`). `test/page.test.mjs` holds each to 20,000 bytes with gzip (the owner's limit since 2026-12-06) and to no URL but wllama on jsDelivr (the script, the main wasm and the compat wasm), the three model files on Hugging Face, the site, the repository and two namespaces. `dist/` also gets `mcp.js` (imported on the first click on Connect tools, by its address from `document.baseURI`, because WebKit ignores `<base>` in `import()`), `isolate.js` (the service worker for threads), `index.html.br` and `mcp.js.br` (Brotli 11, served by the routes in `vercel.json`) and `og.png` and `og-pl.png` (link previews). All of `dist/` except the `.br` files goes to `gh-pages`.
- wllama comes from jsDelivr at the exact version 4.1.0, never from Vercel: the Hobby team pauses above 100 GB of transfer a month, and it serves the company site too. `verified()` fetches `esm/index.min.js` and the wasm (main or compat, chosen with wllama's own test) with `fetch(url, { integrity })` and loads them from blob URLs; the same blob goes to the default path and `setCompat`. A version bump changes the three URLs, their three sha384 hashes and the test's URL list together. Compute each hash from the file itself.
- The `Wllama` constructor starts its own feature check without `await`, so a failure there is an unhandled rejection. The page checks wasm exceptions and SIMD first (`FEATURES`, bytes copied from wllama's utils) and shows the card.
- Sampling fields use the names llama-server reads (`temperature`, `top_p`, `top_k`, `min_p`, `presence_penalty`, `dry_*`). llama-server ignores unknown keys, so a wrong name does nothing and raises no error. It does check ranges: `dry_penalty_last_n` -1 fails the request. `reasoning_budget_message` must not end in `</think>`: llama.cpp puts the message in front of the end tag itself.
- Only the `abortSignal` stops generation; leaving the stream loop does not. wllama checks it between steps, so Stop waits for up to one decode step or prompt batch.
- llama-server reads the templated prompt with special tokens on. `neutral` (history.js) puts U+2060 after the `<` of every `<|` in typed text, tool results and MCP tool definitions before they reach the model. `<think>` and `<tool_call>` are plain text to the tokenizer and stay as they are; docs/design-and-measurements.md says so, do not claim more.
- Earlier messages must stay byte-identical between requests, or the prompt cache reads the whole history again. `template.jinja` is the template from the pinned GGUF with one change: every assistant turn renders `<think>` with its reasoning (empty when thinking was off), so the cache matches the previous answer. `template.js` applies that change at load time. Compare its output for both models with this reference at each repin. The llama.cpp warning about retained reasoning is expected. `fork.js` sends the prefix as a final assistant message with `continue_final_message: "content"` and `add_generation_prompt: false`. Putting the prefix in the generation prompt makes the parser echo it. A long answer can still miss: the tokenizer may split it into other tokens than the model wrote. Only the answer goes into history, never the reasoning; tool calls only when they ran.
- mtmd decodes images with stb_image (no WebP, no AVIF): the page redraws every image to PNG, at most 1,024 px on the long side.
- The cache entry of a model is matched by its URL and its `mmprojUrl`. `LARGE` (4B) and `SMALL` (2B) are the two models, `model` is the chosen one and `running` the one in memory. A chat with an image goes to `SMALL` with `READER` (`mmproj-F16.gguf`); the next chat without one goes back to `model`. `change()` clears `running` before `exit()`, because a failed load leaves no model in memory.
- The token count for trimming is wllama's `tokenize` of each message's text plus 5 per message and `IMAGE_TOKENS` per image. The template's fixed tool instructions are not counted, so with tools on and a full history an answer can stop a few hundred tokens before its limit (`ANSWER` 1,536, or `THINKING_ANSWER` 2,560 with thinking).
- `body[data-scene]` is the state of the model: `first`, `loading`, `ready`. The chat is on screen when `#log` has children, and that can happen during `loading`: a question sent before the model is ready waits in `turns`, and `start()` answers it (or `refuse()` puts it back into the field). The message field keeps its place in every state. `#load` is Cancel while the model downloads: `loading` is the `AbortController` of the download, `controller` the one of the answer.
- `model-file.js` holds the byte sizes of the parts of both pinned GGUF files (`PARTS`, `SMALL_PARTS`), read from their headers. A change of a model file changes them too.
- `navigator.storage.persist()` is never awaited: Firefox asks the visitor, and an unanswered question would hold the download for good.
- WebKit has WebGPU but writes nonsense with it ("8888", checked again on 2026-12-30 with wllama 4.1.0), so `webkit` always means the processor. There, and without a usable GPU, `isolate.js` turns on cross-origin isolation for threads and the page reloads once.
- The end of the answer stays in view through `follow()`, which a `ResizeObserver` calls. Only a wheel, a touch, a pointer or a key on the pane lets go of the end: WebKit sends the pane back to an older place on its own, and that must not count as the reader's wish.
- On the Mac M2, sustained GPU load throttles decode from about 20 to about 14 tokens/s within two minutes (sweep of 2026-12-06). Do not read small speed differences between runs as effects.

## Rules

- No comments in code (owner, 2026-12-06): no `//`, `/* */` or `<!-- -->` in any code file, tests included. The why goes in docs/design-and-measurements.md.
- Commits: Conventional Commits, body in Polish, no long dashes.
- Never edit a test to make it pass; a wrong test goes back with evidence.
- No server: `dist/index.html` and `dist/pl/index.html` must each work as one static file. COOP and COEP headers, or `isolate.js` beside the page, only add threads.
