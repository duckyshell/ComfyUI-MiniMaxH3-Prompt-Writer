"""Exercise the same metadata read protocol as SaveImage and Video Combine."""
import asyncio
import copy
import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from backend import writer_receipts as png
from backend import writer_node as writer


class Eager:
    pass


class Lazy:
    def check_lazy_status(self):
        return []


def graph(brief, writer_id="1", h3_id="323:132", saver="153"):
    raw = json.dumps({"items": [], "prompt_mode": "auto", "instructions": "standard"})
    fields = dict(media_state=raw, brief=brief, prompt_text="Keep this.", width=1344, height=768)
    node = {"id": 1, "type": "H3WriterMediaTray", "widgets_values": list(fields.values()),
            "properties": {"h3_auto_prompt": "prior", "h3_result_stale": True}}
    return {
        "prompt": {
            writer_id: {"class_type": "H3WriterMediaTray", "inputs": fields},
            h3_id: {"class_type": "MiniMaxH3ImageToVideo", "inputs": {"prompt": [writer_id, 0]}},
            "4": {"class_type": "BasicGuider", "inputs": {"conditioning": [h3_id, 0]}},
            "5": {"class_type": "SamplerCustomAdvanced", "inputs": {
                "guider": ["4", 0], "latent_image": [h3_id, 1], "steps": ["6", 0]}},
            "6": {"class_type": "StepSwitch", "inputs": {}},
            saver: {"class_type": "VHS_VideoCombine", "inputs": {"images": ["5", 0]}},
        },
        "extra_data": {"extra_pnginfo": {"workflow": {"nodes": [node], "links": [[1, 1, 0, 7, 0]]}}},
    }


class WriterReceiptTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.ctx = SimpleNamespace(prompt_id=str(uuid4()), node_id="1")
        ctx = patch.object(png, "get_executing_context", return_value=self.ctx)
        ctx.start()
        self.addCleanup(ctx.stop)
        self.classes = {"BasicGuider": Eager, "SamplerCustomAdvanced": Eager, "StepSwitch": Lazy}

    def prepare(self, job):
        job = png.prepare(job, self.classes)
        self.ctx.prompt_id = job["prompt_id"]
        return job["extra_data"]["extra_pnginfo"]

    def serialize(self, info, saver="153"):
        self.ctx.node_id = saver
        return {key: json.loads(json.dumps(info[key])) for key in info}

    async def test_native_wire_same_run_cache_and_stale_preview(self):
        source = graph("First scene")
        original = copy.deepcopy(source)
        first = self.prepare(source)
        fields = source["prompt"]["1"]["inputs"]
        node = writer.H3WriterMediaTray()
        token = node.IS_CHANGED(**fields)
        actual = "Ночь\n<Picture 1> — café  "
        with patch.object(writer, "generate_from_snapshot", return_value=actual):
            out = await node.load(**fields, unique_id="1", extra_pnginfo=first)
        self.assertIs(type(out["result"][0]), str)
        self.assertEqual(out["result"][0], actual)
        self.assertEqual(source["prompt"], original["prompt"])
        self.assertEqual(first["workflow"], original["extra_data"]["extra_pnginfo"]["workflow"])
        plain = self.serialize(first, "unrelated")
        self.assertNotIn("h3_writer_v1", plain)
        saved = self.serialize(first)
        self.assertEqual(saved["h3_writer_v1"], {"writer": "1", "h3": "323:132", "saver": "153", "prompt": actual})
        self.assertEqual(saved["workflow"]["nodes"][0]["properties"], {"h3_auto_prompt": actual})
        original_wf = plain["workflow"]
        self.assertEqual(saved["workflow"]["nodes"][0]["widgets_values"], original_wf["nodes"][0]["widgets_values"])
        self.assertEqual(saved["workflow"]["links"], original_wf["links"])

        # Next request is already queued. Its Writer is never called on a cache hit.
        repeat = self.prepare(copy.deepcopy(original))
        self.ctx.node_id = "1"
        self.assertEqual(node.IS_CHANGED(**fields), token)
        self.assertEqual(self.serialize(repeat), saved)
        preview = copy.deepcopy(original)
        del preview["prompt"]["153"]
        self.prepare(preview)
        self.ctx.node_id = "1"
        self.assertEqual(node.IS_CHANGED(**fields), token, "Changing savers must not change generation")
        other = self.prepare(graph("New brief"))
        self.ctx.node_id = "1"
        self.assertNotEqual(node.IS_CHANGED(**{**fields, "brief": "New brief"}), token)
        self.assertNotIn("h3_writer_v1", self.serialize(other))

    async def test_video_wiring_changes_tensor_cache_only(self):
        node = writer.H3WriterMediaTray()
        for mode, fresh, calls in (("manual", False, 0), ("auto", False, 1), ("last", False, 0), ("auto", True, 3)):
            raw = json.dumps({"items": [{"type": "video"}], "prompt_mode": mode,
                              "last_prompt": "saved", "regenerate_each_run":fresh})
            results, keys = [], []
            with patch.object(writer, "checked_media", return_value=[]), \
                 patch.object(writer, "generate_from_snapshot", return_value="fresh") as model, \
                 patch.object(writer, "media_outputs", return_value=()) as outputs:
                for slot in (0, 12, 14):
                    job = graph(mode)
                    fields = job["prompt"]["1"]["inputs"]
                    fields["media_state"] = raw
                    job["prompt"]["view"] = {"class_type": "Preview", "inputs": {"value": ["1", slot]}}
                    info = self.prepare(job)
                    keys.append(node.IS_CHANGED(**fields))
                    results.append(await node.load(**fields, unique_id="1", extra_pnginfo=info))
                self.assertEqual(len(set(keys)), 3)
                self.assertEqual([call.args[1] for call in outputs.call_args_list], [0, 1, 4])
                self.assertEqual(model.await_count, calls)
                self.assertEqual(len({r["result"][0] for r in results}), 1)

    def test_unrelated_branch_modified_text_and_ambiguous_routes_do_not_publish(self):
        for case in ("postprocessed", "latent", "ambiguous", "lazy", "list", "disabled", "meta_batch"):
            job = graph(case)
            p = job["prompt"]
            if case == "postprocessed":
                p["323:132"]["inputs"]["prompt"] = ["7", 0]
                p["7"] = {"class_type": "TextProcessor", "inputs": {"text": ["1", 0]}}
            elif case == "latent":
                del p["5"]["inputs"]["guider"]
            elif case == "ambiguous":
                p["7"] = copy.deepcopy(p["323:132"])
                p["4"]["inputs"]["second"] = ["7", 0]
            elif case == "lazy":
                p["4"]["class_type"] = "StepSwitch"
            elif case == "list":
                p["1"]["inputs"]["brief"] = ["7", 0]
            elif case == "disabled":
                job["extra_data"]["extra_pnginfo"]["workflow"]["extra"] = {"VHS_MetadataImage": False}
            elif case == "meta_batch":
                p["153"]["inputs"]["meta_batch"] = ["7", 0]
            original = copy.deepcopy(job)
            job = png.prepare(job, self.classes)
            self.assertEqual(job["prompt"], original["prompt"])
            self.ctx.prompt_id = job.get("prompt_id")
            info = job["extra_data"]["extra_pnginfo"]
            png.publish(info, "1", "Do not attach")
            self.assertEqual(self.serialize(info), original["extra_data"]["extra_pnginfo"], case)

    def test_different_savers_get_independent_answers(self):
        job = graph("first")
        p = job["prompt"]
        p["2"] = copy.deepcopy(p["1"])
        p["2"]["inputs"]["media_state"] = json.dumps({"prompt_mode": "last", "last_prompt": "Pinned"})
        p["7"] = {"class_type": "MiniMaxH3ReferenceToVideo", "inputs": {"prompt": ["2", 0]}}
        p["8"] = {"class_type": "BasicGuider", "inputs": {"conditioning": ["7", 0]}}
        p["9"] = {"class_type": "SaveImage", "inputs": {"images": ["8", 0]}}
        info = self.prepare(job)
        png.publish(info, "1", "Fresh")
        self.assertEqual(self.serialize(info)["h3_writer_v1"]["prompt"], "Fresh")
        self.assertEqual(self.serialize(info, "9")["h3_writer_v1"]["prompt"], "Pinned")
        self.ctx.prompt_id = "different"
        self.assertNotIn("h3_writer_v1", self.serialize(info))

    def test_instance_path_does_not_overwrite_a_shared_subgraph_definition(self):
        wf = graph("test")["extra_data"]["extra_pnginfo"]["workflow"]
        nested = {"id": "set", "nodes": wf["nodes"]}
        wf.update(nodes=[{"id": 55, "type": "set"}], definitions={"subgraphs": [nested]})
        record = {"writer": "55:1", "prompt": "new"}
        copy1 = png._with_answer(wf, record)
        updated = copy1["definitions"]["subgraphs"][0]["nodes"][0]
        self.assertEqual(updated["properties"], {"h3_auto_prompt": "new"})
        self.assertEqual(nested["nodes"][0]["properties"]["h3_auto_prompt"], "prior")
        wf["nodes"].append({"id": 56, "type": "set"})
        self.assertIs(png._with_answer(wf, record), wf)

    async def test_parallel_auto_branches_wait_their_turn(self):
        active = 0

        async def generate(_state, _assets, brief, *args, **kwargs):
            nonlocal active
            active += 1
            self.assertEqual(active, 1)
            await asyncio.sleep(.01)
            active -= 1
            return brief

        async def branch(brief):
            return await writer.H3WriterMediaTray().load(**graph(brief)["prompt"]["1"]["inputs"])

        with patch.object(writer, "generate_from_snapshot", side_effect=generate):
            a, b = await asyncio.gather(branch("left"), branch("right"))
        self.assertEqual((a["result"][0], b["result"][0]), ("left", "right"))
