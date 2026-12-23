from __future__ import annotations

from pathlib import Path
from typing import Any

from .context import CONTEXT_PROFILES


def gguf_memory_hint(metadata, path: Path, projector: Path | None):
    """Approximate file and full-attention KV sizes for display only, never admission."""
    values = (metadata or {}).get("values") or {}
    if not values or values.get("split.count", 1) != 1:
        return None
    prefix = metadata.get("architecture")
    if not prefix:
        return None

    def get(key, default=None):
        return values.get(f"{prefix}.{key}", default)

    blocks = get("block_count")
    heads = get("attention.head_count_kv")
    key, value = get("attention.key_length"), get("attention.value_length")
    interval = get("full_attention_interval", 1)
    extra = get("nextn_predict_layers", 0)
    # Standard attention defaults to embedding width divided by query heads.
    if key is None and value is None and not get("ssm.state_size"):
        width, queries = get("embedding_length"), get("attention.head_count")
        if type(width) is int and type(queries) is int and queries > 0 and width % queries == 0:
            key = value = width // queries
    if (get("attention.sliding_window") or get("attention.kv_lora_rank")
            or get("attention.shared_kv_layers") or get("attention.indexer.head_count")
            or (get("ssm.state_size") and interval == 1)
            or not all(type(n) is int and 0 < n <= 65536 for n in (blocks, heads, key, value, interval))
            or type(extra) is not int or not 0 <= extra < blocks):
        return None
    layers, remainder = divmod(blocks - extra, interval)
    if remainder or key % 32 or value % 32:
        return None
    try:
        weights = path.stat().st_size
        vision = projector.stat().st_size if projector else 0
    except OSError:
        return None
    # GGML Q8_0 stores 32 one-byte values and a two-byte scale per block.
    elements = layers * heads * (key + value)
    return {"weights": weights, "projector": vision,
            "bytes_per_token": {"q8": elements // 32 * 34, "f16": elements * 2}}


def estimated_free_vram_mb(model_info: dict[str, Any], runtime_plan: dict[str, Any]) -> int | None:
    estimates = model_info.get("estimated_free_vram_mb")
    if not isinstance(estimates, dict):
        return None
    profile = runtime_plan.get("context_profile")
    estimate = estimates.get(profile)
    if profile == "custom" and not isinstance(estimate, (int, float)):
        context_tokens = runtime_plan.get("context_tokens")
        known = sorted(
            (CONTEXT_PROFILES[name], value)
            for name, value in estimates.items()
            if name in CONTEXT_PROFILES and isinstance(value, (int, float))
        )
        if isinstance(context_tokens, int) and context_tokens > 0 and known:
            ceiling = next((value for tokens, value in known if tokens >= context_tokens), None)
            estimate = ceiling if ceiling is not None else known[-1][1] * context_tokens / known[-1][0]
    if not isinstance(estimate, (int, float)):
        return None
    required = float(estimate)
    if runtime_plan.get("kv_cache") == "f16":
        extra_at_16k = model_info.get("f16_kv_extra_mb_16k", 0)
        context_tokens = runtime_plan.get("context_tokens", 16384)
        if isinstance(extra_at_16k, (int, float)) and isinstance(context_tokens, (int, float)):
            required += float(extra_at_16k) * float(context_tokens) / 16384
    return round(required)


def fit_auto_context(model, plan, free_mb):
    """Use a smaller measured tier only when the complete Auto request fits."""
    if plan.get("requested_context_profile") != "auto" or "initial_context_tokens" in plan:
        return False  # Never shrink an active Sequence to an earlier chunk's estimate.
    required = plan["estimated_input_tokens"] + plan["reserved_output_tokens"]
    if plan.get("thinking"):
        required = max(required, CONTEXT_PROFILES["standard"])
    for name in reversed(plan["available_context_profiles"]):
        size = CONTEXT_PROFILES[name]
        if required <= size < plan["context_tokens"]:
            candidate = {**plan, "context_profile": name, "context_tokens": size}
            estimate = estimated_free_vram_mb(model, candidate)
            if estimate is not None and estimate <= free_mb:
                plan.update(context_profile=name, context_tokens=size)
                return True
    return False


def assess_free_vram(
    model_info: dict[str, Any],
    runtime_plan: dict[str, Any],
    gpu_memory: dict[str, Any] | None,
    *,
    already_loaded: bool = False,
) -> dict[str, Any] | None:
    if already_loaded or not gpu_memory:
        return None
    free_mb = gpu_memory.get("free_mb")
    required_mb = estimated_free_vram_mb(model_info, runtime_plan)
    if not isinstance(free_mb, (int, float)) or required_mb is None or free_mb >= required_mb:
        return None
    return {
        "free_mb": round(free_mb),
        "required_free_mb": required_mb,
        "shortfall_mb": max(0, required_mb - round(free_mb)),
        "model_name": model_info.get("name"),
        "context_profile": runtime_plan.get("context_profile"),
        "context_tokens": runtime_plan.get("context_tokens"),
        "kv_cache": runtime_plan.get("kv_cache"),
    }
