"""Per-run receipts for a direct Writer -> H3 prompt wire.

ComfyUI serializes the graph *before* running it. The shared EXTRA_PNGINFO
object must be read in the context of the saver, not a global "last prompt".
Only a cached UI result can keep an automatic receipt alive.
"""
from __future__ import annotations

import hashlib
import json
from threading import RLock
from uuid import uuid4
from weakref import WeakValueDictionary

try:
    from comfy_execution.utils import get_executing_context
except ImportError:  # Older ComfyUI: never guess which saver is running.
    get_executing_context = None


_WRITER = "H3WriterMediaTray"
_H3 = {"MiniMaxH3ImageToVideo", "MiniMaxH3ReferenceToVideo"}
_KEY = "h3_writer_v1"
_lock = RLock()
_jobs = WeakValueDictionary()
_live = WeakValueDictionary()


def _link(value):
    return (isinstance(value, list) and len(value) == 2
            and isinstance(value[0], str) and type(value[1]) is int)


def _path(prompt, image, classes):
    """Only unambiguous image ancestry, positive conditioning and direct text."""
    seen, consumers, stack = set(), set(), [(*image, False)]
    while stack:
        edge = stack.pop()
        if edge in seen:
            continue
        seen.add(edge)
        node_id, slot, uncertain = edge
        node = prompt.get(node_id, {})
        kind, inputs = node.get("class_type"), node.get("inputs", {})
        if kind in _H3:
            if slot == 0:
                if uncertain:
                    return None
                consumers.add(node_id)
            continue
        # Reject ambiguous image/conditioning switches, but do not penalize a
        # separate branch choosing only e.g. sampler steps, a VAE or a model.
        cls = classes.get(kind)
        lazy = getattr(cls, "check_lazy_status", None)
        # Comfy V3 defines a placeholder even for eager, ordinary operators.
        if not cls or "switch" in kind.lower() or (lazy and not getattr(lazy, "__module__", "").startswith("comfy_api.")):
            uncertain = True
        stack.extend((*v, uncertain) for v in inputs.values() if _link(v))
    if len(consumers) != 1:
        return None
    h3 = consumers.pop()
    direct = prompt[h3]["inputs"].get("prompt")
    if _link(direct) and direct[1] == 0 and prompt.get(direct[0], {}).get("class_type") == _WRITER:
        return direct[0], h3
    return None


def _with_answer(workflow, record):
    """Update just the saved preview, not a live graph or an instanced template."""
    if not isinstance(workflow, dict):
        return workflow
    *path, node_id = record["writer"].split(":")
    graph = workflow
    definitions = workflow.get("definitions") or {}
    subs = definitions.get("subgraphs", [])
    for instance in path:
        kind = next((n.get("type") for n in graph.get("nodes", []) if str(n.get("id")) == instance), None)
        if not kind or sum(n.get("type") == kind for g in [workflow, *subs] for n in g.get("nodes", [])) != 1:
            return workflow
        graph = next((g for g in subs if g.get("id") == kind), None)
        if not graph:
            return workflow

    nodes = list(graph.get("nodes", []))
    for index, node in enumerate(nodes):
        if node.get("type") != _WRITER or str(node.get("id")) != node_id:
            continue
        props = dict(node.get("properties") or {})
        props["h3_auto_prompt"] = record["prompt"]
        props.pop("h3_result_stale", None)
        nodes[index] = {**node, "properties": props}
        if graph is workflow:
            return {**workflow, "nodes": nodes}
        copies = [{**g, "nodes": nodes} if g is graph else g for g in subs]
        return {**workflow, "definitions": {**definitions, "subgraphs": copies}}
    return workflow


class _Reply(str):
    """Weakly reference the UI answer, never change the actual STRING output."""


class _PngInfo(dict):
    # SaveImage and VHS read each key of EXTRA_PNGINFO at serialization time.
    # Return a job-local copy for this saver. Never replace a live graph, H3
    # input, shared subgraph definition or another branch's Writer preview.
    def _record(self):
        ctx = get_executing_context()
        if ctx and ctx.prompt_id == self.job and ctx.node_id in self.paths:
            writer, h3 = self.paths[ctx.node_id]
            if writer in self.results:
                return {"writer": writer, "h3": h3, "saver": ctx.node_id, "prompt": self.results[writer]}

    def __iter__(self):
        yield from super().__iter__()
        if self._record():
            yield _KEY

    def __getitem__(self, key):
        if key == _KEY:
            return self._record()
        value = super().__getitem__(key)
        if key != "workflow":
            return value
        record = self._record()
        if not record or record["writer"] not in self.automatic:
            return value
        try:
            return _with_answer(value, record)
        except (AttributeError, TypeError, ValueError):
            return value  # Unknown workflow format: preserve it verbatim.


def prepare(job, classes):
    prompt = job.get("prompt") or {}
    extra = job.get("extra_data") or {}
    metadata = extra.get("extra_pnginfo")
    if (not get_executing_context or not isinstance(metadata, dict) or _KEY in metadata
            or not any(isinstance(n, dict) and n.get("class_type") == _WRITER for n in prompt.values())):
        return job
    info = _PngInfo(metadata)
    info.paths, info.results, info.automatic, info.pending = {}, {}, set(), {}
    info.videos, info.decoding, info.rewired = {}, {}, set()
    # Only skip outputs when the graph and its cache fingerprint agree.
    # Older hosts, API calls without metadata and linked inputs decode all.
    for writer, node in prompt.items():
        fields = node.get("inputs", {})
        if node.get("class_type") != _WRITER or any(_link(v) for v in fields.values()):
            continue  # Can't infer a different prompt per list element.
        try:
            state = json.loads(fields.get("media_state"))
        except (TypeError, ValueError):
            continue
        if not isinstance(state, dict):
            continue
        items = state.get("items")
        if isinstance(items, list) and any(isinstance(i, dict) and i.get("type") == "video" for i in items):
            info.videos[writer] = 0
        mode = state.get("prompt_mode", "manual")
        if mode == "auto":
            info.automatic.add(writer)
        else:
            text = state.get("last_prompt") if mode == "last" else fields.get("prompt_text")
            if isinstance(text, str):
                info.results[writer] = text
    for saver, node in prompt.items():
        kind, inputs = node.get("class_type"), node.get("inputs", {})
        if info.videos:
            for link in inputs.values():
                if _link(link) and link[0] in info.videos and 12 <= link[1] <= 14:
                    info.videos[link[0]] |= 1 << (link[1] - 12)
        if kind not in ("SaveImage", "VHS_VideoCombine") or not _link(inputs.get("images")):
            continue
        if kind == "VHS_VideoCombine" and ("meta_batch" in inputs or
                metadata.get("workflow", {}).get("extra", {}).get("VHS_MetadataImage") is False):
            continue
        path = _path(prompt, inputs["images"], classes)
        if path and (path[0] in info.automatic or path[0] in info.results):
            info.paths[saver] = path
    if not info.paths and not info.automatic and not info.videos:
        return job
    job_id = job.get("prompt_id")
    info.job = str(uuid4()) if job_id is None else job_id
    with _lock:
        if info.job in _jobs:
            return job
        _jobs[info.job] = info
    job["prompt_id"] = info.job
    extra["extra_pnginfo"] = info
    for writer in info.automatic | info.videos.keys():
        # A resubmitted API graph might include Comfy's old cached fingerprint.
        prompt[writer].pop("is_changed", None)
    return job


def register(server):
    if not hasattr(server, "add_on_prompt_handler") or not get_executing_context:
        return

    def on_prompt(job):
        from comfy.cli_args import args
        from nodes import NODE_CLASS_MAPPINGS
        if args.disable_metadata:
            return job
        try:
            return prepare(job, NODE_CLASS_MAPPINGS)
        except (KeyError, AttributeError, TypeError, ValueError):
            return job  # Never block rendering an unsupported graph.

    server.add_on_prompt_handler(on_prompt)


def fingerprint(media_state, fields, *, regenerate=False):
    """Called at dequeue (not browser submission), including cached queues."""
    ctx = get_executing_context and get_executing_context()
    fallback = uuid4().hex if regenerate else False
    if not ctx:
        return fallback
    with _lock:
        info = _jobs.get(ctx.prompt_id)
        if info is None:
            return fallback
        mask = info.videos.get(ctx.node_id)
        if mask is not None:
            info.decoding[ctx.node_id] = mask
        if regenerate:
            return fallback
        if ctx.node_id not in info.automatic:
            return f"video:{mask}" if mask is not None else False
        raw = json.dumps([ctx.node_id, media_state, *(fields.get(k) for k in
                          ("brief", "prompt_text", "width", "height"))], ensure_ascii=False)
        key = hashlib.sha256(raw.encode()).digest()
        reply = _live.get(key)
        # A fresh nonce only when there is no corresponding live UI answer.
        # An evicted receipt cannot be confused with an older cache entry.
        token = reply.token if reply is not None else uuid4().hex
        if reply is not None:
            info.results[ctx.node_id] = str(reply)
            if mask is not None and mask != reply.mask:
                info.rewired.add(ctx.node_id)
        info.pending[ctx.node_id] = (key, token)
        return f"{token}:{mask}" if mask is not None else token


def video_mask(info, writer):
    return info.decoding.get(writer, 0b111) if isinstance(info, _PngInfo) else 0b111


def rewired_prompt(info, writer):
    # A new video wire invalidates Comfy's tensor cache, but an identical
    # generation request still owns the live prompt. Never replay a fresh run.
    if isinstance(info, _PngInfo) and writer in info.rewired:
        return info.results.get(writer)


def publish(info, writer, text):
    if not isinstance(info, _PngInfo) or writer not in info.automatic:
        return text
    with _lock:
        info.results[writer] = text
        # Regenerate each run has a fresh random fingerprint and no fallback.
        if writer not in info.pending:
            return text
        key, token = info.pending[writer]
        reply = _Reply(text)
        reply.token = token
        reply.mask = info.decoding.get(writer)
        _live[key] = reply
        return reply
