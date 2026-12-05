// Byte-level BPE for Qwen3 (GGUF "gpt2" model, "qwen2" pretokenizer), built from the GGUF metadata.

// Qwen2 pretokenizer from tokenizer.json, with (?i:...) expanded because not every engine has regexp modifiers.
const SPLIT = /'(?:[sS]|[tT]|[rR][eE]|[vV][eE]|[mM]|[lL][lL]|[dD])|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu

// GPT-2 byte-to-unicode map: printable bytes map to themselves, the rest to U+0100 and up.
const BYTE_CHAR = [], CHAR_BYTE = new Map()
for (let b = 0, n = 0; b < 256; b++) {
  const printable = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174
  const ch = String.fromCodePoint(printable ? b : 256 + n++)
  BYTE_CHAR[b] = ch
  CHAR_BYTE.set(ch, b)
}

export class Tokenizer {
  constructor(meta) {
    const tokens = meta['tokenizer.ggml.tokens']
    this.tokens = tokens
    this.ids = new Map(tokens.map((t, i) => [t, i]))
    this.ranks = new Map(meta['tokenizer.ggml.merges'].map((m, i) => [m, i]))
    this.cache = new Map()
    this.utf8 = new TextEncoder()
    const type = meta['tokenizer.ggml.token_type']
    // User-defined tokens (<think>, <tool_call>) are matched inside text, as llama.cpp and HF do;
    // control tokens (<|im_end|>) never are, so typed text cannot forge a turn boundary.
    const userDefined = tokens.filter((_, i) => type[i] === 4).map(t => t.replace(/[|<>/\\[\]]/g, '\\$&'))
    this.userDefined = new RegExp(`(${userDefined.join('|')})`)
    // Control and user-defined tokens (<|im_end|>, <think>) print as their text, the rest as bytes.
    this.bytes = tokens.map((t, i) => type[i] === 1 ? Uint8Array.from(t, c => CHAR_BYTE.get(c)) : this.utf8.encode(t))
  }

  id(token) {
    const id = this.ids.get(token)
    if (id === undefined) throw new Error(`unknown token ${token}`)
    return id
  }

  // HF normalizes to NFC (tokenizer.json); llama.cpp does not, so fixtures are made from NFC text.
  encode(text) {
    const out = []
    text.normalize('NFC').split(this.userDefined).forEach((piece, i) => {
      if (i % 2) return out.push(this.id(piece))
      for (const [word] of piece.matchAll(SPLIT)) {
        let ids = this.cache.get(word)
        if (!ids) this.cache.set(word, ids = this.bpe(word))
        out.push(...ids)
      }
    })
    return out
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
