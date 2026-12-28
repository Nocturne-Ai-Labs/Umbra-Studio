"""Use the pinned host compiler from PATH or a project-local verified SDK."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request
import zipfile

VERSION = "0.0.23"
WINDOWS = os.name == "nt"
NAME = f"blood-{VERSION}-" + ("windows-x86_64.zip" if WINDOWS else "linux-x86_64.tar.gz")
SHA256 = ("5db3eb5c56217271f373b0000e5e6f8943a2eb22bf043af9d9da8aa95a2869dc" if WINDOWS else
          "22bc7b4896607dfc0d69dab91db54416b94367b81646e77d12054f682866ec9a")
URL = f"https://github.com/anomalyco/blood/releases/download/v{VERSION}/{NAME}"


def unpack(archive: Path, target: Path):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise SystemExit(f"Unexpected digest for {NAME}. Refusing to run the compiler.")
    if WINDOWS:
        with zipfile.ZipFile(archive) as package:
            # The compiler ships deeply nested proof filenames. Python's
            # default Win32 paths can fail even in a short source checkout.
            path = str(target)
            if not path.startswith("\\\\?\\"):
                path = "\\\\?\\UNC\\" + path[2:] if path.startswith("\\\\") else "\\\\?\\" + path
            package.extractall(path)
    else:
        with tarfile.open(archive, "r:gz") as package:
            for item in package:
                if not (item.isfile() or item.isdir()) or not (target / item.name).resolve().is_relative_to(target):
                    raise SystemExit("Invalid SDK path")
                package.extract(item, target)


def prepare(build: Path, archive: Path | None):
    binary = shutil.which("blood")
    if not binary or archive:
        sdk = build / f"sdk-{VERSION}-{'windows' if WINDOWS else 'linux'}"
        tool = sdk / ("bin/blood.exe" if WINDOWS else "blood")
        if not tool.is_file():
            with tempfile.TemporaryDirectory(dir=build) as tmp:
                package = archive or (Path(tmp) / NAME)
                if not archive:
                    print(f"Downloading {URL}", flush=True)
                    with urllib.request.urlopen(URL, timeout=180) as response, package.open("xb") as file:
                        shutil.copyfileobj(response, file)
                staged = Path(tmp).resolve() / "toolchain"
                unpack(package, staged)
                staged.rename(sdk)
        binary = str(tool)
        os.environ["PATH"] = str(tool.parent) + os.pathsep + os.environ["PATH"]
        if not WINDOWS:
            os.environ["BLOOD_STD_STORE"] = str(sdk / "std-store")
    version = subprocess.check_output([binary, "--version"], text=True).strip().split()
    if version[:2] != ["blood", VERSION]:
        raise SystemExit(f"Use Blood {VERSION} on PATH or pass --sdk-archive with the matching archive.")
    return str(Path(binary).resolve())
