from __future__ import annotations

from typing import Any


class ModelError(Exception):
    def __init__(self, code: str, message: str, details: Any = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details


def server_context_error(error: Any, code: str) -> ModelError | None:
    """Use llama.cpp's actual slot size and rendered input, including visual tokens."""
    if not isinstance(error, dict) or error.get("type") != "exceed_context_size_error":
        return None
    used, limit = error.get("n_prompt_tokens"), error.get("n_ctx")
    if type(used) is not int or type(limit) is not int or min(used, limit) <= 0:
        return None
    return ModelError(
        code,
        f"The server counted {used:,} input tokens for a {limit:,}-token context. "
        "Increase the server context to fit the input plus the reply, or shorten the request.",
        {"input_tokens": used, "context_tokens": limit},
    )


def final_text(response: str) -> str:
    marker = "<channel|>"
    if "<|channel>thought" in response and marker not in response:
        raise ModelError(
            "THINKING_TRUNCATED",
            "Thinking reached its token limit before producing the final prompt. Try again or turn Thinking off.",
        )
    if marker in response:
        response = response.rsplit(marker, 1)[-1]
    return response.replace("<|end_of_turn|>", "").replace("<eos>", "").strip()


def final_message_text(
    message: dict[str, Any],
    *,
    thinking: bool,
    qwen_reasoning_contract: bool,
) -> tuple[str, str | None]:
    response = str(message.get("content") or "")
    separate_reasoning = message.get("reasoning_content")
    if isinstance(separate_reasoning, str):
        return final_text(response), separate_reasoning.strip()
    if thinking and qwen_reasoning_contract:
        closing_tag = "</think>"
        if closing_tag not in response:
            raise ModelError(
                "THINKING_TRUNCATED",
                "Thinking ended without a final Qwen prompt. Try again, choose more Context, or turn Thinking off.",
            )
        reasoning, response = response.split(closing_tag, 1)
        reasoning = reasoning.removeprefix("<think>").strip()
        return final_text(response), reasoning
    return final_text(response), None
