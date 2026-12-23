"""Record local KiCad CLI capabilities without opening any project or invoking checks."""

import argparse
import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import TypedDict


class Capability(TypedDict):
    available: bool
    advertises_json: bool


class Probe(TypedDict):
    status: str
    executable: str | None
    version: str | None
    commands: dict[str, Capability]
    drc: str
    erc: str


def run(binary: str, *args: str) -> str:
    result = subprocess.run(
        [binary, *args], capture_output=True, text=True, errors="replace", timeout=10, check=True
    )
    return (result.stdout + "\n" + result.stderr).strip()


def probe(executable: str) -> Probe:
    binary = shutil.which(executable)
    result: Probe = {
        "status": "unavailable",
        "executable": binary,
        "version": None,
        "commands": {},
        "drc": "not_run",
        "erc": "not_run",
    }
    if binary is None:
        return result
    try:
        version = run(binary, "version")
    except (OSError, subprocess.SubprocessError):
        result["status"] = "version_error"
        return result
    if not version:
        result["status"] = "version_error"
        return result
    result["version"] = version.splitlines()[0]
    result["status"] = "probed"
    for domain, command in [("pcb", "drc"), ("sch", "erc")]:
        try:
            help_text = run(binary, domain, command, "--help").lower()
        except (OSError, subprocess.SubprocessError):
            help_text = ""
        result["commands"][command] = {
            "available": bool(help_text),
            "advertises_json": "--format" in help_text and "json" in help_text,
        }
        if not help_text:
            result["status"] = "partial"
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", default=os.environ.get("AMP_KICAD_CLI", "kicad-cli"))
    parser.add_argument("--output", type=Path)
    options = parser.parse_args()
    data = probe(options.binary)
    text = json.dumps(data, indent=2)
    if options.output:
        with options.output.open("x", encoding="utf-8") as stream:
            stream.write(text + "\n")
    print(text)
    if data["status"] != "probed":
        raise SystemExit(2)
