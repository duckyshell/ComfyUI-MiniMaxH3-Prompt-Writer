"""Sharing is confined to finalized, immutable node media. No persistent index."""
from __future__ import annotations

import os
import re
import shutil
import stat
from collections import defaultdict


def ordinary(path):
    # DirEntry.stat() may not report a usable inode on Windows. Skip junctions,
    # symbolic links and special files; never index a tree outside this store.
    info = path.lstat()
    if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        return None
    return info if stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode) else None


def _files(root, published=False):
    if not root.exists():
        return
    if not ordinary(root):
        raise OSError("Node media folder is not local.")
    stack = [root]
    while stack:
        folder = stack.pop()
        try:
            children = list(folder.iterdir())
        except FileNotFoundError:
            continue  # A staging directory was atomically published during a size check.
        for path in children:
            try:
                info = ordinary(path)
                if not info:
                    continue
                if stat.S_ISDIR(info.st_mode):
                    if published and folder == root:
                        if not re.fullmatch("[0-9a-f]{64}", path.name):
                            continue
                        manifest = ordinary(path / "asset.json")
                        if not manifest or not stat.S_ISREG(manifest.st_mode):
                            continue
                    stack.append(path)
                elif not published or (folder != root and path.name != "asset.json"):
                    yield path, info
            except FileNotFoundError:
                continue  # A concurrent export might have completed.


def node_bytes(root):
    """File payload bytes, counting hard links once (not OS block rounding)."""
    seen, total = set(), 0
    for _, info in _files(root):
        if info.st_ino and info.st_nlink > 1:
            identity = info.st_dev, info.st_ino
            if identity in seen:
                continue
            seen.add(identity)
        total += info.st_size
    return total


def _identical(source, candidate):
    with open(source, "rb") as src, candidate.open("rb") as other:
        while True:
            block = src.read(1024 * 1024)
            if block != other.read(1024 * 1024):
                return False
            if not block:
                return True


class SnapshotFiles:
    """One size index per export. Compare every byte before reusing a file."""
    def __init__(self, root):
        self.sizes = defaultdict(list)
        self.seen = set()
        self._index(root, published=True)

    def _index(self, folder, published=False):
        try:
            for path, info in _files(folder, published):
                # Never treat miscellaneous user files as an immutable asset.
                if not re.fullmatch(r"(?:original|edited|preview|prepared|frame_\d+|motion_contact_sheet|audio)\.[a-zA-Z0-9]+", path.name):
                    continue
                if info.st_ino:
                    identity = info.st_dev, info.st_ino
                    if identity in self.seen:
                        continue
                    self.seen.add(identity)
                self.sizes[info.st_size].append(path)
        except OSError:
            pass  # Sharing is optional, including on read-restricted volumes.

    def published(self, target):
        self._index(target)

    def copy(self, source, destination):
        for peer in self.sizes[os.stat(source).st_size]:
            try:
                info = ordinary(peer)
                if (not info or not stat.S_ISREG(info.st_mode) or peer.resolve() != peer.absolute()
                        or not _identical(source, peer)):
                    continue
                # The mutable source is never linked, only the published peer.
                os.link(peer, destination)
                return
            except (OSError, NotImplementedError, RuntimeError):
                break  # Unsupported filesystem, link limit or changed peer.
        shutil.copyfile(source, destination)
