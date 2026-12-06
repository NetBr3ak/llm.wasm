const DIGITS = /(\p{N}{1,3})/u
const MINICPM5 = /'(?:[sStTmMdD]|[rR][eE]|[vV][eE]|[lL][lL])|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}+| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu
const words = text => text.split(DIGITS).flatMap((part, i) => i % 2 ? [part] : Array.from(part.matchAll(MINICPM5), m => m[0]))
const escape = token => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const BYTE_CHAR = [], CHAR_BYTE = new Map()
for (let b = 0, n = 0; b < 256; b++) {
  const printable = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174
  const ch = String.fromCodePoint(printable ? b : 256 + n++)
  BYTE_CHAR[b] = ch
  CHAR_BYTE.set(ch, b)
}

export class Tokenizer {
  constructor(meta) {
    const tokens = meta['tokenizer.ggml.tokens'], pre = meta['tokenizer.ggml.pre']
    if (pre !== 'llama-bpe') throw new Error(`pretokenizer ${pre} is not supported, llama-bpe (MiniCPM5) is`)
    this.ids = new Map(tokens.map((t, i) => [t, i]))
    this.ranks = new Map(meta['tokenizer.ggml.merges'].map((m, i) => [m, i]))
    this.cache = new Map()
    this.utf8 = new TextEncoder()
    const type = meta['tokenizer.ggml.token_type']
    this.userDefined = new RegExp(`(${tokens.filter((_, i) => type[i] === 4).map(escape).join('|')})`)
    const turn = /^(<\|.*\|>|<\/?s>|<\/?tool_response>)$/
    const added = tokens.filter((t, i) => (type[i] === 3 || type[i] === 4) && !turn.test(t)).sort((a, b) => b.length - a.length)
    this.added = new RegExp(`(${added.map(escape).join('|')})`)
    this.bytes = tokens.map((t, i) => type[i] === 1 ? Uint8Array.from(t, c => CHAR_BYTE.get(c)) : this.utf8.encode(t))
  }

  id(token) {
    const id = this.ids.get(token)
    if (id === undefined) throw new Error(`unknown token ${token}`)
    return id
  }

  encode(text) {
    return this.split(text, this.userDefined)
  }

  encodeTemplate(text) {
    return this.split(text, this.added)
  }

  split(text, special) {
    return text.split(special).flatMap((piece, i) => i % 2 ? [this.id(piece)] : words(piece).flatMap(word => {
      let ids = this.cache.get(word)
      if (!ids) this.cache.set(word, ids = this.bpe(word))
      return ids
    }))
  }

  bpe(word) {
    let parts = Array.from(this.utf8.encode(word), b => BYTE_CHAR[b])
    while (parts.length > 1) {
      let best = -1, bestRank = Infinity
      for (let i = 0; i < parts.length - 1; i++) {
        const rank = this.ranks.get(parts[i] + ' ' + parts[i + 1])
        if (rank < bestRank) { bestRank = rank; best = i }
      }
      if (best < 0) break
      parts.splice(best, 2, parts[best] + parts[best + 1])
    }
    return parts.map(p => this.id(p))
  }
}
