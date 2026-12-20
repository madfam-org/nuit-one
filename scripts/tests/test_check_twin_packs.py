"""The pack check passes on what is committed, and refuses each way a pack can be changed.

Each test copies the committed packs and the notices to a scratch folder, changes one thing, and
asks the check for its findings there. The schema comes from the installed `hyperobjects-spec`.
"""

from __future__ import annotations

import importlib.util
import json
import shutil
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
PACK = Path("apps/web/static/twins/fretted-neck-assembly/classical-650")
STEM = "fretted-neck-assembly.classical-650"

_spec = importlib.util.spec_from_file_location("check_twin_packs", REPO / "scripts" / "check-twin-packs.py")
check = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(check)


@pytest.fixture
def copy(tmp_path: Path) -> Path:
    """A copy of the repository's packs and notices, laid out as in the repository."""
    shutil.copytree(REPO / "apps/web/static/twins", tmp_path / "apps/web/static/twins")
    shutil.copy(REPO / "NOTICES.md", tmp_path / "NOTICES.md")
    return tmp_path


def run(root: Path) -> list[str]:
    validator, version = check.load_schema_validator()
    notices_path = root / "NOTICES.md"
    notices = notices_path.read_text(encoding="utf-8") if notices_path.is_file() else None
    return check.check_pack(
        root / PACK / "PROVENANCE.json", notices, "NOTICES.md", validator, version, False, root
    )


def edit_json(path: Path, change) -> None:
    doc = json.loads(path.read_text(encoding="utf-8"))
    change(doc)
    path.write_text(json.dumps(doc, indent=1), encoding="utf-8")


def test_the_committed_pack_passes(copy: Path) -> None:
    assert run(copy) == []


def test_the_command_passes_on_the_repository() -> None:
    assert check.main([]) == 0


def test_a_changed_model_is_refused(copy: Path) -> None:
    model = copy / PACK / f"{STEM}.glb"
    raw = bytearray(model.read_bytes())
    raw[-1] ^= 0xFF
    model.write_bytes(bytes(raw))
    assert any("model" in finding and "sha256" in finding for finding in run(copy))


def test_a_changed_data_file_is_refused(copy: Path) -> None:
    edit_json(
        copy / PACK / f"{STEM}.twin.json",
        lambda twin: twin["playables"][0]["contact"]["origin"].__setitem__(0, 1.0),
    )
    assert any("data file" in finding and "sha256" in finding for finding in run(copy))


def test_a_data_file_the_schema_refuses_is_reported(copy: Path) -> None:
    edit_json(copy / PACK / f"{STEM}.twin.json", lambda twin: twin.__setitem__("units", "in"))
    assert any("not valid at units" in finding for finding in run(copy))


def test_a_missing_model_is_refused(copy: Path) -> None:
    (copy / PACK / f"{STEM}.glb").unlink()
    assert any("is not beside the provenance" in finding for finding in run(copy))


def test_a_changed_preset_file_is_refused(copy: Path) -> None:
    preset = copy / PACK / "classical-650.preset.json"
    preset.write_text(preset.read_text(encoding="utf-8").replace("650.0", "640.0"), encoding="utf-8")
    assert any("preset file" in finding for finding in run(copy))


@pytest.mark.parametrize("clean", [False, None])
def test_a_build_from_a_changed_checkout_is_refused(copy: Path, clean: bool | None) -> None:
    edit_json(copy / PACK / "PROVENANCE.json", lambda p: p["source"].__setitem__("clean", clean))
    assert any("the source was not built from a clean checkout" in finding for finding in run(copy))


def test_a_cartridge_from_a_changed_checkout_is_refused(copy: Path) -> None:
    edit_json(copy / PACK / "PROVENANCE.json", lambda p: p["cartridges"][0].__setitem__("clean", False))
    assert any(
        "the cartridge fretted-neck was not built from a clean checkout" in finding for finding in run(copy)
    )


def test_a_cartridge_without_a_licence_is_refused(copy: Path) -> None:
    edit_json(copy / PACK / "PROVENANCE.json", lambda p: p["cartridges"][1].pop("licence"))
    assert any("states no licence" in finding for finding in run(copy))


def test_a_short_commit_is_refused(copy: Path) -> None:
    edit_json(copy / PACK / "PROVENANCE.json", lambda p: p["source"].__setitem__("commit", "38ecea1"))
    assert any("names no full commit" in finding for finding in run(copy))


def test_a_pack_built_with_another_keystone_is_refused(copy: Path) -> None:
    edit_json(copy / PACK / "PROVENANCE.json", lambda p: p["tools"].__setitem__("hyperobjects_spec", "0.1.0"))
    assert any("built with hyperobjects-spec 0.1.0" in finding for finding in run(copy))


def test_a_model_that_lacks_a_named_node_is_refused(copy: Path) -> None:
    def rename(twin: dict) -> None:
        twin["playables"][0]["node"] = "string_9"

    edit_json(copy / PACK / f"{STEM}.twin.json", rename)
    assert any("names the node string_9, which the model lacks" in finding for finding in run(copy))


def test_notices_that_do_not_name_the_licence_are_refused(copy: Path) -> None:
    notices = copy / "NOTICES.md"
    notices.write_text(
        notices.read_text(encoding="utf-8").replace("CERN-OHL-W-2.0", "another licence"), encoding="utf-8"
    )
    assert any("does not name the licence CERN-OHL-W-2.0" in finding for finding in run(copy))


def test_notices_that_do_not_name_the_pack_are_refused(copy: Path) -> None:
    notices = copy / "NOTICES.md"
    notices.write_text(
        notices.read_text(encoding="utf-8").replace("classical-650", "another-size"), encoding="utf-8"
    )
    assert any("does not name the pack's folder" in finding for finding in run(copy))


def test_missing_notices_are_refused(copy: Path) -> None:
    (copy / "NOTICES.md").unlink()
    assert any("there is no notices file" in finding for finding in run(copy))


def test_glb_node_names_refuses_a_file_that_is_not_a_model(tmp_path: Path) -> None:
    path = tmp_path / "model.glb"
    path.write_bytes(b"not a model at all, only some text")
    with pytest.raises(ValueError):
        check.glb_node_names(path)
