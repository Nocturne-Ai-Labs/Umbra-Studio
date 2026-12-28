"""Build the local Studio core. Requires Blood 0.0.23, Python 3.10+ and a C compiler."""
from __future__ import annotations

import argparse
import hashlib
import io
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile
import blood_sdk

ROOT = Path(__file__).resolve().parents[1] / "native"
CORE = ROOT / "core"
RULES = ROOT / "rules"
VENDOR = CORE / "vendor"
SQLITE = "sqlite-amalgamation-3550000"
ARCHIVE = f"https://www.sqlite.org/2026/{SQLITE}.zip"
SHA3 = "d1ae05ff834bde94ce8d795034d3727ea12fae09711b96703539ba580b824214"
WINDOWS = os.name == "nt"
HOST = "windows" if WINDOWS else "linux"
CC = os.environ.get("BLOOD_CC", "clang")


def run(*args, cwd=CORE):
    subprocess.run([str(v) for v in args], cwd=cwd, check=True)


def install_sqlite(archive: Path | None):
    cached = VENDOR / f"{SQLITE}.zip"
    VENDOR.mkdir(exist_ok=True)
    for os_name in ("windows", "linux"):
        (VENDOR / os_name).mkdir(exist_ok=True)
    if archive or cached.exists():
        data = (archive or cached).read_bytes()
    else:
        print(f"Downloading {ARCHIVE}", flush=True)
        with urllib.request.urlopen(ARCHIVE, timeout=90) as response:
            data = response.read(8 << 20)
    if hashlib.sha3_256(data).hexdigest() != SHA3:
        raise SystemExit("Unexpected SQLite source archive. Check the pinned upstream SHA3-256.")
    if archive != cached and not cached.exists():
        cached.write_bytes(data)
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        for name in ["sqlite3.c", "sqlite3.h"]:
            contents = package.read(f"{SQLITE}/{name}")
            target = VENDOR / name
            if not target.exists() or target.read_bytes() != contents:
                target.write_bytes(contents)


def build_library(target, zig):
    folder = VENDOR / target
    windows = target == "windows"
    library = folder / ("umbra_sqlite.lib" if windows else "libumbra_sqlite.a")
    stamp = folder / "build.sha256"
    flags = ["-O2", "-DSQLITE_ENABLE_FTS5", "-DSQLITE_OMIT_LOAD_EXTENSION", "-DSQLITE_THREADSAFE=1",
             "-DSQLITE_DQS=0", "-DSQLITE_DEFAULT_WAL_SYNCHRONOUS=2"]
    compiler = [CC]
    if not windows:
        flags.extend(["-fPIC", "-pthread"])
    if zig:
        compiler = [zig, "cc", "-target", "x86_64-linux-gnu.2.35"]
    signature = hashlib.sha256(repr((target, SHA3, compiler, flags)).encode()).hexdigest()
    if library.exists() and stamp.exists() and stamp.read_text() == signature:
        return library
    print(f"Compiling SQLite for {target} x64", flush=True)
    with tempfile.TemporaryDirectory(dir=folder) as build:
        obj = Path(build) / ("sqlite.obj" if windows else "sqlite.o")
        run(*compiler, *flags, "-c", VENDOR / "sqlite3.c", "-o", obj)
        output = Path(build) / library.name
        if windows:
            run("lld-link", "/lib", f"/out:{output}", obj)
        else:
            run(*([zig, "ar"] if zig else ["ar"]), "rcs", output, obj)
        output.replace(library)
        stamp.write_text(signature)
    return library


def cross_link(output, zig, library):
    with tempfile.TemporaryDirectory(dir=ROOT / "build") as folder:
        work = Path(folder)
        ir = work / "ir"
        run("blood", "build", "umbra.main", "--target", "linux-x64", "--emit", "ir", "-o", ir)
        manifest = (ir / "MANIFEST.txt").read_text().splitlines()
        if "target: x86_64-unknown-linux-gnu" not in manifest:
            raise SystemExit("Unexpected Blood target.")
        shards = []
        for line in manifest:
            match = re.match(r"^([0-9]+-[a-zA-Z0-9_-]+\.ll) ([0-9]+) ", line)
            if match:
                shard = ir / match[1]
                if shard.stat().st_size != int(match[2]):
                    raise SystemExit("Incomplete Blood IR.")
                shards.append(shard)
        if not shards:
            raise SystemExit("No IR emitted.")
        for i in range(0, len(shards), 32):
            run(CC, "-c", "--target=x86_64-unknown-linux-gnu", "-O2", "-march=x86-64",
                "-fPIC", "-ffp-contract=off", "-ffunction-sections", "-fdata-sections",
                *shards[i:i + 32], cwd=work)
        objects = [p.stem + ".o" for p in shards]
        run(zig, "cc", "-target", "x86_64-linux-gnu.2.35", "-O2", "-Wl,--gc-sections",
            *objects, CORE / "sqlite_abi.c", CORE / "filesystem_abi.c", library, "-lm", "-ldl", "-lpthread",
            "-o", output, cwd=work)
        if output.read_bytes()[:5] != b"\x7fELF\x02":
            raise SystemExit("Expected a 64-bit Linux executable.")


def build_rules(output):
    # The server loads one portable module on both hosts. Build it with the
    # same pinned compiler as the database and workflow executable.
    if not os.environ.get("BLOOD_WASM_LD"):
        candidates = ["wasm-ld", *(f"wasm-ld-{n}" for n in range(23, 15, -1))]
        linker = next((path for name in candidates if (path := shutil.which(name))), None)
        if not linker:
            raise SystemExit("Install LLVM lld (wasm-ld) or set BLOOD_WASM_LD.")
        os.environ["BLOOD_WASM_LD"] = linker
    run("blood", "build", "rules", "--target", "wasm32-unknown-unknown", "--emit", "cdylib",
        "--opt", "z", "-o", output, cwd=RULES)
    if not output.read_bytes().startswith(b"\0asm\x01\0\0\0"):
        raise SystemExit("Invalid Studio generation rules module.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sdk-archive", type=Path, help="Local copy of the pinned Blood SDK for offline builds")
    parser.add_argument("--sqlite-archive", type=Path, help="Local copy of the pinned upstream zip for offline builds")
    parser.add_argument("--cross-linux", metavar="ZIG", help="Build Linux x64 from Windows using a Zig 0.15.2 executable")
    parser.add_argument("--prepare", action="store_true", help="Only prepare native build dependencies")
    parser.add_argument("--test", action="store_true", help="Check, lint and test the host before building")
    args = parser.parse_args()
    if platform.machine().lower() not in ("amd64", "x86_64") or platform.system() not in ("Windows", "Linux"):
        raise SystemExit("Use Windows or Linux x64.")
    os.environ.setdefault("BLOOD_CPU", "generic")
    os.environ.setdefault("BLOOD_CC", shutil.which(CC) or CC)
    (ROOT / "build").mkdir(exist_ok=True)
    (ROOT / "bin").mkdir(exist_ok=True)
    # Blood rejects caches inside the source checkout. Keep explicit host overrides.
    cache = Path.home() / ".cache" / "umbra-studio" / "blood" / blood_sdk.VERSION
    os.environ.setdefault("BLOOD_CACHE_DIR", str(cache))
    if not args.prepare:
        blood_sdk.prepare(ROOT / "build", args.sdk_archive)
    zig = str(Path(args.cross_linux).resolve(strict=True)) if args.cross_linux else None
    if zig:
        os.environ.setdefault("ZIG_GLOBAL_CACHE_DIR", str(ROOT / "build" / "zig-global"))
        os.environ.setdefault("ZIG_LOCAL_CACHE_DIR", str(ROOT / "build" / "zig-cache"))
    target = "linux" if zig else HOST
    install_sqlite(args.sqlite_archive)
    library = build_library(target, zig)
    if args.prepare:
        return
    if args.test:
        if zig:
            raise SystemExit("Run --test on the host, then run --cross-linux separately.")
        for package in (RULES, CORE):
            for command in ("check", "lint", "test"):
                run("blood", command, cwd=package)
    output = ROOT / "bin" / ("umbra-core.exe" if target == "windows" else "umbra-core")
    with tempfile.TemporaryDirectory(dir=ROOT / "build") as folder:
        staged = Path(folder) / output.name
        rules = Path(folder) / "umbra-rules.wasm"
        build_rules(rules)
        if zig:
            cross_link(staged, zig, library)
        else:
            run("blood", "build", "umbra.main", "-o", staged)
            subprocess.run([staged, "version"], input=b"{}", check=True)
        rules.replace(output.with_name(rules.name))
        staged.replace(output)
    print(f"\nBuilt {output}")


if __name__ == "__main__":
    main()
