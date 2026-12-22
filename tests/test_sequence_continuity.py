import json
import unittest

from backend.models.contract import ModelError
from backend.h3_pipeline import _messages
from backend.sequence_repair import assemble_repair
from backend.sequence import assemble_chunk, timeline
from backend.sequence_continuity import (boundary, localize_neighbor, mark_sustained_runs, recent_states,
                                         repeated_neighbor, same_media, split_continuity)
from backend.sequence_plan import assemble_plan, parse_plan
from backend.sequence_routes import run_sequence
from tests import test_sequence as fixtures


SOUND = "overall_soundscape: Quiet footsteps on gravel.\n\nnon_diegetic_music: N/A"
PROMPT = ("integrated_multimodal_description: [Shot 1] A young man wearing a dark green coat walks "
          "along a narrow winding path through the thick mist. The camera follows at a steady distance.\n\n" + SOUND)
NOTE = "Green coat, walking into fog, camera following from behind."
TAG = f"<continuity>{NOTE}</continuity>"


class ContinuityTests(unittest.TestCase):
    def test_text_planner_does_not_inherit_the_representative_chunks_images(self):
        state = fixtures.draft()
        item = assemble_plan(state, fixtures.body(state), [0, 1, 2], timeline(state))
        plan = dict(context_tokens=65536, max_output_tokens=2048)
        _, plain = _messages(item, {}, "", plan, len)
        mixed = dict(plan, estimated_visual_tokens=6000, vision_budget_applied=True,
                     visual_token_details=[{"tokens": 6000}])
        _, shared = _messages(item, {}, "", mixed, len)
        self.assertEqual(shared, plain)
        self.assertEqual(shared["estimated_visual_tokens"], 0)

    def test_tight_context_only_omits_the_redundant_reminder(self):
        state = fixtures.draft()
        state["brief"] = "At 00:05.000 she turns. Repeat this action every ten seconds."
        state["chunks"][0]["prompt"] = PROMPT
        step = dict(progression="Repeat the turn", ending="Facing the door")
        item = assemble_chunk(state, 1, fixtures.body(state), {}, {1: step})
        full = item["messages"][-1]["content"]
        start, end = item["optional_reminder"]
        self.assertIn("Write the development", full[start:end])
        def build(limit):
            return _messages(item, {}, "", dict(context_tokens=limit, max_output_tokens=2048), len)
        messages, info = build(100000)
        self.assertEqual(messages[-1]["content"][-1]["text"], full)
        need = info["estimated_input_tokens"] + info["reserved_output_tokens"]
        messages, info = build(need - 3)
        actual = messages[-1]["content"][-1]["text"]
        self.assertEqual(actual, full[:start] + full[end:])
        for value in (state["brief"], PROMPT, "Honor explicit camera", "conversion example", step["progression"], step["ending"]):
            self.assertIn(value, actual)
        self.assertEqual(info["debug_input_sequence"][-1]["parts"][-1]["text"], actual)
        self.assertEqual(info["estimated_input_tokens"] + info["reserved_output_tokens"], need - (end - start))
        with self.assertRaises(ModelError) as error:
            build(need - (end - start) - 1)
        self.assertEqual(error.exception.code, "CONTEXT_BUDGET_EXCEEDED")
        repair = assemble_repair(item, PROMPT, ModelError("INVALID", "invalid", {}))
        self.assertNotIn("optional_reminder", repair)

    def test_trailer_is_private_and_optional(self):
        for sep in ("\n", " "):
            self.assertEqual(split_continuity(PROMPT + sep + TAG), (PROMPT, NOTE))
        fenced = "```text\n" + PROMPT
        self.assertEqual(split_continuity(fenced + "\n" + TAG + "\n```"), (fenced + "\n```", NOTE))
        for value in (PROMPT, PROMPT + f' "{TAG}"', PROMPT.replace("young", f"<d>{TAG}</d>")):
            self.assertEqual(split_continuity(value), (value, None))
        self.assertEqual(split_continuity(PROMPT + "\n<continuity>unfinished"), (PROMPT, None))

    def test_protect_rich_prompts_and_keep_actual_sound(self):
        self.assertEqual(boundary(PROMPT, NOTE), NOTE + "\n" + SOUND)
        for marker in ('"Hello"', "<d>Hello</d>", "00:02.500", "[Shot 2]", "<Picture 1>"):
            value = PROMPT.replace("young", marker)
            self.assertIsNone(boundary(value, NOTE))
            self.assertFalse(repeated_neighbor(value, value))
        for note in (None, {}, "", "x" * 650, "00:02.500 " + NOTE, NOTE + "<Audio 1>"):
            self.assertIsNone(boundary(PROMPT, note))

    def test_history_is_local_bounded_and_stops_at_gaps(self):
        notes = {i: f"state {i}\n{SOUND}" for i in range(5)}
        context = recent_states(notes, 5, PROMPT)
        self.assertNotIn("state 1", context)
        self.assertLess(context.index("state 2"), context.index("state 4"))
        self.assertEqual(context.count(SOUND), 1)
        del notes[3]
        self.assertNotIn("state 2", recent_states(notes, 5, PROMPT))
        self.assertEqual(recent_states(notes, 4, PROMPT), PROMPT)

    def test_marker_cannot_replace_required_progression(self):
        raw = json.dumps({"steps": [{"progression": "[continue]", "ending": "walking"}]})
        with self.assertRaises(ModelError):
            parse_plan(raw, 1, mark_continuations=True)

    def test_identical_audio_is_not_a_duplicate(self):
        self.assertFalse(repeated_neighbor(PROMPT, "Birds in a park.\n" + SOUND))
        self.assertTrue(repeated_neighbor(PROMPT, PROMPT.replace("distance.", "distance. Trees pass.")))

    def test_regenerate_uses_only_matching_neighbors(self):
        state = fixtures.draft()
        other = "A bird flies overhead.\n" + SOUND
        for c, text in zip(state["chunks"], [PROMPT, PROMPT, other]):
            c["prompt"] = text
        request = dict(fixtures.body(state), action="generate", chunk_id="c1")
        self.assertTrue(assemble_plan(state, request, [1], timeline(state))["boundary_notes"])
        step = dict(progression="Walk", ending="Still walking", before=NOTE, after=NOTE)
        raw = json.dumps(dict(steps=[step]))
        with self.assertRaises(ModelError):
            parse_plan(raw, 1)
        plan = {1: parse_plan(raw, 1, boundary_notes=True)[0]}
        text = assemble_chunk(state, 1, request, {}, plan)["messages"][-1]["content"]
        self.assertIn(NOTE, text)
        self.assertNotIn(PROMPT, text)
        self.assertIn(other, text)
        del step["before"]
        self.assertIn(PROMPT, assemble_chunk(state, 1, request, {}, {1: step})["messages"][-1]["content"])

    def test_opt_out_for_refine_directed_small_budgets_and_nonadjacent_targets(self):
        for reason in ("refine", "directions", "budget", "gap"):
            state = fixtures.draft()
            request = fixtures.body(state)
            if reason == "directions":
                for c in state["chunks"]:
                    c["instruction"] = "Hold"
            elif reason == "refine":
                request.update(action="refine", instruction="Slow down")
            elif reason == "budget":
                request["generation_budget"] = 512
            targets = [0, 2] if reason == "gap" else [0, 1]
            item = assemble_plan(state, request, targets, timeline(state))
            self.assertFalse(item["mark_continuations"], reason)
            self.assertNotIn("[continue]", item["messages"][-1]["content"])


REFERENCE = (
    "subject_definitions:\n<Subject 1> in a green coat from <Picture 1>.\n\n"
    "summary:\n[reference generation] Walks along a path.\n\n"
    "retention_analysis:\n<Subject 1> (appears in [Shot 1]) keeps the coat.\n\n"
    "detailed_description:\nA cold foggy morning.\n[Shot 1] <Subject 1> walks down a narrow path "
    "through thick, low fog as the camera follows at a steady distance from behind.\n\n" + SOUND
)


class MediaContinuityTests(unittest.TestCase):
    def setUp(self):
        self.state = fixtures.draft(5)
        self.state.update(first="f", last="l", references=["a", "b"])
        self.body = fixtures.body(self.state)
        self.media = {}
        for key in ("a", "b", "c", "f", "l"):
            asset = dict(id=key, type="image", filename=key+".png", content_url="/media/"+key,
                         content_revision=1, prepared_width=512, prepared_height=512)
            self.media[key] = dict(asset=asset, public=asset.copy(), uri="bytes-" + key)
        self.steps = {i: dict(progression="Walk", ending="Still walking", sustained=True) for i in range(5)}

    def test_endpoint_is_verbatim_but_interior_event_keeps_entire_prompt(self):
        ending = "By 00:10.000, her right hand rests on the red door."
        timed = REFERENCE.replace("\n\n" + SOUND, " " + ending + "\n\n" + SOUND)
        self.assertIn(ending, boundary(timed, NOTE, 10))
        self.assertTrue(repeated_neighbor(timed, timed, 10, 10))
        self.assertIsNone(boundary(timed, NOTE, 12))
        self.assertIsNone(boundary(timed.replace("fog", "fog at 00:03.000"), NOTE, 10))

    def test_changed_media_scope_does_not_change_literals(self):
        text = '<Picture 1> <Subject 2> says <d>Read <Picture 1></d> and "<Audio 1>".'
        self.assertEqual(localize_neighbor(text),
                         '(neighbor picture 1) (neighbor subject 2) says <d>Read <Picture 1></d> and "<Audio 1>".')

    def test_unmarked_plans_need_a_run_with_stable_media_and_no_timed_changes(self):
        def steps():
            return {i: dict(progression="Walk slowly along the path", ending="Walking along the path")
                    for i in range(5)}
        plan = steps()
        mark_sustained_runs(plan, self.state)
        self.assertEqual([i for i in plan if plan[i].get("sustained")], [2, 3])
        for condition in ("gap", "direction", "time", "change", "media"):
            state = fixtures.draft(3)
            plan = {i: steps()[i] for i in range(3)}
            if condition == "gap":
                del plan[1]
            elif condition == "direction":
                state["chunks"][1]["instruction"] = "Hold still."
            elif condition == "time":
                plan[1]["progression"] += " at 12 seconds"
            elif condition == "change":
                plan[1]["ending"] = "Seated at a desk"
            else:
                state["chunks"][1]["additions"] = ["a"]
            mark_sustained_runs(plan, state)
            self.assertFalse(any(s.get("sustained") for s in plan.values()), condition)

    def test_compare_action_not_reference_boilerplate(self):
        self.assertTrue(repeated_neighbor(REFERENCE, REFERENCE.replace("Walks along", "Continues down")))
        self.assertFalse(repeated_neighbor(REFERENCE, REFERENCE.split("[Shot 1] <")[0] + "[Shot 1] Stops.\n" + SOUND))
        note = "<Subject 1> is still walking through the mist in a green coat."
        self.assertEqual(split_continuity(REFERENCE + "\n" + TAG.replace(NOTE, note)), (REFERENCE, note))
        context = boundary(REFERENCE, note)
        for part in ("<Picture 1>", "keeps the coat", "A cold foggy morning.", note, SOUND):
            self.assertIn(part, context)
        self.assertNotIn("narrow path", context)
        self.assertIsNone(boundary(REFERENCE, note.replace("Subject 1", "Subject 2")))
        for marker in ('"Wait!"', "00:02.500", "[Shot 2]", "<d>Wait!</d>"):
            self.assertIsNone(boundary(REFERENCE.replace("low fog", marker), note))

    def test_notes_are_local_to_stable_runs_and_leave_actual_media_intact(self):
        for i in range(5):
            item = assemble_chunk(self.state, i, self.body, self.media, self.steps)
            base = assemble_chunk(self.state, i, self.body, self.media)
            self.assertEqual(item["request_note"], i in (1, 2))
            self.assertEqual(item["input"], base["input"])
            self.assertEqual(item["media_inputs"], base["media_inputs"])
        self.assertTrue(assemble_plan(self.state, self.body, list(range(5)), timeline(self.state))["mark_continuations"])
        self.assertFalse(assemble_plan(self.state, self.body, [0, 1], timeline(self.state))["mark_continuations"])

    def test_reordered_or_replaced_files_keep_full_neighbor_on_regenerate(self):
        for c in self.state["chunks"]:
            c["prompt"] = REFERENCE
        self.body.update(action="generate", chunk_id="c2")
        self.steps[2].update(before=NOTE, after=NOTE)
        for additions in (["b", "a"], ["a", "c"]):
            self.state["chunks"][1].update(exclusions=["a", "b"], additions=additions)
            self.assertFalse(same_media(self.state, 1, 2))
            item = assemble_chunk(self.state, 2, self.body, self.media, self.steps)
            text = item["messages"][-1]["content"]
            self.assertIn(localize_neighbor(REFERENCE), text.split("</preceding_clip>")[0])
            self.assertNotIn("<Picture 1>", text.split("<preceding_clip>")[1].split("</preceding_clip>")[0])
            self.assertNotIn(REFERENCE, text.split("<following_clip>")[-1])
            self.assertIn(NOTE, text)

    def test_compact_reference_and_old_instructions(self):
        self.state.update(outputFormat="compact", instructions="My saved instructions. Preserve the rain.")
        prompt = PROMPT.split("[Shot 1] ")[1].replace("A young man", "The man in <Picture 1>")
        self.assertTrue(repeated_neighbor(prompt, prompt))
        self.assertEqual(boundary(prompt, NOTE), NOTE + "\n" + SOUND)
        item = assemble_chunk(self.state, 1, self.body, self.media, self.steps)
        self.assertIn(self.state["instructions"], item["messages"][-1]["content"])
        self.assertIn("clothing, prop locations", item["messages"][-1]["content"])
        self.assertTrue(item["request_note"])

    def test_completed_events_keep_their_own_timeline(self):
        timed = REFERENCE.replace("low fog", "low fog at 00:04.000")
        self.state["chunks"][1]["prompt"] = timed
        item = assemble_chunk(self.state, 2, self.body, self.media, self.steps)
        text = item["messages"][-1]["content"]
        self.assertIn(timed, text)
        self.assertIn("already ended at global 20s", text)
        self.assertIn("Do not copy its timeline", text)

    def test_single_clip_with_both_frames_stays_unchanged(self):
        state = fixtures.draft(1)
        state.update(first="f", last="l")
        item = assemble_chunk(state, 0, fixtures.body(state), self.media)
        self.assertEqual(item["input"]["mode"], "FL2VA")
        self.assertFalse(item["request_note"])
        self.assertEqual([x["asset_id"] for x in item["media_inputs"]], ["f", "l"])


class SequenceOperationTests(unittest.IsolatedAsyncioTestCase):
    async def test_no_retry_or_draft_mutation_and_fallback_for_missing_note(self):
        for trailer in ("", "\n" + TAG):
            fixture = fixtures.SequenceBatchTests()
            services, calls, _, _ = fixture.services()
            worker = services._run_thread_worker
            events = []

            async def emit(event):
                if event["type"] == "chunk":
                    events.append(event)

            async def generate(fn, *args, **kwargs):
                result, cancel = await worker(fn, *args, **kwargs)
                if fn.__name__ == "generate":
                    if args[1].get("sequence_stage") == "plan":
                        result["prompt"] = result["prompt"].replace("move 1", "[continue] move 1")
                    else:
                        result["prompt"] = PROMPT + (trailer if len(calls) == 1 else "")
                return result, cancel

            services._run_thread_worker = generate
            request = fixtures.body()
            await run_sequence(request, services, emit)
            self.assertEqual(request, fixtures.body())
            self.assertEqual(len(fixture.plan_calls), 1)
            self.assertEqual(len(calls), 3)
            self.assertEqual([e["prompt"] for e in events], [PROMPT] * 3)
            self.assertEqual([item["request_note"] for _, item, _ in calls], [True, False, False])
            second = calls[1][1]["messages"][-1]["content"]
            self.assertIn("T2VA has no input images", second)
            self.assertNotIn("exact frame alignment", second)
            self.assertNotIn("[continue]", second)
            self.assertIn(NOTE if trailer else PROMPT, second)
            self.assertIn(PROMPT, calls[2][1]["messages"][-1]["content"])
