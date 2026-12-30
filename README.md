# llm.wasm

Chat with a language model in a browser tab. The model, Qwen3.5-2B, runs on your own device. There is no account and no chat server.

**[Open llm.wasm](https://netbr3ak.github.io/llm.wasm/)**. Before the first chat, the page downloads the 1.21 GB model.

![The first screen: the headline Ask. It answers on your device., three example questions, the message field with the button Download 1.21 GB and start, and the model file drawn to scale](og.png)

The project shows what a small model can do on a web page, with nothing to install. You can:

- ask a question, and stop the answer with Stop or Escape,
- add an image and ask about it,
- turn on Think first: the model reasons before it answers, which takes longer,
- connect a tool server over MCP (Model Context Protocol), so that the model can look things up.

Your messages stay in the tab unless you connect a tool server. That server receives what the model sends it, which can include parts of the chat.

## Requirements

| What | Needed |
|---|---|
| Browser | A current Chrome, Edge or Firefox. The model was tested in Chromium and WebKit, not in Firefox or Edge. In Safari, on iOS and in some versions of Firefox it runs on the processor. The page says when a browser lacks a feature it needs. |
| Storage | 1.21 GB that the browser lets the page use, and 668 MB more when you send the first image. A private window can refuse this. To free the space, choose Options, then Remove the downloaded model. |
| Graphics | Optional. The page uses the graphics chip through WebGPU where the browser supports it. Otherwise the model runs on the processor, and answers come slowly. |
| Memory | The minimum was not measured. The browser measurements below come from a computer with 8 GB. |

## Run it on your computer

You need Node.js with npm.

```sh
git clone https://github.com/NetBr3ak/llm.wasm.git
cd llm.wasm
npm ci
npm start
```

`npm start` builds the page and prints its address, `http://127.0.0.1:8080/`. The browser still downloads the engine and the model from the internet.

`npm test` builds the page, checks its size and addresses, and tests the helper functions. It does not run the model.

## Limits

- **Wrong facts.** A model this small makes mistakes, so check what matters. In an informal check in December 2026, another language model found wrong facts in most of 12 Polish answers about Kraków, written with earlier sampling settings.
- **Weak Polish.** In Polish answers, about 2 words in 100 do not exist: 2.05 (95% interval 1.30 to 2.94). Own test of 7 December 2026, outside the browser: 48 answers of up to 1,500 tokens, llama.cpp on a laptop processor, words checked against a dictionary. A token is a short piece of text, often part of a word.
- **Speed depends on the device.** On an Apple M2 with 8 GB, in headless Chromium with WebGPU, the model wrote 20.7 to 21.1 tokens per second after a 2-minute pause and 13 to 16 under sustained load. Own test of the engine with a fixed question, 6 December 2026, while other programs were running. Speed on the processor was not measured.
- **Length.** The page gives the model at most 16,384 tokens at once, so it drops the oldest messages from a long chat. An answer ends at 1,536 tokens, or at 2,560 with Think first.
- **Repetition.** The page stops an answer that repeats itself, but it misses some loops.
- **Tool servers.** Servers that need a login do not work. A server can write instructions into its results, so connect only servers you trust.
- **No history.** The chat ends when you close the tab.

## Licences

The code in this repository has no licence. You can read it, but ask before you reuse it. One file, `template.jinja`, is the chat template of the model with one change.

The browser downloads the engine and the model from their publishers. Check their licences there:

| Part | Publisher's page |
|---|---|
| Engine: wllama 4.0.0, which is llama.cpp compiled to WebAssembly | [ngxson/wllama](https://github.com/ngxson/wllama) |
| Model: Qwen3.5-2B by Alibaba Qwen, in a 4-bit version from Unsloth | [unsloth/Qwen3.5-2B-GGUF](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF) |

## More

- [How it works](docs/design-and-measurements.md#how-it-works): files, settings and the reasons for them
- [What the page downloads](docs/design-and-measurements.md#what-the-page-downloads): every file, its source and size
- [Tools (MCP)](docs/design-and-measurements.md#tools-mcp): what is sent to a server and what is refused
- [Measurements](docs/design-and-measurements.md#measurements): speed, loading and answers in Polish, with method and date
