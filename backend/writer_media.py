"""Persistent, immutable media snapshots used by the optional workflow tray."""
from __future__ import annotations

import hashlib
import json
import re
import shutil
from pathlib import Path
from uuid import uuid4

import folder_paths

from .media import CACHE_ROOT, STORE, MediaError, validate_capacity
from .writer_storage import SnapshotFiles


def tray_root():
    # Keep the location and media IDs of the experimental H3WriterMediaTray.
    return Path(folder_paths.get_input_directory()) / "h3_writer_media"


def _paths(value, convert):
    if isinstance(value, dict):
        return {key: convert(item) if (key.endswith("_path") or key == "path") and isinstance(item, str)
                else _paths(item, convert) for key, item in value.items()}
    if isinstance(value, list):
        return [_paths(item, convert) for item in value]
    return value


def _inside(root, filename):
    path = (root / filename).resolve()
    if Path(filename).is_absolute() or not path.is_relative_to(root.resolve()) or not path.is_file():
        raise MediaError("SNAPSHOT_MISSING", "Missing file. Restore input/h3_writer_media or replace the reference.")
    return path


def read_snapshot(key):
    if not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{64}", key):
        raise MediaError("INVALID_SNAPSHOT", "Invalid saved media ID.")
    root = tray_root() / key
    if root.resolve().parent != tray_root().resolve():
        raise MediaError("INVALID_SNAPSHOT", "Invalid saved media directory.")
    path = _inside(root, "asset.json")
    asset = json.loads(path.read_text(encoding="utf-8"))
    return _paths(asset, lambda name: str(_inside(root, name)))


def _copy_asset(asset, source, target, transfer_file=shutil.copyfile):
    """Copy only metadata-referenced files, never an arbitrary imported tree."""
    target.mkdir(parents=True, exist_ok=False)

    def transfer(name):
        relative = Path(name).resolve().relative_to(source.resolve())
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        if not destination.exists():
            transfer_file(name, destination)
        return str(destination)

    return _paths(asset, transfer)


def export_tray(session_id):
    files = None
    result = []
    for asset in STORE.assets(session_id):
        if asset["mode"] != "Reference":
            continue
        key = asset.get("_tray_snapshot") if asset.get("_tray_revision") == asset.get("content_revision", 0) else None
        key = key or hashlib.sha256(f"{session_id}:{asset['id']}:{asset.get('content_revision', 0)}".encode()).hexdigest()
        target = tray_root() / key
        if not (target / "asset.json").exists():
            source = Path(asset["_original_path"]).parent.resolve()
            if not source.is_relative_to((CACHE_ROOT / session_id).resolve()):
                raise MediaError("INVALID_SNAPSHOT", "Media is outside this Writer session.")
            temporary = tray_root() / str(uuid4())
            try:
                if files is None:
                    files = SnapshotFiles(tray_root())
                saved = _copy_asset(asset, source, temporary, files.copy)
                relative = _paths(saved, lambda name: Path(name).relative_to(temporary).as_posix())
                for field in ("session_id", "_tray_snapshot", "_tray_revision"):
                    relative.pop(field, None)
                (temporary / "asset.json").write_text(json.dumps(relative), encoding="utf-8")
                temporary.rename(target)
                files.published(target)
            finally:
                if temporary.exists():
                    shutil.rmtree(temporary)
        read_snapshot(key)
        result.append({"snapshot": key, **{k: asset.get(k) for k in (
            "id", "type", "filename", "reference", "width", "height", "duration", "status")}})
    return result


def validate_items(items):
    if not isinstance(items, list) or len(items) > 12:
        raise MediaError("INVALID_SNAPSHOT", "Use at most 12 references.")
    assets = []
    ids = set()
    for index, item in enumerate(items):
        if not isinstance(item, dict):
            raise MediaError("INVALID_SNAPSHOT", "Invalid media reference.")
        try:
            asset = read_snapshot(item.get("snapshot"))
        except (MediaError, OSError, ValueError) as error:
            name = Path(str(item.get("filename") or "file")).name[:120]
            raise MediaError("SNAPSHOT_MISSING", f"Reference {index+1} ({name}): restore input/h3_writer_media or replace it.") from error
        if asset.get("mode") != "Reference" or item.get("type", asset.get("type")) != asset.get("type"):
            raise MediaError("INVALID_SNAPSHOT", "The saved media type changed. Restore the original snapshot.")
        validate_capacity("Reference", assets, asset.get("type"))
        # Identity belongs to the slot, not the materialized copy or its filename.
        identity = item.get("id", asset["id"])
        if not isinstance(identity, str) or not re.fullmatch("[a-zA-Z0-9_-]{1,80}", identity) or identity in ids:
            raise MediaError("INVALID_SNAPSHOT", "Invalid or duplicate reference ID.")
        ids.add(identity)
        asset["id"] = identity
        assets.append(asset)
    STORE._renumber(assets, "Reference")
    return assets


def restore_tray(items):
    assets = validate_items(items)
    session_id = str(uuid4())
    restored = []
    try:
        for item, asset in zip(items, assets):
            key = item["snapshot"]
            target = CACHE_ROOT / session_id / str(uuid4())
            # The editor can overwrite or remove its files. Never link back into a snapshot.
            asset = _copy_asset(asset, tray_root() / key, target)
            asset.update(session_id=session_id, _tray_snapshot=key, _tray_revision=asset.get("content_revision", 0))
            restored.append(asset)
        STORE.sessions[session_id] = restored
        STORE.touch(session_id)
        return {"session_id": session_id, "assets": STORE.list(session_id)}
    except BaseException:
        STORE.clear(session_id)
        raise


_MAX_VIDEO_FRAMES = 363


def _frame_capacity(width, height):
    # Snapshot before allocation. Include swap as VideoHelperSuite does.
    try:
        import psutil
        available = psutil.virtual_memory().available + psutil.swap_memory().free
    except (ImportError, OSError, NotImplementedError):
        return _MAX_VIDEO_FRAMES
    return min(_MAX_VIDEO_FRAMES, max(0, available // (width * height * 3 * 4)))


def _video_tensor(path):
    """Stream the 24 fps filter into one CPU batch, without stacking two more copies."""
    import av
    import numpy as np
    import torch

    with av.open(path) as container:
        stream = container.streams.video[0]
        graph = av.filter.Graph()
        source = graph.add_buffer(template=stream)
        fps = graph.add("fps", "fps=24")
        sink = graph.add("buffersink")
        source.link_to(fps)
        fps.link_to(sink)
        graph.configure()

        def frames():
            for frame in container.decode(video=0):
                source.push(frame)
                yield from drain()
            source.push(None)
            yield from drain()

        def drain():
            while True:
                try:
                    yield sink.pull()
                except (av.error.BlockingIOError, av.error.EOFError):
                    return

        # Duration is only a sizing hint. VFR, offsets and a delayed final
        # frame can change the true count, which always comes from the filter.
        estimate = round(stream.duration * stream.time_base * 24) if stream.duration and stream.time_base else 0
        count = 0
        for frame in frames():
            if count >= _MAX_VIDEO_FRAMES:
                raise ValueError("Reference video is longer than 15 seconds.")
            if not count:
                shape = (frame.height, frame.width, 3)
                capacity = _frame_capacity(frame.width, frame.height)
            if count >= capacity:
                raise MemoryError("Video frame batch exceeds available memory.")
            if not count:
                batch = np.empty((min(capacity, max(1, estimate or 48)), *shape), dtype=np.float32)
            elif count == len(batch):
                batch.resize((min(capacity, count + 48), *shape))
            if (frame.height, frame.width) != shape[:2]:
                raise ValueError("Reference video changes resolution. Convert it to a fixed size first.")
            batch[count] = frame.to_ndarray(format="rgb24")
            count += 1
        if not count:
            raise ValueError("Reference video contains no frames.")
        batch.resize((count, *shape))
        return torch.from_numpy(batch).div_(255)


def media_outputs(assets, video_mask=0b111):
    groups = {"image": [], "video": [], "audio": []}
    for asset in assets:
        if asset.get("status") == "needs_edit":
            raise ValueError("Trim reference clips to 2–15 seconds and Apply before running.")
        path = asset.get("_edited_path") or asset["_original_path"]
        kind = asset["type"]
        if kind == "image":
            import numpy as np
            import torch
            from PIL import Image, ImageOps
            with Image.open(path) as image:
                value = torch.from_numpy(np.asarray(ImageOps.exif_transpose(image).convert("RGB")).copy()).float().div_(255).unsqueeze(0)
        elif kind == "video":
            index = len(groups[kind])
            try:
                value = _video_tensor(path) if video_mask & (1 << index) else None
            except MemoryError as error:
                raise ValueError(f"Video {index + 1} needs more system RAM. Trim the clip or reduce its resolution.") from error
        else:
            from comfy_extras.nodes_audio import load
            waveform, sample_rate = load(path)
            value = {"waveform": waveform.unsqueeze(0), "sample_rate": sample_rate}
        groups[kind].append(value)
    outputs = []
    for kind, limit in (("image", 9), ("video", 3), ("audio", 3)):
        outputs.extend(groups[kind] + [None] * (limit - len(groups[kind])))
    return tuple(outputs)
