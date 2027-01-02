# llm.wasm

Chat with a language model in a browser tab. The model, Qwen3.5-4B, runs on your own device. There is no account and no chat server.

**[Open llm.wasm](https://netbr3ak.github.io/llm.wasm/)**, or the [Polish page](https://netbr3ak.github.io/llm.wasm/pl/). Before the first chat, the page downloads the model: 2.58 GB, or 1.21 GB for the smaller Qwen3.5-2B on a phone.

![A language model that runs in your browser, without a server. The 1.21 GB and 2.58 GB model files drawn side by side to scale](og.png)

The project shows what a small model can do on a web page, with nothing to install. You can:

- ask a question, and stop the answer with Stop or Escape,
- pick a word in a finished reply and try a different continuation. For keyboard control, press Change a word. Use Left and Right to move, Enter to see alternatives and Escape to close them. The model ranks alternatives on demand by reading the prefix again,
- add an image and ask about it,
- turn on Think first: the model reasons before it answers, which takes longer,
- switch between the two models by pressing their drawings, retry or edit the last question and save the visible conversation as a file,
- connect a tool server over MCP (Model Context Protocol), so that the model can look things up.

Your messages stay in the tab unless you connect a tool server. That server receives what the model sends it, which can include parts of the chat.

## Requirements

| What | Needed |
|---|---|
| Browser | A current Chrome, Edge, Firefox or Safari. Tested on 30 December 2026 in Chromium, Firefox and WebKit on a Mac, not on a phone. In Safari, on iOS and in some versions of Firefox the model runs on the processor. The page says when a browser lacks a feature it needs. |
| Storage | 2.58 GB that the browser lets the page use for Qwen3.5-4B, or 1.21 GB for Qwen3.5-2B. Images are read by Qwen3.5-2B, so the first image adds up to 1.88 GB. A private window can refuse this. To free the space, choose Options, then Delete model files. |
| Graphics | Optional. The page uses the graphics chip through WebGPU where the browser supports it. Otherwise the model runs on several processor threads, and answers come more slowly. |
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
- **Weak Polish.** In Polish answers, about 2 words in 100 do not exist: 2.05 (95% interval 1.30 to 2.94). Own test of Qwen3.5-2B on 7 December 2026, outside the browser: 48 answers of up to 1,500 tokens, llama.cpp on a laptop processor, words checked against a dictionary. A token is a short piece of text, often part of a word.
- **Speed depends on the device.** On an Apple M2 with 8 GB, Qwen3.5-4B wrote about 10 tokens per second on the graphics chip in Chromium, and 7 to 11 on four processor threads in WebKit and Firefox. Qwen3.5-2B wrote about 20 to 22. Own test of 30 December 2026, one or two answers per browser, while other programs were running.
- **Length.** The page gives the model at most 16,384 tokens at once, so it drops the oldest messages from a long chat. An answer ends at 1,536 tokens, or at 2,560 with Think first.
- **Repetition.** The page stops an answer that repeats itself, but it misses some loops.
- **Tool servers.** Servers that need a login do not work. A server can write instructions into its results, so connect only servers you trust.
- **No history.** The chat ends when you close the tab.

## Licences

Copyright 2026 Szymon Jędryczko. The code in this repository is licensed under the [Apache License 2.0](LICENSE).

`template.jinja` is the chat template of Qwen3.5 (Alibaba Cloud, Apache License 2.0) adapted to keep thinking blocks for prompt caching. The [design record](docs/design-and-measurements.md#how-it-works) says why.

The browser downloads the engine and the models from their publishers, under their own licences:

| Part | Publisher's page |
|---|---|
| Engine: wllama 4.1.0, which is llama.cpp compiled to WebAssembly | [ngxson/wllama](https://github.com/ngxson/wllama) |
| Model: Qwen3.5-4B by Alibaba Qwen, in a 4-bit version (Q4_0) from Unsloth | [unsloth/Qwen3.5-4B-GGUF](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF) |
| Smaller model and image reader: Qwen3.5-2B, in a 4-bit version (Q4_0) from Unsloth | [unsloth/Qwen3.5-2B-GGUF](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF) |

## More

- [How it works](docs/design-and-measurements.md#how-it-works): files, settings and the reasons for them
- [What the page downloads](docs/design-and-measurements.md#what-the-page-downloads): every file, its source and size
- [Tools (MCP)](docs/design-and-measurements.md#tools-mcp): what is sent to a server and what is refused
- [Measurements](docs/design-and-measurements.md#measurements): speed, loading and answers in Polish, with method and date
