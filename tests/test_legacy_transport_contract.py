"""The deliberate 0.5.1-style HTTP cancellation contract."""
import http.client
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

from backend.models.api_provider_backend import ApiConnection, ApiProviderBackend
from backend.models.contract import ModelError
from backend.models.external_server_backend import ExternalServerBackend
from backend.models.ollama_backend import OllamaBackend


class LegacyTransportContractTests(unittest.TestCase):
    def test_cancel_waits_for_next_event_when_http10_stream_is_silent(self):
        # Unlike 0.5.2's socket shutdown, the legacy close cannot wake a
        # detached HTTP/1.0 response already blocked in readline. This is a
        # deliberate rollback of the stronger cancellation guarantee.
        for kind in ("api", "external", "ollama"):
            with self.subTest(provider=kind):
                entered_read, send_next = threading.Event(), threading.Event()

                class Handler(BaseHTTPRequestHandler):
                    protocol_version = "HTTP/1.0"

                    def do_POST(self):
                        self.rfile.read(int(self.headers["Content-Length"]))
                        self.send_response(200)
                        self.send_header("Content-Type", "application/x-ndjson" if kind == "ollama" else "text/event-stream")
                        self.end_headers()
                        self.wfile.flush()
                        if send_next.wait(4):
                            self.wfile.write(b'{"message":{"content":"next"},"done":false}\n' if kind == "ollama" else
                                             b'data: {"choices":[{"delta":{"content":"next"}}]}\n\n')
                            self.wfile.flush()

                    def log_message(self, *_args):
                        pass

                original_readline = http.client.HTTPResponse.readline

                def observe_readline(response, *args, **kwargs):
                    entered_read.set()
                    return original_readline(response, *args, **kwargs)

                with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
                    worker = threading.Thread(target=server.serve_forever, daemon=True)
                    worker.start()
                    url = f"http://127.0.0.1:{server.server_port}"
                    if kind == "api":
                        backend = ApiProviderBackend()
                        connection = ApiConnection(id="test", preset="custom", base_url=url+"/v1", api_key="",
                                                   custom_images=False, custom_context_tokens=None)
                        call = lambda: backend._request_chat_completion_stream(connection, {"model":"test"})
                    elif kind == "external":
                        backend = ExternalServerBackend()
                        call = lambda: backend._request_chat_completion_stream(url, {"model":"test"})
                    else:
                        backend = OllamaBackend()
                        call = lambda: backend._chat_completion("test", {"context_tokens":8192}, endpoint=url,
                            messages=[], temperature=1.0, top_p=0.95, top_k=64, max_tokens=8, seed=None, thinking=False)
                    backend.prepare_request()
                    try:
                        with patch.object(http.client.HTTPResponse, "readline", observe_readline), ThreadPoolExecutor(max_workers=1) as pool:
                            pending = pool.submit(call)
                            try:
                                self.assertTrue(entered_read.wait(2))
                                self.assertTrue(backend.cancel())
                                self.assertTrue(backend.cancel_event.is_set())
                                with self.assertRaises(TimeoutError):
                                    pending.result(0.15)
                            finally:
                                send_next.set()
                            with self.assertRaises(ModelError) as error:
                                pending.result(2)
                            self.assertEqual(error.exception.code, "GENERATION_CANCELLED")
                    finally:
                        send_next.set()
                        server.shutdown()
                        worker.join(2)
