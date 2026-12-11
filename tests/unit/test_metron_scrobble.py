"""core/metron_scrobble.py: the off-request Metron scrobble queue used by the
series page's bulk "Mark read" and the issue page's read toggle."""
from unittest.mock import MagicMock, patch

import pytest

from core import metron_scrobble as ms


@pytest.fixture
def no_worker(monkeypatch):
    """Capture queued batches instead of starting the worker thread."""
    put = MagicMock()
    monkeypatch.setattr(ms._queue, "put", put)
    monkeypatch.setattr(ms, "_ensure_worker", lambda: None)
    return put


class TestQueueScrobbles:
    def test_nothing_queued_without_metron(self, no_worker):
        with patch("models.metron.get_flask_api", return_value=None):
            assert ms.queue_scrobbles(["/data/a.cbz"]) == 0
        no_worker.assert_not_called()

    def test_queues_deduplicated_paths(self, no_worker):
        api = object()
        with patch("models.metron.get_flask_api", return_value=api):
            n = ms.queue_scrobbles(["/data/a.cbz", "/data/a.cbz", "", "/data/b.cbz"], "2026-01-01")
        assert n == 2
        no_worker.assert_called_once_with((api, ["/data/a.cbz", "/data/b.cbz"], "2026-01-01"))

    def test_empty_input_does_not_touch_metron(self, no_worker):
        with patch("models.metron.get_flask_api") as get_api:
            assert ms.queue_scrobbles([]) == 0
        get_api.assert_not_called()

    def test_a_broken_client_never_raises(self, no_worker):
        with patch("models.metron.get_flask_api", side_effect=RuntimeError("down")):
            assert ms.queue_scrobbles(["/data/a.cbz"]) == 0
        no_worker.assert_not_called()


class TestRunBatch:
    def test_scrobbles_resolved_and_skips_the_rest(self):
        ids = {"/data/a.cbz": 11, "/data/b.cbz": None, "/data/c.cbz": 33}

        def resolve(api, path):
            if path == "/data/c.cbz":
                raise RuntimeError("bad zip")
            return ids[path]

        with patch("models.metron.resolve_metron_issue_id", side_effect=resolve), \
             patch("models.metron.scrobble_issue", return_value=True) as scrobble:
            sent, skipped = ms._run_batch("api", list(ids), "2026-01-01")
        assert (sent, skipped) == (1, 2)
        scrobble.assert_called_once_with("api", 11, "2026-01-01")

    def test_a_refused_scrobble_counts_as_skipped(self):
        with patch("models.metron.resolve_metron_issue_id", return_value=5), \
             patch("models.metron.scrobble_issue", return_value=False):
            assert ms._run_batch("api", ["/data/a.cbz"], None) == (0, 1)

    def test_worker_drains_the_queue(self, monkeypatch):
        done = []
        monkeypatch.setattr(ms, "_run_batch", lambda api, paths, read_at: done.append(paths))
        monkeypatch.setattr(ms, "_worker", None)
        with patch("models.metron.get_flask_api", return_value=object()):
            ms.queue_scrobbles(["/data/a.cbz"])
        ms._queue.join()
        assert done == [["/data/a.cbz"]]
