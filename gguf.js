// GGUF v3 reader: metadata and tensor directory. Tensor bytes are streamed by the engine.
// Spec: https://github.com/ggml-org/ggml/blob/master/docs/gguf.md

export const Q8_0 = 8, F32 = 0

const utf8 = new TextDecoder()

export function parseGGUF(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 0
  const u32 = () => { const v = view.getUint32(at, true); at += 4; return v }
  const u64 = () => { const v = Number(view.getBigUint64(at, true)); at += 8; return v }
  const str = () => { const n = u64(); const s = utf8.decode(bytes.subarray(at, at + n)); at += n; return s }
  const scalar = [
    () => view.getUint8(at++), () => view.getInt8(at++),
    () => { const v = view.getUint16(at, true); at += 2; return v },
    () => { const v = view.getInt16(at, true); at += 2; return v },
    u32, () => { const v = view.getInt32(at, true); at += 4; return v },
    () => { const v = view.getFloat32(at, true); at += 4; return v },
    () => view.getUint8(at++) !== 0, str, null, u64,
    () => { const v = Number(view.getBigInt64(at, true)); at += 8; return v },
    () => { const v = view.getFloat64(at, true); at += 8; return v },
  ]
  const value = type => {
    if (type !== 9) return scalar[type]()
    const itemType = u32(), n = u64()
    return Array.from({ length: n }, () => value(itemType))
  }

  if (u32() !== 0x46554747) throw new Error('not a GGUF file')
  if (u32() !== 3) throw new Error('GGUF version 3 expected')
  const tensorCount = u64(), metaCount = u64()
  const meta = {}
  for (let i = 0; i < metaCount; i++) { const key = str(); meta[key] = value(u32()) }
  const tensors = {}
  for (let i = 0; i < tensorCount; i++) {
    const name = str(), dims = Array.from({ length: u32() }, u64)
    tensors[name] = { dims, type: u32(), offset: u64() }
  }
  const align = meta['general.alignment'] ?? 32
  return { meta, tensors, dataOffset: Math.ceil(at / align) * align }
}
