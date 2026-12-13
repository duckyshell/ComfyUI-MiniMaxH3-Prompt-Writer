"""Local-only workspace API shared by ComfyUI and Standalone."""

from __future__ import annotations

import asyncio
import hashlib
import shutil
from uuid import UUID

import folder_paths
from aiohttp import web
from server import PromptServer

from . import media, writer_media
from .writer_storage import node_bytes
from .workspaces import BookError, BookStore, RevisionConflict, profile_root


def register_workspace_routes(routes, host):
    @routes.post("/h3studio/workspace")
    async def workspace(request):
        body = await host._json_body(request) or {}
        try:
            book = BookStore(profile_root(request, PromptServer.instance, body["profile"]))
            action = body["action"]
            if action == "read":
                result = await asyncio.to_thread(book.read)
                result["epoch"] = host.WRITER_EPOCH
                result["scope"] = hashlib.sha256(str(book.root).encode()).hexdigest()[:32]
            elif action == "write":
                result = await asyncio.to_thread(book.commit, body["revision"], body["book"], body["token"])
            elif action == "storage":
                freed = await asyncio.to_thread(book.collect, force=True) if body.get("clean") is True else 0
                result = {"bytes": await asyncio.to_thread(book.size), "freed": freed}
                if callable(getattr(folder_paths, "get_input_directory", None)):
                    try:
                        result["node_bytes"] = await asyncio.to_thread(node_bytes, writer_media.tray_root())
                    except OSError:
                        result["node_bytes"] = None  # Do not hide or block ordinary Writer data.
            elif action == "preview":
                path, suffix = await asyncio.to_thread(book.preview, body["key"])
                return web.FileResponse(path, headers={"Content-Type": "image/png" if suffix == ".png" else "image/jpeg"})
            elif action == "restore":
                frozen = body.get("frozen") is True
                (sid, assets), cancelled = await host._run_thread_worker(
                    book.materialize, body["assets"], frozen=frozen,
                )
                if cancelled:
                    await asyncio.to_thread(shutil.rmtree, media.CACHE_ROOT / sid, ignore_errors=True)
                    raise cancelled
                media.STORE.sessions[sid] = assets
                media.STORE.touch(sid)
                if frozen:
                    host.FROZEN_SESSIONS.add(sid)
                result = {"session_id": sid, "assets": media.STORE.list(sid), "epoch": host.WRITER_EPOCH}
            elif action in {"pin", "release"}:
                sid = str(UUID(body["session_id"]))
                if not host._claim_media_mutation(sid):
                    return host._error("GENERATION_BUSY", "Writer media is busy. Try again shortly.", status=409)
                try:
                    if action == "release":
                        host.FROZEN_SESSIONS.discard(sid)
                        for key in list(host.GENERATION_CACHE):
                            if key[0] == sid:
                                host._invalidate_generation_cache(*key)
                        media.STORE.sessions.pop(sid, None)
                        media.STORE.last_accessed.pop(sid, None)
                        await host._run_thread_worker(shutil.rmtree, media.CACHE_ROOT / sid, ignore_errors=True)
                        result = {"released": True}
                    else:
                        assets = [media.STORE.get(sid, str(UUID(aid))) for aid in body["ids"]]
                        keys, cancelled = await host._run_thread_worker(book.pin, assets)
                        host._propagate_worker_cancellation(cancelled)
                        for asset in assets:
                            asset["version_key"] = keys[asset["id"]]
                        result = {"keys": keys}
                finally:
                    host._release_media_mutation()
            else:
                raise BookError("Unknown Writer storage operation.")
            return web.json_response(result, headers={"Cache-Control": "no-store"})
        except media.MediaError as error:
            return host._media_error(error)
        except RevisionConflict as error:
            return host._error("WORKSPACE_CONFLICT", str(error), status=409, details={"reason": "revision"})
        except BookError as error:
            return host._error("WORKSPACE_CONFLICT", str(error), status=409)
        except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
            return host._error("INVALID_WORKSPACE", "Invalid Writer data. The previous copy was kept.", status=400)
        except OSError:
            return host._error("WORKSPACE_IO", "Could not read or write local media. Check free space and folder permissions.", status=507)
