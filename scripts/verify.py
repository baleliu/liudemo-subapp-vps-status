"""Validate the release manifest and its declared browser entry points."""
import hashlib
import json
import re
import stat
import sys
from pathlib import Path
from urllib.parse import urlparse
from zipfile import BadZipFile, ZipFile


ENTRIES = {"full": "index.html", "preview": "preview.html"}
NUMBER = r"(?:0|[1-9][0-9]*)"
PRERELEASE = rf"(?:{NUMBER}|[0-9a-zA-Z-]*[a-zA-Z-][0-9a-zA-Z-]*)"
VERSION = rf"{NUMBER}\.{NUMBER}\.{NUMBER}(?:-{PRERELEASE}(?:\.{PRERELEASE})*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?"
TOP_LEVEL_KEYS = {
    "schemaVersion", "key", "name", "description", "version",
    "loginRequired", "entries", "artifact", "multiInstance", "configSchema", "proxyEndpoints",
}
FIELD_TYPES = {"text", "number", "url", "select", "secret", "secret_url"}
FIELD_KEYS = {
    "key", "type", "label", "required", "placeholder", "help",
    "allowedOrigin", "allowedPath", "requiredQueryParams", "summaryQueryParams", "options",
}
PROXY_KEYS = {"method", "urlFromField", "cacheSeconds", "timeoutMs"}
ALLOWED_ASSET_RE = re.compile(
    r"^assets/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:js|mjs|css|png|jpg|jpeg|webp|gif|woff2?)$"
)


def _check_string(obj, field, limit):
    val = obj.get(field)
    if not isinstance(val, str) or not val.strip() or len(val) > limit or any(ord(c) < 32 or ord(c) == 127 for c in val):
        raise ValueError(f"字段 {field} 无效")
    return val


def _validate_url_whitelist(field):
    origin = _check_string(field, "allowedOrigin", 255)
    path = _check_string(field, "allowedPath", 256)
    parsed = urlparse(origin)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
        or parsed.path
        or (parsed.port not in (None, 443))
    ):
        raise ValueError("allowedOrigin 必须为无路径的 HTTPS Origin")
    if not path.startswith("/") or ".." in path or "\\" in path or "?" in path or "#" in path:
        raise ValueError("allowedPath 必须为合法绝对路径")


def _validate_param_array(field, prop):
    if prop not in field:
        return
    arr = field[prop]
    if not isinstance(arr, list) or len(arr) > 20:
        raise ValueError(f"{prop} 必须为不超过 20 项的数组")
    for item in arr:
        if not isinstance(item, str) or not re.fullmatch(r"[a-zA-Z0-9_.-]{1,64}", item):
            raise ValueError(f"{prop} 包含非法参数名：{item!r}")


def _validate_config_schema(subapp):
    if "configSchema" not in subapp:
        return None, set()
    schema = subapp["configSchema"]
    if not isinstance(schema, dict) or set(schema.keys()) != {"fields"}:
        raise ValueError("configSchema 必须仅包含 fields")
    fields = schema["fields"]
    if not isinstance(fields, list) or not fields or len(fields) > 20:
        raise ValueError("configSchema.fields 必须为 1-20 个字段")
    seen_keys = set()
    whitelist_fields = set()
    for field in fields:
        if not isinstance(field, dict) or not set(field.keys()).issubset(FIELD_KEYS):
            raise ValueError("configSchema 字段包含不支持的属性")
        key = _check_string(field, "key", 64)
        ftype = _check_string(field, "type", 32)
        _check_string(field, "label", 64)
        if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]{0,63}", key) or key in seen_keys or ftype not in FIELD_TYPES:
            raise ValueError(f"configSchema 字段标识或类型无效：{key!r}")
        seen_keys.add(key)
        if "required" in field and type(field["required"]) is not bool:
            raise ValueError("required 必须为布尔值")
        if "placeholder" in field:
            _check_string(field, "placeholder", 256)
        if "help" in field:
            _check_string(field, "help", 256)
        if ftype == "secret_url" or "allowedOrigin" in field or "allowedPath" in field:
            _validate_url_whitelist(field)
            whitelist_fields.add(key)
        _validate_param_array(field, "requiredQueryParams")
        _validate_param_array(field, "summaryQueryParams")
        if ftype == "select":
            options = field.get("options")
            if not isinstance(options, list) or not options or len(options) > 50 or len(set(options)) != len(options):
                raise ValueError("select 字段 options 无效")
            for opt in options:
                if not isinstance(opt, str) or not opt.strip() or len(opt) > 128 or any(ord(c) < 32 or ord(c) == 127 for c in opt):
                    raise ValueError("select 选项无效")
        elif "options" in field:
            raise ValueError("非 select 字段不能声明 options")
    return schema, whitelist_fields


def _validate_proxy_endpoints(subapp, whitelist_fields):
    if "proxyEndpoints" not in subapp:
        return None
    endpoints = subapp["proxyEndpoints"]
    if not isinstance(endpoints, dict) or not endpoints or len(endpoints) > 20:
        raise ValueError("proxyEndpoints 必须为 1-20 个端点")
    for eid, ep in endpoints.items():
        if not isinstance(eid, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,63}", eid):
            raise ValueError(f"代理端点标识无效：{eid!r}")
        if not isinstance(ep, dict) or not set(ep.keys()).issubset(PROXY_KEYS):
            raise ValueError(f"代理端点 {eid} 包含不支持的属性")
        if _check_string(ep, "method", 16) != "GET":
            raise ValueError(f"代理端点 {eid} 仅支持 GET")
        url_field = _check_string(ep, "urlFromField", 64)
        if url_field not in whitelist_fields:
            raise ValueError(f"代理端点 {eid} 引用了未配置白名单的字段：{url_field}")
        if "cacheSeconds" in ep:
            cache = ep["cacheSeconds"]
            if type(cache) is not int or cache < 0 or cache > 300:
                raise ValueError("cacheSeconds 必须在 0-300 之间")
        if "timeoutMs" in ep:
            timeout = ep["timeoutMs"]
            if type(timeout) is not int or timeout < 1000 or timeout > 15000:
                raise ValueError("timeoutMs 必须在 1000-15000 之间")
    return endpoints


def metadata(root):
    pkg = json.loads((root / "package.json").read_text(encoding="utf-8"))
    key, version = pkg["name"], pkg["version"]
    if not re.fullmatch(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*", key):
        raise ValueError("应用编码需要小写字母、数字和单连字符")
    if not re.fullmatch(VERSION, version):
        raise ValueError("版本号需要符合 SemVer")
    subapp = pkg["subapp"]
    name, description = subapp["displayName"], pkg["description"]
    if not all(isinstance(value, str) and value.strip() for value in (name, description)):
        raise ValueError("应用名称和描述不能为空")
    login_required = subapp.get("loginRequired")
    if type(login_required) is not bool:
        raise ValueError("package.json 中的 subapp.loginRequired 必须为布尔值")
    meta = {
        "schemaVersion": 1,
        "key": key,
        "name": name,
        "description": description,
        "version": version,
        "loginRequired": login_required,
        "entries": dict(ENTRIES),
    }
    if "multiInstance" in subapp:
        if type(subapp["multiInstance"]) is not bool:
            raise ValueError("package.json 中的 subapp.multiInstance 必须为布尔值")
        meta["multiInstance"] = subapp["multiInstance"]
    schema, whitelist_fields = _validate_config_schema(subapp)
    if schema is not None:
        meta["configSchema"] = schema
    endpoints = _validate_proxy_endpoints(subapp, whitelist_fields)
    if endpoints is not None:
        meta["proxyEndpoints"] = endpoints
    return meta


def archive_name(meta):
    return f"{meta['key']}-{meta['version']}.zip"


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def allowed_zip_entry(name):
    return name in {"index.html", "preview.html", "THIRD-PARTY-NOTICES.md"} or bool(ALLOWED_ASSET_RE.fullmatch(name))


def verify(directory, meta):
    filename = archive_name(meta)
    archive = directory / filename
    if {item.name for item in directory.iterdir()} != {"manifest.json", filename}:
        raise ValueError("发布目录应包含一份清单和对应 ZIP")
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    expected = {**meta, "artifact": {"file": filename, "sha256": digest(archive)}}
    if (
        manifest != expected
        or not set(manifest.keys()).issubset(TOP_LEVEL_KEYS)
        or type(manifest["schemaVersion"]) is not int
        or type(manifest["loginRequired"]) is not bool
    ):
        raise ValueError("清单与应用元数据、制品文件名或 SHA-256 不一致")
    with ZipFile(archive) as bundle:
        names = set()
        for info in bundle.infolist():
            name = info.orig_filename
            if (
                name != info.filename
                or "\\" in name
                or ":" in name
                or any(part in ("", ".", "..") for part in name.split("/"))
                or not allowed_zip_entry(name)
            ):
                raise ValueError(f"ZIP 条目路径无效或不在白名单：{name!r}")
            if name in names or stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG):
                raise ValueError(f"ZIP 条目重复或不是普通文件：{name!r}")
            names.add(name)
        if any(entry not in names or bundle.getinfo(entry).file_size == 0 for entry in ENTRIES.values()):
            raise ValueError("ZIP 缺少非空的完整页或预览页")
        if bundle.testzip() is not None:
            raise ValueError("ZIP 内容校验失败")
    return manifest


if __name__ == "__main__":
    try:
        root = Path.cwd()
        meta = metadata(root)
        release = root / "release" / meta["version"]
        verify(release, meta)
        print(f"已校验 {release.name}/{archive_name(meta)}")
    except (OSError, ValueError, TypeError, KeyError, BadZipFile) as error:
        sys.exit(f"校验失败：{error}")
