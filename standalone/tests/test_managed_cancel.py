"""Managed Local GGUF cancellation through the actual Standalone adapter."""
import http.client
import json
import threading
import socket
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend.models.contract import ModelError
from backend.models.external_server_backend import ExternalServerBackend
from h3_standalone.external_backend import _ManagedResponseSocket, standalone_external_backend_class
from h3_standalone.managed_gguf import ManagedGGUFBackend


@contextmanager
def managed_fixture(*, before_headers=False, chunked=False):
    release = threading.Event()
    state = {"stall": True, "payload": None}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1" if chunked else "HTTP/1.0"

        def send_data(self, data):
            if chunked:
                self.wfile.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")
            else:
                self.wfile.write(data)
            self.wfile.flush()

        def do_POST(self):
            payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            state["payload"] = payload
            thinking = payload["chat_template_kwargs"]["enable_thinking"]
            try:
                if state["stall"] and before_headers:
                    release.wait(5)
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                if chunked:
                    self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()
                first = {"reasoning_content": "reasoning"} if thinking else {"content": "partial"}
                self.send_data(f'data: {json.dumps({"choices":[{"delta":first}]})}\n\n'.encode())
                if state["stall"] and not before_headers:
                    release.wait(5)
                self.send_data(b'data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
                if chunked:
                    self.wfile.write(b"0\r\n\r\n")
                    self.wfile.flush()
            except OSError:
                pass  # The cancelled client deliberately disconnects.

        def log_message(self, *_args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        external_class = standalone_external_backend_class(
            ExternalServerBackend,
            lambda _model, *, thinking, fallback: fallback,
            lambda _model, *, thinking: {"enable_thinking": thinking},
            ModelError, len,
        )
        external = external_class()
        external.configure_managed_model({"architecture_adapter": "qwen35"})
        external._connect({"id": "managed", "remote_model": "h3-managed",
                           "endpoint": f"http://127.0.0.1:{server.server_port}"})
        runtime = Mock()
        managed = ManagedGGUFBackend(SimpleNamespace(runtime=runtime), external, ModelError, {})
        try:
            yield managed, external.chat_handler, runtime, release, state
        finally:
            release.set()
            server.shutdown()
            worker.join(2)


def chat(handler, thinking):
    return handler(messages=[], temperature=1.0, top_p=.95, top_k=64,
                   max_tokens=128, seed=None, enable_thinking=thinking)


class ManagedCancelTests(unittest.TestCase):
    def test_silent_partial_reasoning_and_text_cancel_without_stopping_server(self):
        for thinking in (False, True):
            with self.subTest(thinking=thinking), managed_fixture() as (managed, handler, runtime, release, state):
                managed.prepare_request()
                blocked = threading.Event()
                original = http.client.HTTPResponse.readline
                calls = 0

                def observe(response, *args, **kwargs):
                    nonlocal calls
                    calls += 1
                    if calls == 3:  # First SSE event, separator, then a silent read.
                        blocked.set()
                    return original(response, *args, **kwargs)

                with patch.object(http.client.HTTPResponse, "readline", observe), ThreadPoolExecutor(max_workers=1) as pool:
                    future = pool.submit(chat, handler, thinking)
                    try:
                        self.assertTrue(blocked.wait(2))
                        self.assertEqual(state["payload"]["chat_template_kwargs"]["enable_thinking"], thinking)
                        self.assertEqual("reasoning_format" in state["payload"], thinking)
                        self.assertTrue(managed.cancel())
                        with self.assertRaises(ModelError) as error:
                            future.result(timeout=0.8)
                        self.assertEqual(error.exception.code, "GENERATION_CANCELLED")
                    finally:
                        release.set()
                runtime.stop.assert_not_called()
                self.assertIsNone(managed.external._managed_stream_connection)
                self.assertIsNone(managed.external._managed_stream_socket)
                state["stall"] = False
                managed.prepare_request()
                result = chat(handler, thinking)["choices"][0]["message"]
                if thinking:
                    self.assertEqual(result, {"content": "answer", "reasoning_content": "reasoning"})
                else:
                    self.assertEqual(result, {"content": "partialanswer"})
                runtime.stop.assert_not_called()

    def test_cancel_before_first_response_headers(self):
        with managed_fixture(before_headers=True) as (managed, handler, runtime, release, _state):
            managed.prepare_request()
            blocked = threading.Event()
            original = http.client.HTTPConnection.getresponse

            def observe(connection, *args, **kwargs):
                blocked.set()
                return original(connection, *args, **kwargs)

            with patch.object(http.client.HTTPConnection, "getresponse", observe), ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(chat, handler, False)
                try:
                    self.assertTrue(blocked.wait(2))
                    self.assertTrue(managed.cancel())
                    with self.assertRaises(ModelError) as error:
                        future.result(timeout=0.8)
                    self.assertEqual(error.exception.code, "GENERATION_CANCELLED")
                finally:
                    release.set()
            runtime.stop.assert_not_called()

    def test_cancel_before_stream_dispatch_sends_no_request(self):
        with managed_fixture() as (managed, handler, runtime, _release, _state):
            managed.prepare_request()
            self.assertTrue(managed.cancel())
            with patch("h3_standalone.external_backend.http.client.HTTPConnection") as connection:
                with self.assertRaises(ModelError) as error:
                    chat(handler, True)
                self.assertEqual(error.exception.code, "GENERATION_CANCELLED")
                connection.return_value.request.assert_not_called()
            runtime.stop.assert_not_called()

    def test_slow_chunked_reasoning_keeps_http_parser_and_normal_timeout(self):
        # Several 0.2s raw-read polls must not poison HTTPResponse or truncate a
        # normal response. Exercise HTTP/1.1 chunked transfer as llama-server uses.
        for before_headers in (False, True):
            with self.subTest(before_headers=before_headers), managed_fixture(before_headers=before_headers, chunked=True) as (managed, handler, runtime, release, state):
                managed.prepare_request()
                timer = threading.Timer(0.65, release.set)
                timer.start()
                try:
                    result = chat(handler, True)["choices"][0]["message"]
                    self.assertEqual(result, {"content": "answer", "reasoning_content": "reasoning"})
                finally:
                    timer.cancel()
                    timer.join()
                runtime.stop.assert_not_called()
                self.assertIsNone(managed.external._managed_stream_connection)

    def test_cancel_chunked_partial_stream(self):
        with managed_fixture(chunked=True) as (managed, handler, runtime, release, _state):
            managed.prepare_request()
            blocked = threading.Event()
            original = http.client.HTTPResponse.readline
            calls = 0

            def observe(response, *args, **kwargs):
                nonlocal calls
                calls += 1
                if calls == 3:
                    blocked.set()
                return original(response, *args, **kwargs)

            with patch.object(http.client.HTTPResponse, "readline", observe), ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(chat, handler, True)
                try:
                    self.assertTrue(blocked.wait(2))
                    managed.cancel()
                    with self.assertRaises(ModelError) as error:
                        future.result(timeout=0.8)
                    self.assertEqual(error.exception.code, "GENERATION_CANCELLED")
                finally:
                    release.set()
            runtime.stop.assert_not_called()

    def test_original_socket_timeout_is_not_extended_by_polling(self):
        sender, receiver = socket.socketpair()
        try:
            receiver.settimeout(0.35)
            with _ManagedResponseSocket(receiver, threading.Event()) as polling:
                started = time.monotonic()
                with self.assertRaises(TimeoutError):
                    polling.recv_into(bytearray(16))
                duration = time.monotonic() - started
                self.assertGreaterEqual(duration, 0.30)
                self.assertLess(duration, 1.5)
        finally:
            sender.close()
            receiver.close()
