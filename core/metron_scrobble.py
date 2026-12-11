"""Background Metron scrobbling for reads marked outside the reader.

The reader's "finished" save and the grid's single "Mark as read" go through
``/api/mark-comic-read``, which scrobbles inline. Marking a selection read on a
series page, or the read toggle on an issue page, used to skip Metron
entirely. Those paths hand their newly-read files to :func:`queue_scrobbles`.

Why a queue and not an inline call:

- A bulk mark can be hundreds of issues. Each one is a Metron issue-id lookup
  plus one scrobble request, paced by Metron's per-send limiter, so doing it
  inside the request would outlast gunicorn's timeout.
- One worker thread drains the queue, so two bulk marks in a row do not race
  each other for Metron's rate limit; they simply queue behind one another.

Only *reads* are sent. Metron's collection API has no "unscrobble", so marking
an issue unread (including a bulk Undo) changes CLU only.

Failure is never fatal: the local read is already saved, and a path whose
Metron issue cannot be resolved is skipped with a DEBUG line. The run reports
one INFO summary (see CLAUDE.md, "INFO is a per-event budget").
"""
import queue
import threading
from typing import Iterable, Optional

from core.app_logging import app_logger

_queue: "queue.Queue" = queue.Queue()
_worker: Optional[threading.Thread] = None
_worker_lock = threading.Lock()


def scrobble_path(api, path: str, read_at: Optional[str] = None) -> Optional[int]:
    """Resolve ``path`` to a Metron issue and scrobble it.

    Returns the Metron issue id that was scrobbled, or ``None`` when the issue
    could not be resolved or Metron did not accept it.
    """
    from models import metron as metron_module

    issue_id = metron_module.resolve_metron_issue_id(api, path)
    if not issue_id:
        return None
    if metron_module.scrobble_issue(api, issue_id, read_at or ""):
        return issue_id
    return None


def _run_batch(api, paths, read_at):
    sent = skipped = 0
    for path in paths:
        try:
            if scrobble_path(api, path, read_at):
                sent += 1
            else:
                skipped += 1
                app_logger.debug(f"Metron scrobble skipped (unresolved or refused): {path}")
        except Exception as e:  # one bad file must not end the batch
            skipped += 1
            app_logger.debug(f"Metron scrobble failed for {path}: {e}")
    app_logger.info(
        f"Metron scrobble: {sent} of {len(paths)} issue(s) marked read on Metron"
        + (f", {skipped} skipped" if skipped else "")
    )
    return sent, skipped


def _drain():
    while True:
        api, paths, read_at = _queue.get()
        try:
            _run_batch(api, paths, read_at)
        except Exception as e:
            app_logger.warning(f"Metron scrobble batch failed: {e}")
        finally:
            _queue.task_done()


def _ensure_worker():
    global _worker
    with _worker_lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_drain, name="metron-scrobble", daemon=True)
            _worker.start()


def queue_scrobbles(paths: Iterable[str], read_at: Optional[str] = None) -> int:
    """Queue ``paths`` to be marked read on Metron, if Metron is configured.

    Must be called inside a Flask app/request context (the API token is read
    from ``current_app.config``). Returns how many paths were queued: 0 when
    Metron is not configured or there was nothing to send. Never raises.
    """
    paths = [p for p in dict.fromkeys(paths or []) if p]
    if not paths:
        return 0
    try:
        from models import metron as metron_module

        api = metron_module.get_flask_api()
    except Exception as e:
        app_logger.warning(f"Metron scrobble not queued: {e}")
        return 0
    if not api:
        return 0
    _queue.put((api, paths, read_at))
    _ensure_worker()
    return len(paths)
