import unittest
from unittest.mock import Mock

from backend.memory import assess_free_vram, estimated_free_vram_mb, gguf_memory_hint


MODEL = {
    "name": "Measured model",
    "estimated_free_vram_mb": {"low": 5000, "standard": 9000, "extended": 12000},
    "f16_kv_extra_mb_16k": 2000,
}


class MemoryPreflightTests(unittest.TestCase):
    def test_memory_hint_uses_header_and_actual_files_only(self):
        path, vision = Mock(), Mock()
        path.stat.return_value.st_size, vision.stat.return_value.st_size = 100, 25
        values = {"block_count": 32, "attention.key_length": 128, "attention.value_length": 128,
                  "attention.head_count_kv": 8}

        def hint(**overrides):
            header = {(k if k.startswith("split.") else "example." + k): v
                      for k, v in {**values, **overrides}.items()}
            return gguf_memory_hint({"architecture": "example", "values": header}, path, vision)

        self.assertEqual(hint(), {"weights": 100, "projector": 25, "bytes_per_token": {"q8": 69632, "f16": 131072}})
        self.assertEqual(hint(block_count=33, nextn_predict_layers=1, full_attention_interval=4)
                         ["bytes_per_token"]["q8"], 17408)
        implicit = {"attention.key_length": None, "attention.value_length": None,
                    "attention.head_count": 32, "embedding_length": 4096}
        self.assertEqual(hint(**implicit), hint())
        self.assertIsNone(hint(**{**implicit, "embedding_length": 4097}))
        self.assertIsNone(assess_free_vram({"memory_hint": hint()}, {"context_profile": "low"}, {"free_mb": 1}))
        for key in ("split.count", "attention.sliding_window", "attention.head_count_kv", "ssm.state_size"):
            self.assertIsNone(hint(**{key: None if key.endswith("_kv") else 2}))

    def test_q8_uses_measured_profile_estimate(self):
        result = estimated_free_vram_mb(
            MODEL,
            {"context_profile": "standard", "context_tokens": 16384, "kv_cache": "q8"},
        )
        self.assertEqual(result, 9000)

    def test_f16_adds_context_scaled_kv_cost(self):
        result = estimated_free_vram_mb(
            MODEL,
            {"context_profile": "extended", "context_tokens": 24576, "kv_cache": "f16"},
        )
        self.assertEqual(result, 15000)

    def test_shortfall_returns_actionable_details(self):
        result = assess_free_vram(
            MODEL,
            {"context_profile": "standard", "context_tokens": 16384, "kv_cache": "q8"},
            {"free_mb": 6000, "total_mb": 12000},
        )
        self.assertEqual(result["required_free_mb"], 9000)
        self.assertEqual(result["shortfall_mb"], 3000)

    def test_loaded_matching_runtime_skips_guard(self):
        result = assess_free_vram(
            MODEL,
            {"context_profile": "standard", "context_tokens": 16384, "kv_cache": "q8"},
            {"free_mb": 100},
            already_loaded=True,
        )
        self.assertIsNone(result)

    def test_unknown_model_is_not_guessed(self):
        self.assertIsNone(assess_free_vram({}, {"context_profile": "standard"}, {"free_mb": 100}))


if __name__ == "__main__":
    unittest.main()
