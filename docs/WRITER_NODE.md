# H3 Prompt Writer on the canvas

Double-click an empty area of the canvas and search for **H3 Prompt Writer**. To try it without loading a model:

1. Connect `prompt` to **Preview as Text**.
2. Leave **My prompt** selected, type a few words and select **Run**.
3. Add a picture, connect `picture_1` to **Preview Image** and run again.

If you already have a T2VA or Reference draft in Writer, select **Actions > Send to canvas**. This creates a new node. Changing the draft later does not change the node.

![H3 Prompt Writer node on the ComfyUI canvas with the same references, an editable prompt and separate media outputs](assets/v0.5/writer-node.png)

## Which text will run?

| Prompt on Run | What the node sends to the workflow |
| --- | --- |
| **My prompt** | Your own text. You can leave it empty to pass media only. |
| **From brief** | A prompt written from your **Creative brief** and any references. Enter a brief and choose a prompt model first. |
| **Last result** | The last successful answer, even if you have changed the brief since then. |

Only **From brief** calls the prompt model on Run. If it fails, the node stops instead of sending the previous answer.

ComfyUI can reuse the prompt if the inputs have not changed. Enable **Regenerate each run** for a new request per queue item. With **Batch Count** set to 3, the model writes three prompts. Three reference pictures in one run still count as one request. Turning the option off can trigger one more request.

In **My prompt** or **Last result**, select **Generate now** to write a prompt without running the workflow. If you started in **My prompt**, **Run** still sends your text. Switch to **Last result** to use the new answer.

To edit the answer, select **Edit copy**. If **My prompt** already contains different text, select **Replace** or **Cancel**. The arrow switches between your previous text and the edited copy. **Last result** stays unchanged.

To start over, select the trash icon below the model, then **Clear**. This clears the brief, **My prompt**, **Last result** and the backup text. Your files, model settings and connections stay in place.

Drag the handle below either text field to resize it. Double-click to reset. With a handle focused, use Up or Down to resize and Enter to reset.

## Choose a prompt model

Select **Choose prompt model** and search by model name or provider. Use a vision model for pictures or video.

In 0.5.1, open **Writer Settings** from the model list to set up a provider. Select **Back to node**, then choose the model. Your brief stays on the canvas. In the 0.5.0 GitHub ZIP, use **Connect provider** in the node instead.

Use **Model options** to adjust the selected model for this node. To choose a vision projector in 0.5.1, select **Direct GGUF** and then **Projector**.

## Instructions for the prompt model

New nodes use **Standard**. If a photo shows how your character should look but the video should start on a different frame, choose **Reference**.

| Instructions | Media | How Writer uses it |
| --- | --- | --- |
| Standard | None | Text to video (T2VA) |
| Standard | One picture | Opening frame (I2VA) |
| Standard | Two pictures | Opening and closing frames, in that order (FL2VA) |
| Reference | Pictures, video or both, with optional audio | Describe what to use from each file in the brief |

This setting changes the instructions, not the connections. Wire `picture_1` to `first_frame` for an opening frame or `ref_image_0` for a reference. For a closing frame only (L2VA), use the regular Writer window.

Older nodes marked **Follows media** use Standard without files and Reference with files. Select either option to stop switching automatically.

### System prompts

New nodes use the Standard or Reference instructions saved in [Settings > System prompts](USAGE.md#system-prompts) in this browser profile. If you have not saved any, the built-in instructions apply. You can run the node without opening Writer.

Your saved profile stays out of the workflow. Older nodes keep their original instructions, including any custom text stored in the workflow.

If an API request reports `Writer instructions unavailable`, queue the workflow from your browser again. For a separate API client, set `system_key` to `"builtin"` in `media_state` or supply `system_prompts` for the selected profile.

## Add media

Select **Add media** or drop files on the node. Drop one file directly on a card to replace it. Open a picture or video to edit it, then select **Apply**.

- Use up to 9 pictures, 3 videos and 3 audio files, with 12 files total. Trim clips marked **Trim required** to between 2 and 15 seconds.
- Reference generation needs a picture or video with the audio. Describe the sound in the brief. The model does not hear the track.
- Select a tag to insert it in the text. Drag cards or use **Shift + Left/Right** to reorder them. Tags follow the files. Wires stay in place, so swapping two pictures changes which file each wire sends.
- Remove or replace missing tags. Hover over the info icon beside **Media** or **Instructions** for details.

## Wire to MiniMax H3 Reference to Video

| Writer output | Connect to | Type |
| --- | --- | --- |
| `prompt` | `prompt` | STRING |
| `width`, `height` | `width`, `height` | INT, pixels |
| `picture_1` to `picture_9` | `ref_image_0` to `ref_image_8` | IMAGE |
| `video_1` to `video_3` | `ref_video_0` to `ref_video_2` | IMAGE, frames at 24 fps |
| `audio_1` to `audio_3` | `ref_audio_0` to `ref_audio_2` | AUDIO |
| `length` | `length` | INT, frames |

Connect the files in order. If you only connect `picture_2`, H3 calls it `<Picture 1>`. H3 skips empty outputs, but other nodes may reject `None`. Check the numbering yourself when using reroutes or combining files from several nodes.

When ComfyUI provides the workflow and execution context, Writer builds frame batches only for connected video outputs. A connected 15-second 1080p video still needs about 8.3 GiB of RAM for its frames alone. Smaller reference videos use less memory.

Video outputs carry frames only. To use the soundtrack, extract it in the Media Editor and connect the separate audio output. H3 counts audio paired with a video before separate audio tracks.

### Resolution and duration

Type both dimensions. Press Enter to apply or Escape to cancel. H3 uses 32 px steps, so 1920 × 1080 becomes 1920 × 1088. Changing **Ratio** keeps the longer side. For example, changing 1344 × 768 to 9:16 gives 768 × 1344. Writer shows the actual dimensions and megapixels even when the prompt model uses the nearest aspect ratio.

**Duration** sets the target video length (1 to 15 seconds). Connect `length` to pass the H3 frame count at 24 fps, rounded up to `17k + 5`. For example, 5 seconds gives 124 frames and 15 seconds gives 362. This does not trim your references.

## Reuse a prompt from a PNG

Open the output PNG in ComfyUI and follow the `prompt` wire back to **H3 Prompt Writer**. If you used **From brief**, look for the result in Writer, not in H3's connected input. Choose **Last result** before **Run** to reuse it without another model call.

Check `h3_writer_v1` in the PNG metadata for the exact text and node IDs, especially if you reuse a subgraph. Without that field, the preview may show an older draft.

This requires a supported save node, workflow metadata and a direct connection from Writer to **MiniMax H3 Image to Video** or **MiniMax H3 Reference to Video**. If a text processor changes the prompt or Writer cannot trace a single path to H3, it skips the record. Older ComfyUI builds may not support it. With `--disable-metadata`, Writer adds no prompt field, but a save node can still include the workflow.

## Saving and moving a workflow

Wait for **Saving…** to disappear before saving the workflow. If you saved during an upload, select **Use saved media** and add the unfinished files again.

The workflow stores your brief, prompt, last result and any previous text. It links to files in `ComfyUI/input/h3_writer_media/`. Copy the referenced folders to the same location on the other computer, including `asset.json`, originals and edits. Other workflows may still need those files after you remove a card.

Check the text and media before sharing. The workflow saves the model selection and options, not the provider URL or API key. If the connection expires, reconnect in the model list and select the model again. Before running an imported workflow, check the provider. A remote service receives your brief and prepared visual references and may charge for each request.

Older experimental `H3WriterMediaTray` workflows keep their output order. The new `length` output comes last. An older node set to 20 seconds opens at 15 seconds. Reselect the model if needed and save a copy.
