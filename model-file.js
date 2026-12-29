const LAYER = [2367488, 7077888, 7077888, 7077888, 7254656, 2883584]
const FIRST_LAYERS = [2367488, 7077888, 7864320, 7077888, 7254656, 2883584]
const FOURTH_LAYER = [599040, 2359296, 4719616, 589824, 7077888, 7077888, 7086080]

export const PARTS = [10970112, 417177600, ...Array.from({ length: 24 }, (_, i) => i % 4 === 3 ? FOURTH_LAYER : i < 3 ? FIRST_LAYERS : LAYER).flat()]
export const WIDTH = 480, PITCH = 24
const GAP = 2

export function lines(rows, loaded) {
  const line = Math.ceil(PARTS.reduce((sum, part) => sum + part) / rows)
  const paths = { here: '', missing: '' }
  let at = 0
  for (const part of PARTS) {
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
