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

const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(?:\[([ xX])\]\s+)?(\S.*)$/

export function listed(text) {
  const parts = []
  for (const line of text.split('\n')) {
    const item = line.match(ITEM), last = parts.at(-1)
    if (item) {
      const [, indent, number, mark, text] = item
      parts.push({ depth: indent.length, number: number && Number(number), box: mark && (mark === ' ' ? 'open' : 'done'), text })
    } else if (typeof last === 'string') parts[parts.length - 1] += `\n${line}`
    else if (last && /^\s{2,}\S/.test(line)) last.text += `\n${line.trim()}`
    else if (line.trim()) parts.push(line)
  }
  return parts
}

const BREAK = /^([^\n|]*\|[^\n]*\n(?=[^\n|]*\|)(?=[^\n-]*-)[ \t:|-]+(?:\n[^\n|]*\|[^\n]*)*|[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,}))$/m

function aligned(table) {
  const [head, , ...rest] = table.split('\n').map(line => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim()))
  const rows = [head, ...rest], widths = []
  for (const row of rows) row.forEach((cell, i) => { widths[i] = Math.max(widths[i] ?? 0, cell.length) })
  const lines = rows.map(row => widths.map((width, i) => (row[i] ?? '').padEnd(width)).join(' | ').trimEnd())
  lines.splice(1, 0, widths.map(width => '-'.repeat(width)).join('-|-'))
  return lines.join('\n')
}

export function sections(text) {
  return text.split(BREAK).flatMap((part, i) => {
    if (i % 2) return part.includes('|') ? { table: aligned(part) } : { rule: true }
    const plain = part.replace(/^\n+|\n+$/g, '')
    return plain || []
  })
}
