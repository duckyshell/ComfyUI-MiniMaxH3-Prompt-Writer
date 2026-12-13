import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from PIL import Image

from backend import media
from backend.workspaces import BookError, BookStore, RevisionConflict


class BookTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.book = BookStore(self.root / "profile")
        self.sid = str(uuid4())
        self.store = media.MediaStore()
        cap = patch.object(media, "CACHE_ROOT", self.root / "temp")
        cap.start()
        self.addCleanup(cap.stop)

    def picture(self, color="teal"):
        aid = str(uuid4())
        path = media.CACHE_ROOT / self.sid / aid / "original.png"
        path.parent.mkdir(parents=True)
        Image.new("RGB", (480, 360), color).save(path)
        view = self.store.add(self.sid, "Reference", path.name, "image/png", path)
        keys = self.book.pin([self.store.get(self.sid, aid)])
        return {**view, "version_key": keys[aid]}

    def write(self, refs, revision=0, **extra):
        return self.book.commit(revision, {"version": 2, "tabs": refs, **extra}, str(uuid4()))

    def test_restore_preserves_bytes_and_order_after_restart(self):
        first, second = self.picture(), self.picture("red")
        expected = Path(self.store.get(self.sid, second["id"])["_original_path"]).read_bytes()
        self.write([second, first])
        self.store.clear(self.sid)
        restored = BookStore(self.book.root)
        sid, assets = restored.materialize(restored.read()["book"]["tabs"])
        self.assertEqual(assets[0]["id"], second["id"])
        self.assertEqual(assets[1]["reference"], "<Picture 2>")
        self.assertEqual(Path(assets[0]["_original_path"]).read_bytes(), expected)
        self.assertNotEqual(sid, self.sid)

    def test_duplicate_sources_and_committed_edits_are_independent(self):
        first = self.picture()
        source_count = len(list(self.book.blobs.iterdir()))
        self.picture()
        self.assertEqual(len(list(self.book.blobs.iterdir())), source_count)
        original = self.store.get(self.sid, first["id"])
        target = Path(original["_original_path"]).with_name("edit.png")
        Image.new("RGB", (120, 80)).save(target)
        original.update(_edited_path=str(target), content_revision=1, edit={"crop": [0, 0, 120, 80]})
        edited = {**first, "version_key": self.book.pin([original])[first["id"]]}
        self.write([edited], saved=[first], undo=[first], jobs=[first])
        self.book.collect(force=True)
        self.assertNotIn("_edited_path", self.book.materialize([first])[1][0])
        sid, items = self.book.materialize([edited])
        self.assertEqual(Path(items[0]["_edited_path"]).read_bytes(), target.read_bytes())
        self.write([], 1, saved=[first])
        self.assertTrue(Path(items[0]["_edited_path"]).exists())
        self.assertEqual(len(list(self.book.blobs.iterdir())), source_count)
        self.assertTrue(target.exists())

    def test_missing_source_retains_slot_and_cannot_be_submitted(self):
        first, second = self.picture(), self.picture("orange")
        self.write([first, second])
        key = self.book._version(first["version_key"])["files"]["_original_path"][0]
        (self.book.blobs / key).unlink()
        sid, assets = self.book.materialize([first, second])
        self.assertEqual(assets[0]["status"], "missing")
        self.assertEqual(assets[1]["reference"], "<Picture 2>")
        self.store.sessions[sid] = assets
        with self.assertRaises(media.MediaError):
            self.store.manifest(sid, "Reference")
        with self.assertRaises(BookError):
            self.book.materialize([first, second], frozen=True)

    def test_atomic_conflicts_and_no_secrets(self):
        first = self.picture()
        self.write([first])
        original = self.book.document.read_bytes()
        with self.assertRaises(RevisionConflict):
            self.write([], 0)
        with self.assertRaises(BookError):
            self.write([], 1, connection={"api_key": "do not persist"})
        with patch("backend.workspaces.os.replace", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self.write([], 1)
        self.assertEqual(self.book.document.read_bytes(), original)
        self.assertTrue(self.book.materialize([first])[1])

    def test_no_client_paths_or_mixed_asset_versions(self):
        first = self.picture()
        for row in [dict(first, id="../source"), dict(first, version_key="../book.json"), dict(first, id=str(uuid4()))]:
            with self.assertRaises(ValueError):
                self.book.materialize([row])

    def test_request_user_and_browser_profile_have_distinct_storage_roots(self):
        from types import SimpleNamespace
        from backend.workspaces import profile_root
        server = SimpleNamespace(user_manager=SimpleNamespace(get_request_user_id=lambda request: request))
        with patch("backend.workspaces.folder_paths.get_system_user_directory", create=True, return_value=self.root):
            a = profile_root("one", server, self.sid)
            b = profile_root("two", server, self.sid)
            c = profile_root("one", server, str(uuid4()))
            self.assertEqual(len({a, b, c}), 3)
            self.assertTrue(all(path.is_relative_to(self.root) for path in (a, b, c)))
            with self.assertRaises(ValueError):
                profile_root("one", server, "../other")

    def test_retry_after_lost_response_and_cleanup_respect_every_live_owner(self):
        ref = self.picture()
        token = str(uuid4())
        body = {"version": 2, "jobs": [ref]}
        self.assertEqual(self.book.commit(0, body, token), self.book.commit(0, body, token))
        for rev, owner in enumerate(("undo", "recent", "saved"), 1):
            self.write([], rev, **{owner: [ref]})
            self.picture("red")
            self.book.collect(force=True)
            self.assertEqual([x.name for x in self.book.versions.iterdir()], [ref["version_key"]])
            self.assertTrue(self.book.materialize([ref])[1])
        self.write([], 4)
        self.book.collect(force=True)
        self.assertFalse(list(self.book.blobs.iterdir()))
