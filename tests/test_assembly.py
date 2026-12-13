import unittest
from unittest.mock import patch

from backend.assembly import AssemblyError, _final_contract, assemble_lyrics_request, assemble_refinement, assemble_request
from backend.system_prompts import (
    MAX_SYSTEM_PROMPT_CHARS,
    MUSIC3_LYRICS_SYSTEM_WRAPPER,
    MUSIC3_SYSTEM_WRAPPER,
    REFERENCE_SYSTEM_WRAPPER,
    SYSTEM_WRAPPER,
    SystemPromptError,
    resolve_system_prompt,
    system_prompt_for_mode,
)


class SingleClipDurationTests(unittest.TestCase):
    def test_generate_and_refine_validate_single_clip_only(self):
        session = "11111111-2222-4333-8444-555555555555"
        manifest = {"session_id": session, "mode": "T2VA", "assets": [], "valid": True}
        body = {"mode": "T2VA", "session_id": session, "aspect_ratio": "16:9",
                "creative_brief": "Wind over the grass", "current_prompt": "Green grass.", "instruction": "At dawn."}
        with patch("backend.assembly.STORE.manifest", return_value=manifest):
            for seconds in (1, 15, 16, 20, 0, float("nan"), True):
                payload = {**body, "duration_seconds": seconds}
                for operation in (assemble_request, lambda d: assemble_refinement(d, None)):
                    with self.subTest(seconds=seconds, operation=operation):
                        if type(seconds) is int and seconds in (1, 15):
                            self.assertEqual(operation(payload)["input"]["duration_seconds"], seconds)
                        else:
                            with self.assertRaises(AssemblyError) as error:
                                operation(payload)
                            self.assertEqual(error.exception.code, "INVALID_DURATION")


class ImagePromptTests(unittest.TestCase):
    def test_image_generate_and_refine_use_the_current_image_prompt(self):
        body = {"mode": "H3Image", "creative_brief": 'A green sign reading "КАФЕ".'}
        generated = assemble_request(body)
        self.assertIn(body["creative_brief"], generated["messages"][-1]["content"])
        self.assertEqual(generated["media_inputs"], [])
        self.assertIsNone(generated["input"]["duration_seconds"])
        self.assertEqual(generated["system_prompt"]["content"], system_prompt_for_mode("H3Image"))
        self.assertNotEqual(generated["system_prompt"]["content"], SYSTEM_WRAPPER)
        revised = assemble_refinement({**body, "current_prompt": "A green enamel sign.", "instruction": "Make it blue."}, None)
        for fragment in ('"КАФЕ"', "green enamel", "Make it blue"):
            self.assertIn(fragment, revised["messages"][-1]["content"])

    def test_photo_description_and_edit_select_their_guides_and_attach_the_image(self):
        source = {"id": "photo", "type": "image", "reference": "<Picture 1>",
                  "content_url": "/source", "prepared_width": 640, "prepared_height": 480}
        with patch("backend.assembly.STORE.manifest", return_value={"assets": [source], "valid": True}):
            body = {"mode": "H3Image", "image_asset_id": "photo", "creative_brief": ""}
            describe = assemble_request(body)
            self.assertIn("text-to-image", describe["messages"][0]["content"].lower())
            self.assertNotIn("## Examples", describe["messages"][0]["content"])
            self.assertIn("text alone", describe["messages"][-1]["content"])
            self.assertEqual(describe["media_inputs"][0]["visual_width"], 640)
            edit = {**body, "image_task": "edit"}
            with self.assertRaises(AssemblyError):
                assemble_request(edit)
            for item in (assemble_request({**edit, "creative_brief": "Change the glaze."}),
                         assemble_refinement({**edit, "current_prompt": "Yellow glaze.", "instruction": "Use ochre."}, None)):
                self.assertIn("reference-image edit", item["messages"][0]["content"].lower())
                self.assertEqual(item["media_inputs"][0]["asset_id"], "photo")
            with self.assertRaisesRegex(AssemblyError, "changed"):
                assemble_request({**body, "image_asset_id": "old"})

    def test_multiple_photos_keep_order_for_blank_directed_and_edit_requests(self):
        sources = [{"id": name, "type": "image", "reference": f"<Picture {index}>", "content_url": "/img"}
                   for index, name in enumerate(("scene", "palette"), start=1)]
        with patch("backend.assembly.STORE.manifest", return_value={"assets": sources}):
            body = {"mode": "H3Image", "image_asset_ids": ["scene", "palette"]}
            for task, brief in (("describe", ""), ("describe", "Only the light from <Picture 2>."),
                                ("edit", "Use the palette from <Picture 2> on <Picture 1>.")):
                result = assemble_request({**body, "image_task": task, "creative_brief": brief})
                self.assertEqual([asset["asset_id"] for asset in result["media_inputs"]], body["image_asset_ids"])
            for invalid in ({"image_asset_ids": ["palette", "scene"]}, {"image_asset_ids": ["scene"]},
                            {"creative_brief": "Use <Picture 3>."}, {"image_task": "edit"}):
                with self.assertRaises(AssemblyError):
                    assemble_request({**body, **invalid})

    def test_edit_without_a_reference_is_rejected(self):
        with self.assertRaises(AssemblyError) as error:
            assemble_request({"mode": "H3Image", "image_task": "edit", "creative_brief": "Change the glaze."})
        self.assertEqual(error.exception.code, "IMAGE_REQUIRED")

    def test_refine_edit_without_photos_keeps_workflow_labels_and_uses_only_the_current_text(self):
        body = {"mode": "H3Image", "image_task": "edit", "image_asset_ids": [],
                "creative_brief": "Old brief about a window in <Missing Picture 1>.",
                "current_prompt": "Paint the door in <Picture 1> red.", "instruction": "Use blue instead."}
        revised = assemble_refinement(body, None)
        self.assertEqual(revised["media_inputs"], [])
        message = revised["messages"][-1]["content"]
        self.assertIn(body["current_prompt"], message)
        self.assertIn(body["instruction"], message)
        self.assertNotIn("window", message)
        with self.assertRaises(AssemblyError) as error:
            assemble_refinement({**body, "current_prompt": "Edit <Missing Picture 1>."}, None)
        self.assertEqual(error.exception.code, "REFERENCE_NOT_FOUND")

    def test_image_brief_required_only_for_generation(self):
        with self.assertRaises(AssemblyError):
            assemble_request({"mode": "H3Image", "creative_brief": " "})
        result = assemble_refinement({"mode": "H3Image", "current_prompt": "A vase.", "instruction": "Use glass."}, None)
        self.assertIn("A vase.", result["messages"][-1]["content"])


class SystemPromptTests(unittest.TestCase):
    def test_music_mode_has_a_dedicated_caption_contract(self):
        self.assertEqual(system_prompt_for_mode("Music3"), MUSIC3_SYSTEM_WRAPPER)
        self.assertIn("### Global Metadata, ### Vocal Details, ### Arrangement", MUSIC3_SYSTEM_WRAPPER)
        self.assertIn("clear natural prose, not YAML", MUSIC3_SYSTEM_WRAPPER)
        self.assertIn("Never quote, paraphrase, summarize, rewrite", MUSIC3_SYSTEM_WRAPPER)
        self.assertIn("Explicit Music Brief requirements always override emotional inferences", MUSIC3_SYSTEM_WRAPPER)
        self.assertIn("Use lyric text only as secondary context", MUSIC3_SYSTEM_WRAPPER)
        self.assertIn("Do not transfer lyric-specific wording, imagery", MUSIC3_SYSTEM_WRAPPER)
        self.assertIn("unless the user explicitly requests another language", MUSIC3_SYSTEM_WRAPPER)

    def test_music_lyrics_has_a_separate_generate_and_rewrite_contract(self):
        self.assertEqual(system_prompt_for_mode("Music3Lyrics"), MUSIC3_LYRICS_SYSTEM_WRAPPER)
        self.assertIn("return only the complete lyrics text", MUSIC3_LYRICS_SYSTEM_WRAPPER)
        self.assertIn("Do not automatically translate, add rhyme", MUSIC3_LYRICS_SYSTEM_WRAPPER)

    def test_standard_modes_share_one_default(self):
        self.assertEqual(system_prompt_for_mode("T2VA"), SYSTEM_WRAPPER)
        self.assertEqual(system_prompt_for_mode("FL2VA"), SYSTEM_WRAPPER)

    def test_reference_has_its_own_default(self):
        self.assertEqual(system_prompt_for_mode("Reference"), REFERENCE_SYSTEM_WRAPPER)
        self.assertNotEqual(REFERENCE_SYSTEM_WRAPPER, SYSTEM_WRAPPER)
        self.assertIn("transfer only that role", REFERENCE_SYSTEM_WRAPPER)
        self.assertIn("must not contribute its performer identity", REFERENCE_SYSTEM_WRAPPER)
        self.assertIn("never invent or pad details solely", REFERENCE_SYSTEM_WRAPPER)
        self.assertIn("preserve user-supplied dialogue, lyrics, and visible text verbatim", REFERENCE_SYSTEM_WRAPPER)
        self.assertNotIn("never return fewer", REFERENCE_SYSTEM_WRAPPER)
        self.assertNotIn("spins", REFERENCE_SYSTEM_WRAPPER)
        self.assertNotIn("kisses", REFERENCE_SYSTEM_WRAPPER)
        self.assertNotIn("GRWM", REFERENCE_SYSTEM_WRAPPER)
        self.assertIn("unsupported subject actions, expressions, events, transitions", REFERENCE_SYSTEM_WRAPPER)

    def test_custom_prompt_fully_replaces_default(self):
        prompt, custom = resolve_system_prompt("Reference", "  Custom instruction.  ")
        self.assertEqual(prompt, "Custom instruction.")
        self.assertTrue(custom)

    def test_multilingual_input_preserves_valid_unicode_and_repairs_only_invalid_surrogates(self):
        manifest = {"session_id": "11111111-2222-4333-8444-555555555555", "mode": "T2VA", "assets": [], "valid": True}
        body = {
            "session_id": manifest["session_id"],
            "mode": "T2VA",
            "duration_seconds": 6,
            "aspect_ratio": "16:9",
            "creative_brief": "Русский 中文 العربية हिन्दी 😀 broken:\udc90",
            "system_prompt_override": "日本語 😀 invalid:\ud800",
        }

        with patch("backend.assembly.STORE.manifest", return_value=manifest):
            assembled = assemble_request(body)

        assembled_text = "\n".join(message["content"] for message in assembled["messages"])
        self.assertIn("Русский 中文 العربية हिन्दी 😀 broken:\ufffd", assembled_text)
        self.assertIn("日本語 😀 invalid:\ufffd", assembled_text)
        assembled_text.encode("utf-8")

    def test_custom_music_prompt_fully_replaces_the_builtin_contract(self):
        assembled = assemble_request({
            "session_id": "11111111-2222-4333-8444-555555555555",
            "mode": "Music3",
            "creative_brief": "A compact acoustic quartet with dry room sound.",
            "system_prompt_override": "Return a concise custom music response.",
        })
        system_messages = [message["content"] for message in assembled["messages"] if message["role"] == "system"]
        self.assertEqual(system_messages, ["Return a concise custom music response."])
        self.assertNotIn("### Global Metadata", assembled["messages"][-1]["content"])
        self.assertNotIn(MUSIC3_SYSTEM_WRAPPER, "\n".join(message["content"] for message in assembled["messages"]))

    def test_oversized_custom_prompt_is_rejected(self):
        with self.assertRaises(SystemPromptError) as raised:
            resolve_system_prompt("T2VA", "x" * (MAX_SYSTEM_PROMPT_CHARS + 1))
        self.assertEqual(raised.exception.code, "SYSTEM_PROMPT_TOO_LONG")

    def test_reference_contract_bounds_creative_completion(self):
        contract = _final_contract("Reference", "Use Video 1 only for motion. Add some music.")
        self.assertIn("every explicitly assigned reference role as exclusive", contract)
        self.assertIn("are not required", contract)
        self.assertIn("may be designed as new target content", contract)
        self.assertIn("never described as facts derived from a reference", contract)
        self.assertIn("must not create audio-reference or audio-reuse semantics", contract)
        self.assertIn("concrete visible object, character, scene, or effect", contract)
        self.assertIn("through an appropriate <Subject N>", contract)
        self.assertIn("do not automatically create a separate subject for ordinary motion transfer", contract)
        self.assertIn("non_diegetic_music must be N/A", contract)

    def test_standard_contract_does_not_invent_music(self):
        contract = _final_contract("FL2VA", "Transform cocoa into sand with no cut.")
        self.assertIn("does not explicitly request non-diegetic music", contract)
        self.assertIn("N/A for non_diegetic_music", contract)


class AssemblyReferenceManifestTests(unittest.TestCase):
    session_id = "11111111-2222-4333-8444-555555555555"

    @staticmethod
    def manifest(*assets):
        return {
            "session_id": AssemblyReferenceManifestTests.session_id,
            "mode": "Reference",
            "assets": list(assets),
            "counts": {
                kind: len([asset for asset in assets if asset["type"] == kind])
                for kind in ("image", "video", "audio")
            },
            "violations": [],
            "valid": True,
        }

    def body(self, brief="A restrained cinematic shot."):
        return {
            "session_id": self.session_id,
            "mode": "Reference",
            "duration_seconds": 6,
            "aspect_ratio": "16:9",
            "creative_brief": brief,
        }

    def test_missing_canonical_reference_is_rejected_before_inference(self):
        picture = {"id": "p", "type": "image", "filename": "p.png", "reference": "<Picture 1>", "content_url": "/p", "frames": []}
        cases = [
            (self.manifest(), "Use <Picture 1>.", "<Picture 1>"),
            (self.manifest(picture), "Use <Picture 9>.", "<Picture 9>"),
            (self.manifest(picture), "Use <Video 2>.", "<Video 2>"),
        ]
        for manifest, brief, expected in cases:
            with self.subTest(reference=expected), patch("backend.assembly.STORE.manifest", return_value=manifest):
                with self.assertRaises(AssemblyError) as raised:
                    assemble_request(self.body(brief))
                self.assertEqual(raised.exception.code, "REFERENCE_NOT_FOUND")
                self.assertEqual(raised.exception.details, {"reference": expected})
                self.assertEqual(raised.exception.message, f"{expected} doesn't exist. Add the reference or remove the tag from the Creative Brief.")

    def test_natural_language_reference_mentions_are_not_interpreted_as_tags(self):
        with patch("backend.assembly.STORE.manifest", return_value=self.manifest()):
            assembled = assemble_request(self.body("Use Picture 1, video 2, second video, второе видео, <picture 2>, and < Video 3 > as ideas."))
        self.assertEqual(assembled["media_inputs"], [])

    def test_missing_media_markers_fail_before_generate_or_refine(self):
        with patch("backend.assembly.STORE.manifest", return_value=self.manifest()):
            with self.assertRaises(AssemblyError) as error:
                assemble_request(self.body("Use <Missing Picture 1>."))
            self.assertEqual(error.exception.code, "REFERENCE_NOT_FOUND")
            for field in ("creative_brief", "current_prompt", "instruction"):
                request = {**self.body("A quiet room."), "current_prompt": "Current prompt", "instruction": "Keep the setting."}
                request[field] = "Use <Missing Picture 1>."
                with self.subTest(field=field), self.assertRaises(AssemblyError) as error:
                    assemble_refinement(request, None)
                self.assertEqual(error.exception.code, "REFERENCE_NOT_FOUND")

    def test_long_video_creative_brief_survives_generate_and_refine(self):
        brief = ("A character walks through a quiet room. " * 1000).strip()
        with patch("backend.assembly.STORE.manifest", return_value=self.manifest()):
            generated = assemble_request(self.body(brief))
            refined = assemble_refinement({**self.body(brief), "current_prompt": "Current prompt", "instruction": "Keep the setting."}, None)
        self.assertEqual(generated["input"]["creative_brief"], brief)
        self.assertEqual(refined["input"]["creative_brief"], brief)

    def test_all_manifest_assets_are_active_but_audio_bytes_are_not_attached(self):
        picture = {"id": "p", "type": "image", "filename": "p.png", "reference": "<Picture 1>", "content_url": "/p", "frames": [], "prepared_width": 1536, "prepared_height": 768}
        video = {"id": "v", "type": "video", "filename": "v.mp4", "reference": "<Video 1>", "content_url": "/v", "frames": [], "contact_sheet_width": 1152, "contact_sheet_height": 488}
        audio = {"id": "a", "type": "audio", "filename": "a.wav", "reference": "<Audio 1>", "content_url": "/a", "frames": []}
        with patch("backend.assembly.STORE.manifest", return_value=self.manifest(picture, video, audio)):
            assembled = assemble_request(self.body("Use <Picture 1>, <Video 1>, and <Audio 1>."))
        self.assertEqual([item["asset_id"] for item in assembled["media_inputs"]], ["p", "v"])
        self.assertEqual(
            [(item["visual_width"], item["visual_height"]) for item in assembled["media_inputs"]],
            [(1536, 768), (1152, 488)],
        )
        self.assertEqual([item["reference"] for item in assembled["input"]["media_manifest"]["assets"]], ["<Picture 1>", "<Video 1>", "<Audio 1>"])

        with patch("backend.assembly.STORE.manifest", return_value=self.manifest(picture, video, audio)):
            unmentioned = assemble_request(self.body("A shot whose uploaded references need no explicit enumeration."))
        self.assertEqual([item["asset_id"] for item in unmentioned["media_inputs"]], ["p", "v"])

    def test_refinement_uses_cached_task_context_without_cached_generated_prompt(self):
        picture = {"id": "p", "type": "image", "filename": "p.png", "reference": "<Picture 1>", "content_url": "/p", "frames": []}
        with patch("backend.assembly.STORE.manifest", return_value=self.manifest(picture)):
            cached = assemble_refinement(
                {**self.body("Current brief"), "current_prompt": "Manually edited prompt B", "instruction": "Make it slower."},
                {"mode": "Reference", "duration_seconds": 12, "aspect_ratio": "9:16", "creative_brief": "Original brief", "prompt": "Generated prompt A"},
            )
            fallback = assemble_refinement(
                {**self.body("Current brief"), "current_prompt": "Current prompt", "instruction": "Make it slower."},
                None,
            )
            wrong_mode_cache = assemble_refinement(
                {**self.body("Current brief"), "current_prompt": "Current prompt", "instruction": "Make it slower."},
                {"mode": "T2VA", "duration_seconds": 19, "aspect_ratio": "1:1", "creative_brief": "Wrong mode", "prompt": "Wrong pass"},
            )
        self.assertEqual((cached["input"]["duration_seconds"], cached["input"]["aspect_ratio"], cached["input"]["creative_brief"]), (12, "9:16", "Original brief"))
        self.assertEqual(cached["input"]["current_prompt"], "Manually edited prompt B")
        self.assertEqual(cached["input"]["media_manifest"], self.manifest(picture))
        self.assertEqual(cached["media_inputs"], [])
        self.assertEqual(cached["messages"][-1]["content"].count("Manually edited prompt B"), 1)
        self.assertNotIn("Generated prompt A", str(cached))
        self.assertNotIn("Cached first-pass observation", str(cached))
        self.assertEqual((fallback["input"]["duration_seconds"], fallback["input"]["aspect_ratio"], fallback["input"]["creative_brief"]), (6, "16:9", "Current brief"))
        self.assertEqual((wrong_mode_cache["input"]["duration_seconds"], wrong_mode_cache["input"]["aspect_ratio"], wrong_mode_cache["input"]["creative_brief"]), (6, "16:9", "Current brief"))

    def test_refinement_describes_structural_audio_mutability_to_the_model(self):
        picture = {"id": "p", "type": "image", "filename": "p.png", "reference": "<Picture 1>", "content_url": "/p", "frames": []}
        audio = {"id": "a", "type": "audio", "filename": "a.wav", "reference": "<Audio 1>", "content_url": "/a", "frames": []}
        body = {
            **self.body("Use <Picture 1>."),
            "current_prompt": "Current prompt with <Audio 1>.",
            "instruction": "zibble <Audio 1> frobnitz quux",
        }
        with patch("backend.assembly.STORE.manifest", return_value=self.manifest(picture, audio)):
            assembled = assemble_refinement(body, None)

        content = assembled["messages"][-1]["content"]
        self.assertIn("preserve each existing <Audio N> that is absent from the Revision instruction", content)
        self.assertIn("Each <Audio N> present in the Revision instruction is mutable", content)
        self.assertIn("follow the instruction's meaning", content)
        self.assertIn("Use only canonical reference tags listed in the current Reference manifest", content)

    def test_refinement_rejects_instruction_tag_missing_from_manifest(self):
        with patch("backend.assembly.STORE.manifest", return_value=self.manifest()):
            with self.assertRaises(AssemblyError) as raised:
                assemble_refinement({
                    **self.body("A restrained shot."),
                    "current_prompt": "Current prompt.",
                    "instruction": "zibble <Audio 1> frobnitz quux",
                }, None)

        self.assertEqual(raised.exception.code, "REFERENCE_NOT_FOUND")
        self.assertEqual(raised.exception.details, {"reference": "<Audio 1>"})
        self.assertEqual(
            raised.exception.message,
            "<Audio 1> doesn't exist. Add the reference or remove the tag from the Revision instruction.",
        )


class AssemblyMusic3Tests(unittest.TestCase):
    session_id = "11111111-2222-4333-8444-555555555555"

    def test_music_request_sends_full_lyrics_and_preserves_constraints(self):
        assembled = assemble_request({
            "session_id": self.session_id,
            "mode": "Music3",
            "creative_brief": "Instrumental desert blues at precisely 103 BPM; omit handclaps.",
            "lyrics": "[Verse]\nCopper light across the road\n[Chorus]\nThe horizon answers slowly",
        })
        self.assertEqual(assembled["input"]["lyrics"], "[Verse]\nCopper light across the road\n[Chorus]\nThe horizon answers slowly")
        self.assertEqual(assembled["media_inputs"], [])
        self.assertIn("precisely 103 BPM; omit handclaps", assembled["messages"][-1]["content"])
        self.assertIn("Lyrics:\n[Verse]\nCopper light across the road", assembled["messages"][-1]["content"])
        self.assertIn("[Chorus]\nThe horizon answers slowly", assembled["messages"][-1]["content"])

    def test_music_request_represents_empty_lyrics_without_extra_policy(self):
        assembled = assemble_request({
            "session_id": self.session_id,
            "mode": "Music3",
            "creative_brief": "Slow chamber pop with muted brass and close vocals.",
        })
        self.assertIn("Lyrics:\nNone provided.", assembled["messages"][-1]["content"])
        self.assertNotIn("do not infer vocals", assembled["messages"][-1]["content"])

    def test_music_request_preserves_full_lyrics_and_repeated_tag_order(self):
        assembled = assemble_request({
            "session_id": self.session_id,
            "mode": "Music3",
            "creative_brief": "Tense art pop that opens into a quiet ending.",
            "lyrics": "[Verse]\nFirst image\n[Chorus]\nSecond image\n[Verse]\nThird image\n[Outro - half time]\nLast image",
        })
        message = assembled["messages"][-1]["content"]
        self.assertIn("[Verse]\nFirst image\n[Chorus]\nSecond image\n[Verse]\nThird image\n[Outro - half time]\nLast image", message)

    def test_music_refine_uses_current_context_and_preserves_the_three_section_contract(self):
        assembled = assemble_refinement({
            "session_id": self.session_id,
            "mode": "Music3",
            "creative_brief": "Airy synth soul with a low lead voice.",
            "lyrics": "[Verse]\nA silver train leaves town",
            "current_prompt": "### Global Metadata\n...\n### Vocal Details\n...\n### Arrangement\n...",
            "instruction": "Let the bridge narrow to voice and electric piano.",
        }, {
            "mode": "Music3",
            "creative_brief": "Old cached brief.",
            "lyrics": "[Verse]\nOld cached Lyrics",
            "prompt": "Old cached caption",
        })
        content = assembled["messages"][-1]["content"]
        self.assertIn("Airy synth soul with a low lead voice.", content)
        self.assertIn("Lyrics:\n[Verse]\nA silver train leaves town", content)
        self.assertIn("Current caption:\n### Global Metadata", content)
        self.assertIn("Revise the current caption according to the revision instruction.", content)
        self.assertNotIn("Old cached", content)

    def test_lyrics_request_creates_or_rewrites_with_optional_brief(self):
        created = assemble_lyrics_request({
            "session_id": self.session_id,
            "mode": "Music3",
            "creative_brief": "Gentle folk with a restrained final chorus.",
            "current_lyrics": "",
            "instruction": "",
            "use_music_brief": True,
        })
        self.assertEqual(created["input"]["target"], "lyrics")
        self.assertIn("Task: Create complete new Lyrics.", created["messages"][-1]["content"])
        self.assertIn("Gentle folk with a restrained final chorus.", created["messages"][-1]["content"])

        rewritten = assemble_lyrics_request({
            "session_id": self.session_id,
            "mode": "Music3",
            "creative_brief": "This must not be sent.",
            "current_lyrics": "[Verse]\nKeep this line",
            "instruction": "Shorten the second section only.",
            "use_music_brief": False,
        })
        content = rewritten["messages"][-1]["content"]
        self.assertIn("Task: Rewrite the Current Lyrics", content)
        self.assertIn("Current Lyrics:\n[Verse]\nKeep this line", content)
        self.assertIn("Music Brief:\nNot included.", content)
        self.assertNotIn("This must not be sent.", content)

    def test_lyrics_request_requires_actionable_context(self):
        cases = [
            ({"current_lyrics": "[Verse]\nExisting", "instruction": "", "use_music_brief": True}, "INSTRUCTION_REQUIRED"),
            ({"current_lyrics": "", "instruction": "", "use_music_brief": False}, "LYRICS_REQUEST_EMPTY"),
        ]
        for fields, expected in cases:
            with self.subTest(code=expected), self.assertRaises(AssemblyError) as raised:
                assemble_lyrics_request({
                    "session_id": self.session_id,
                    "mode": "Music3",
                    "creative_brief": "Available brief.",
                    **fields,
                })
            self.assertEqual(raised.exception.code, expected)

    def test_custom_lyrics_prompt_fully_replaces_the_builtin_contract(self):
        assembled = assemble_lyrics_request({
            "session_id": self.session_id,
            "mode": "Music3",
            "creative_brief": "",
            "current_lyrics": "",
            "instruction": "Create two short sections.",
            "use_music_brief": False,
            "system_prompt_override": "Return only custom-formatted Lyrics.",
        })
        self.assertEqual(assembled["messages"][0]["content"], "Return only custom-formatted Lyrics.")
        self.assertNotIn(MUSIC3_LYRICS_SYSTEM_WRAPPER, "\n".join(message["content"] for message in assembled["messages"]))


if __name__ == "__main__":
    unittest.main()
