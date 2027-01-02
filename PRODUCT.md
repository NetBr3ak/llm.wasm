# Product

## Register

product

## Users
People who open a link to ask a question without an account and without a server, and developers who open it to see whether a real language model can run in a browser tab, with no server and no install. They sit at a laptop or desktop; some try it on a phone. They watch the speed while it answers; the developers compare it with what they know (cloud chat, llama.cpp, other WebGPU or WebAssembly demos).

## Product Purpose
A chat with Qwen3.5-4B that runs on the visitor's own machine: llama.cpp in WebAssembly (wllama 4.1.0), the GPU through WebGPU or several processor threads, 4-bit weights, one 2.58 GB download kept in the browser. Phones get Qwen3.5-2B (1.21 GB), which also reads the images. It exists to show that a 4B model runs in a browser tab: a page of about 17 KiB with Brotli, a 2.3 MB engine and the weights, answering at about 10 tokens per second on an Apple M2 in headless Chromium (docs/design-and-measurements.md, Measurements, 2026-12-30). Success: the visitor gets a fluent answer within seconds of the model loading, sees the live speed, and trusts the numbers because they are measured on their own machine.

## Brand Personality
Precise, quiet, fast. The interface states facts (sizes, speeds, threads) in plain words and lets the speed of the answer carry the impression. No hype words.

## Anti-references
- Chat apps dressed as SaaS landing pages: gradient hero, feature cards, hero metrics.
- Terminal cosplay: green on black, monospace everywhere, fake scanlines.
- Violet AI gradients and glowing blobs.

## Design Principles
1. The answer is the hero: one column of still text. Both model files fill to scale, then the active model folds into a strip. Visitors can select a word and try a different continuation while keeping the original answer.
2. Measure, do not claim: use live readings and file sizes. Label any assumed transfer rate.
3. Weight is a feature: no framework, no web font, no image file, one esbuild pass and nothing else.
4. The heading and the first sentence say what this is and what a person can do. The button names the size of the download; every file, its source and its size are one press away.
5. Familiar chat affordances: Enter sends, Escape stops, the field keeps focus.

## Accessibility & Inclusion
WCAG 2.2 AA. Full keyboard path with a visible focus ring. Check both themes at 320, 390 and 1440 px with axe-core. Start with the system theme and allow a manual override. Streaming text does not flood screen readers: the log is busy while an answer is written. Follow the system reduced motion setting throughout and offer a visible motion switch. An error names what failed, what still works and one next step.

