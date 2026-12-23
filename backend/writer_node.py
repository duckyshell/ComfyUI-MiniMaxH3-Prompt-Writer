"""ComfyUI adapter. Only immutable snapshots and a model fingerprint cross the graph boundary."""
from __future__ import annotations

import asyncio
import hashlib
import json
import math
from collections import OrderedDict
from secrets import randbelow
from uuid import uuid4
from threading import RLock
from weakref import WeakValueDictionary

from .assembly import ASPECT_RATIOS, MAX_VIDEO_SECONDS, node_instruction_mode
from .media import STORE, MediaError
from .writer_media import media_outputs, validate_items
from . import writer_receipts


# Credentials, absolute paths and endpoints belong to the local provider, not a workflow.
# Populate from actual Writer discovery/probe results only. Non-local providers must
# be reconnected after a server restart. Never accept their settings from a graph.
_models = OrderedDict()
_model_lock = RLock()

# Comfy can start independent async nodes together. Queue only the competing
# graph generation calls; keep the HTTP provider's busy/cancel policy intact.
_workflow_locks = WeakValueDictionary()

# The workflow contains a policy, not private Writer instructions. Bind the
# chosen revision to the model + profile in process memory at submission time.
# An expired API export fails closed rather than changing the author's prompt.
_instructions = OrderedDict()
_instruction_salt = uuid4().bytes


def remember_instructions(profile, model, content):
    if (profile not in ("standard", "reference") or not isinstance(model, str) or len(model) != 64
            or not isinstance(content, str) or len(content) > 8000):
        raise ValueError("Check the saved system prompt in H3 Prompt Writer.")
    data = json.dumps([profile, model, content], ensure_ascii=False).encode()
    key = hashlib.blake2b(data, key=_instruction_salt, digest_size=32).hexdigest()
    with _model_lock:
        _instructions[key] = (profile, model, content)
        _instructions.move_to_end(key)
        while len(_instructions) > 512:
            _instructions.popitem(last=False)
    return key


def instruction_override(state, profile, model):
    # Old explicit, portable workflow instructions are not global preferences.
    profiles = state.get("system_prompts", {})
    if not isinstance(profiles, dict):
        raise ValueError("Invalid system prompt settings.")
    if profile in profiles or state.get("system_source") != "writer":
        return profiles.get(profile)
    key = state.get("system_key")
    if key == "builtin":
        return None
    with _model_lock:
        entry = _instructions.get(key) if isinstance(key, str) else None
        if entry and entry[:2] == (profile, model):
            return entry[2]
    raise ValueError("Writer instructions unavailable. Queue from your browser again, or explicitly "
                     "set system_key to 'builtin' or supply system_prompts in the API request.")


def remember_model(model):
    if not isinstance(model, dict) or not model.get("id"):
        return model
    family = model.get("family")
    request = {"model_id": model["id"]}
    if family == "gguf":
        if model.get("selected_projector"):
            request["gguf_projector"] = model["selected_projector"]
    elif family == "ollama":
        request.update(ollama_model=model["remote_model"], ollama_host=model.get("endpoint"))
    elif family == "external":
        request["external_server"] = {"url": model["endpoint"], "model": model["remote_model"]}
    elif family == "api":
        request["api_provider"] = {"connection_id": model["api_connection_id"], "model_id": model["remote_model"]}
    else:
        return model
    key = hashlib.sha256(json.dumps([family, request], sort_keys=True).encode()).hexdigest()
    with _model_lock:
        _models[key] = request
        _models.move_to_end(key)
        while len(_models) > 8192:
            _models.popitem(last=False)
    return {**model, "writer_key": key}


def resolve_model(key):
    if not isinstance(key, str) or len(key) != 64:
        raise ValueError("Choose a model in H3 Prompt Writer before generating.")
    with _model_lock:
        if key in _models:
            return dict(_models[key])
    from .catalog import discover_models_with_diagnostics
    for model in discover_models_with_diagnostics()[0]:
        remember_model(model)
        for candidate in model.get("projector_candidates", []):
            remember_model({**model, "selected_projector": candidate})
    with _model_lock:
        if key not in _models:
            raise ValueError("Prompt model unavailable. Reconnect its provider and select the model again.")
        return dict(_models[key])


def target_ratio(width, height):
    def distance(label):
        w, h = map(int, label.split(":"))
        return abs(math.log((width / height) / (w / h)))
    return min(sorted(ASPECT_RATIOS), key=distance)


def parse_state(raw):
    state = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(state, dict) or state.get("version", 1) not in (1, 2):
        raise ValueError("Unknown Writer node version. Open this workflow with its original extension.")
    if state.get("pending"):
        raise ValueError("Media still saving. Wait for the upload to finish, then save or run again.")
    if state.get("prompt_mode", "manual") not in ("manual", "auto", "last"):
        raise ValueError("Choose My prompt, From brief or Last result.")
    if state.get("prompt_mode") == "last":
        text = state.get("last_prompt")
        if not isinstance(text, str) or not text.strip():
            raise ValueError("No saved result. Choose My prompt or generate from a brief first.")
    if state.get("instructions") not in (None, "standard", "reference"):
        raise ValueError("Select Standard or Reference instructions.")
    if state.get("system_source") not in (None, "writer"):
        raise ValueError("Unknown Writer instruction policy.")
    seconds = state.get("seconds", 5)
    if state.get("version", 1) == 1:
        old = state.get("generation")
        old_request = old.get("request") if isinstance(old, dict) else None
        if isinstance(old_request, dict):
            seconds = old_request.get("duration_seconds", seconds)
    # Workflows from the experimental node allowed 16–20 s. Migrate these
    # targets to the supported limit, without accepting arbitrary bad input.
    if type(seconds) is not int or not 1 <= seconds <= 20:
        raise ValueError(f"Duration must be between 1 and {MAX_VIDEO_SECONDS} seconds.")
    return {**state, "seconds": min(seconds, MAX_VIDEO_SECONDS)}


def checked_media(state):
    assets = validate_items(state.get("items"))
    if any(asset.get("status") == "needs_edit" for asset in assets):
        raise MediaError("TRIM_REQUIRED", "Trim clips marked Trim required to 2–15 seconds and Apply.")
    return assets


async def generate_from_snapshot(state, assets, brief, width, height, *, workflow=False):
    from .routes import _invalidate_generation_cache, generate_prompt, _run_thread_worker

    if not isinstance(brief, str) or not brief.strip():
        raise ValueError("Add a creative brief before generating.")
    generation = state.get("generation") or {}
    if not isinstance(generation, dict) or not isinstance(generation.get("options", {}), dict):
        raise ValueError("Invalid generation settings. Select a model again.")
    options = generation.get("options", {})
    if any(type(n) is not int or not 32 <= n <= 8192 for n in (width, height)):
        raise ValueError("Use output dimensions between 32 and 8192 pixels.")
    mode = node_instruction_mode(state.get("instructions"), assets)
    profile = "reference" if mode == "Reference" else "standard"
    if not generation.get("key"):
        raise ValueError("Choose a prompt model in the H3 Prompt Writer node before running.")
    override = instruction_override(state, profile, generation.get("key"))
    if type(state.get("seed", 0)) is not int or state.get("seed", 0) < 0:
        raise ValueError("Invalid variation seed.")
    model_request = await asyncio.to_thread(resolve_model, generation.get("key"))
    session_id = str(uuid4())
    # Writer's media reader enforces cache containment, so use a private materialization
    # only when visual inputs actually need to be read.
    if assets:
        from .writer_media import restore_tray
        restored, cancelled = await _run_thread_worker(restore_tray, state["items"])
        session_id = restored["session_id"]
        if cancelled:
            await asyncio.to_thread(STORE.clear, session_id)
            raise cancelled
    body = {
        **model_request,
        **{k: options[k] for k in ("thinking", "kv_cache", "context_profile", "context_tokens",
                                   "generation_budget", "reasoning_effort", "api_sampling") if k in options},
        "mode": mode, "session_id": session_id, "creative_brief": brief,
        "node_instructions": profile, "node_asset_ids": [a["id"] for a in assets],
        "system_prompt_override": override,
        "duration_seconds": state.get("seconds", 5), "aspect_ratio": target_ratio(width, height),
        "seed": state.get("seed", 0), "unload_after": workflow or options.get("unload_after", True),
    }
    task = asyncio.create_task(generate_prompt(body, writer_key=generation["key"]))
    try:
        if workflow:
            from comfy.model_management import throw_exception_if_processing_interrupted
            while not task.done():
                await asyncio.wait({task}, timeout=0.1)
                throw_exception_if_processing_interrupted()
        return (await task)["prompt"]
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        _invalidate_generation_cache(session_id, mode)
        await asyncio.to_thread(STORE.clear, session_id)


class H3WriterMediaTray:
    """Preserve v1 class ID, widgets and output indices. Append new ports only."""
    CATEGORY = "H3 Prompt Writer"
    FUNCTION = "load"
    RETURN_TYPES = ("STRING", "INT", "INT") + ("IMAGE",) * 12 + ("AUDIO",) * 3 + ("INT",)
    RETURN_NAMES = (("prompt", "width", "height") + tuple(f"picture_{n}" for n in range(1, 10))
                    + tuple(f"video_{n}" for n in range(1, 4)) + tuple(f"audio_{n}" for n in range(1, 4))
                    + ("length",))
    DESCRIPTION = "Write a prompt and connect reference media directly to H3. My prompt and Last result never call a model. Empty slots return None. Video is 24 fps; sound is separate."

    @classmethod
    def IS_CHANGED(cls, media_state, **fields):
        # Comfy computes this once per queued graph. Do not rely on a UI click
        # or on serializing the same graph again for each item in a batch.
        try:
            state = parse_state(media_state)
        except (TypeError, ValueError):
            return False  # load() reports invalid inputs through the normal error path.
        regenerate = state.get("prompt_mode") == "auto" and state.get("regenerate_each_run") is True
        return writer_receipts.fingerprint(media_state, fields, regenerate=regenerate)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "media_state": ("STRING", {"default": '{"version":2,"items":[],"instructions":"standard","system_source":"writer"}', "multiline": False}),
            "brief": ("STRING", {"default": "", "multiline": True}),
            "prompt_text": ("STRING", {"default": "", "multiline": True}),
            "width": ("INT", {"default": 1344, "min": 32, "max": 8192, "step": 32}),
            "height": ("INT", {"default": 768, "min": 32, "max": 8192, "step": 32}),
        }, "hidden": {"unique_id": "UNIQUE_ID", "extra_pnginfo": "EXTRA_PNGINFO"}}

    async def load(self, media_state, brief, prompt_text, width, height, unique_id=None, extra_pnginfo=None):
        state = parse_state(media_state)
        assets = await asyncio.to_thread(checked_media, state)
        ui = {}
        if state.get("prompt_mode") == "auto":
            if state.get("regenerate_each_run") is True:
                # The per-execution seed is not part of the persisted origin.
                # Late responses must still match the exact queued snapshot.
                state = {**state, "seed": randbelow(2**31)}
            prompt_text = writer_receipts.rewired_prompt(extra_pnginfo, unique_id)
            if prompt_text is None:
                with _model_lock:
                    gate = _workflow_locks.setdefault(asyncio.get_running_loop(), asyncio.Lock())
                async with gate:
                    prompt_text = await generate_from_snapshot(state, assets, brief, width, height, workflow=True)
            ui = {"h3_origin": [media_state, brief, width, height]}
        elif state.get("prompt_mode") == "last":
            prompt_text = state["last_prompt"]
        if state.get("prompt_mode") != "auto" and any(f"<Missing {tag} " in prompt_text for tag in ("Picture", "Video", "Audio")):
            raise ValueError("Remove or replace missing references in Prompt before running.")
        values = await asyncio.to_thread(media_outputs, assets, writer_receipts.video_mask(extra_pnginfo, unique_id))
        if ui:
            ui["h3_prompt"] = [writer_receipts.publish(extra_pnginfo, unique_id, prompt_text)]
        frames = state.get("seconds", 5) * 24
        # Match MiniMax H3 align_frame_count: 15 s × 24 = 360 snaps up to 362.
        length = frames + (5 - frames) % 17
        return {"ui": ui, "result": (prompt_text, width, height, *values, length)}
