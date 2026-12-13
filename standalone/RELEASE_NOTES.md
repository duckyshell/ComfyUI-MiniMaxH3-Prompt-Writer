# H3 Prompt Writer Standalone v0.1.12

Standalone Windows version. ComfyUI is not required.

## Download

Download **H3-Prompt-Writer-Standalone-Windows-v0.1.12.zip** from the release assets below.

Do not download **Source code (zip)** or **Source code (tar.gz)** for normal use.
Do not install this package into ComfyUI `custom_nodes`.

## What's new

- Added tabs and History for H3 Video and H3 Image. Reopen a draft with its media and edits, or save just the brief.
- Queue prompt generation and refinement while you work in another tab.
- Redesigned Settings and improved the light and dark themes.
- Fixed a problem that could clear the selected local GGUF model after a reload.

Start Standalone with `start.bat` first; the installed app needs the local server running at the same address.

ComfyUI-only controls, including Auto VRAM management and Add to workflow, are not
shown in Standalone.

## Features

- Ollama
- API providers
- External llama.cpp
- Existing local GGUF models through a user-selected `llama-server.exe`
- Vision GGUF projectors with metadata-based matching
- Combined and removable model locations
- Local GGUF Context, KV cache, Generation budget, and supported reasoning effort controls
- Single and Sequence Creative Briefs without a character limit; model context limits still apply

External llama.cpp keeps its own reasoning and chat-template settings. Writer separates returned reasoning from the final H3 prompt without overriding the server.

No ComfyUI installation is required. Models, API keys, llama.cpp binaries, and CUDA
libraries are not bundled.

## Requirements

- Windows 10 or 11, x64
- Python 3.10 or newer, or `uv`
- At least one configured provider

Based on H3 Prompt Writer extension `0.5.0`.
