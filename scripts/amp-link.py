"""Windows: py amp-link.py connect USER@HOST. Linux: python3 scripts/amp-link.py dev."""
import argparse
import base64
import json
import os
from pathlib import Path
import select
import shutil
import socket
import subprocess as sp
import sys

ROOT = Path(__file__).resolve().parents[1]
LINK = Path.home() / ".amp-link"
SOCK = str(LINK / "amp.sock")
SOURCES = ("desktop", "host", "contracts", "scripts", "tsconfig.base.json")
JOBS = {
    "install": ["host ci", "desktop ci"],
    "test": ["host run check", "desktop run check", "desktop test"],
    "smoke": ["desktop run pack:win", "desktop run smoke:desktop"],
    "dev": ["desktop run electron:dev"],
}


def snapshot():
    paths = sp.check_output(["git", "ls-files", "-z", "--cached", "--others",
                             "--exclude-standard", "--", *SOURCES], cwd=ROOT)
    files = {}
    for name in paths.decode().split("\0"):
        path = ROOT / name
        if (path.is_file() and not path.is_symlink() and
                (name == "desktop/.nvmrc" or path.suffix in {".mts", ".ts", ".tsx", ".mjs", ".js", ".json", ".html", ".css", ".svg", ".py"})):
            files[name] = base64.b64encode(path.read_bytes()).decode()
    return files


def sync(root, files):
    if not {"host/package.json", "desktop/package.json"} <= files.keys():
        raise ValueError("Incomplete Amp snapshot")
    manifest = root / ".synced"
    previous = json.loads(manifest.read_text()) if manifest.exists() else []
    changed = 0
    for name in sorted(set(previous) | files.keys()):
        path = (root / name).resolve()
        if (name.split("/")[0] not in SOURCES or ":" in name or "\\" in name
                or ".." in name.split("/") or root not in path.parents):
            raise ValueError(f"Invalid path: {name}")
        if name not in files:
            path.unlink(missing_ok=True)
        else:
            data = base64.b64decode(files[name], validate=True)
            if path.exists() and path.read_bytes() == data:
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        changed += 1
    manifest.write_text(json.dumps(list(files)))
    return f"Synced {len(files)} files, changed {changed}"


def serve():
    # One local request per socket connection, one persistent SSH stdio stream.
    import fcntl
    LINK.mkdir(mode=0o700, exist_ok=True)
    with (LINK / "lock").open("w") as lock, socket.socket(socket.AF_UNIX) as server:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        Path(SOCK).unlink(missing_ok=True)
        server.bind(SOCK)
        server.listen(1)
        print("Amp link ready", file=sys.stderr)
        while sys.stdin not in select.select([server, sys.stdin], [], [])[0]:
            with server.accept()[0] as client:
                request = client.makefile("rb").readline()
                if not request:
                    continue
                sys.stdout.buffer.write(request)
                sys.stdout.buffer.flush()
                reply = sys.stdin.buffer.readline()
                if not reply:
                    return
                try:
                    client.sendall(reply)
                except BrokenPipeError:
                    pass


def tail(log, size=6000):
    with log.open("rb") as stream:
        stream.seek(max(0, log.stat().st_size - size))
        return stream.read().decode(errors="replace")


def find_npm(root, install):
    if os.name != "nt":
        return "npm.cmd"
    name = "node-v22.24.0-win-x64"
    local = root / ".tools" / name
    candidates = [local, Path(os.environ["ProgramFiles"]) / "nodejs"]
    if node := shutil.which("node.exe"):
        candidates.insert(0, Path(node).parent)
    for folder in candidates:
        if (folder / "npm.cmd").is_file() and (folder / "node.exe").is_file():
            version = sp.check_output([str(folder / "node.exe"), "-v"], text=True).strip()
            if version.startswith("v22.") and int(version.split(".")[1]) >= 19:
                break
    else:
        if not install:
            raise RuntimeError("Node 22.19+ missing. Run install first.")
        import hashlib
        import io
        import urllib.request
        import zipfile
        print("Installing portable Node.js in", local, flush=True)
        url = f"https://nodejs.org/dist/v22.24.0/{name}.zip"
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366":
            raise ValueError("Node.js ZIP checksum mismatch")
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            archive.extractall(local.parent)
        folder = local
    if os.environ["PATH"].split(os.pathsep)[0] != str(folder):
        os.environ["PATH"] = str(folder) + os.pathsep + os.environ["PATH"]
    return str(folder / "npm.cmd")


def connect(host):
    root = Path(r"D:\AMP") if os.name == "nt" else LINK / "work"
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if not (root / ".synced").is_file() and any(root.iterdir()):
        sys.exit(f"First sync requires an empty directory: {root}")
    log = root / "npm.log"
    print(f"Amp workspace: {root}", flush=True)
    dev = None
    cmd = ["ssh", "-T", "-o", "ServerAliveInterval=30", "--", host,
           "python3 \"$HOME/project/Amp/scripts/amp-link.py\" serve"]
    with sp.Popen(cmd, stdin=sp.PIPE, stdout=sp.PIPE) as ssh:
        try:
            for line in ssh.stdout:
                reply = {"ok": True}
                try:
                    action, files = json.loads(line)
                    print(action, flush=True)
                    running = dev is not None and dev.poll() is None
                    if running and action in JOBS:
                        raise RuntimeError("Run stop first, or sync for hot reload")
                    message = sync(root, files) if files is not None else str(root)
                    if action == "stop" and running:
                        sp.run(["taskkill", "/PID", str(dev.pid), "/T", "/F"], check=True)
                        message = "Stopped Amp dev"
                    elif action == "status":
                        message += f" dev={running}"
                    elif action == "log":
                        message = tail(log)
                    elif action in JOBS:
                        npm = find_npm(root, action == "install")
                        with log.open("wb") as output:
                            for job in JOBS[action]:
                                proc = sp.Popen([npm, "--prefix", *job.split()], cwd=root,
                                                stdin=sp.DEVNULL, stdout=output, stderr=sp.STDOUT)
                                if action == "dev":
                                    dev = proc
                                    message += f"\nDev started PID {dev.pid}, check log for readiness"
                                else:
                                    try:
                                        code = proc.wait(timeout=180 if action == "test" else 900)
                                    except sp.TimeoutExpired:
                                        sp.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], check=True)
                                        raise RuntimeError(f"Timed out: {job}\n{tail(log)}") from None
                                    if code:
                                        raise RuntimeError(tail(log))
                            if action != "dev":
                                message += "\n" + tail(log, 1500)
                    reply["message"] = message
                except Exception as exc:
                    reply = {"ok": False, "message": str(exc)}
                ssh.stdin.write(json.dumps(reply).encode() + b"\n")
                ssh.stdin.flush()
        finally:
            if dev is not None and dev.poll() is None:
                sp.run(["taskkill", "/PID", str(dev.pid), "/T", "/F"])
    return ssh.returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["connect", "serve", "status", "sync", "stop", "log", *JOBS])
    parser.add_argument("host", nargs="?")
    args = parser.parse_args()
    if args.action == "connect":
        if not args.host:
            parser.error("connect requires USER@HOST")
        return connect(args.host)
    if args.action == "serve":
        return serve()
    with socket.socket(socket.AF_UNIX) as client:
        try:
            client.connect(SOCK)
        except (FileNotFoundError, ConnectionRefusedError):
            sys.exit("Windows offline. Run py amp-link.py connect USER@HOST on Windows.")
        files = snapshot() if args.action in JOBS or args.action == "sync" else None
        client.sendall(json.dumps([args.action, files]).encode() + b"\n")
        line = client.makefile("rb").readline()
        if not line:
            sys.exit("Windows disconnected")
        reply = json.loads(line)
        print(reply["message"])
        return int(not reply["ok"])


if __name__ == "__main__":
    sys.exit(main())
