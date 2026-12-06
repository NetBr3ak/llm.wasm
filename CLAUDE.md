# llm.wasm

MiniCPM5 1B chat in the browser, with optional MCP tools: hand-written WebAssembly (`llm.wat`), JS engine, no framework. Public repository `NetBr3ak/llm.wasm`, served by GitHub Pages from the `gh-pages` branch. README has the design and the measured numbers (each with method and date).

## Commands

```sh
npm test                                  # build, then node --test test/ (29 tests)
npm start                                 # build, serve dist/index.html with COOP and COEP on 127.0.0.1:8080
PLAIN=1 npm start                         # the same without the headers, like GitHub Pages: sw.js adds them
npm run deploy                            # test, then push dist/ to gh-pages (https://netbr3ak.github.io/llm.wasm/)
node bench/kld.mjs <base.kld> 4 [chunks]  # KLD against F16, same numbers as llama-perplexity
node bench/head.mjs --top 50             # worst rank of the exact top 50 in the approximate LM head (TOP in engine.js)
node bench/ab.mjs <root A> <root B> [5]  # speed of two engine checkouts in one process, passes alternating (robust to load); both run B's llm.wasm
```

The tests and benches read `models/MiniCPM5-1B-Q8_0.gguf` (override: `LLM_WASM_MODEL`); `models/` links to `/Volumes/Projekty-Mac/Models/minicpm5-1b` and is ignored by git. There too: `base.kld` (F16, wikitext-2, 20 x 512), `wikitext-2-raw/` and `hf/` (tokenizer and chat template of openbmb/MiniCPM5-1B). Run one heavy job at a time on the 8 GB Mac.

## Traps

- `dist/index.html` is the product, built from `index.html` (inline `<style>` and `<script type="module">`, an empty `#engine` script that `build.mjs` fills with the bundled `worker.js`). `test/page.test.mjs` holds it to 14,599 bytes with gzip (what GitHub Pages sends) and to no request but the model. The owner's target is 12,500 bytes compressed (2026-12-05): with MiniCPM5 the page is over it with gzip; only a host that sends Brotli 11 gets close. `dist/` also gets `mcp.js` (the MCP client and Tools panel, imported on the first click on Tools), `sw.js` (adds COOP and COEP on GitHub Pages), `og.png` (link preview) and `.nojekyll`.
- The engine bundle sits in a `text/plain` script: it must never contain `</script` or `<!--`. `build.mjs` refuses to write it then.

- wabt 1.0.39 `validate()` rejects shared memory: `build.mjs` validates with `WebAssembly.compile` instead.
- `i32x4.relaxed_dot_i8x16_i7x16_add_s`: the second operand must stay in 0..127 or results differ between CPUs. Keep the sign trick (`|x|` and `(w ^ m) - m`).
- The f16 conversion by shift and `0x1p112` is only valid for non-negative values (block scales). Do not reuse it for signed data.
- K, q, V and the attention output go through `hadamard` around the int8 KV cache. Rotate both sides or neither, or the scores break.
- On the M2, more than 4 threads is slower (efficiency cores). The page uses `hardwareConcurrency / 2`.
- MiniCPM5 is GGUF arch `llama`: the converter permuted the q and k rows for NORM RoPE (adjacent pairs), and `unpairRope` in `engine.js` puts them back in halves at load, for the RoPE kernel, which rotates value i with i + 64. Its output head is untied (`output.weight`); the embedding is a separate Q8 matrix. The head works in chunks of 128 rows, so the vocabulary must be a multiple of 128 (`config` checks it).
- The approximate LM head passes TOP candidates to the exact one. MiniCPM5 ranks the exact top 50 as low as 268th (`bench/head.mjs --top 50`), so TOP is 512; lowering it drops real candidates from sampling.
- The chat template lives in `chat.js`, the tools block of the system turn in `mcp.js`; `test/chat.test.mjs` compares both with the Jinja template (fixtures from jinja2). Typed text and tool results are encoded as plain text, so a typed `<|im_end|>` cannot forge a turn.
- Any change to the kernels or the engine: rerun the full KLD and compare with the README table before committing.

## Rules

- No comments in code (owner, 2026-12-06): no `//`, `/* */`, `<!-- -->` or `;;` in any code file, tests and benches included. The why goes in README.
- Commits: Conventional Commits, body in Polish, no long dashes.
- Never edit a test to make it pass; a wrong test goes back with evidence.
- No server: `dist/index.html` must work as one static file. COOP and COEP headers only add threads.
