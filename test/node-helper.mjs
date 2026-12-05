import { workerData } from 'node:worker_threads'
import { Engine } from '../engine.js'

const { memory, module, p, tid } = workerData
const k = (await WebAssembly.instantiate(module, { env: { memory } })).exports
new Engine(k, memory.buffer, p, tid).serve()
