"""Package only build output; update the unpacked copy only if it is pristine."""
import json
import shutil
import tempfile
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
build = root / "dist-extension"
archive = root / "readhead-extension.zip"
unpacked = root / "readhead-extension"
manifest = json.loads((build / "manifest.json").read_text())
assert manifest["manifest_version"] == 3
files = {str(path.relative_to(build)): path.read_bytes() for path in build.rglob("*") if path.is_file()}
assert not any(name.startswith(".") or ".env" in name or name.endswith(".map") for name in files)
old = {}
if archive.exists():
    with zipfile.ZipFile(archive) as package:
        old = {name: package.read(name) for name in package.namelist() if not name.endswith("/")}
    shutil.copy2(archive, Path(tempfile.gettempdir()) / "readhead-extension-previous.zip")
current = {str(path.relative_to(unpacked)): path.read_bytes() for path in unpacked.rglob("*") if path.is_file()} if unpacked.exists() else {}
pristine = not unpacked.exists() or current == old
with tempfile.NamedTemporaryFile(dir=root, suffix=".zip", delete=False) as handle:
    staged = Path(handle.name)
try:
    with zipfile.ZipFile(staged, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as package:
        for name, data in sorted(files.items()):
            package.writestr(name, data)
    with zipfile.ZipFile(staged) as package:
        assert package.testzip() is None
    staged.replace(archive)
finally:
    staged.unlink(missing_ok=True)
if pristine:
    for name in current.keys() - files.keys():
        (unpacked / name).unlink()
    for name, data in files.items():
        target = unpacked / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
print(json.dumps({"archive": str(archive), "bytes": archive.stat().st_size, "files": len(files), "unpacked_updated": pristine}))
