import asyncio
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.writer_storage import node_bytes
from backend import assembly, media, writer_media as media_tray, writer_node as writer


class WriterMediaTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.store = media.MediaStore()
        for target, name, value in [(media_tray, "CACHE_ROOT", self.root / "temp"),
                                     (media, "CACHE_ROOT", self.root / "temp"),
                                     (media_tray, "STORE", self.store),
                                     (media_tray, "tray_root", lambda: self.root / "input" / "h3_writer_media")]:
            patcher = patch.object(target, name, value); patcher.start(); self.addCleanup(patcher.stop)
        source = self.root / "temp" / "session" / "picture"
        source.mkdir(parents=True)
        (source / "original.png").write_bytes(b"original")
        (source / "edited.png").write_bytes(b"edited")
        self.store.sessions["session"] = [{"id":"picture", "session_id":"session", "mode":"Reference", "type":"image",
            "filename":"picture.png", "reference":"<Picture 1>", "content_revision":1,
            "_original_path":str(source / "original.png"), "_edited_path":str(source / "edited.png"),
            "edit":{"crop":{"x":0,"y":0,"width":0.5,"height":1}}, "width":100,"height":200}]

    def test_disconnected_video_preserves_slot_order_and_reports_ram_errors(self):
        clips = [{"type":"video", "_original_path":name} for name in ("a","b","c")]
        with patch.object(media_tray,"_video_tensor",side_effect=lambda path:path) as decode:
            self.assertEqual(media_tray.media_outputs(clips, 2)[9:12], (None,"b",None))
            decode.assert_called_once_with("b")
            self.assertEqual(media_tray.media_outputs(clips)[9:12], ("a","b","c"))
            decode.side_effect = MemoryError()
            with self.assertRaisesRegex(ValueError, "Video 3.*RAM"):
                media_tray.media_outputs(clips, 4)

    def test_snapshots_survive_session_clear_and_restore_original_and_edit(self):
        items = media_tray.export_tray("session")
        self.store.clear("session")
        restored = media_tray.restore_tray(items)
        asset = self.store.assets(restored["session_id"])[0]
        self.assertEqual(Path(asset["_original_path"]).read_bytes(), b"original")
        self.assertEqual(Path(asset["_edited_path"]).read_bytes(), b"edited")
        self.assertEqual(asset["reference"], "<Picture 1>")
        self.assertEqual(asset["edit"]["crop"]["width"], 0.5)
        self.assertEqual(media_tray.export_tray(restored["session_id"])[0]["snapshot"], items[0]["snapshot"])

    def test_revised_media_gets_new_snapshot_without_changing_old_workflows(self):
        first = media_tray.export_tray("session")[0]
        asset = self.store.assets("session")[0]
        asset["content_revision"] += 1
        Path(asset["_edited_path"]).write_bytes(b"new edit")
        second = media_tray.export_tray("session")[0]
        self.assertNotEqual(first["snapshot"], second["snapshot"])
        self.assertEqual(Path(media_tray.read_snapshot(first["snapshot"])["_edited_path"]).read_bytes(), b"edited")

    def test_repeat_and_crop_only_share_published_bytes_and_each_directory_is_portable(self):
        def paths(row):
            saved = media_tray.read_snapshot(row["snapshot"])
            return [Path(saved[k]) for k in ("_original_path", "_edited_path")]

        first = media_tray.export_tray("session")[0]
        original, edited = paths(first)
        asset = self.store.assets("session")[0]
        self.assertFalse(original.samefile(asset["_original_path"]))
        # A second drop has its own identity even when both media files match.
        self.store.sessions["session"].append({**asset, "id":"second"})
        duplicate = media_tray.export_tray("session")[1]
        self.assertNotEqual(first["snapshot"], duplicate["snapshot"])
        if not original.samefile(paths(duplicate)[0]):
            try:
                os.link(original, self.root / "link-probe")
            except OSError:
                self.skipTest("Hard links unavailable")
            self.fail("Failed to reuse matching payload")
        self.assertTrue(edited.samefile(paths(duplicate)[1]))
        restored = media_tray.restore_tray([duplicate])["session_id"]
        copy = self.store.assets(restored)[0]
        self.assertFalse(original.samefile(copy["_original_path"]))
        self.assertFalse(edited.samefile(copy["_edited_path"]))
        Path(copy["_edited_path"]).write_bytes(b"change")  # same size, different bytes
        copy["content_revision"] += 1
        cropped = media_tray.export_tray(restored)[0]
        shared, changed = paths(cropped)
        self.assertTrue(shared.samefile(original))
        self.assertFalse(changed.samefile(edited))
        self.assertEqual(changed.read_bytes(), b"change")
        self.assertEqual(edited.read_bytes(), b"edited")
        root = media_tray.tray_root()
        manifests = sum(p.stat().st_size for p in root.glob("*/asset.json"))
        self.assertEqual(node_bytes(root), manifests + len(b"originaleditedchange"))

        portable = self.root / "other-install"
        key = cropped["snapshot"]
        shutil.copytree(root / key, portable / key)
        with patch.object(media_tray, "tray_root", return_value=portable):
            original_copy, changed_copy = paths(cropped)
            self.assertFalse(original_copy.samefile(original))
            self.assertEqual((original_copy.read_bytes(), changed_copy.read_bytes()), (b"original", b"change"))
            media_tray.restore_tray([cropped])

    def test_unsupported_links_fall_back_to_independent_files(self):
        first = media_tray.export_tray("session")[0]
        self.store.assets("session")[0]["content_revision"] += 1
        with patch("os.link", side_effect=OSError("No hard links")) as link:
            second = media_tray.export_tray("session")[0]
        self.assertTrue(link.called)
        root = media_tray.tray_root()
        originals = [root / item["snapshot"] / "original.png" for item in (first, second)]
        self.assertFalse(originals[0].samefile(originals[1]))
        self.assertEqual(originals[1].read_bytes(), b"original")
        self.assertEqual(node_bytes(root), sum(p.stat().st_size for p in root.rglob("*") if p.is_file()))

    def test_unpublished_or_linked_files_are_not_reuse_candidates(self):
        root = media_tray.tray_root()
        self.assertEqual(node_bytes(root), 0)
        staging = root / "unfinished"
        staging.mkdir(parents=True)
        peer = staging / "original.png"
        peer.write_bytes(b"original")
        first = media_tray.export_tray("session")[0]
        self.assertFalse((root / first["snapshot"] / peer.name).samefile(peer))
        # Even in a valid published folder, do not share an unrelated file.
        folder = root / first["snapshot"]
        (folder / "notes.txt").write_bytes(b"mynotes")
        asset = self.store.assets("session")[0]
        Path(asset["_edited_path"]).write_bytes(b"mynotes")
        asset["content_revision"] += 1
        second = media_tray.export_tray("session")[0]
        self.assertFalse((root / second["snapshot"] / "edited.png").samefile(folder / "notes.txt"))
        usage = node_bytes(root)
        try:
            (root / "external").symlink_to(self.root / "temp", target_is_directory=True)
        except (NotImplementedError, OSError):
            return
        self.assertEqual(node_bytes(root), usage)

    def test_snapshot_paths_cannot_escape_input_directory(self):
        with self.assertRaises(media.MediaError):
            media_tray.read_snapshot("../../private")
        item = media_tray.export_tray("session")[0]
        path = media_tray.tray_root() / item["snapshot"] / "asset.json"
        asset = json.loads(path.read_text())
        asset["_original_path"] = "../../outside.png"
        path.write_text(json.dumps(asset))
        with self.assertRaises(media.MediaError):
            media_tray.read_snapshot(item["snapshot"])

    def test_limits_and_missing_files_fail_before_output(self):
        item = media_tray.export_tray("session")[0]
        with self.assertRaises(media.MediaError):
            media_tray.validate_items([item] * 10)
        Path(media_tray.read_snapshot(item["snapshot"])["_original_path"]).unlink()
        with self.assertRaises(media.MediaError):
            media_tray.restore_tray([item])

    def test_deleted_or_duplicated_slots_do_not_inherit_tags(self):
        item = media_tray.export_tray("session")[0]
        self.assertRaises(media.MediaError, media_tray.validate_items, [item, item])
        assets = media_tray.validate_items([{**item, "id":"other"}, item])
        self.assertEqual([(a["id"], a["reference"]) for a in assets],
                         [("other", "<Picture 1>"), ("picture", "<Picture 2>")])
        self.assertRaises(media.MediaError, media_tray.validate_items, [{**item, "type":"audio"}])
        self.assertRaises(media.MediaError, media_tray.validate_items, [{**item, "id":"../../untrusted"}])

    def test_nested_files_not_referenced_by_metadata_are_not_archived(self):
        source = Path(self.store.assets("session")[0]["_original_path"]).parent
        (source / "unrelated.txt").write_text("extra")
        item = media_tray.export_tray("session")[0]
        target = media_tray.tray_root() / item["snapshot"]
        self.assertFalse((target / "unrelated.txt").exists())
        self.assertNotIn(str(source), (target / "asset.json").read_text())
        self.assertNotIn("session_id", json.dumps(item))

    def test_edited_snapshot_is_a_copy_even_for_the_same_asset(self):
        old = media_tray.export_tray("session")
        restored = media_tray.restore_tray(old)["session_id"]
        asset = self.store.assets(restored)[0]
        Path(asset["_edited_path"]).write_bytes(b"second")
        asset["content_revision"] += 1
        new = media_tray.export_tray(restored)
        self.store.clear(restored)
        self.assertNotEqual(new[0]["snapshot"], old[0]["snapshot"])
        for items, expected in ((old, b"edited"), (new, b"second")):
            saved = media_tray.validate_items(items)[0]
            self.assertEqual(Path(saved["_edited_path"]).read_bytes(), expected)


class WriterInstructionTests(unittest.TestCase):
    def setUp(self):
        self.store = media.MediaStore()
        patcher = patch.object(assembly, "STORE", self.store)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.session = media.parse_session_id(None)

    def inputs(self, total, profile, mode):
        photos = [{"id": str(i), "type": "image", "session_id": self.session, "mode": "Reference",
                   "reference": f"<Picture {i}>", "filename": f"image{i}.png"} for i in range(1, total+1)]
        self.store.sessions[self.session] = photos
        return {"mode": mode, "node_instructions": profile, "node_asset_ids": [a["id"] for a in photos],
                "duration_seconds": 6, "aspect_ratio": "16:9", "session_id": self.session, "creative_brief": "Fly"}

    def test_instruction_mode_and_old_graph_contract(self):
        default = writer.H3WriterMediaTray.INPUT_TYPES()["required"]["media_state"][1]["default"]
        self.assertEqual(writer.parse_state(default)["instructions"], "standard")
        with self.assertRaisesRegex(ValueError, "Standard or Reference"):
            writer.parse_state({"instructions": "unknown"})
        for n, mode in enumerate(("T2VA", "I2VA", "FL2VA")):
            photos = [{"type": "image"}] * n
            self.assertEqual(assembly.node_instruction_mode(None, photos), "Reference" if n else "T2VA")
            self.assertEqual(assembly.node_instruction_mode("standard", photos), mode)
            self.assertEqual(assembly.node_instruction_mode("reference", photos), "Reference")

    def test_standard_projects_frame_labels_without_reassigning_reference_storage(self):
        for n, (mode, labels) in enumerate([("T2VA", []), ("I2VA", ["Start image"]),
                                            ("FL2VA", ["First frame", "Last frame"])]):
            body = self.inputs(n, "standard", mode)
            original = self.store.list(self.session)
            result = assembly.assemble_request(body)
            reference = assembly.assemble_request({**body, "mode": "Reference", "node_instructions": "reference"})
            self.assertNotEqual(result["system_prompt"], reference["system_prompt"])
            self.assertEqual(result["guide"]["id"], "base")
            self.assertEqual(reference["guide"]["id"], "reference")
            self.assertEqual([x["reference"] for x in result["media_inputs"]], labels)
            for request in (result, reference):
                self.assertEqual([x["asset_id"] for x in request["media_inputs"]], body["node_asset_ids"])
            self.assertEqual(self.store.list(self.session), original)

    def test_linked_refinement_uses_current_frames_and_brief_not_cached_context(self):
        body = self.inputs(2, "standard", "FL2VA")
        body.update(instruction="Start with <Picture 1>", current_prompt="Earlier",
                    creative_brief="Land on <Picture 2>", system_prompt_override="Node only")
        revision = assembly.assemble_refinement(body, {**body, "creative_brief": "Obsolete"})
        self.assertEqual(revision["input"]["creative_brief"], body["creative_brief"])
        self.assertEqual(revision["media_inputs"], [])
        self.assertEqual(revision["system_prompt"]["content"], "Node only")
        text = revision["messages"][-1]["content"]
        self.assertIn("First frame: image1.png (image, tagged <Picture 1>", text)
        self.assertIn("Last frame: image2.png (image, tagged <Picture 2>", text)

    def test_stale_media_order_incompatible_profile_or_missing_tag_fails_closed(self):
        body = self.inputs(2, "standard", "FL2VA")
        for update in ({"mode": "Reference"}, {"node_asset_ids": ["2", "1"]},
                       {"node_asset_ids": ["1"]}, {"creative_brief": "Look like <Picture 3>"}):
            with self.assertRaises(assembly.AssemblyError):
                assembly.assemble_request({**body, **update})
        self.store.sessions[self.session][0]["status"] = "needs_edit"
        with self.assertRaisesRegex(assembly.AssemblyError, "Trim"):
            assembly.assemble_request(body)


class WriterContractTests(unittest.IsolatedAsyncioTestCase):
    async def test_invalid_standard_blocks_auto_before_provider_but_keeps_manual_outputs(self):
        for assets in ([{"type": "audio"}], [{"type": "video"}], [{"type": "image"}] * 3):
            state = {"instructions": "standard"}
            with patch.object(writer, "checked_media", return_value=assets), \
                 patch.object(writer, "media_outputs", return_value=("kept",)), \
                 patch.object(writer, "resolve_model") as resolve:
                result = await writer.H3WriterMediaTray().load(state, "scene", "Manual", 1280, 720)
                self.assertEqual(result["result"][:4], ("Manual", 1280, 720, "kept"))
                with self.assertRaisesRegex(assembly.AssemblyError, "Standard accepts"):
                    await writer.H3WriterMediaTray().load({**state, "prompt_mode": "auto"}, "scene", "", 1280, 720)
                resolve.assert_not_called()

    async def test_old_graph_manual_is_literal_and_has_all_ports(self):
        node = writer.H3WriterMediaTray()
        self.assertEqual(tuple(node.INPUT_TYPES()["required"]), ("media_state","brief","prompt_text","width","height"))
        self.assertEqual(len(node.RETURN_TYPES), 19)
        self.assertEqual(node.RETURN_NAMES[3:6], ("picture_1", "picture_2", "picture_3"))
        self.assertEqual(node.RETURN_NAMES[12:], ("video_1", "video_2", "video_3", "audio_1", "audio_2", "audio_3", "length"))
        text = "Preview\n{literal|text} \u2713"
        with patch.object(writer, "generate_from_snapshot") as generate:
            output = await node.load('{"version":1,"items":[]}', "not used", text, 1344, 768)
            generate.assert_not_called()
        self.assertEqual(output["result"], (text, 1344, 768) + (None,) * 15 + (124,))
        self.assertEqual(writer.target_ratio(1344, 768), "16:9")
        self.assertEqual(writer.target_ratio(768, 1344), "9:16")

    async def test_last_result_is_literal_and_never_uses_manual_or_model_as_a_fallback(self):
        node = writer.H3WriterMediaTray()
        raw = {"version":2, "items":[], "prompt_mode":"last", "seconds":15}
        literal = "  [Shot 1]\n{storm|sun} \u2713  "
        with patch.object(writer, "generate_from_snapshot") as generate:
            result = await node.load({**raw, "last_prompt":literal}, "new brief", "my text", 1280, 720)
            self.assertEqual(result["result"], (literal, 1280, 720) + (None,) * 15 + (362,))
            self.assertFalse(result["ui"])
            for bad in (None, {}, "", "  ", "<Missing Picture 1>"):
                with self.assertRaises(ValueError):
                    await node.load({**raw, "last_prompt":bad}, "new brief", "my text", 1280, 720)
            with self.assertRaises(ValueError):
                await node.load(raw, "", "my text", 1280, 720)
            generate.assert_not_called()

    async def test_auto_reports_its_own_inputs_and_propagates_errors(self):
        node = writer.H3WriterMediaTray()
        raw = '{"version":2,"items":[],"prompt_mode":"auto","seconds":10}'
        with patch.object(writer, "generate_from_snapshot", return_value="result") as generate:
            output = await node.load(raw, "brief", "manual", 1344, 768)
            generate.assert_awaited_once()
        self.assertEqual(output["result"][0], "result")
        self.assertEqual(output["result"][-1], 243)
        self.assertEqual(output["ui"]["h3_origin"], [raw, "brief", 1344, 768])
        with patch.object(writer, "generate_from_snapshot", side_effect=ValueError("not connected")):
            with self.assertRaisesRegex(ValueError, "not connected"):
                await node.load(raw, "brief", "manual", 1344, 768)

    async def test_regeneration_is_an_explicit_auto_only_execution_policy(self):
        node = writer.H3WriterMediaTray()
        base = {"version":2, "items":[], "prompt_mode":"auto", "seed":101}
        active = {**base, "regenerate_each_run":True}
        raw = json.dumps(active)
        self.assertNotEqual(node.IS_CHANGED(raw), node.IS_CHANGED(raw))
        with patch.object(writer, "randbelow", side_effect=[123, 456]) as seed, \
             patch.object(writer, "generate_from_snapshot", return_value="result") as generate:
            for expected in (123, 456):
                output = await node.load(raw, "brief", "mine", 1344, 768)
                self.assertEqual(generate.await_args.args[0]["seed"], expected)
                self.assertEqual(output["ui"]["h3_origin"], [raw, "brief", 1344, 768])
            for flag in (None, False, "true", 1):
                old = {**base, "regenerate_each_run":flag} if flag is not None else base
                self.assertIs(node.IS_CHANGED(old), False)
                await node.load(old, "brief", "mine", 1344, 768)
                self.assertEqual(generate.await_args.args[0]["seed"], 101)
            generate.reset_mock()
            for source, literal in (("manual", "mine"), ("last", "saved")):
                data = {**active, "prompt_mode":source, "last_prompt":"saved"}
                self.assertIs(node.IS_CHANGED(data), False)
                result = await node.load(data, "brief", "mine", 1344, 768)
                self.assertEqual(result["result"][0], literal)
            generate.assert_not_called()
            self.assertEqual(seed.call_count, 2)

    async def test_duration_migration_matches_h3_length_and_auto_request(self):
        node = writer.H3WriterMediaTray()
        for seconds, length in ((1, 39), (5, 124), (14, 345), (15, 362), (16, 362), (20, 362)):
            for saved in (
                {"version": 1, "items": [], "generation": {"request": {"duration_seconds": seconds}}},
                {"version": 2, "items": [], "seconds": seconds},
            ):
                raw = json.dumps(saved)
                self.assertEqual(writer.parse_state(saved)["seconds"], min(seconds, 15))
                self.assertEqual(json.dumps(saved), raw)
                output = await node.load(raw, "", "unchanged", 1280, 720)
                self.assertEqual(output["result"][:3], ("unchanged", 1280, 720))
                self.assertEqual(output["result"][-1], length)
        raw = '{"version":2,"items":[],"prompt_mode":"auto","seconds":20}'
        with patch.object(writer, "generate_from_snapshot", return_value="result") as generate:
            output = await node.load(raw, "brief", "manual", 1344, 768)
        self.assertEqual(generate.await_args.args[0]["seconds"], 15)
        self.assertEqual(output["result"][-1], 362)
        self.assertEqual(output["ui"]["h3_origin"][0], raw)

    async def test_incomplete_or_invalid_snapshot_never_runs(self):
        for state in ({"pending": True}, {"version":3}, {"seconds":21}, {"seconds":True}, {"prompt_mode":"unexpected"}):
            with self.assertRaises(ValueError):
                await writer.H3WriterMediaTray().load(json.dumps({"items":[], **state}), "", "", 1344, 768)
        with self.assertRaisesRegex(ValueError, "missing references"):
            await writer.H3WriterMediaTray().load('{"items":[]}', "", "<Missing Video 2>", 1344, 768)

    async def test_providers_are_bound_by_local_selection_only(self):
        with patch.object(writer, "_models", writer.OrderedDict()):
            variants = [
                {"family":"gguf", "selected_projector":"models/projector"},
                {"family":"external", "endpoint":"http://127.0.0.1:8004", "remote_model":"id"},
                {"family":"ollama", "endpoint":"http://127.0.0.1:11434", "remote_model":"id"},
                {"family":"api", "api_connection_id":"local-ref", "remote_model":"id"},
            ]
            keys = [writer.remember_model({**m, "id":"id", "name":"Name"})["writer_key"] for m in variants]
            self.assertEqual(len(set(keys)), 4)
            self.assertEqual(writer.resolve_model(keys[-1])["api_provider"]["connection_id"], "local-ref")
            state = {"system_prompts":{"standard":"Local instruction", "reference":"Not applicable"},
                     "generation":{"key":keys[-1], "options":{"api_provider":{"connection_id":"untrusted"},
                     "ollama_host":"not-an-endpoint", "thinking":False}}}
            with patch("backend.routes.generate_prompt", return_value={"prompt":"ok"}) as generate:
                result = await writer.generate_from_snapshot(state, [], "scene", 1344, 768)
                self.assertEqual(result, "ok")
                payload = generate.await_args.args[0]
                self.assertEqual(payload["api_provider"]["connection_id"], "local-ref")
                self.assertEqual(payload["mode"], "T2VA")
                self.assertEqual(payload["system_prompt_override"], "Local instruction")
                self.assertNotIn("ollama_host", payload)

    async def test_saved_writer_profile_bound_at_submission_without_private_text_in_graph(self):
        default = writer.H3WriterMediaTray.INPUT_TYPES()["required"]["media_state"][1]["default"]
        self.assertEqual(writer.parse_state(default)["system_source"], "writer")
        key = writer.remember_model({"family":"gguf","id":"fixture"})
        model = key["writer_key"]
        state = {"system_source":"writer","generation":{"key":model},"seconds":5}
        with patch.object(writer, "_instructions", writer.OrderedDict()), \
                patch("backend.routes.generate_prompt",return_value={"prompt":"ok"}) as generate:
            first = writer.remember_instructions("standard", model, "Private A")
            self.assertEqual(first, writer.remember_instructions("standard", model, "Private A"))
            second = writer.remember_instructions("standard", model, "Private B")
            self.assertNotEqual(first, second)
            self.assertNotEqual(first, writer.remember_instructions("reference", model, "Private A"))
            for k, expected in ((second,"Private B"),(first,"Private A"),("builtin",None)):
                request = {**state, "system_key":k}
                self.assertNotIn("Private",json.dumps(request))
                await writer.generate_from_snapshot(request, [], "test", 1344, 768)
                self.assertEqual(generate.await_args.args[0]["system_prompt_override"], expected)
            for stale in (state, {**state,"system_key":"missing"}, {**state,"instructions":"reference","system_key":first}):
                with self.assertRaisesRegex(ValueError, "Writer instructions unavailable"):
                    await writer.generate_from_snapshot(stale, [], "test", 1344, 768)
            self.assertEqual(generate.await_count, 3)
            self.assertIsNone(writer.instruction_override({}, "standard", model))
            with self.assertRaisesRegex(ValueError, "instructions unavailable"):
                writer.instruction_override({**state,"system_key":first}, "standard", "other")

    async def test_first_auto_run_without_a_model_points_to_the_picker(self):
        state = {"items": [], "prompt_mode": "auto", "system_source": "writer",
                 "instructions": "standard", "generation": None}
        with patch.object(writer, "resolve_model") as resolve:
            with self.assertRaisesRegex(ValueError, "Choose a prompt model"):
                await writer.generate_from_snapshot(state, [], "A full brief", 1344, 768)
            resolve.assert_not_called()

    async def _manual(self, action, operation):
        from backend.routes import writer_node_action
        from types import SimpleNamespace
        from unittest.mock import AsyncMock

        body = {"operation": operation, "state": {"version": 2, "items": []},
                "brief": "A tree", "width": 640, "height": 480}
        return await writer_node_action(SimpleNamespace(match_info={"action": action}, json=AsyncMock(return_value=body)))

    async def test_manual_generation_is_exclusive_and_cancelled_only_by_owner(self):
        from backend import routes
        from uuid import uuid4

        key, other = str(uuid4()), str(uuid4())
        started, draining, finish = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def generate(*args):
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                draining.set()
                await finish.wait()

        async def cancel(owner):
            result = await self._manual("cancel", owner)
            return json.loads(result.text)["cancelled"]

        with patch.object(routes, "generate_from_snapshot", side_effect=generate), patch.object(routes, "checked_media", return_value=[]) as media:
            task = asyncio.create_task(self._manual("generate", key))
            try:
                await asyncio.wait_for(started.wait(), 3)
                self.assertEqual((await self._manual("generate", other)).status, 409)
                self.assertFalse(await cancel(other))
                self.assertTrue(await cancel(key))
                await asyncio.wait_for(draining.wait(), 3)
                self.assertFalse(await cancel(key))
                self.assertEqual((await self._manual("generate", other)).status, 409)
                media.assert_called_once()
            finally:
                finish.set()
                result = await asyncio.wait_for(task, 3)
            self.assertEqual(result.status, 499)
            self.assertFalse(await cancel(key))
            self.assertIsNone(routes.MANUAL_GENERATION)

    async def test_manual_slot_released_after_error_and_success(self):
        from backend import routes
        from uuid import uuid4

        with patch.object(routes, "checked_media", side_effect=[ValueError("Invalid media"), [], []]), \
             patch.object(routes, "generate_from_snapshot", side_effect=[ValueError("Bad model"), "Ready"]):
            for expected in [400, 400, 200]:
                result = await self._manual("generate", str(uuid4()))
                self.assertEqual(result.status, expected, result.text)
                self.assertIsNone(routes.MANUAL_GENERATION)
            self.assertEqual(json.loads(result.text), {"prompt": "Ready"})
