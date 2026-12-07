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
