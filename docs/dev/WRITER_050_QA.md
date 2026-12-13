# Writer 0.5.0: local verification

Candidate based on `be692a4`. This is a repeatable smoke checklist, not a promise of compatibility with every host, provider or older workflow.

## Automated checks

From the repository root, with the test dependencies installed and Node on PATH, in PowerShell:

```powershell
$env:PYTHONPATH = 'tests/ci_stubs'
python -m unittest discover -s tests -p 'test_*.py'
node --test tests/frontend_regressions.mjs
$env:PYTHONPATH = 'standalone;standalone/h3_standalone/compat;.'
python -m unittest discover -s standalone/tests -p 'test_*.py'
node --test standalone/tests/frontend.mjs
```

The main test suite includes a wrapper for the JavaScript checks. Do not add the two counts together. The Standalone tests are separate.

## Real host

Use a disposable ComfyUI base directory, input, output, temp and test user. Use a fresh browser profile on localhost. Do not run these checks on someone else's graph, attach personal files, or send generation requests to a paid provider.

1. In an older Writer, enter different Single Reference and T2VA drafts. Switch to the candidate on the same origin. Check that importing a Sequence text draft does not replace either one. Also test a pre-release workspace with an image, a video, an earlier result and a named Saved copy. Restart the host; verify media versions, draft, output, Recent and Saved.
2. At 2560×1440 and 1920×1080, try both themes, browser zoom and Aa at 100% and 125%. Resize to a narrow window. Add tabs until one more would not fit; the list must appear with no partial tabs. Accept a keyboard selection, close a middle tab repeatedly and Undo. Keep the last tab. Check History menu bounds, full portrait and landscape previews and the clipboard content of a result versus a brief.
3. With a controlled delayed response, queue work from another tab, change the live brief and references, cancel an unstarted request, then refine another result. Check one active request, frozen inputs, no send for the canceled item, and no overwritten live edits. This queue is independent of ComfyUI Run.
4. Save an experimental v1 tray with 1280×720 dimensions and nonempty output wires. Retain the matching synthetic snapshot folders. Load it in the candidate and check the five serialized inputs, all original 18 socket names, indices and types, and appended length. Reselect a local provider when needed. Test also a new graph with two distinct pictures, a short video and audio. Wire downstream preview nodes, save, reopen, Run, and compare the actual downstream text, dimensions, frames, audio and image content. Test empty and sparse slots as well.
5. Connect prompt, width, height and length to Preview as Text nodes. Set a local Direct GGUF model, a brief, 9:16 and six seconds. Write a different **My prompt**, choose **From brief** and Run. Confirm a repeat can reuse the cache. Turn on **Regenerate each run** without queueing. Save, reopen and run with Batch Count 2. Verify two requests and correct numeric outputs. Turn it off, run twice with Batch Count 1 and verify reuse. Test a failed and an interrupted run: neither may replace the latest successful answer. Select **Last result**, change the brief, save, reopen and Run: the identical text must pass without a model. **My prompt** must still contain the original text. Switch away and back during a slow Run. Late replies must not overwrite either text.
6. Send a draft to a new canvas node and edit it. Check the original Writer draft, sequence, tabs and History remain unchanged. Start with an empty browser profile and add a fresh node without ever opening the regular Writer. Connect a provider, adjust context and reselect the same model: options must not reset.
7. Paste a multiline brief and then a very long one. Check automatic sizing and focused scrolling, wheel zoom after blur, fixed 120 px media cards, and independent resizing with both handles (including a read-only Run preview). Check canvas position, Ctrl+Z/Ctrl+Y, saved dimensions after reopening, and double-click to reset only the chosen field. Use **Generate now** from **My prompt**, check Run still sends the manual text, then choose **Last result → Edit copy**. Cancel before replacing and check both texts; confirm, edit and use Ctrl+Z, save/reopen and check the arrow returns each draft. Last result must still have the generated text. A manual-only graph with an old backup must not offer a fake generated result.
8. Change saved Standard and Reference instructions, queue from the canvas and inspect inputs: only an opaque reference, never the saved shared text. Round-trip a legacy built-in graph and one with explicit custom instructions. Change the brief during a slow request, cancel, generate again, then clear the texts. Check the serialized graph and actual downstream string, including a reload.
9. Check Single 1–15 seconds, including an old 20-second draft: reading or switching tabs must not rewrite its duration. Set 15s explicitly. Verify Sequence over 15 seconds, and node length 362 at 15 seconds.
10. Compare the selected ratio and actual dimensions against the canvas for 1280 × 800 (8:5), 960 × 1344 (5:7) and a legacy 1280 × 720 (16:9). Choose a preset, adjust the duration and check dimensions and length on the node after reopening. Ordinary Writer keeps its own values.
11. Run a direct Writer → H3 → sampler → VAE Decode → VHS Video Combine and Save Image graph. Inspect first-run PNGs, a new sampler seed with cached Writer, Regenerate each run and two independently wired branches. Compare each receipt with the exact string seen by the H3 tokenizer. Reopen the companion PNG in ComfyUI; verify Writer text, My prompt and H3 wiring. Test a nested H3, disabled metadata and a text converter: don't claim converted text.

Tested on Windows with the integrated host ComfyUI 0.33.0 / frontend 1.49.6. The node was also exercised independently on ComfyUI 0.30.0 / frontend 1.47.11. This does not certify the full combination on that older host. No upstream accounts, paid provider calls or plain-HTTP remote deployment are required for these checks.
