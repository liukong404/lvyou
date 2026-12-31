"""Repack an HBuilderX standard-base APK with locally built uni-app resources.

This is a local DEBUG packaging workaround: it swaps the embedded demo app
(assets/apps/<appid>/www) of the standard base with the output of
`uni build -p app`, so the result can be installed and launched without
HBuilderX or a DCloud account. The resulting APK is NOT a release build and
uses the base's debug runtime and debug signature.

Usage:
    python repack-base-apk.py --base android_base.apk --www dist/build/app \
        --out lvyou-debug-unsigned.apk --appid HBuilder

The output still has to be signed (e.g. jarsigner) before installing.
"""
from __future__ import annotations

import argparse
import json
import os
import zipfile


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True, help="HBuilderX android_base.apk")
    parser.add_argument("--www", required=True, help="uni-app dist/build/app directory")
    parser.add_argument("--out", required=True, help="unsigned APK output path")
    parser.add_argument("--appid", default="HBuilder", help="appid used by the base control file")
    parser.add_argument("--name", default=None, help="optional app name written to manifest.json")
    args = parser.parse_args()

    www = os.path.abspath(args.www)
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    prefix = f"assets/apps/{args.appid}/www/"
    removed = 0
    kept = 0

    with zipfile.ZipFile(args.base) as zin, zipfile.ZipFile(out, "w") as zout:
        for info in zin.infolist():
            name = info.filename
            if name.startswith("META-INF/") and (
                name.endswith("MANIFEST.MF")
                or name.endswith(".SF")
                or name.endswith(".RSA")
                or name.endswith(".DSA")
                or name.endswith(".EC")
            ):
                continue
            if name.startswith(prefix):
                removed += 1
                continue
            target = zipfile.ZipInfo(name, date_time=info.date_time)
            target.compress_type = info.compress_type
            target.external_attr = info.external_attr
            target.internal_attr = info.internal_attr
            target.create_system = info.create_system
            zout.writestr(target, zin.read(name))
            kept += 1

        added = 0
        for root, _dirs, files in os.walk(www):
            for filename in files:
                full = os.path.join(root, filename)
                relative = os.path.relpath(full, www).replace("\\", "/")
                data = open(full, "rb").read()
                if relative == "manifest.json":
                    manifest = json.loads(data.decode("utf-8"))
                    manifest["id"] = args.appid
                    if args.name:
                        manifest["name"] = args.name
                    data = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
                target = zipfile.ZipInfo(prefix + relative, date_time=(2026, 12, 31, 0, 0, 0))
                target.compress_type = zipfile.ZIP_DEFLATED
                target.external_attr = 0o644 << 16
                zout.writestr(target, data)
                added += 1

    print(f"wrote {out}: kept {kept} entries, replaced {removed} app entries, added {added} app files")
    print("sign it before installing, e.g.: jarsigner -keystore debug.keystore -storepass android "
          "-keypass android -sigalg SHA256withRSA -digestalg SHA-256 "
          "-signedjar lvyou-debug.apk lvyou-debug-unsigned.apk androiddebugkey")


if __name__ == "__main__":
    main()
