"""
Gunicorn settings. Gunicorn loads this file automatically when started from the backend folder
(render.yaml, Procfile and start.sh all do), so no start command needs changing.

Defaults before this file existed: 1 sync worker and a 30s timeout. That meant every request from
every user waited in a single line, and a slow lease PDF or email could hold everyone up, or be
killed half way at 30s.
"""
import os

bind = f"0.0.0.0:{os.environ.get('PORT', '8000')}"

# Threads suit this app: most time is spent waiting on the remote MySQL database, Cloudinary and
# email, not on CPU. Two processes x four threads = up to 8 requests at once, and at most 8 DB
# connections, which stays inside shared-hosting MySQL connection limits and a 512 MB instance.
worker_class = "gthread"
workers = int(os.environ.get("WEB_CONCURRENCY", "2"))
threads = int(os.environ.get("GUNICORN_THREADS", "4"))

# Lease PDF generation and stamping can take longer than the old 30s default.
timeout = int(os.environ.get("GUNICORN_TIMEOUT", "120"))
graceful_timeout = 30
keepalive = 5

# Recycle workers now and then so memory from large PDFs does not build up forever.
max_requests = 1000
max_requests_jitter = 100

accesslog = "-"
errorlog = "-"
loglevel = os.environ.get("GUNICORN_LOG_LEVEL", "info")


def when_ready(server):
    """Runs once in the main process, so there is one keep-awake loop however many workers exist."""
    from neela_backend import keep_awake

    if keep_awake.start():
        server.log.info("Keep-awake is on")
