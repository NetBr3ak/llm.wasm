// Byte-level BPE (GGUF "gpt2" model) for Qwen3 and MiniCPM5, built from the GGUF metadata.

// The pretokenizers of their tokenizer.json files, with (?i:...) expanded because not every engine has regexp
// modifiers. Qwen3 (GGUF pre "qwen2") normalizes to NFC and splits single digits. MiniCPM5 (its GGUF says
// "llama-bpe") does not normalize, splits digits off in runs of up to 3 first, then splits each other piece.
const QWEN2 = /'(?:[sStTmMdD]|[rR][eE]|[vV][eE]|[lL][lL])|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu
const DIGITS = /(\p{N}{1,3})/u
const MINICPM5 = /'(?:[sStTmMdD]|[rR][eE]|[vV][eE]|[lL][lL])|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}+| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu
const words = {
  qwen2: text => Array.from(text.normalize('NFC').matchAll(QWEN2), m => m[0]),
  'llama-bpe': text => text.split(DIGITS).flatMap((part, i) => i % 2 ? [part] : Array.from(part.matchAll(MINICPM5), m => m[0])),
}
const escape = token => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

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
    const tokens = meta['tokenizer.ggml.tokens'], pre = meta['tokenizer.ggml.pre']
    if (!words[pre]) throw new Error(`pretokenizer ${pre} is not supported`)
    this.words = words[pre]
    this.ids = new Map(tokens.map((t, i) => [t, i]))
    this.ranks = new Map(meta['tokenizer.ggml.merges'].map((m, i) => [m, i]))
    this.cache = new Map()
    this.utf8 = new TextEncoder()
    const type = meta['tokenizer.ggml.token_type']
    // User-defined tokens (<think>, <tool_call>) are matched inside text, as llama.cpp and HF do;
    // control tokens (<|im_end|>) never are, so typed text cannot forge a turn boundary.
    this.userDefined = new RegExp(`(${tokens.filter((_, i) => type[i] === 4).map(escape).join('|')})`)
    // Template text matches the other added tokens too (<function, <tools>), longest first, as HF does, but
    // never those that open or close a turn or a tool result: chat.js writes them by id. A tool description
    // or an answer read back may hold their text, and must not forge a turn with it.
    const turn = /^(<\|.*\|>|<\/?s>|<\/?tool_response>)$/
    const added = tokens.filter((t, i) => (type[i] === 3 || type[i] === 4) && !turn.test(t)).sort((a, b) => b.length - a.length)
    this.added = new RegExp(`(${added.map(escape).join('|')})`)
    // Control and user-defined tokens (<|im_end|>, <think>) print as their text, the rest as bytes.
    this.bytes = tokens.map((t, i) => type[i] === 1 ? Uint8Array.from(t, c => CHAR_BYTE.get(c)) : this.utf8.encode(t))
  }

  id(token) {
    const id = this.ids.get(token)
    if (id === undefined) throw new Error(`unknown token ${token}`)
    return id
  }

  // Typed text: control tokens (<|im_end|>) stay plain text, so it cannot forge a turn boundary.
  encode(text) {
    return this.split(text, this.userDefined)
  }

  // Template text: the markup tokens of the template are one id each, the turn tokens stay text.
  encodeTemplate(text) {
    return this.split(text, this.added)
  }

  split(text, special) {
    return text.split(special).flatMap((piece, i) => i % 2 ? [this.id(piece)] : this.words(piece).flatMap(word => {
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
