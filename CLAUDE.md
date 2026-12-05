# llm.wasm

Qwen3 0.6B chat in the browser: hand-written WebAssembly (`llm.wat`), JS engine, no framework. Public repository `NetBr3ak/llm.wasm`, served by GitHub Pages from the `gh-pages` branch. README has the design and the measured numbers (each with method and date).

## Commands

```sh
npm test                                  # build, then node --test test/ (18 tests)
npm start                                 # build, serve dist/index.html with COOP and COEP on 127.0.0.1:8080
PLAIN=1 npm start                         # the same without the headers, like GitHub Pages: sw.js adds them
npm run deploy                            # test, then push dist/ to gh-pages (https://netbr3ak.github.io/llm.wasm/)
node bench/kld.mjs <base.kld> 4 [chunks]  # KLD against BF16, same numbers as llama-perplexity
```

The model test and the bench read `models/Qwen3-0.6B-Q8_0.gguf` (a link to the downloaded file, ignored by git; override: `LLM_WASM_MODEL`). The base file for the bench is `models/base.kld` (wikitext-2, 20 x 512, from BF16). A full KLD run took 3 min 13 s on the M2 with 4 threads; run one at a time on the 8 GB Mac.

## Traps

- `dist/index.html` is the product, built from `index.html` (inline `<style>` and `<script type="module">`, an empty `#engine` script that `build.mjs` fills with the bundled `worker.js`). `test/page.test.mjs` holds it to 14 KB with gzip (what GitHub Pages sends) and to no request but the model. `dist/` also gets `sw.js` (adds COOP and COEP on GitHub Pages), `og.png` (link preview) and `.nojekyll`.
- The engine bundle sits in a `text/plain` script: it must never contain `</script` or `<!--`. `build.mjs` refuses to write it then.

- wabt 1.0.39 `validate()` rejects shared memory: `build.mjs` validates with `WebAssembly.compile` instead.
- `i32x4.relaxed_dot_i8x16_i7x16_add_s`: the second operand must stay in 0..127 or results differ between CPUs. Keep the sign trick (`|x|` and `(w ^ m) - m`).
- The f16 conversion by shift and `0x1p112` is only valid for non-negative values (block scales). Do not reuse it for signed data.
- K, q, V and the attention output go through `hadamard` around the int8 KV cache. Rotate both sides or neither, or the scores break. Without the rotation `test/model.test.mjs` fails (gap 2.03 against its 0.25 tie band).
- On the M2, more than 4 threads is slower (efficiency cores). The page uses `hardwareConcurrency / 2`.
- Any change to the kernels or the engine: rerun the full KLD and compare with the README table before committing.

## Rules

- Commits: Conventional Commits, body in Polish, no long dashes.
- Never edit a test to make it pass; a wrong test goes back with evidence.
- No server: `dist/index.html` must work as one static file. COOP and COEP headers only add threads.
