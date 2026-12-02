#!/usr/bin/env python3
"""Build a deterministic complete manual-install ZIP. Python 3.10+, Node 24+, npm ci for tests."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT.parent / "artifacts")
    args = parser.parse_args()
    output = args.output.resolve()
    assert not output.is_relative_to(ROOT), "Output must be outside module source"
    output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((ROOT / "module.json").read_text())
    package = json.loads((ROOT / "package.json").read_text())
    module_id, version = manifest["id"], manifest["version"]
    assert version == package["version"]
    assert f'"{version}"' in (ROOT / "scripts/constants.js").read_text()
    assert manifest["compatibility"] == {"minimum": "14.371", "maximum": "14"}
    provenance = json.loads((ROOT / "reference/v13-provenance.json").read_text())
    for item in provenance["files"]:
        assert digest(ROOT / "reference/v13-0.3.0" / item["path"]) == item["sha256"], item["path"]
    files = sorted(p for p in ROOT.rglob("*") if p.is_file() and not any(
        part in {".git", "node_modules", "__pycache__"} for part in p.relative_to(ROOT).parts))
    js_count = json_count = import_count = 0
    for path in files:
        assert not path.is_symlink(), path
        if path.suffix == ".json":
            json.loads(path.read_text()); json_count += 1
        if path.suffix in {".js", ".mjs"}:
            result = subprocess.run(["node", "--check", str(path)], text=True, capture_output=True)
            assert result.returncode == 0, result.stderr
            js_count += 1
            for name in re.findall(r'from\s*[\"\x27]([^\"\x27]+)[\"\x27]', path.read_text()):
                if name.startswith("."):
                    assert (path.parent / name).is_file(), (path, name)
                    import_count += 1
    for path in manifest["esmodules"] + manifest["styles"]:
        assert (ROOT / path).is_file(), path
    # No dev dependency is imported by the manifest/runtime graph.
    for path in (ROOT / "scripts").glob("*.js"):
        for name in re.findall(r'from\s*[\"\x27]([^\"\x27]+)[\"\x27]', path.read_text()):
            assert name.startswith("."), (path, name)
    archive = output / f"{module_id}-v{version}.zip"
    records = []
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
        for path in files:
            relative = path.relative_to(ROOT).as_posix()
            info = zipfile.ZipInfo(f"{module_id}/{relative}", date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, path.read_bytes(), compresslevel=9)
            disposition = "PROTECTED-REFERENCE" if relative.startswith("reference/") else "RUNTIME-REQUIRED" if relative.startswith(("scripts/", "styles/")) or relative in {"module.json", "LICENSE"} else "SOURCE-ONLY"
            records.append({"path": relative, "size_bytes": path.stat().st_size, "sha256": digest(path), "disposition": disposition})
    env = os.environ.copy()
    # A clean extraction may use source-installed or explicitly provided test-only dependencies.
    env.setdefault("ZFT_TURN_TIME_TEST_DEPS", str(ROOT / "package.json"))
    with tempfile.TemporaryDirectory(prefix="zft-turn-time-extracted-") as temporary:
        with zipfile.ZipFile(archive) as bundle:
            assert bundle.testzip() is None
            names = bundle.namelist()
            assert len(names) == len(set(names)) == len(files)
            assert all(name.startswith(module_id + "/") for name in names)
            assert module_id + "/module.json" in names
            bundle.extractall(temporary)
        extracted = Path(temporary) / module_id
        for item in records:
            assert digest(extracted / item["path"]) == item["sha256"], item["path"]
        tests = subprocess.run(["node", "--test", "--test-reporter=tap", "test/turn-time.test.mjs"],
                               cwd=extracted, env=env, text=True, capture_output=True)
        assert tests.returncode == 0, tests.stdout + tests.stderr
    report = {
        "module_id": module_id, "version": version, "channel": "manual-extraction",
        "repository": provenance["repository"], "base_branches": provenance["base_branches"],
        "base_commit": provenance["base_commit"], "last_source_commit": provenance["last_source_commit"],
        "source_state": "Local V14 conversion; no GitHub write. Full tested source is included in this ZIP.",
        "archive": archive.name, "sha256": digest(archive), "size_bytes": archive.stat().st_size,
        "files": records, "file_count": len(files), "javascript_syntax_checks": js_count,
        "json_checks": json_count, "relative_import_checks": import_count,
        "protected_v13_files": len(provenance["files"]),
        "test_environment": subprocess.check_output(["node", "--version"], text=True).strip(),
        "test_result": "PASS", "test_output": tests.stdout, "test_stderr": tests.stderr,
        "css_parse": "PASS (css-tree, included regression suite)",
        "dom_tests": "PASS (LinkeDOM, simulated tracker markup; not live Foundry/browser rendering)",
        "live_foundry_acceptance": "NOT TESTED",
        "target": {"foundry": "14.371", "node": "24.22.3", "system": "system agnostic; lab dnd5e 6.1.1"},
        "github_writes": "NONE", "deployed": False
    }
    destination = output / f"{module_id}-v{version}.build-report.json"
    destination.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({key: report[key] for key in ["archive", "sha256", "size_bytes", "file_count", "javascript_syntax_checks", "json_checks", "relative_import_checks", "protected_v13_files", "test_result", "live_foundry_acceptance", "github_writes"]}, indent=2))


if __name__ == "__main__":
    main()
