"""Create deterministic, versioned release assets from the built web application."""
import json
import shutil
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo

from verify import archive_name, digest, metadata, verify


def third_party_notices(root):
    lock = json.loads((root / "package-lock.json").read_text(encoding="utf-8"))
    notices = ["# Third-party notices"]
    for location, dependency in sorted(lock["packages"].items()):
        if not location or dependency.get("dev"):
            continue
        directory = root / location
        installed = json.loads((directory / "package.json").read_text(encoding="utf-8"))
        if installed["version"] != dependency["version"]:
            raise ValueError(f"安装的依赖版本与锁文件不一致：{location}")
        licenses = sorted(
            path
            for path in directory.iterdir()
            if path.is_file() and path.stem.lower() in {"license", "licence", "copying"}
        )
        if not licenses:
            raise ValueError(f"依赖缺少许可证文件：{location}")
        notices.append(f"## {installed['name']} {installed['version']} ({dependency['license']})")
        notices.extend(path.read_text(encoding="utf-8").strip() for path in licenses)
    return "\n\n".join(notices) + "\n"


def archive_entry(name):
    entry = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
    entry.create_system = 3
    entry.external_attr = 0o100644 << 16
    entry.compress_type = ZIP_DEFLATED
    return entry


def package(root):
    meta = metadata(root)
    dist = root / "dist"
    if not dist.is_dir() or dist.is_symlink():
        raise ValueError("请先构建 dist 目录")
    release = root / "release"
    release.mkdir(exist_ok=True)
    destination = release / meta["version"]
    filename = archive_name(meta)
    with TemporaryDirectory(dir=release) as workspace:
        stage = Path(workspace) / "candidate"
        stage.mkdir()
        with ZipFile(stage / filename, "w") as bundle:
            for path in sorted(dist.rglob("*")):
                if path.is_symlink():
                    raise ValueError(f"构建输出包含符号链接：{path}")
                if path.is_dir():
                    continue
                if not path.is_file():
                    raise ValueError(f"构建输出包含特殊文件：{path}")
                entry = archive_entry(path.relative_to(dist).as_posix())
                with path.open("rb") as source, bundle.open(entry, "w") as target:
                    shutil.copyfileobj(source, target)
            bundle.writestr(archive_entry("THIRD-PARTY-NOTICES.md"), third_party_notices(root))
        manifest = {**meta, "artifact": {"file": filename, "sha256": digest(stage / filename)}}
        (stage / "manifest.json").write_bytes(
            (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )
        verify(stage, meta)
        if destination.is_dir():
            if verify(destination, meta) != manifest:
                raise ValueError(f"{destination} 已含不同制品，请检查版本或移走旧的本地构建")
        else:
            stage.rename(destination)
    return destination


if __name__ == "__main__":
    try:
        print(f"已生成 {package(Path.cwd())}")
    except (OSError, ValueError, TypeError, KeyError, BadZipFile) as error:
        sys.exit(f"打包失败：{error}")
