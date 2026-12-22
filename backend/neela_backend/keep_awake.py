"""
Keep the Render web service from going to sleep.

Render puts an idle free service to sleep after 15 minutes without visits; the next visitor then
waits a minute or more while it starts. Once started, the server visits its own public address
every 10 minutes so it never looks idle. Set KEEP_AWAKE=false to turn this off (for example after
moving to a paid plan, which never sleeps).
"""
import logging
import os
import threading
import urllib.request

logger = logging.getLogger(__name__)

INTERVAL_SECONDS = 10 * 60


def ping_url() -> str | None:
    """Address to visit, or None when this is not a Render web service or it is switched off."""
    if os.environ.get('KEEP_AWAKE', 'true').strip().lower() in ('0', 'false', 'no', 'off'):
        return None
    base = (os.environ.get('RENDER_EXTERNAL_URL') or '').strip().rstrip('/')
    # Reads the database too, so the first real visitor does not wait for that connection either.
    return f'{base}/api/health/' if base.startswith('https://') else None


def ping_once(url: str, timeout: int = 30) -> bool:
    try:
        request = urllib.request.Request(url, headers={'User-Agent': 'neela-keep-awake'})
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status == 200
    except Exception as e:
        logger.warning('Keep-awake visit failed: %s', e)
        return False


def start() -> threading.Thread | None:
    url = ping_url()
    if not url:
        return None

    def loop():
        wait = threading.Event()
        while not wait.wait(INTERVAL_SECONDS):
            ping_once(url)

    thread = threading.Thread(target=loop, name='keep-awake', daemon=True)
    thread.start()
    return thread
