import pytest

from nuit_transcriber import acquire, audio_io


@pytest.fixture
def media(tmp_path, monkeypatch):
    """A file whose length is whatever the test says: no ffprobe is needed to run these."""
    path = tmp_path / "piece.wav"
    path.write_bytes(b"RIFF")
    monkeypatch.setattr(acquire, "_has_video_stream", lambda _path: False)

    def of_length(seconds: float | None):
        monkeypatch.setattr(audio_io, "media_duration", lambda _path: seconds)
        return path

    return of_length


def test_a_file_within_the_limit_is_taken(media):
    got = acquire.acquire_file(media(acquire.MAX_FILE_DURATION_SECONDS))
    assert (got.source_kind, got.title, got.duration) == ("file", "piece", acquire.MAX_FILE_DURATION_SECONDS)
    assert got.video_path is None


def test_a_file_longer_than_the_limit_is_refused_before_it_is_read(media):
    with pytest.raises(ValueError, match="the intake limit for a file is 480s"):
        acquire.acquire_file(media(acquire.MAX_FILE_DURATION_SECONDS + 1))


def test_a_file_of_unknown_length_is_taken(media):
    # ffprobe is missing or cannot say: the length is not known, so it is not judged.
    assert acquire.acquire_file(media(None)).duration is None
