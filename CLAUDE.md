# llm.wasm

Qwen3.5-2B chat in the browser, with image questions and optional MCP tools: wllama 4.0.0 (llama.cpp in WebAssembly, WebGPU when the browser has it), no framework. Public repository `NetBr3ak/llm.wasm`, with a paused Vercel project (`llm-wasm`): a push to `main` publishes nothing. The page is made for https://netbr3ak.github.io/llm.wasm/ (branch `gh-pages`), a host without COOP and COEP. Run it with `npm start`. README has the design and the measured numbers (each with method and date).

## Commands

```sh
npm test            # build, then node --test test/ (21 tests, no network, no model)
npm start           # build, serve dist/ with COOP and COEP on 127.0.0.1:8080
PLAIN=1 npm start   # the same without the headers: wllama runs on one thread
```

There is no automated browser test. Before a deploy, load the page in a browser with WebGPU and ask one question; heavy GPU runs one at a time on the 8 GB Mac.

## Traps

- `dist/index.html` is the product, built from `index.html` (inline `<style>` and `<script type="module">`; esbuild bundles the script with `history.js`, `water.js` and `template.jinja` as text). `test/page.test.mjs` holds it to 20,000 bytes with gzip (the owner's limit since 2026-12-06) and to no URL but wllama on jsDelivr (the script, the main wasm and the compat wasm), the two model files on Hugging Face, the site, the repository and two namespaces. `dist/` also gets `mcp.js` (imported on the first click on Tools), `index.html.br` and `mcp.js.br` (Brotli 11, served by the routes in `vercel.json`) and `og.png` (link preview).
- wllama comes from jsDelivr at the exact version 4.0.0, never from Vercel: the Hobby team pauses above 100 GB of transfer a month, and it serves the company site too. `verified()` fetches `esm/index.min.js` and the wasm (main or compat, chosen with wllama's own test) with `fetch(url, { integrity })` and loads them from blob URLs; the same blob goes to the default path and `setCompat`. A version bump changes the three URLs, their three sha384 hashes and the test's URL list together. Compute each hash from the file itself.
- The `Wllama` constructor starts its own feature check without `await`, so a failure there is an unhandled rejection. The page checks wasm exceptions and SIMD first (`FEATURES`, bytes copied from wllama's utils) and shows the card.
- Sampling fields use the names llama-server reads (`temperature`, `top_p`, `top_k`, `min_p`, `presence_penalty`, `dry_*`). llama-server ignores unknown keys, so a wrong name does nothing and raises no error. It does check ranges: `dry_penalty_last_n` -1 fails the request. `reasoning_budget_message` must not end in `</think>`: llama.cpp puts the message in front of the end tag itself.
- Only the `abortSignal` stops generation; leaving the stream loop does not. wllama checks it between steps, so Stop waits for up to one decode step or prompt batch.
- llama-server reads the templated prompt with special tokens on. `neutral` (history.js) puts U+2060 after the `<` of every `<|` in typed text, tool results and MCP tool definitions before they reach the model. `<think>` and `<tool_call>` are plain text to the tokenizer and stay as they are; README says so, do not claim more.
- Earlier messages must stay byte-identical between requests, or the prompt cache reads the whole history again. `template.jinja` is the template from the pinned GGUF with one change: every assistant turn renders `<think>` with its reasoning (empty when thinking was off), so the cache matches the previous answer. Keep it equal to the GGUF template apart from that line; llama.cpp then warns at load that the template keeps reasoning, which is expected. A long answer can still miss: the tokenizer may split it into other tokens than the model wrote. Only the answer goes into history, never the reasoning; tool calls only when they ran.
- mtmd decodes images with stb_image (no WebP, no AVIF): the page redraws every image to PNG, at most 1,024 px on the long side.
- The cache entry of a model is matched by its URL and its `mmprojUrl`. The page downloads `mmproj-F16.gguf` with `cacheManager.download` (so the bar shows 668 MB, not 1.9 GB), then calls `exit()` and loads both again from OPFS.
- The token count for trimming is wllama's `tokenize` of each message's text plus 5 per message and `IMAGE_TOKENS` per image. The template's fixed tool instructions are not counted, so with tools on and a full history an answer can stop a few hundred tokens before its limit (`ANSWER` 1,536, or `THINKING_ANSWER` 2,560 with thinking).
- The page has four scenes in `body[data-scene]`: `first`, `loading`, `ready`, `chat`. CSS shows and hides by them, and `change('scene', ...)` moves between them. In `chat` the answer (`#scroll`) grows with its text, and the water shows between it and the message field (`#slab`).
- The end of the answer stays in view through `follow()`, which a `ResizeObserver` calls. Only a wheel, a touch, a pointer or a key on the pane lets go of the end: WebKit sends the pane back to an older place on its own, and that must not count as the reader's wish.
- `water.js` steps the wave field at a fixed rate, and each step takes at most one drop from the queue. The 0.45 in the wave shader is the square of the wave speed in cells per step; at 0.75 and above the field blows up. `calm` damps speed and height together near the edge; a harder edge sends straight waves back into the picture.
- A drop takes its place in CSS pixels. The ring of a word starts at the caret, so `render()` reads the place after it has written the text.
- A choice that the canvas reads (theme) must change inside the `startViewTransition` callback. Set before it, the old snapshot already shows the new water.
- While a view transition runs, a press lands on `<html>`, not on the button under it. The listener on `root` ends the transition and passes the press on.
- On the Mac M2, sustained GPU load throttles decode from about 20 to about 14 tokens/s within two minutes (sweep of 2026-12-06). Do not read small speed differences between runs as effects.

## Rules

- No comments in code (owner, 2026-12-06): no `//`, `/* */` or `<!-- -->` in any code file, tests included. The why goes in README.
- Commits: Conventional Commits, body in Polish, no long dashes.
- Never edit a test to make it pass; a wrong test goes back with evidence.
- No server: `dist/index.html` must work as one static file. COOP and COEP headers only add threads.
