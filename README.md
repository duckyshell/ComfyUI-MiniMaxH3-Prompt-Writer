# ComfyUI MiniMax H3 Prompt Writer

<p align="center">
  <img src="web/assets/h3-prompt-writer-launcher.svg" width="96" alt="H3 Prompt Writer">
</p>

H3 Prompt Writer turns a short description and optional references into an editable prompt for MiniMax H3 video and image workflows. For video, Writer fills in the timing, camera movements and sound cues.

Open the Writer window to prepare prompts in ComfyUI. For H3 Video, you can also connect the [H3 Prompt Writer node](docs/WRITER_NODE.md) directly to your workflow. The workflow handles rendering.

ComfyUI extension: **0.5.1** (Comfy Registry only) · **0.5.0** (GitHub) · [Download ZIP](../../releases/download/v0.5.0/H3-Prompt-Writer-ComfyUI-v0.5.0.zip) · [Installation](docs/INSTALLATION.md)

Standalone for Windows: **0.1.12** · [Download ZIP](../../releases/download/standalone-v0.1.12/H3-Prompt-Writer-Standalone-Windows-v0.1.12.zip) · [Setup guide](standalone/README.md)

![H3 Video in Reference mode with five pictures, a video, an audio track and a shot-by-shot prompt](docs/assets/v0.5/reference-workspace.png)

## Highlights

- [H3 Video](docs/USAGE.md#modes): start with text, set the first or last frame, or use references for appearance, motion and sound.
- [H3 Image](docs/USAGE.md#h3-image): write prompts for new images or describe what to change in a photo.
- [Sequence](docs/USAGE.md#sequence): split one brief into timed clips and refine each prompt separately.
- [Media Editor](docs/USAGE.md#media-editor) and [Media Composer](docs/USAGE.md#media-composer): crop photos, trim videos, extract frames and combine references into a collage.
- [Music 3](docs/USAGE.md#music-3): write music captions and lyrics.
- [Local and remote models](docs/PROVIDERS.md): Ollama, Direct GGUF, External llama.cpp and API providers.
- [Standalone for Windows](standalone/README.md): use Writer without ComfyUI.

## Releases

**v0.5.1** (Comfy Registry only): set up providers in Writer Settings and choose the model on the canvas.\
**v0.5.0**: H3 Prompt Writer node, tabs, prompt history and a queue for generating and refining prompts.\
**v0.4.9**: Added H3 Image for text-to-image and image edit prompts.\
**v0.4.6**: Sequence workspace with Official and Compact output, internal planning, format recovery, shared highlighting, and per-chunk refinement.\
**v0.4.5**: Media Composer, Media Editor, Floating Media, themes, and runtime improvements.\
**v0.4.4**: Standalone, Qwen 3.8 and Qwen3-VL, expanded Direct GGUF support.\
**v0.3**: Redesigned Writer, Ollama/API/External setup, and per-mode drafts.

See the [Changelog](CHANGELOG.md) for the full history.

## What it does

In Reference mode, tell Writer what you want to use from each file:

```text
Use <Picture 1> for character appearance, <Picture 2> for clothes, and only the movement from <Video 1>. The character walks through a rainy Tokyo street at night.
```

Writer follows the MiniMax Reference guide for this shot. Edit the result directly or use [Refine](docs/USAGE.md#refine). To try the same shot at sunrise, [duplicate the tab](docs/USAGE.md#working-tabs-and-local-recovery) and change the time of day in the copy.

You can add up to 9 pictures, 3 videos and 3 audio files, with 12 files total. Open a video card to see the frames the prompt model receives. Drop a new file on a card to replace it, or drag files from the [Media panel](docs/USAGE.md#media-panel) into your workflow.

See [Writing a useful Creative Brief](docs/USAGE.md#writing-a-useful-creative-brief) for more examples.

## Choose a provider

| Provider | Choose it when | Setup |
| --- | --- | --- |
| [Ollama](docs/OLLAMA.md) | You want the simplest local setup | Install Ollama and pull a vision model |
| [Direct GGUF](docs/DIRECT_GGUF.md) | You want Writer to load a supported GGUF inside ComfyUI | Install the optional native runtime and add a matching GGUF + `mmproj` pair |
| [External llama.cpp](docs/EXTERNAL_LLAMA_SERVER.md) | You already run llama.cpp or want full control over its runtime | Start `llama-server`; add a matching `mmproj` for images and video |
| [API providers](docs/API_PROVIDERS.md) | You want Gemini, OpenAI, OpenRouter, or a Custom OpenAI-compatible endpoint | Connect a key or an existing endpoint such as LM Studio |

Not sure? Start with [Ollama](docs/OLLAMA.md). See the [provider guide](docs/PROVIDERS.md) for model recommendations and [Auto VRAM](docs/USAGE.md#lifecycle-controls) if your prompt model and H3 share a GPU.

## Quick start

1. Install **MiniMax H3 Prompt Writer** from ComfyUI Manager and restart ComfyUI.
2. Open the floating **H3 Prompt Writer** button or use **Extensions > H3 Prompt Writer**. You can use this window without adding a node.
3. Open **Settings** and choose a provider. For the recommended local setup and an 8 GB starting tier, install [Ollama](https://ollama.com/download), open the app, and run:

   ```text
   ollama pull gemma4:e4b
   ```

4. Choose a mode, add its media, and write a Creative Brief.
5. Select **Generate prompt**, review the editable result, then copy it into your H3 workflow.

To try the [workflow node](docs/WRITER_NODE.md) without a prompt model, connect `prompt` to **Preview as Text**, enter your text in **My prompt** and select **Run**.

For Git, ZIP, Windows Portable, update, and provider-specific steps, see [Installation](docs/INSTALLATION.md).

## Privacy and limitations

- Check the workflow and [output metadata](docs/WRITER_NODE.md#reuse-a-prompt-from-a-png) before sharing. They can include your brief, generated prompt and previous drafts.
- With Direct GGUF, External llama.cpp, a local Custom endpoint, or Ollama on this computer, the prompt request and prepared media stay on the local machine. A remote Ollama host receives the brief, instructions, and prepared visual inputs.
- With a remote API provider, the required brief, instructions, prepared images, and video contact sheets are sent to the selected provider. Original video and audio bytes are not uploaded by Writer. Read [What leaves this computer](docs/API_PROVIDERS.md#what-leaves-this-computer) before using private media.
- Video understanding uses the ordered contact sheet shown in the preview, not every frame of the encoded video.
- Prompt models do not listen to uploaded audio. Describe the soundtrack, voice, rhythm, or other audio role in the Creative Brief.
- The interface and documentation are in English. Briefs can use other languages, and Writer preserves supplied dialogue and visible text.
- Gemma 4 is the simplest tested local choice. [Direct GGUF](docs/DIRECT_GGUF.md) also supports Qwen 3.8, compatible fine-tunes and Qwen3-VL. Writer marks tested model and projector pairs as verified. Without a projector, you can still use T2VA and Music 3.
- Ollama, External llama.cpp and API providers support other vision models. External llama.cpp also accepts text-only models for Music 3, T2VA and Refine.
- Gemini and a Custom OpenAI-compatible endpoint were tested live. OpenAI and OpenRouter have automated tests only.

## Documentation

- [Installation](docs/INSTALLATION.md)
- [Using Prompt Writer](docs/USAGE.md)
- [H3 Prompt Writer canvas node](docs/WRITER_NODE.md)
- [Choose a provider](docs/PROVIDERS.md)
- [Ollama](docs/OLLAMA.md)
- [Direct GGUF](docs/DIRECT_GGUF.md)
- [External llama.cpp](docs/EXTERNAL_LLAMA_SERVER.md)
- [API providers](docs/API_PROVIDERS.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Changelog](CHANGELOG.md)

The project is released under the [MIT License](LICENSE). MiniMax H3 guides and model files keep their upstream terms. Model weights are not bundled with this extension.
