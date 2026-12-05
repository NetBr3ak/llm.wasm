// Helper thread: runs the same forward passes as the leader over the shared memory, forever.
import { Engine } from './engine.js'

onmessage = async ({ data: { memory, module, p, tid } }) => {
  const k = (await WebAssembly.instantiate(module, { env: { memory } })).exports
  postMessage('ready')
  new Engine(k, memory.buffer, p, tid).serve()
}
