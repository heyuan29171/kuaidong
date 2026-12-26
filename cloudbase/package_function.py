"""Build a Linux CloudBase upload archive after npm ci --omit=dev --ignore-scripts."""
import json
import re
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent


def package(dest):
    lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf8"))
    files = [ROOT / name for name in ("scf_bootstrap", "index.js", "package.json", "package-lock.json")]
    for dep in lock["packages"]:
        if not dep:
            continue
        path = ROOT / dep
        if not dep.startswith("node_modules/") or not (path / "package.json").is_file():
            raise ValueError(dep)
        for entry in path.rglob("*"):
            rel = entry.relative_to(path)
            if not entry.is_file() or "node_modules" in rel.parts:
                continue
            if any(part.startswith(".") or part.lower() in {"test", "tests", "__tests__", "examples"} for part in rel.parts):
                continue
            if entry.suffix.lower() in {".key", ".pem", ".pfx", ".log", ".map", ".bak", ".ts", ".md"}:
                continue
            files.append(entry)
    with ZipFile(dest, "x") as out:
        for path in sorted(files):
            name = path.relative_to(ROOT).as_posix()
            if not path.resolve().is_relative_to(ROOT) or ".." in PurePosixPath(name).parts:
                raise ValueError(name)
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = (0o100755 if name == "scf_bootstrap" else 0o100644) << 16
            data = path.read_bytes()
            if name == "scf_bootstrap":
                data = data.replace(b"\r\n", b"\n")
            if (re.search(rb"(?i)(?:[a-z]:[\\/]+)?users[\\/]+[^\\/\s]+[\\/]|/home/[^/\s]+/|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----", data)):
                raise ValueError(name)
            out.writestr(info, data, compress_type=ZIP_DEFLATED)


if __name__ == "__main__":
    import sys
    package(sys.argv[1])
