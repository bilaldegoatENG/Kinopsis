#!/usr/bin/env python3
"""Serve the locally installed Kinopsis kiosk bundle with SPA route fallback."""
import http.server
import os
import socketserver

ROOT = os.environ.get("KINOPSIS_WEB_ROOT", "/home/arduino/physio-web")
HOST = os.environ.get("KINOPSIS_WEB_HOST", "127.0.0.1")
PORT = int(os.environ.get("KINOPSIS_WEB_PORT", "4173"))


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self):
        if not os.path.exists(self.translate_path(self.path)):
            self.path = "/index.html"
        super().do_GET()


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


if __name__ == "__main__":
    with ReusableTCPServer((HOST, PORT), Handler) as server:
        server.serve_forever()
