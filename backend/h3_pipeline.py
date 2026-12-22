from __future__ import annotations

import base64
import time
from typing import Any, Callable

from .context import (
    CHAT_TEMPLATE_OVERHEAD_TOKENS,
    CONTEXT_SAFETY_TOKENS,
    estimate_visual_tokens,
    non_thinking_output_tokens,
)
from .media import STORE, MediaError
from .models.contract import ModelError, final_message_text
from .prompt_audit import audit_prompt, camera_structure_requested
from .prompt_repair import (
    audit_failures,
    dialogue_lines,
    explicit_constraint_violations,
    multimodal_repair_messages,
    narrow_repair_messages,
    unexpected_audio_task,
)
from .references import ReferencePolicy, reference_policy, reference_tags

def _asset_data_uri(session_id: str, asset_id: str, representation: str) -> str:
    try:
        media_type, payload = STORE.read_model_visual(session_id, asset_id, representation)
    except MediaError as error:
        raise ModelError("MEDIA_PREPARATION_FAILED", error.message, {"media_code": error.code}) from error
    encoded = base64.b64encode(payload).decode("ascii")
    return f"data:{media_type};base64,{encoded}"


def _messages(
    assembled: dict[str, Any],
    model_info: dict[str, Any],
    session_id: str,
    runtime_plan: dict[str, Any],
    count_text_tokens: Callable[[str], int],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    system = "\n\n".join(
        message["content"] for message in assembled["messages"] if message["role"] == "system"
    )
    user_text = next(message["content"] for message in assembled["messages"] if message["role"] == "user")
    content: list[dict[str, Any]] = []
    debug_user_parts: list[dict[str, str]] = []
    media_inputs = sorted(
        assembled["media_inputs"],
        key=lambda item: {"image": 0, "video": 1, "audio": 2}[item["type"]],
    )
    image_count = len([item for item in media_inputs if item["type"] == "image"])
    video_frame_count = 0
    video_sheet_count = 0
    for item in media_inputs:
        asset = item.get("snapshot_asset") or STORE.get(session_id, item["asset_id"])
        if item["type"] == "image":
            binding = f"{item['reference']}: image reference."
            content.append({"type": "text", "text": binding})
            content.append({
                "type": "image_url",
                "image_url": {"url": item.get("snapshot_uri") or _asset_data_uri(session_id, item["asset_id"], "image")},
            })
            debug_user_parts.extend([
                {"type": "text", "text": binding},
                {"type": "image", "source": item["reference"], "representation": "prepared image"},
            ])
        elif item["type"] == "video":
            frames = asset.get("_frames", [])
            video_frame_count += len(frames)
            video_sheet_count += 1
            binding = (
                f"{item['reference']}: one ordered contact sheet sampled from this same video. "
                "Read frames left-to-right, then top-to-bottom, using the displayed order and the accompanying manifest timestamps to infer motion. "
                f"This sheet is only the internal visual representation of {item['reference']}; it is not a <Picture N> "
                "and must never change or renumber the external reference labels."
            )
            content.append({"type": "text", "text": binding})
            content.append({
                "type": "image_url",
                "image_url": {"url": item.get("snapshot_uri") or _asset_data_uri(session_id, item["asset_id"], "contact_sheet")},
            })
            debug_user_parts.extend([
                {"type": "text", "text": binding},
                {"type": "image", "source": item["reference"], "representation": "ordered video contact sheet"},
            ])
    visual_input_count = image_count + video_sheet_count
    text_tokens = count_text_tokens(system + "\n\n" + user_text)
    # Sequence uses one runtime for different media sets, including a text-only planner.
    visual_tokens, visual_token_details, vision_budget_applied = estimate_visual_tokens(assembled, model_info)
    estimated_input_tokens = (
        text_tokens
        + visual_tokens
        + CHAT_TEMPLATE_OVERHEAD_TOKENS
    )
    output_limit = runtime_plan.get("max_output_tokens")
    reserved_output_tokens = (
        int(output_limit) if isinstance(output_limit, int) and output_limit > 0 else 0
    ) + CONTEXT_SAFETY_TOKENS
    context_tokens = runtime_plan["context_tokens"]
    # Providers with an unknown window supply a fallback size for display and planning.
    excess = (estimated_input_tokens + reserved_output_tokens - context_tokens
              if runtime_plan.get("context_limit_known", True) else 0)
    if excess > 0 and assembled.get("optional_reminder"):
        start, end = assembled["optional_reminder"]
        shorter = user_text[:start] + user_text[end:]
        saved = text_tokens - count_text_tokens(system + "\n\n" + shorter)
        if saved >= excess:
            user_text = shorter
            estimated_input_tokens -= saved
            excess -= saved
    if excess > 0:
        required = context_tokens + excess
        family = model_info.get("family")
        writer_controls_context = family == "gguf" or model_info.get("supports_custom_context") or runtime_plan.get("supports_custom_context")
        limit = (model_info.get("model_context_limit") if family == "ollama" else
                 model_info.get("native_context_tokens") or runtime_plan.get("native_context_tokens"))
        if writer_controls_context and (not limit or required <= limit):
            setting = "Context (tokens)" if family == "ollama" else "Context → Custom"
            suggestion = f"In Settings, set {setting} to at least {required:,} tokens."
            if not limit:
                suggestion += " Check that your model supports this size."
        elif family == "external" and not writer_controls_context:
            suggestion = f"If your model supports it, increase the llama.cpp server context to at least {required:,} tokens."
        else:
            suggestion = "Shorten the brief or use fewer visual references." if visual_input_count else "Shorten the brief."
            if runtime_plan.get("generation_budget_manual") and output_limit > excess:
                suggestion += " You can also lower the Generation budget in Settings."
            if writer_controls_context and limit:
                suggestion = f"The model's context limit is {limit:,} tokens. " + suggestion
        unit = "token" if excess == 1 else "tokens"
        raise ModelError(
            "CONTEXT_BUDGET_EXCEEDED",
            f"This request needs about {excess:,} more context {unit}. {suggestion}",
            {
                "estimated_input_tokens": estimated_input_tokens,
                "estimated_visual_tokens": visual_tokens,
                "reserved_output_tokens": reserved_output_tokens,
                "context_tokens": context_tokens,
                "required_context_tokens": required,
                "excess_tokens": excess,
                "suggestion": suggestion,
            },
        )
    content.append({"type": "text", "text": user_text})
    debug_user_parts.append({"type": "text", "text": user_text})
    messages = [{"role": "system", "content": system}, {"role": "user", "content": content}]
    return messages, {
        "visual_input_count": visual_input_count,
        "video_frame_count": video_frame_count,
        "video_sheet_count": video_sheet_count,
        "vision_budget_applied": vision_budget_applied,
        "estimated_visual_tokens": visual_tokens,
        "visual_token_details": visual_token_details,
        "estimated_input_tokens": estimated_input_tokens,
        "reserved_output_tokens": reserved_output_tokens,
        "debug_input_sequence": [
            {"role": "system", "parts": [
                {
                    "type": "text",
                    "source": message.get("name", "system"),
                    "text": message["content"],
                }
                for message in assembled["messages"] if message["role"] == "system"
            ]},
            {"role": "user", "parts": debug_user_parts},
        ],
    }


def _audit(
    prompt: str,
    assembled: dict[str, Any],
) -> tuple[dict[str, Any], ReferencePolicy, str, float | None, bool]:
    duration_seconds = assembled["input"].get("duration_seconds")
    intent_text = "\n".join(
        str(assembled["input"].get(key, ""))
        for key in ("creative_brief", "current_prompt", "instruction")
        if assembled["input"].get(key)
    )
    camera_structure_allowed = camera_structure_requested(intent_text)
    result = audit_prompt(
        prompt,
        assembled["input"]["mode"],
        duration_seconds,
        camera_structure_allowed,
    )
    policy = reference_policy(assembled["input"])
    actual_reference_tags = reference_tags(prompt)
    missing_reference_tags = sorted(policy.required - actual_reference_tags)
    unexpected_reference_tags = sorted(actual_reference_tags - policy.allowed)
    has_unexpected_audio_task = unexpected_audio_task(result.get("task_label"), actual_reference_tags)
    constraint_violations = explicit_constraint_violations(intent_text, prompt)
    if assembled["input"]["mode"] == "Reference":
        result["missing_reference_tags"] = missing_reference_tags
        result["unexpected_reference_tags"] = unexpected_reference_tags
        result["required_reference_tags"] = sorted(policy.required)
        result["mutable_reference_tags"] = sorted(policy.mutable)
        result["allowed_reference_tags"] = sorted(policy.allowed)
        result["unexpected_audio_task"] = has_unexpected_audio_task
        result["explicit_constraint_violations"] = constraint_violations
        result["repair_required"] = bool(
            result.get("repair_required")
            or missing_reference_tags
            or unexpected_reference_tags
            or has_unexpected_audio_task
            or constraint_violations
        )
    return result, policy, intent_text, duration_seconds, camera_structure_allowed


def validate_media_capabilities(model_info: dict[str, Any], assembled: dict[str, Any]) -> None:
    mode = assembled.get("input", {}).get("mode")
    if (
        model_info.get("family") == "gguf"
        and model_info.get("capabilities", {}).get("images") is False
        and mode not in {"T2VA", "Music3", "H3Image"}
    ):
        raise ModelError(
            "DIRECT_VISION_REQUIRED",
            "This Direct GGUF model is running without a compatible vision projector. T2VA, H3 Image and Music3 are available.",
            {
                "mode": mode,
                "supported_modes": ["T2VA", "Music3", "H3Image"],
                "suggestion": "Switch to T2VA, H3 Image or Music3, or add the matching mmproj GGUF beside the model.",
            },
        )
    required = {item["requires_capability"] for item in assembled["media_inputs"]}
    unsupported = sorted(name for name in required if model_info["capabilities"].get(name) is not True)
    if unsupported:
        if model_info.get("family") == "external" and {"images", "video_frames"}.intersection(unsupported):
            raise ModelError(
                "EXTERNAL_VISION_REQUIRED",
                "The External llama.cpp model is running in text-only mode and cannot analyze the attached images or video.",
                {
                    "capabilities": unsupported,
                    "suggestion": "Restart llama-server with the matching mmproj, remove visual references, or select a vision-capable prompt model.",
                },
            )
        raise ModelError(
            "UNSUPPORTED_MEDIA",
            "The selected prompt model cannot analyze all media in the current manifest.",
            {"capabilities": unsupported},
        )


def run_h3_pipeline(
    model_info: dict[str, Any],
    assembled: dict[str, Any],
    session_id: str,
    runtime_plan: dict[str, Any],
    *,
    complete: Callable[..., dict[str, Any]],
    count_text_tokens: Callable[[str], int],
    is_cancelled: Callable[[], bool],
    thinking: bool,
    seed: int | None,
    on_phase: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    validate_media_capabilities(model_info, assembled)
    standard_output_tokens = non_thinking_output_tokens(assembled)

    if on_phase:
        on_phase("processing_media")
    media_started = time.perf_counter()
    messages, media_metrics = _messages(assembled, model_info, session_id, runtime_plan, count_text_tokens)
    media_processing_seconds = time.perf_counter() - media_started
    if is_cancelled():
        raise ModelError("GENERATION_CANCELLED", "Generation was cancelled after media preparation.")

    if on_phase:
        on_phase("generating")
    generation_started = time.perf_counter()
    response = complete(
        messages=messages,
        temperature=1.0,
        top_p=0.95,
        top_k=64,
        max_tokens=runtime_plan["max_output_tokens"],
        seed=seed,
        thinking=thinking,
        purpose="generation",
    )
    message = response["choices"][0]["message"]
    usage = response.get("usage", {})
    primary_finish_reason = response["choices"][0].get("finish_reason")
    thinking_attempt_tokens = int(usage.get("completion_tokens", 0)) if thinking else 0
    qwen_reasoning_contract = model_info.get("architecture_adapter") in {"qwen35", "qwen35moe"}
    reasoning_content: str | None = None
    if thinking and primary_finish_reason == "length":
        text = ""
    else:
        text, reasoning_content = final_message_text(
            message,
            thinking=thinking,
            qwen_reasoning_contract=qwen_reasoning_contract,
        )
    single_call = assembled.get("completion_policy") == "single_call"
    if single_call and primary_finish_reason not in {"stop", "eos", "end_turn"}:
        if assembled.get("sequence_stage") == "plan":
            raise ModelError("INVALID_SEQUENCE_PLAN", "The model stopped before completing its plan. No new chunks were written. Run Generate Sequence again.",
                             {"stage": "planning", "reason": "incomplete_response", "finish_reason": primary_finish_reason})
        raise ModelError("GENERATION_INCOMPLETE", "The model did not complete the chunk. Increase the generation budget if it reached its limit.")
    if is_cancelled():
        raise ModelError("GENERATION_CANCELLED", "Generation was cancelled.")
    thinking_fallback = not single_call and thinking and (
        not text.strip() or primary_finish_reason == "length"
    )
    if thinking_fallback:
        fallback_output_tokens = standard_output_tokens
        if runtime_plan.get("generation_budget_manual"):
            fallback_output_tokens = min(
                fallback_output_tokens,
                int(runtime_plan["max_output_tokens"]),
            )
        response = complete(
            messages=messages,
            temperature=1.0,
            top_p=0.95,
            top_k=64,
            max_tokens=fallback_output_tokens,
            seed=seed,
            thinking=False,
            purpose="generation",
        )
        message = response["choices"][0]["message"]
        text, _fallback_reasoning = final_message_text(
            message,
            thinking=False,
            qwen_reasoning_contract=qwen_reasoning_contract,
        )
        fallback_usage = response.get("usage", {})
        usage = {
            "prompt_tokens": fallback_usage.get("prompt_tokens", usage.get("prompt_tokens", 0)),
            "completion_tokens": thinking_attempt_tokens + int(fallback_usage.get("completion_tokens", 0)),
        }
    final_finish_reason = response["choices"][0].get("finish_reason")
    if final_finish_reason == "length":
        final_output_limit = fallback_output_tokens if thinking_fallback else runtime_plan["max_output_tokens"]
        raise ModelError(
            "GENERATION_TRUNCATED",
            "The model reached the available output limit before completing the prompt. Try again, shorten the requested detail, or enable Thinking when available.",
            {"max_output_tokens": final_output_limit},
        )
    if not text.strip():
        raise ModelError("EMPTY_GENERATION", "The model did not produce a final prompt.")

    prompt = text
    reasoning_tokens = count_text_tokens(reasoning_content) if reasoning_content else 0
    if single_call:
        seconds = time.perf_counter() - generation_started
        return {"prompt": text, "input_tokens": int(usage.get("prompt_tokens", 0)),
                "output_tokens": int(usage.get("completion_tokens", 0)), "generation_seconds": round(seconds, 3),
                "media_processing_seconds": round(media_processing_seconds, 3), **media_metrics,
                "thinking_fallback": False, "format_repair_attempted": False,
                "primary_finish_reason": primary_finish_reason, "seed": seed}
    initial_audit, reference_policy_value, _, duration_seconds, _ = _audit(
        prompt,
        assembled,
    )
    expected_reference_tags = reference_policy_value.required
    allowed_reference_tags = reference_policy_value.allowed
    initial_reference_tags = reference_tags(prompt)
    repair_reference_tags = (initial_reference_tags & allowed_reference_tags) | expected_reference_tags
    format_repair_attempted = False
    format_repair_applied = False
    format_repair_tokens = 0
    format_repair_reason = None
    format_repair_failure = None
    format_repair_method = None
    repair_response = None
    repair_needed = assembled["input"]["mode"] == "Reference" and initial_audit.get("repair_required") is True
    if repair_needed:
        failed_checks = audit_failures(initial_audit)
        format_repair_reason = ", ".join(failed_checks) or "official format audit"
        missing_active_references = bool(initial_audit.get("missing_reference_tags"))
        has_prepared_visual_media = any(
            item.get("type") in {"image", "video"} for item in assembled.get("media_inputs", [])
        )
        replay_media = missing_active_references and has_prepared_visual_media
        if replay_media:
            format_repair_method = "multimodal reference correction"
            repair_messages = multimodal_repair_messages(
                messages,
                prompt,
                failed_checks,
                repair_reference_tags,
                duration_seconds,
                allowed_reference_tags,
            )
        else:
            format_repair_method = "narrow text correction"
            repair_messages = narrow_repair_messages(
                assembled,
                prompt,
                failed_checks,
                repair_reference_tags,
                duration_seconds,
                allowed_reference_tags,
            )
        if is_cancelled():
            raise ModelError("GENERATION_CANCELLED", "Generation was cancelled before prompt correction.")
        repair_output_tokens = (
            min(standard_output_tokens, int(runtime_plan["max_output_tokens"]))
            if runtime_plan.get("generation_budget_manual")
            else standard_output_tokens
        )
        # Only the multimodal repair replays the original messages. Prefer
        # measured usage there; never tokenize the base64 image payload.
        if replay_media:
            original_tokens = int(usage.get("prompt_tokens") or media_metrics["estimated_input_tokens"])
            # Direct GGUF may report only text tokens for multimodal prompts.
            if model_info.get("family") == "gguf":
                original_tokens = max(original_tokens, media_metrics["estimated_input_tokens"])
            repair_input = original_tokens + count_text_tokens("\n\n".join(
                message["content"] for message in repair_messages[len(messages):]
            ))
        else:
            repair_input = CHAT_TEMPLATE_OVERHEAD_TOKENS + count_text_tokens("\n\n".join(
                message["content"] for message in repair_messages
            ))
        known_limit = runtime_plan.get("context_limit_known", True)
        if known_limit and repair_input + repair_output_tokens + CONTEXT_SAFETY_TOKENS > runtime_plan["context_tokens"]:
            format_repair_failure = "the correction would exceed the available context"
        else:
            format_repair_attempted = True
            try:
                repair_response = complete(
                    messages=repair_messages,
                    temperature=0.3,
                    top_p=0.9,
                    top_k=40,
                    max_tokens=repair_output_tokens,
                    seed=seed,
                    thinking=False,
                    purpose="repair",
                )
            except ModelError as error:
                if error.code == "GENERATION_CANCELLED" or is_cancelled():
                    raise ModelError("GENERATION_CANCELLED", "Prompt correction was cancelled.") from error
                format_repair_failure = f"the correction failed ({error.code})"
            except ValueError as error:
                # llama-cpp-python can reject a rendered chat template after preflight.
                if "context" not in str(error).lower():
                    raise
                format_repair_failure = "the correction exceeded the model context"
        if is_cancelled():
            raise ModelError("GENERATION_CANCELLED", "Prompt correction was cancelled.")

    if repair_response is not None:
        repair_usage = repair_response.get("usage", {})
        format_repair_tokens = int(repair_usage.get("completion_tokens", 0))
        repair_finish_reason = repair_response["choices"][0].get("finish_reason")
        try:
            repaired, _ = final_message_text(
                repair_response["choices"][0]["message"],
                thinking=False,
                qwen_reasoning_contract=qwen_reasoning_contract,
            )
        except ModelError as error:
            if error.code != "THINKING_TRUNCATED":
                raise
            repaired = ""
            repair_finish_reason = "length"
        repaired_audit = _audit(repaired, assembled)[0]
        repaired_tags = reference_tags(repaired)
        repair_tags_match = repaired_tags == repair_reference_tags
        dialogue_preserved = dialogue_lines(repaired) == dialogue_lines(prompt)
        if (
            repaired
            and repair_finish_reason != "length"
            and repaired_audit.get("repair_required") is False
            and repair_tags_match
            and dialogue_preserved
        ):
            prompt = repaired
            format_repair_applied = True
            initial_audit = repaired_audit
        elif repair_finish_reason == "length":
            format_repair_failure = "repair reached its output limit"
        elif not repaired:
            format_repair_failure = "empty repair"
        elif repaired_audit.get("repair_required") is True:
            remaining = audit_failures(repaired_audit)
            format_repair_failure = "repaired draft still failed: " + ", ".join(remaining)
        else:
            format_repair_failure = "correction changed the reference inventory or user dialogue"
        usage["prompt_tokens"] = int(usage.get("prompt_tokens", 0)) + int(repair_usage.get("prompt_tokens", 0))
        usage["completion_tokens"] = int(usage.get("completion_tokens", 0)) + format_repair_tokens

    generation_seconds = time.perf_counter() - generation_started
    output_tokens = int(usage.get("completion_tokens", 0))
    return {
        "prompt": prompt,
        "prompt_audit": initial_audit,
        "input_tokens": int(usage.get("prompt_tokens", 0)),
        "output_tokens": output_tokens,
        "generation_seconds": round(generation_seconds, 3),
        "media_processing_seconds": round(media_processing_seconds, 3),
        **media_metrics,
        "thinking_fallback": thinking_fallback,
        "thinking_attempt_tokens": thinking_attempt_tokens,
        "reasoning_tokens": reasoning_tokens,
        "primary_finish_reason": primary_finish_reason,
        "format_repair_attempted": format_repair_attempted,
        "format_repair_applied": format_repair_applied,
        "format_repair_reason": format_repair_reason,
        "format_repair_failure": format_repair_failure,
        "format_repair_method": format_repair_method,
        "format_repair_multimodal": format_repair_method == "multimodal reference correction",
        "format_repair_tokens": format_repair_tokens,
        "seed": seed,
        "tokens_per_second": round(output_tokens / generation_seconds, 2) if generation_seconds > 0 else 0,
    }
