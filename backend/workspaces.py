"""Local Writer books. JSON references immutable versions, never live session paths.

Only the media store can mint a version. The browser sends identities and order,
not file paths. A reopened version gets a private, disposable session so existing
editor, sampling, inference and workflow code still see ordinary Writer assets.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import threading
import time
from pathlib import Path
from uuid import UUID, uuid4

import folder_paths

from . import media

_LOCK = threading.RLock()
_DIGEST = re.compile(r"[0-9a-f]{64}")
_PATHS = ("_original_path", "_edited_path", "_preview_path", "_prepared_path", "_contact_sheet_path")
GRACE = 3600  # pin -> commit gap, including an abruptly closed browser


class BookError(ValueError):
    pass


class RevisionConflict(BookError):
    """A different window committed changes to this profile."""


def profile_root(request, server, profile):
    """The host, not a path or username in the request body, selects the user."""
    manager = getattr(server, "user_manager", None)
    user = manager.get_request_user_id(request) if manager else "default"
    getter = getattr(folder_paths, "get_system_user_directory", None)
    root = Path(getter("h3writer")) if getter else Path(folder_paths.get_user_directory()) / "__h3writer"
    return root / hashlib.sha256(user.encode()).hexdigest()[:20] / str(UUID(profile))


def digest(path):
    out = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            out.update(chunk)
    return out.hexdigest()


def _encode(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def _atomic(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(uuid4().hex + ".tmp")
    try:
        with tmp.open("xb") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _link(source, target):
    # All mutations on a Writer asset produce new files, never in-place writes.
    try:
        os.link(source, target)
    except OSError:
        # e.g. ComfyUI's --temp-directory is on another volume.
        shutil.copyfile(source, target)


def _refs(obj):
    if isinstance(obj, dict):
        if "version_key" in obj:
            key = obj["version_key"]
            if not isinstance(key, str) or not _DIGEST.fullmatch(key):
                raise BookError("A reference has not been saved yet.")
            yield key
        for key, value in obj.items():
            if key.lower() in {"api_key", "apikey", "connection_id", "authorization", "password", "token", "secret"}:
                raise BookError("Connection credentials cannot be included in a Writer book.")
            yield from _refs(value)
    elif isinstance(obj, list):
        for value in obj:
            yield from _refs(value)


class BookStore:
    def __init__(self, root):
        self.root = Path(root)
        self.document = self.root / "book.json"
        self.versions = self.root / "versions"
        self.blobs = self.root / "objects"

    def read(self):
        try:
            return json.loads(self.document.read_bytes())
        except FileNotFoundError:
            return {"revision": 0, "book": None}
        except (ValueError, UnicodeError) as error:
            raise BookError("The Writer book is damaged. It was kept on disk; saving is paused.") from error

    def commit(self, revision, book, token):
        with _LOCK:
            current = self.read()
            if token and current.get("token") == token:
                return {"revision": current["revision"]}  # response was lost
            if revision != current["revision"]:
                raise RevisionConflict("A newer copy is open. Your edits are still here. Export text before reloading.")
            if not isinstance(book, dict) or book.get("version") != 2:
                raise BookError("Unexpected Writer book version.")
            before = set(_refs(current["book"]))
            after = set(_refs(book))
            for key in after - before:
                if not (self.versions / key).is_file():
                    raise BookError("A media version is missing. Relink it before saving.")
            body = _encode({"revision": revision + 1, "token": str(UUID(token)), "book": book})
            if len(body) > 16 * 1024 * 1024:
                raise BookError("Writer text storage is full. Export older drafts and remove unused entries.")
            _atomic(self.document, body)
            if before - after or revision % 40 == 0:
                try:
                    self.collect(after, released=before - after)
                except OSError:
                    pass  # Commit succeeded. An open file may defer reclamation on Windows.
            return {"revision": revision + 1}

    def _object(self, source, directory):
        path = Path(source).resolve()
        path.relative_to(directory)
        key = digest(path)
        target = self.blobs / key
        size = path.stat().st_size
        if not target.is_file() or target.stat().st_size != size:
            tmp = target.with_name(uuid4().hex + ".tmp")
            try:
                _link(path, tmp)
                os.replace(tmp, target)
            finally:
                tmp.unlink(missing_ok=True)
        return [key, size, path.suffix]

    def pin(self, assets):
        with _LOCK:
            self.versions.mkdir(parents=True, exist_ok=True)
            self.blobs.mkdir(parents=True, exist_ok=True)
            keys = {}
            for asset in assets:
                original = Path(asset["_original_path"]).resolve()
                directory = original.parent
                directory.relative_to(media.CACHE_ROOT.resolve() / str(UUID(asset["session_id"])))
                data = {k: v for k, v in asset.items() if not k.startswith("_") and k not in {
                    "session_id", "reference", "version_key",
                }}
                data["_source_revision"] = asset.get("_source_revision", 0)
                data["files"] = {k: self._object(asset[k], directory) for k in _PATHS if asset.get(k)}
                data["frames"] = [[f["timestamp"], self._object(f["path"], directory)]
                                  for f in asset.get("_frames", [])]
                payload = _encode(data)
                key = hashlib.sha256(payload).hexdigest()
                _atomic(self.versions / key, payload)
                keys[asset["id"]] = key
            return keys

    def _version(self, key):
        if not isinstance(key, str) or not _DIGEST.fullmatch(key):
            raise BookError("Invalid media version.")
        payload = (self.versions / key).read_bytes()
        if hashlib.sha256(payload).hexdigest() != key:
            raise OSError("Invalid media metadata")
        return json.loads(payload)

    def preview(self, key):
        entry = self._version(key)["files"]["_preview_path"]
        return self.blobs / entry[0], entry[2]

    def _restore(self, entry, folder, prefix):
        key, size, suffix = entry
        if not _DIGEST.fullmatch(key) or not re.fullmatch(r"(?:\.[\w-]{1,15})?", suffix):
            raise BookError("Invalid file descriptor.")
        obj = self.blobs / key
        if not obj.is_file() or obj.stat().st_size != size:
            raise FileNotFoundError(key)
        destination = folder / (prefix + suffix)
        _link(obj, destination)
        return str(destination)

    def materialize(self, items, *, frozen=False):
        if not isinstance(items, list) or len(items) > 40:
            raise BookError("Invalid media list.")
        sid = str(uuid4())
        root = media.CACHE_ROOT / sid
        assets = []
        seen = set()
        try:
            with _LOCK:
                for item in items:
                    aid = str(UUID(item["id"]))
                    if aid in seen:
                        raise BookError("Repeated asset in this tab.")
                    seen.add(aid)
                    folder = root / aid
                    folder.mkdir(parents=True)
                    key = item["version_key"]
                    try:
                        data = self._version(key)
                        if data["id"] != aid:
                            raise BookError("This media version belongs to a different asset.")
                        files, frames = data.pop("files"), data.pop("frames")
                        for k, obj in files.items():
                            data[k] = self._restore(obj, folder, k.strip("_"))
                        data["_frames"] = [
                            {"timestamp": stamp, "path": self._restore(obj, folder, f"frame{i}")}
                            for i, (stamp, obj) in enumerate(frames)
                        ]
                    except (FileNotFoundError, json.JSONDecodeError):
                        if frozen:
                            raise BookError("A source is missing. Replace it before generation.") from None
                        data = {
                            "id": aid, "mode": item["mode"], "type": item["type"],
                            "filename": str(item["filename"])[:256], "status": "missing",
                            "_original_path": str(folder / "missing"),
                        }
                    media.validate_capacity(data["mode"], assets, data["type"])
                    data.update(session_id=sid, version_key=key)
                    assets.append(data)
                for mode in {a["mode"] for a in assets}:
                    media.MediaStore._renumber(assets, mode)
            return sid, assets
        except BaseException:
            shutil.rmtree(root, ignore_errors=True)
            raise

    def collect(self, keep=None, *, released=(), force=False):
        """Mark/sweep only this profile's store; never follow user filenames."""
        with _LOCK:
            if keep is None:
                keep = set(_refs(self.read()["book"]))
            cutoff = time.time() - GRACE
            live, unused, removed = set(), [], 0
            for path in self.versions.glob("*"):
                if not _DIGEST.fullmatch(path.name):
                    continue
                if path.name not in keep and (force or path.name in released or path.stat().st_mtime < cutoff):
                    unused.append(path)
                    continue
                try:
                    meta = self._version(path.name)
                except (ValueError, OSError):
                    return 0  # Do not destroy the only recoverable copy.
                live.update(entry[0] for entry in meta["files"].values())
                live.update(frame[1][0] for frame in meta["frames"])
            for path in unused:
                path.unlink(missing_ok=True)
            for path in self.blobs.glob("*"):
                if _DIGEST.fullmatch(path.name) and path.name not in live:
                    if force or unused or path.stat().st_mtime < cutoff:
                        removed += path.stat().st_size
                        path.unlink(missing_ok=True)
            for folder in (self.root, self.versions, self.blobs):
                for tmp in folder.glob("*.tmp"):
                    if tmp.stat().st_mtime < cutoff:
                        tmp.unlink(missing_ok=True)
            return removed

    def size(self):
        with _LOCK:
            return sum(path.stat().st_size for path in self.root.rglob("*") if path.is_file())
