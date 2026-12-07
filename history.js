export function oldestKept(sizes, room) {
  let total = sizes.reduce((sum, size) => sum + size, 0), first = 0
  while (total > room && first < sizes.length - 1) total -= sizes[first++]
  return total > room ? -1 : first
}

export function collect(calls, deltas = []) {
  for (const delta of deltas) {
    const call = calls[delta.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } }
    call.id ||= delta.id ?? ''
    call.function.name += delta.function?.name ?? ''
    call.function.arguments += delta.function?.arguments ?? ''
  }
  return calls
}

export const neutral = value => JSON.parse(JSON.stringify(value).replaceAll('<|', '<\u2060|'))

export function looping(text) {
  for (let unit = 6; unit <= 100; unit++) {
    let start = text.length - unit
    while (start > 0 && text[start - 1] === text[start - 1 + unit]) start--
    const repeated = text.length - start
    if (repeated >= 120 && repeated >= 4 * unit) return start + unit
  }
  return 0
}
