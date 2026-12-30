const model = (header, embedding, blocks, layer, fourth, first) =>
  [header, embedding, ...Array.from({ length: blocks }, (_, i) => first[i] ?? (i % 4 === 3 ? fourth : layer)).flat()]

const EARLY = [5908480, 11796480, 14745600, 13271040, 13271040, 7525120]
const EARLY_SMALL = [2367488, 7077888, 7864320, 7077888, 7254656, 2883584]

export const PARTS = model(10968224, 521482240, 32,
  [5908480, 11796480, 13271040, 13271040, 13271040, 7525120],
  [1485824, 5898240, 11797504, 1474560, 13271040, 13271040, 13281280],
  [EARLY, EARLY, EARLY, [1485824, 5898240, 11797504, 1474560, 14745600, 13271040, 13281280]])
export const SMALL_PARTS = model(10970112, 417177600, 24,
  [2367488, 7077888, 7077888, 7077888, 7254656, 2883584],
  [599040, 2359296, 4719616, 589824, 7077888, 7077888, 7086080],
  [EARLY_SMALL, EARLY_SMALL, EARLY_SMALL])
export const WIDTH = 480, PITCH = 24
const GAP = 2

export function lines(rows, loaded, parts = PARTS) {
  const line = Math.ceil(parts.reduce((sum, part) => sum + part) / rows)
  const paths = { here: '', missing: '' }
  let at = 0
  for (const part of parts) {
    const end = at + part
    while (at < end) {
      const row = Math.floor(at / line)
      const stop = Math.min(end, (row + 1) * line, at < loaded ? loaded : end)
      const x = (at - row * line) / line * WIDTH, full = (stop - at) / line * WIDTH, width = full - (stop === end ? Math.min(GAP, full / 2) : 0)
      paths[at < loaded ? 'here' : 'missing'] += `M${x.toFixed(1)} ${row * PITCH}h${width.toFixed(1)}v${stop + line <= end ? PITCH : PITCH - GAP}H${x.toFixed(1)}z`
      at = stop
    }
  }
  return paths
}
