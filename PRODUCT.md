# Product

## Register

product

## Users
Developers and technical people who open a link to see whether a real language model can run in a browser tab, with no server and no install. They sit at a laptop or desktop; some try it on a phone. They watch the speed while it answers and compare it with what they know (cloud chat, llama.cpp, other WebGPU or WebAssembly demos).

## Product Purpose
A chat with Qwen3 0.6B that runs on the visitor's own processor: hand-written WebAssembly, 8-bit weights, all performance cores, one 639 MB download kept in the browser. It exists to show what minimal, exact engineering does: a page of a few kilobytes plus the weights, answering at tens of tokens per second. Success: the visitor gets a fluent answer within seconds of the model loading, sees the live speed, and trusts the numbers because they are measured on their own machine.

## Brand Personality
Precise, quiet, fast. The interface states facts (sizes, speeds, threads) in plain words and lets the speed of the answer carry the impression. No hype words.

## Anti-references
- Chat apps dressed as SaaS landing pages: gradient hero, feature cards, hero metrics.
- Terminal cosplay: green on black, monospace everywhere, fake scanlines.
- Violet AI gradients and glowing blobs.

## Design Principles
1. The answer is the hero: text and its speed, nothing competing.
2. Measure, do not claim: every number shown is measured live or read from the file.
3. Weight is a feature: no framework, no web font, no build step for the page.
4. Ask before a big download; never surprise a visitor on mobile data.
5. Familiar chat affordances: Enter sends, Escape stops, the field keeps focus.

## Accessibility & Inclusion
WCAG 2.2 AA. Full keyboard path with a visible focus ring. axe-core clean at 375 and 1280 px, light and dark (follows the system). Streaming text does not flood screen readers: the log is busy while an answer is written. Motion only shows state (the writing caret, the download bar) and runs with reduced motion on as well (owner rule, 2026-11-29).

<!-- Written by the agent from the owner's brief of 2026-12-05 (no interview: owner autopilot rule). -->
