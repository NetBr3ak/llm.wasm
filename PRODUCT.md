# Product

## Register

product

## Users
Developers and technical people who open a link to see whether a real language model can run in a browser tab, with no server and no install. They sit at a laptop or desktop; some try it on a phone. They watch the speed while it answers and compare it with what they know (cloud chat, llama.cpp, other WebGPU or WebAssembly demos).

## Product Purpose
A chat with Qwen3.5-2B that runs on the visitor's own machine: llama.cpp in WebAssembly (wllama 4.0.0), the GPU through WebGPU, 4-bit weights, one 1.21 GB download kept in the browser (668 MB more for the first image). It exists to show that a 2B model runs in a browser tab: a page of a few kilobytes, a 2.4 MB engine and the weights, answering at about 13 to 21 tokens per second on an Apple M2 in headless Chromium (README, Measurements, 2026-12-06 and 2026-12-07). Success: the visitor gets a fluent answer within seconds of the model loading, sees the live speed, and trusts the numbers because they are measured on their own machine.

## Brand Personality
Precise, quiet, fast. The interface states facts (sizes, speeds, threads) in plain words and lets the speed of the answer carry the impression. No hype words.

## Anti-references
- Chat apps dressed as SaaS landing pages: gradient hero, feature cards, hero metrics.
- Terminal cosplay: green on black, monospace everywhere, fake scanlines.
- Violet AI gradients and glowing blobs.

## Design Principles
1. The answer is the hero: text and its speed, nothing competing.
2. Measure, do not claim: every number shown is measured live or read from the file.
3. Weight is a feature: no framework, no web font, one esbuild pass and nothing else.
4. Ask before a big download; never surprise a visitor on mobile data.
5. Familiar chat affordances: Enter sends, Escape stops, the field keeps focus.

## Accessibility & Inclusion
WCAG 2.2 AA. Full keyboard path with a visible focus ring. axe-core clean at 375 and 1280 px, light and dark (follows the system). Streaming text does not flood screen readers: the log is busy while an answer is written. Motion only shows state (the writing caret, the download bar) and runs with reduced motion on as well.

