"""Hash the downloaded model files without loading them into memory."""
import hashlib
from pathlib import Path
from onnx_tts_runtime import ensure_browser_onnx_model_dir

root = Path(ensure_browser_onnx_model_dir())
files = sorted(p for p in root.rglob("*") if p.is_file())
if not files:
    raise RuntimeError("No MOSS model files found")
digest = hashlib.sha256()
for path in files:
    digest.update(str(path.relative_to(root)).encode())
    digest.update(b"\0")
    with path.open("rb") as file:
        while block := file.read(1024 * 1024):
            digest.update(block)
    digest.update(b"\0")
Path("model-profile.sha256").write_text(digest.hexdigest())
