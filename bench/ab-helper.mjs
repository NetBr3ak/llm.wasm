// A helper thread of ab.mjs: Engine.serve, except that each pass runs with the engine version thread 0 picked
// (ctl word 7, which engine.js leaves free). Words 2 to 5 are CTL_CMD, CTL_T, CTL_POS and CTL_LOGITS of engine.js.
import { workerData } from 'node:worker_threads'

const { memory, module, p, tid, roots } = workerData
const k = (await WebAssembly.instantiate(module, { env: { memory } })).exports
const engines = await Promise.all(roots.map(async root => new (await import(`${root}/engine.js`)).Engine(k, memory.buffer, p, tid)))
const ctl = engines[0].ctl
try {
  for (let seen = 0; ; seen++) {
    for (let spin = 0; Atomics.load(ctl, 2) === seen;) if (++spin > 4000) Atomics.wait(ctl, 2, seen)
    engines[ctl[7]].forward(ctl[3], ctl[4], ctl[5])
  }
} catch (error) { engines[0].fail(); throw error } // wakes thread 0 at its barrier, as worker.js does
