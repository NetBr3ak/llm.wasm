export function oldestKept(sizes, room) {
  let total = sizes.reduce((sum, size) => sum + size, 0), first = 0
  while (total > room && first < sizes.length - 1) total -= sizes[first++]
  return total > room ? -1 : first
}
