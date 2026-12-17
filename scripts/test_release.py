import json
import os
import shutil
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from package import package
from verify import archive_name, digest, metadata, verify


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        pkg = {
            "name": "vps-status",
            "version": "0.1.0",
            "description": "查看搬瓦工 VPS 流量状态。",
            "subapp": {
                "displayName": "VPS 流量状态",
                "loginRequired": True,
                "multiInstance": True,
                "configSchema": {
                    "fields": [
                        {
                            "key": "api_url",
                            "type": "secret_url",
                            "label": "搬瓦工 API 地址",
                            "required": True,
                            "allowedOrigin": "https://api.64clouds.com",
                            "allowedPath": "/v1/getServiceInfo",
                            "requiredQueryParams": ["veid", "api_key"],
                            "summaryQueryParams": ["veid"],
                        }
                    ]
                },
                "proxyEndpoints": {
                    "service-info": {
                        "method": "GET",
                        "urlFromField": "api_url",
                        "cacheSeconds": 60,
                        "timeoutMs": 10000,
                    }
                },
            },
        }
        (self.root / "package.json").write_text(json.dumps(pkg, ensure_ascii=False), encoding="utf-8")
        lock = {"packages": {"": pkg, "node_modules/vite": {"version": "8.2.2", "dev": True}}}
        (self.root / "package-lock.json").write_text(json.dumps(lock), encoding="utf-8")
        self.dist = self.root / "dist"
        (self.dist / "assets").mkdir(parents=True)
        (self.dist / "index.html").write_text("full", encoding="utf-8")
        (self.dist / "preview.html").write_text("preview", encoding="utf-8")
        (self.dist / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
        self.meta = metadata(self.root)

    def test_reproducible_including_after_timestamp_change(self):
        out = package(self.root)
        original = {file.name: file.read_bytes() for file in out.iterdir()}
        with ZipFile(out / archive_name(self.meta)) as bundle:
            self.assertEqual(
                sorted(bundle.namelist()),
                ["THIRD-PARTY-NOTICES.md", "assets/app.js", "index.html", "preview.html"],
            )
        shutil.rmtree(out)
        os.utime(self.dist / "assets" / "app.js", (1000000000, 1000000000))
        self.assertEqual({file.name: file.read_bytes() for file in package(self.root).iterdir()}, original)

    def test_rejects_disallowed_asset_like_svg(self):
        (self.dist / "assets" / "icon.svg").write_text("<svg/>", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "白名单"):
            package(self.root)

    def test_rejects_tampered_asset_and_missing_preview(self):
        out = package(self.root)
        manifest_path = out / "manifest.json"
        manifest = verify(out, self.meta)
        archive = out / archive_name(self.meta)
        with ZipFile(archive, "w") as bundle:
            bundle.writestr("index.html", "full")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            verify(out, self.meta)
        manifest["artifact"]["sha256"] = digest(archive)
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "预览页"):
            verify(out, self.meta)

    def test_rejects_invalid_whitelist_or_boolean_flags(self):
        pkg_path = self.root / "package.json"
        base = json.loads(pkg_path.read_text(encoding="utf-8"))
        bad_origin = json.loads(json.dumps(base))
        bad_origin["subapp"]["configSchema"]["fields"][0]["allowedOrigin"] = "http://api.64clouds.com"
        pkg_path.write_text(json.dumps(bad_origin), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            metadata(self.root)

        bad_multi = json.loads(json.dumps(base))
        bad_multi["subapp"]["multiInstance"] = "yes"
        pkg_path.write_text(json.dumps(bad_multi), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "multiInstance"):
            metadata(self.root)


if __name__ == "__main__":
    unittest.main()
