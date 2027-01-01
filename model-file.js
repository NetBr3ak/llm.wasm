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

export function stack(parts, loaded, flat = false) {
  let top = 0, at = 0
  const paths = ['', '']
  for (let i = 0; i < parts.length;) {
    const row = parts.slice(i, i + (i < 2 ? 1 : (i - 2) % 25 === 18 ? 7 : 6))
    const total = row.reduce((a, b) => a + b)
    const height = total / 12e6
    let x = 0
    for (const n of row) {
      const w = 200 * n / total
      const end = x + w
      const split = x + w * Math.max(0, Math.min(1, (loaded - at) / n))
      at += n
      while (x < end) {
        const filled = x < split
        const next = Math.min(end, x < 100 ? 100 : end, filled ? split : end)
        const y = t => flat ? top : top + (t < 100 ? t : 200 - t) / 2
        paths[+filled] += `M${x.toFixed(2)} ${y(x).toFixed(2)}L${next.toFixed(2)} ${y(next).toFixed(2)}v${height.toFixed(2)}L${x.toFixed(2)} ${(y(x)+height).toFixed(2)}Z`
        x = next
      }
    }
    top += height
    i += row.length
  }
  return paths
}
