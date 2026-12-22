from __future__ import annotations

import math
from typing import Any, Callable

from .models.gguf_adapters import QWEN_VISION_ADAPTER_IDS


CONTEXT_PROFILES = {
    "low": 8_192,
    "standard": 16_384,
    "extended": 24_576,
    "large": 32_768,
    "maximum": 49_152,
}
CONTEXT_PROFILE_ALIASES = {
    "8k": "low",
    "16k": "standard",
    "24k": "extended",
    "32k": "large",
    "48k": "maximum",
}
LEGACY_CONTEXT_PROFILES = ("low", "standard", "extended")
QWEN_CONTEXT_PROFILES = ("standard", "extended", "large", "maximum")
KV_CACHE_PROFILES = {"auto", "q8", "f16"}
CONTEXT_SAFETY_TOKENS = 512
ESTIMATED_VISUAL_TOKENS = 280
CHAT_TEMPLATE_OVERHEAD_TOKENS = 384
MINIMUM_OUTPUT_TOKENS = 1_536
MUSIC_OUTPUT_TOKENS = 1_536
STANDARD_OUTPUT_TOKENS = 2_048
THINKING_OUTPUT_TOKENS = 6_144
LOCAL_THINKING_OUTPUT_TOKENS = 8_192


class ContextPlanError(ValueError):
    def __init__(self, code: str, message: str, details: dict[str, Any]):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details


def resolve_context_profile(requested: str | None, model_info: dict[str, Any]) -> str:
    available = context_profiles_for(model_info)
    value = (requested or "auto").strip().lower()
    value = CONTEXT_PROFILE_ALIASES.get(value, value)
    if value == "auto":
        recommended = str(model_info.get("recommended_context") or "standard").lower()
        return recommended if recommended in available else available[0]
    if value not in CONTEXT_PROFILES or value not in available:
        raise ContextPlanError(
            "INVALID_CONTEXT_PROFILE",
            "The selected Context profile is not available for this model.",
            {"context_profile": requested, "available_context_profiles": list(available)},
        )
    return value


def resolve_kv_cache(requested: str | None) -> str:
    value = (requested or "auto").strip().lower()
    if value not in KV_CACHE_PROFILES:
        raise ContextPlanError(
            "INVALID_KV_CACHE",
            "KV cache must be Auto, Q8, or F16.",
            {"kv_cache": requested},
        )
    return "q8" if value == "auto" else value


def estimate_text_tokens(text: str) -> int:
    """Conservative fallback used when an exact lightweight tokenizer is unavailable."""
    encoded = text.encode("utf-8")
    return math.ceil(max(len(text) / 3.0, len(encoded) / 3.0))


def _assembled_text(assembled: dict[str, Any]) -> str:
    return "\n\n".join(
        str(message.get("content") or "")
        for message in assembled.get("messages", [])
        if isinstance(message.get("content"), str)
    )


def context_profiles_for(model_info: dict[str, Any]) -> tuple[str, ...]:
    configured = model_info.get("context_profiles")
    if isinstance(configured, (list, tuple)):
        profiles = tuple(name for name in configured if name in CONTEXT_PROFILES)
    else:
        profiles = ()
    if not profiles and model_info.get("architecture_adapter") in QWEN_VISION_ADAPTER_IDS:
        profiles = QWEN_CONTEXT_PROFILES
    elif not profiles:
        profiles = LEGACY_CONTEXT_PROFILES
    minimum_context_tokens = min(CONTEXT_PROFILES[name] for name in profiles)
    native_context = model_info.get("native_context_tokens")
    if isinstance(native_context, int) and native_context > 0:
        profiles = tuple(name for name in profiles if CONTEXT_PROFILES[name] <= native_context)
    if not profiles:
        raise ContextPlanError(
            "MODEL_NATIVE_CONTEXT_UNSUPPORTED",
            "The model's native context is smaller than the available Direct context profiles.",
            {
                "native_context_tokens": native_context,
                "minimum_context_tokens": minimum_context_tokens,
                "available_context_profiles": [],
            },
        )
    return profiles


def estimate_visual_tokens(
    assembled: dict[str, Any],
    model_info: dict[str, Any],
) -> tuple[int, list[dict[str, Any]], bool]:
    visual_inputs = [
        item for item in assembled.get("media_inputs", [])
        if item.get("type") in {"image", "video"}
    ]
    if model_info.get("architecture_adapter") not in QWEN_VISION_ADAPTER_IDS:
        return len(visual_inputs) * ESTIMATED_VISUAL_TOKENS, [], False

    projector = model_info.get("projector_metadata") or {}
    patch_size = projector.get("vision_patch_size")
    spatial_merge = projector.get("vision_spatial_merge_size")
    patch_size = patch_size if isinstance(patch_size, int) and patch_size > 0 else 16
    spatial_merge = spatial_merge if isinstance(spatial_merge, int) and spatial_merge > 0 else 2
    effective_patch = patch_size * spatial_merge
    details = []
    total = 0
    for item in visual_inputs:
        width = item.get("visual_width")
        height = item.get("visual_height")
        if not isinstance(width, int) or width <= 0 or not isinstance(height, int) or height <= 0:
            width, height = ((1536, 1536) if item.get("type") == "image" else (1152, 1080))
        tokens = math.ceil(width / effective_patch) * math.ceil(height / effective_patch)
        total += tokens
        details.append({
            "asset_id": item.get("asset_id"),
            "type": item.get("type"),
            "width": width,
            "height": height,
            "tokens": tokens,
        })
    return total, details, bool(visual_inputs)


def non_thinking_output_tokens(assembled: dict[str, Any]) -> int:
    mode = assembled.get("input", {}).get("mode")
    return MUSIC_OUTPUT_TOKENS if mode == "Music3" else STANDARD_OUTPUT_TOKENS


def _ollama_window(required: int, limit: int) -> tuple[str, int]:
    """Round up to a Ki-token boundary without exceeding a non-aligned model limit."""
    size = min(limit, math.ceil(required / 1024) * 1024)
    profile = next((name for name, tokens in CONTEXT_PROFILES.items() if tokens == size), "custom")
    return profile, size


def sequence_context(
    item: dict[str, Any],
    model: dict[str, Any],
    plan: dict[str, Any],
    count_text: Callable[[str], int],
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Grow local Auto only when the actual request no longer fits the batch window."""
    if plan.get("requested_context_profile") != "auto" or model.get("family") not in {"ollama", "gguf"}:
        return item, plan
    current = plan["context_tokens"]
    overhead = estimate_visual_tokens(item, model)[0] + CHAT_TEMPLATE_OVERHEAD_TOKENS + plan["reserved_output_tokens"]
    required = count_text(_assembled_text(item)) + overhead
    # Keep the same prompt format across chunks that exceed the original window,
    # even after a previous chunk caused a resize.
    initial = plan.get("initial_context_tokens", current)
    if required <= initial:
        return item, plan

    # Discard only the redundant format reminder, keeping the original snapshot intact.
    if item.get("optional_reminder"):
        start, end = item["optional_reminder"]
        *prefix, user = item["messages"]
        content = user["content"]
        user = dict(user, content=content[:start] + content[end:])
        item = dict(item, messages=[*prefix, user], optional_reminder=None)
        required = count_text(_assembled_text(item)) + overhead
    if required <= current:
        return item, plan

    profiles = plan["available_context_profiles"]
    ceiling = max(CONTEXT_PROFILES[name] for name in profiles)
    if model["family"] == "ollama":
        ceiling = min(ceiling, model.get("model_context_limit") or ceiling)
    if required > ceiling:
        # The pipeline reports the precise shortfall and available settings.
        return item, plan
    if model["family"] == "ollama":
        profile, size = _ollama_window(required, ceiling)
    else:
        profile = next(name for name in profiles if CONTEXT_PROFILES[name] >= required)
        size = CONTEXT_PROFILES[profile]
    return item, dict(plan, initial_context_tokens=initial, context_profile=profile, context_tokens=size)


def plan_context(
    assembled: dict[str, Any],
    model_info: dict[str, Any],
    *,
    requested_context: str | None,
    requested_kv_cache: str | None,
    thinking: bool,
    requested_context_tokens: int | None = None,
    requested_output_tokens: int | None = None,
    count_text_tokens: Callable[[str], int] | None = None,
) -> dict[str, Any]:
    requested_value = (requested_context or "auto").strip().lower()
    requested_value = CONTEXT_PROFILE_ALIASES.get(requested_value, requested_value)
    automatic = requested_value == "auto"
    if requested_value == "custom":
        try:
            available_profiles = context_profiles_for(model_info)
        except ContextPlanError as error:
            if error.code != "MODEL_NATIVE_CONTEXT_UNSUPPORTED":
                raise
            available_profiles = ()
        if (
            not isinstance(requested_context_tokens, int)
            or isinstance(requested_context_tokens, bool)
            or requested_context_tokens < 1024
        ):
            raise ContextPlanError(
                "INVALID_CUSTOM_CONTEXT",
                "Custom Context must be an integer of at least 1,024 tokens.",
                {"context_tokens": requested_context_tokens},
            )
        native_context = model_info.get("native_context_tokens")
        if isinstance(native_context, int) and native_context > 0 and requested_context_tokens > native_context:
            raise ContextPlanError(
                "CONTEXT_EXCEEDS_NATIVE",
                "Custom Context cannot exceed the model's native context.",
                {"context_tokens": requested_context_tokens, "native_context_tokens": native_context},
            )
        profile = "custom"
        context_tokens = requested_context_tokens
    else:
        available_profiles = context_profiles_for(model_info)
        profile = resolve_context_profile(requested_context, model_info)
        context_tokens = CONTEXT_PROFILES[profile]
    kv_cache = resolve_kv_cache(requested_kv_cache)
    visual_input_count = sum(
        1 for item in assembled.get("media_inputs", [])
        if item.get("type") in {"image", "video"}
    )
    text_counter = count_text_tokens or estimate_text_tokens
    estimated_text_tokens = text_counter(_assembled_text(assembled))
    estimated_visual_tokens, visual_token_details, vision_budget_applied = estimate_visual_tokens(
        assembled,
        model_info,
    )
    estimated_input_tokens = (
        estimated_text_tokens
        + estimated_visual_tokens
        + CHAT_TEMPLATE_OVERHEAD_TOKENS
    )
    if requested_output_tokens is not None and (
        not isinstance(requested_output_tokens, int)
        or isinstance(requested_output_tokens, bool)
        or requested_output_tokens <= 0
    ):
        raise ContextPlanError(
            "INVALID_GENERATION_BUDGET",
            "Generation budget must be a positive integer number of tokens.",
            {"generation_budget": requested_output_tokens},
        )
    desired_output_tokens = requested_output_tokens or (
        LOCAL_THINKING_OUTPUT_TOKENS if thinking else non_thinking_output_tokens(assembled)
    )
    minimum_required = estimated_input_tokens + desired_output_tokens + CONTEXT_SAFETY_TOKENS
    if automatic:
        minimum_tier_tokens = max(
            CONTEXT_PROFILES[profile],
            CONTEXT_PROFILES["standard"] if thinking else 0,
            minimum_required,
        )
        profile = next(
            (name for name in available_profiles if CONTEXT_PROFILES[name] >= minimum_tier_tokens),
            available_profiles[-1],
        )
        context_tokens = CONTEXT_PROFILES[profile]
        if model_info.get("family") == "ollama":
            # A byte estimate is least reliable on long, dense or custom input.
            # Only trim spare KV space on short text with the built-in guide.
            limit = model_info.get("model_context_limit") or context_tokens
            short_text = (
                not visual_input_count and not thinking
                and assembled.get("completion_policy") != "single_call"
                and not (assembled.get("system_prompt") or {}).get("custom")
                and sum(len(m["content"].encode("utf-8")) for m in assembled.get("messages", [])
                        if m.get("role") == "user" and isinstance(m.get("content"), str)) <= 2048
            )
            if minimum_tier_tokens <= min(limit, context_tokens) and (short_text or context_tokens > limit):
                profile, context_tokens = _ollama_window(minimum_tier_tokens, limit)
    if context_tokens < CONTEXT_PROFILES["standard"] and thinking:
        raise ContextPlanError(
            "THINKING_DISABLED_LOW_CONTEXT",
            "Thinking needs at least 16K Context. Increase Context or turn Thinking off.",
            {"context_profile": profile, "context_tokens": context_tokens, "suggested_context_profile": "standard"},
        )
    if minimum_required > context_tokens:
        suggested = next(
            (
                name for name in available_profiles
                if CONTEXT_PROFILES[name] >= minimum_required and CONTEXT_PROFILES[name] > context_tokens
            ),
            None,
        )
        code = "THINKING_CONTEXT_INSUFFICIENT" if thinking else "CONTEXT_BUDGET_EXCEEDED"
        if requested_output_tokens is not None:
            message = (
                "The selected Context cannot fit the complete Thinking request and Generation budget."
                if thinking
                else "This request and Generation budget do not fit the selected Context."
            )
        else:
            message = (
                "The selected Context cannot fit the complete Thinking request."
                if thinking
                else "This request does not leave enough context for a complete MiniMax prompt."
            )
        raise ContextPlanError(
            code,
            message,
            {
                "estimated_input_tokens": estimated_input_tokens,
                "minimum_output_tokens": desired_output_tokens,
                "generation_budget": requested_output_tokens,
                "safety_tokens": CONTEXT_SAFETY_TOKENS,
                "context_profile": profile,
                "context_tokens": context_tokens,
                "suggested_context_profile": suggested,
                "suggestion": (
                    f"Switch to {suggested.title()} context."
                    if suggested and thinking
                    else f"Switch to {suggested.title()} context or remove references."
                    if suggested
                    else "Reduce Generation budget, disable Thinking, remove references, use a smaller model, or shorten the creative brief."
                    if requested_output_tokens is not None and thinking
                    else "Reduce Generation budget, remove references, or shorten the creative brief."
                    if requested_output_tokens is not None
                    else "Disable Thinking, remove references, use a smaller model, or shorten the creative brief."
                    if thinking
                    else "Remove references or shorten the creative brief."
                ),
            },
        )

    max_output_tokens = desired_output_tokens
    return {
        "requested_context_profile": requested_context or "auto",
        "context_profile": profile,
        "context_tokens": context_tokens,
        "requested_kv_cache": requested_kv_cache or "auto",
        "kv_cache": kv_cache,
        "thinking": thinking,
        "estimated_text_tokens": estimated_text_tokens,
        "text_token_source": "vocab_only" if count_text_tokens else "estimate",
        "estimated_visual_tokens": estimated_visual_tokens,
        "visual_token_details": visual_token_details,
        "estimated_input_tokens": estimated_input_tokens,
        "visual_input_count": visual_input_count,
        "max_output_tokens": max_output_tokens,
        "generation_budget_manual": requested_output_tokens is not None,
        "reserved_output_tokens": max_output_tokens + CONTEXT_SAFETY_TOKENS,
        "thinking_budget_reduced": False,
        "vision_budget_applied": vision_budget_applied,
        "available_context_profiles": list(available_profiles),
    }
