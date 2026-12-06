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
} catch (error) { engines[0].fail(); throw error }
