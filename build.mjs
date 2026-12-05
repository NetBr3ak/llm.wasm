// Assembles llm.wat into llm.wasm (the only build step). V8 validates it: the wabt.js validator
// rejects shared memory even with the threads feature on (wabt 1.0.39).
import { readFileSync, writeFileSync } from 'node:fs'
import initWabt from 'wabt'

const wabt = await initWabt()
const features = { simd: true, threads: true, relaxed_simd: true, multi_value: true }
let buffer
try {
  buffer = wabt.parseWat('llm.wat', readFileSync('llm.wat', 'utf8'), features).toBinary({}).buffer
} catch (e) {
  console.error(e.message) // the wabt stack trace would print its whole minified source
  process.exit(1)
}
await WebAssembly.compile(buffer)
writeFileSync('llm.wasm', buffer)
console.log(`llm.wasm ${buffer.length} bytes`)
