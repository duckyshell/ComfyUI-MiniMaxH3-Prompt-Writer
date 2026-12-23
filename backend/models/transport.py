"""One cancellable generation connection per provider. Discovery stays independent."""
from contextlib import contextmanager, closing, suppress
from socket import SHUT_RDWR
from threading import Lock

from .contract import ModelError


class GenerationConnection:
    def __init__(self, cancelled):
        self.cancelled = cancelled
        self._lock = Lock()
        self._connection = self._socket = None

    def cancel(self):
        self.cancelled.set()
        with self._lock:
            sock = self._socket or getattr(self._connection, "sock", None)
        if sock is not None:
            # Wake a blocked reader. Only the worker closes the response and
            # connection, including HTTP/1.0 where getresponse detaches sock.
            with suppress(OSError):
                sock.shutdown(SHUT_RDWR)
        return True

    def check(self):
        if self.cancelled.is_set():
            raise ModelError("GENERATION_CANCELLED", "Generation was cancelled.")

    @contextmanager
    def request(self, connection, method, path, *, track=True, **kwargs):
        try:
            if track:
                with self._lock:
                    self._connection = connection
                self.check()
            connection.request(method, path, **kwargs)
            if track:
                with self._lock:
                    self._socket = connection.sock
                self.check()
            with closing(connection.getresponse()) as response:
                yield response
            if track:
                self.check()
        finally:
            if track:
                with self._lock:
                    if self._connection is connection:
                        self._connection = self._socket = None
            connection.close()

    def lines(self, response):
        while True:
            self.check()
            line = response.readline()
            if not line:
                return
            yield line
