"""Local provider stub for testing cancellation during a blocked read."""

from concurrent.futures import ThreadPoolExecutor

from backend.models.contract import ModelError


def assert_stream_cancelled(case, handler, request, *args, **kwargs):
    case.backend.prepare_request()
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(request, *args, **kwargs)
        case.assertTrue(handler.slow_started.wait(timeout=2))
        case.backend.cancel()
        with case.assertRaises(ModelError) as raised:
            future.result(timeout=2)
        case.assertEqual(raised.exception.code, "GENERATION_CANCELLED")


def stalled_stream(handler):
    content_type = "application/x-ndjson" if handler.path == "/api/chat" else "text/event-stream"
    handler.send_response(200)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Connection", "close")
    handler.end_headers()
    handler.wfile.flush()
    handler.slow_started.set()
    handler.connection.settimeout(4)
    try:
        handler.connection.recv(1)  # Wait for the client to disconnect, sending no more tokens.
    except OSError:
        pass
