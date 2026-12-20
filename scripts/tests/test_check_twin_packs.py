"""The pack check passes on what is committed, and refuses a pack that was changed.

Each test copies the committed packs and the notices to a scratch folder, changes one thing, and
asks the check for its findings there. The schema comes from the installed `hyperobjects-spec`.
Nothing here reaches the network: what GitHub answers is given by the test.
"""

from __future__ import annotations

import importlib.util
import io
import json
import shutil
import urllib.error
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
TWINS = Path("apps/web/static/twins")
PACK = TWINS / "fretted-neck-assembly/classical-650"
STEM = "fretted-neck-assembly.classical-650"
COMMIT = "38ecea17d26bbb5804e3f6acf0470b8edab7d16b"

_spec = importlib.util.spec_from_file_location("check_twin_packs", REPO / "scripts" / "check-twin-packs.py")
check = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(check)


@pytest.fixture
def copy(tmp_path: Path) -> Path:
    """A copy of the repository's packs and notices, laid out as in the repository."""
    shutil.copytree(REPO / TWINS, tmp_path / TWINS)
    shutil.copy(REPO / "NOTICES.md", tmp_path / "NOTICES.md")
    return tmp_path


def run(root: Path, verify_main: bool = False) -> list[str]:
    validator, version, hashes = check.load_keystone()
    notices = check.read_text(root / "NOTICES.md")
    return check.check_pack(
        root / PACK / "PROVENANCE.json", notices, "NOTICES.md", validator, version, hashes, verify_main, root
    )


def command(root: Path, *extra: str) -> int:
    return check.main(
        ["--root", str(root / TWINS), "--notices", str(root / "NOTICES.md"), "--repo-root", str(root), *extra]
    )


def edit_json(path: Path, change) -> None:
    doc = json.loads(path.read_text(encoding="utf-8"))
    change(doc)
    path.write_text(json.dumps(doc, indent=1), encoding="utf-8")


def edit_provenance(root: Path, change) -> None:
    edit_json(root / PACK / "PROVENANCE.json", change)


def edit_twin(root: Path, change) -> None:
    """Changes the data file and keeps its sha256 in the provenance true, so that only `change` is found."""
    path = root / PACK / f"{STEM}.twin.json"
    edit_json(path, change)
    edit_provenance(root, lambda p: p["twin"].__setitem__("sha256", check.sha256_of(path)))


def edit_text(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    assert old in text
    path.write_text(text.replace(old, new), encoding="utf-8")


def found(findings: list[str], *words: str) -> bool:
    return any(all(word in finding for word in words) for finding in findings)


# ── what is committed ────────────────────────────────────────────────────────────────


def test_the_committed_pack_passes(copy: Path) -> None:
    assert run(copy) == []


def test_the_command_passes_on_the_repository() -> None:
    assert check.main([]) == 0


def test_the_command_answers_1_for_a_pack_that_fails(copy: Path) -> None:
    (copy / PACK / f"{STEM}.glb").unlink()
    assert command(copy) == 1


def test_the_command_answers_2_when_there_is_no_pack(tmp_path: Path) -> None:
    (tmp_path / TWINS).mkdir(parents=True)
    assert command(tmp_path) == 2


# ── the files ────────────────────────────────────────────────────────────────────────


def test_a_changed_model_is_refused(copy: Path) -> None:
    model = copy / PACK / f"{STEM}.glb"
    raw = bytearray(model.read_bytes())
    raw[-1] ^= 0xFF
    model.write_bytes(bytes(raw))
    assert found(run(copy), "model", "sha256")


def test_a_model_of_another_size_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p["model"].__setitem__("bytes", 1))
    assert found(run(copy), "model", "bytes")


def test_a_changed_data_file_is_refused(copy: Path) -> None:
    edit_json(copy / PACK / f"{STEM}.twin.json", lambda twin: twin.__setitem__("status", "measured"))
    assert found(run(copy), "data file", "sha256")


def test_a_missing_model_is_refused(copy: Path) -> None:
    (copy / PACK / f"{STEM}.glb").unlink()
    assert found(run(copy), "is not a file beside the provenance")


@pytest.mark.parametrize("name", ["../other.glb", "/etc/hosts", "sub/model.glb"])
def test_a_model_named_as_a_path_is_refused(copy: Path, name: str) -> None:
    edit_provenance(copy, lambda p: p["model"].__setitem__("file", name))
    assert found(run(copy), "is not a file beside the provenance")


def test_a_model_that_is_a_link_is_refused(copy: Path) -> None:
    model = copy / PACK / f"{STEM}.glb"
    elsewhere = copy / "elsewhere.glb"
    model.rename(elsewhere)
    model.symlink_to(elsewhere)
    assert found(run(copy), "model", "is not a file beside the provenance")


def test_a_changed_preset_file_is_refused(copy: Path) -> None:
    edit_text(copy / PACK / "classical-650.preset.json", "650.0", "640.0")
    assert found(run(copy), "preset file", "not the one the pack was built from")


def test_a_preset_whose_hash_was_dropped_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p["preset"].pop("sha256"))
    (copy / PACK / "classical-650.preset.json").write_text('{"tampered": true}', encoding="utf-8")
    assert found(run(copy), "no sha256 for the preset classical-650")


def test_a_provenance_without_a_preset_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p.pop("preset"))
    assert found(run(copy), "names no preset")


# ── the provenance ───────────────────────────────────────────────────────────────────


def test_another_contract_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p.__setitem__("contract", "instrument.twin.v2"))
    assert found(run(copy), "the provenance's contract")


@pytest.mark.parametrize("clean", [False, None, "true", 1])
def test_a_source_folder_with_changes_is_refused(copy: Path, clean: object) -> None:
    edit_provenance(copy, lambda p: p["source"].__setitem__("clean", clean))
    assert found(run(copy), "the source was built from a folder with changes")


def test_a_cartridge_folder_with_changes_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p["cartridges"][0].__setitem__("clean", False))
    assert found(run(copy), "the cartridge fretted-neck was built from a folder with changes")


def test_a_cartridge_without_a_licence_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p["cartridges"][1].pop("licence"))
    assert found(run(copy), "the cartridge fingerboard states no licence")


def test_a_cartridge_from_another_repository_is_refused(copy: Path) -> None:
    def elsewhere(p: dict) -> None:
        p["cartridges"][2]["repository"] = "https://github.com/someone-else/a-fork"

    edit_provenance(copy, elsewhere)
    assert found(run(copy), "the cartridge string-nut is not from the source's repository and commit")


def test_a_cartridge_from_another_commit_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p["cartridges"][0].__setitem__("commit", "f" * 40))
    assert found(run(copy), "the cartridge fretted-neck is not from the source's repository and commit")


@pytest.mark.parametrize("cartridges", [[], None, "fretted-neck"])
def test_a_provenance_without_cartridges_is_refused(copy: Path, cartridges: object) -> None:
    edit_provenance(copy, lambda p: p.__setitem__("cartridges", cartridges))
    assert found(run(copy), "lists no cartridge")


def test_a_short_commit_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p["source"].__setitem__("commit", "38ecea1"))
    assert found(run(copy), "the source names no full commit")


def test_a_pack_built_with_another_keystone_is_refused(copy: Path) -> None:
    edit_provenance(copy, lambda p: p["tools"].__setitem__("hyperobjects_spec", "0.1.0"))
    assert found(run(copy), "built with hyperobjects-spec '0.1.0'")


def test_a_pack_built_with_other_builder_files_is_refused(copy: Path) -> None:
    def other(p: dict) -> None:
        p["tools"]["sha256"]["y4d_spec/twin/glb.py"] = "0" * 64

    edit_provenance(copy, other)
    assert found(run(copy), "the builder's files are not the ones")


@pytest.mark.parametrize(
    "change",
    [
        lambda p: p.__setitem__("tools", ["0.25.0"]),
        lambda p: p.__setitem__("model", "model.glb"),
        lambda p: p.__setitem__("source", "solid-hyperobjects"),
        lambda p: p.__setitem__("preset", "classical-650"),
        lambda p: p["cartridges"][0].__setitem__("licence", ["CERN-OHL-W-2.0"]),
        lambda p: p["cartridges"].__setitem__(0, "fretted-neck"),
    ],
)
def test_a_wrong_type_in_the_provenance_is_a_finding_not_a_crash(copy: Path, change) -> None:
    edit_provenance(copy, change)
    assert run(copy) != []
    assert command(copy) == 1


# ── the data file and the model ──────────────────────────────────────────────────────


def test_a_data_file_the_schema_refuses_is_reported(copy: Path) -> None:
    edit_twin(copy, lambda twin: twin.__setitem__("units", "in"))
    assert found(run(copy), "not valid at units")


def test_a_data_file_of_another_slug_is_refused(copy: Path) -> None:
    edit_twin(copy, lambda twin: twin.__setitem__("slug", "another-neck"))
    findings = run(copy)
    assert found(findings, "the data file's slug is 'another-neck'")
    assert found(findings, "the model is not named another-neck.classical-650.glb")
    assert found(findings, "the data file is not named another-neck.classical-650.twin.json")


def test_a_data_file_of_another_preset_is_refused(copy: Path) -> None:
    edit_twin(copy, lambda twin: twin.__setitem__("preset", "short-630"))
    assert found(run(copy), "the data file's preset is 'short-630'")


def test_a_data_file_that_names_another_model_is_refused(copy: Path) -> None:
    edit_twin(copy, lambda twin: twin["model"].__setitem__("sha256", "0" * 64))
    assert found(run(copy), "the data file and the provenance name different models")


def test_a_model_that_lacks_a_named_node_is_refused(copy: Path) -> None:
    edit_twin(copy, lambda twin: twin["playables"][0].__setitem__("node", "string_9"))
    assert found(run(copy), "names the node string_9, which the model lacks")


def test_a_wrong_type_in_the_data_file_is_a_finding_not_a_crash(copy: Path) -> None:
    def break_types(twin: dict) -> None:
        twin["nodes"][0]["name"] = ["neck"]
        twin["playables"][0]["node"] = {"name": "string_1"}

    edit_twin(copy, break_types)
    assert found(run(copy), "not valid at")
    assert command(copy) == 1


@pytest.mark.parametrize("content", [b"not a model at all, only some text", b"glTF", b""])
def test_glb_node_names_refuses_a_file_that_is_not_a_model(tmp_path: Path, content: bytes) -> None:
    path = tmp_path / "model.glb"
    path.write_bytes(content)
    with pytest.raises((ValueError, check.struct.error)):
        check.glb_node_names(path)


def test_glb_node_names_refuses_a_model_whose_json_is_a_list(tmp_path: Path) -> None:
    chunk = b"[1, 2]  "
    header = check.struct.pack("<III", check.GLB_MAGIC, 2, 20 + len(chunk))
    path = tmp_path / "model.glb"
    path.write_bytes(header + check.struct.pack("<II", len(chunk), check.GLB_JSON_CHUNK) + chunk)
    with pytest.raises(ValueError):
        check.glb_node_names(path)


# ── the notices ──────────────────────────────────────────────────────────────────────


def test_notices_that_do_not_name_the_licence_are_refused(copy: Path) -> None:
    edit_text(copy / "NOTICES.md", "CERN-OHL-W-2.0", "another licence")
    assert found(run(copy), "NOTICES.md does not name CERN-OHL-W-2.0")


def test_a_licence_is_not_named_by_a_longer_one(copy: Path) -> None:
    edit_provenance(copy, lambda p: [c.__setitem__("licence", "CERN-OHL-W") for c in p["cartridges"]])
    findings = run(copy)
    assert found(findings, "NOTICES.md does not name CERN-OHL-W in the row")
    assert found(findings, "NOTICE.md does not name CERN-OHL-W")


def test_notices_that_do_not_name_the_commit_are_refused(copy: Path) -> None:
    edit_text(copy / "NOTICES.md", COMMIT, "f" * 40)
    assert found(run(copy), f"NOTICES.md does not name {COMMIT}")


def test_notices_without_a_row_for_the_pack_are_refused(copy: Path) -> None:
    edit_text(copy / "NOTICES.md", "classical-650`", "classical-6500`")
    assert found(run(copy), "NOTICES.md has no row for the pack's folder")


@pytest.mark.parametrize("content", [None, b"\xff\xfe not text"])
def test_missing_or_unreadable_notices_are_refused(copy: Path, content: bytes | None) -> None:
    notices = copy / "NOTICES.md"
    notices.unlink()
    if content is not None:
        notices.write_bytes(content)
    assert found(run(copy), "there is no notices file")
    assert command(copy) == 1


def test_a_pack_without_its_own_notice_is_refused(copy: Path) -> None:
    (copy / PACK / "NOTICE.md").unlink()
    assert found(run(copy), "there is no NOTICE.md beside the pack")


def test_a_pack_notice_that_does_not_name_the_commit_is_refused(copy: Path) -> None:
    edit_text(copy / PACK / "NOTICE.md", COMMIT, "f" * 40)
    assert found(run(copy), f"NOTICE.md does not name {COMMIT}")


# ── what no pack vouches for ─────────────────────────────────────────────────────────


def strays(root: Path) -> list[str]:
    return check.check_strays(root / TWINS, sorted((root / TWINS).rglob("PROVENANCE.json")))


def test_the_committed_folder_holds_nothing_unvouched(copy: Path) -> None:
    assert strays(copy) == []


def test_a_stray_file_in_a_pack_is_refused(copy: Path) -> None:
    (copy / PACK / "stray.bin").write_bytes(b"x")
    assert found(strays(copy), "stray.bin is a file no pack vouches for")
    assert command(copy) == 1


def test_a_stray_file_beside_the_packs_is_refused(copy: Path) -> None:
    (copy / TWINS / "unchecked").mkdir()
    (copy / TWINS / "unchecked" / "x.glb").write_bytes(b"x")
    assert found(strays(copy), "unchecked/x.glb is a file no pack vouches for")


def test_the_text_of_a_licence_no_cartridge_states_is_refused(copy: Path) -> None:
    (copy / TWINS / "GPL-3.0.txt").write_text("another licence", encoding="utf-8")
    assert found(strays(copy), "GPL-3.0.txt is a file no pack vouches for")


def test_a_link_is_refused(copy: Path) -> None:
    (copy / TWINS / "link").symlink_to(copy / "NOTICES.md")
    assert found(strays(copy), "link is a symbolic link")


# ── asking GitHub ────────────────────────────────────────────────────────────────────

REPOSITORY = "https://github.com/madfam-org/solid-hyperobjects"


def github_answers(monkeypatch: pytest.MonkeyPatch, answer) -> list[str]:
    """Makes GitHub answer `answer`: a JSON-able body, or an exception to raise. Returns the URLs asked."""
    asked: list[str] = []

    def urlopen(request, timeout=None):
        asked.append(request.full_url)
        if isinstance(answer, Exception):
            raise answer
        return io.BytesIO(json.dumps(answer).encode())

    monkeypatch.setattr(check.urllib.request, "urlopen", urlopen)
    return asked


@pytest.mark.parametrize(
    ("status", "on_main"), [("ahead", True), ("identical", True), ("diverged", False), ("behind", False)]
)
def test_a_commit_is_on_main_when_main_is_ahead_of_it_or_is_it(
    monkeypatch: pytest.MonkeyPatch, status: str, on_main: bool
) -> None:
    asked = github_answers(monkeypatch, {"status": status})
    assert check.commit_is_on_main(REPOSITORY, COMMIT) is on_main
    assert asked == [
        f"https://api.github.com/repos/madfam-org/solid-hyperobjects/compare/{COMMIT}...main?per_page=1"
    ]


def http_error(code: int) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://api.github.com", code, "no", None, None)


def test_a_commit_github_does_not_know_is_not_on_main(monkeypatch: pytest.MonkeyPatch) -> None:
    github_answers(monkeypatch, http_error(404))
    assert check.commit_is_on_main(REPOSITORY, COMMIT) is False


@pytest.mark.parametrize(
    "answer",
    [
        http_error(403),
        http_error(500),
        urllib.error.URLError("no route"),
        ConnectionResetError(),
        TimeoutError(),
    ],
)
def test_no_answer_from_github_is_cannot_run_not_a_verdict(monkeypatch: pytest.MonkeyPatch, answer) -> None:
    github_answers(monkeypatch, answer)
    with pytest.raises(check.CannotRun):
        check.commit_is_on_main(REPOSITORY, COMMIT)


def test_an_answer_that_is_not_an_object_is_not_on_main(monkeypatch: pytest.MonkeyPatch) -> None:
    github_answers(monkeypatch, ["ahead"])
    assert check.commit_is_on_main(REPOSITORY, COMMIT) is False


def test_verify_main_refuses_a_commit_that_is_not_on_main(
    copy: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    github_answers(monkeypatch, {"status": "diverged"})
    assert run(copy, verify_main=False) == []
    assert found(run(copy, verify_main=True), "is not on the main branch")


def test_verify_main_passes_a_commit_that_is_on_main(copy: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    asked = github_answers(monkeypatch, {"status": "ahead"})
    assert run(copy, verify_main=True) == []
    assert len(asked) == 1


def test_the_command_answers_2_when_github_does_not_answer(
    copy: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    github_answers(monkeypatch, http_error(503))
    assert command(copy, "--verify-main") == 2


def test_the_command_does_not_ask_github_unless_told_to(copy: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    asked = github_answers(monkeypatch, http_error(503))
    assert command(copy) == 0
    assert asked == []
