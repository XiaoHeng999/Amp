"""Ubuntu-only Amp suite. Run with python3 evals/run.py --help."""

import argparse
import datetime
import hashlib
import json
import os
import pathlib
import re
import signal
import subprocess
import sys
import time

from report import render

root = pathlib.Path(__file__).resolve().parents[1]
os.chdir(root)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "suite",
    choices=["all", "quick", "engineering", "ui", "agent", "recovery", "stress", "live", "replay"],
    nargs="?",
    default="all",
)
parser.add_argument("--rounds", type=int, default=100)
parser.add_argument("--tasks", type=int, default=1000)
parser.add_argument("--seed", type=int, default=42)
parser.add_argument("--seconds", type=int, default=0)
parser.add_argument("--tape", default="")
args = parser.parse_args()
if args.suite == "replay" and not pathlib.Path(args.tape).is_file():
    parser.error("replay needs --tape PATH")
if min(args.tasks, args.rounds) < 1 or args.seconds < 0:
    parser.error("invalid workload")
os.environ["PATH"] = (
    str(root / ".tools/node/node_modules/.bin") + ":" + os.environ["PATH"]
)
os.environ.setdefault(
    "BLENDER_BIN",
    str(pathlib.Path.home() / ".cache/blender-video/blender-4.5.3-linux-x64/blender"),
)
if args.suite != "live":
    for key in ("AMP_REAL_MODEL_PROVIDER", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DEEPSEEK_API_KEY"):
        os.environ.pop(key, None)
os.umask(0o077)
out = root / "evals/reports" / datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
out.mkdir(parents=True)
print(out, flush=True)
os.environ["AMP_EVAL_EVIDENCE"] = str(out)
steps = []


def output(*cmd):
    return subprocess.check_output(cmd, text=True).strip()


meta = {
    "commit": output("git", "rev-parse", "HEAD"),
    "node": output("node", "-v"),
    "options": vars(args),
    "dirty": bool(output("git", "status", "--porcelain")),
    "lockHashes": {
        name: hashlib.sha256(
            (root / name / "package-lock.json").read_bytes()
        ).hexdigest()
        for name in ["desktop", "host"]
    },
    "steps": steps,
}


def report():
    data = json.dumps(meta, indent=2, ensure_ascii=False)
    (out / "summary.json").write_text(data)
    render(out)


def run(name, cmd, timeout=240, tap=False, cwd=root):
    print(name, flush=True)
    log = out / (name + ".log")
    start = time.monotonic()
    with log.open("w") as f:
        child = subprocess.Popen(
            cmd, cwd=cwd, stdout=f, stderr=subprocess.STDOUT, start_new_session=True
        )
        try:
            code = child.wait(timeout)
        except (subprocess.TimeoutExpired, KeyboardInterrupt) as error:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()
            if isinstance(error, KeyboardInterrupt):
                raise
            code = 124
    if not code and name in (
        "package",
        "task",
        "workbench",
        "fault",
        "workbench-cases",
        "layout",
        "theme",
        "chat-ui",
        "workspace-ui",
    ):
        result = out / (name + ".json")
        if not result.exists() or not json.loads(result.read_text()).get("passed"):
            code = 1
        if name == "workbench-cases":
            for artifact in ["trace.zip", "ui.mp4", "versions.png"] + [
                f"approval-{w}{suffix}.png" for w in (1280, 1366, 1920, 2560) for suffix in ("", "-1", "-2")
            ]:
                if (
                    not (out / artifact).is_file()
                    or not (out / artifact).stat().st_size
                ):
                    code = 1
    row = {"name": name, "seconds": round(time.monotonic() - start, 3), "exit": code}
    if tap:
        counts = {
            k: int(v)
            for k, v in re.findall(
                r"^# (pass|fail|cancelled|skipped) (\d+)", log.read_text(), re.MULTILINE
            )
        }
        row.update(counts)
        if not counts.get("pass") or any(
            counts.get(k) for k in ["fail", "cancelled", "skipped"]
        ):
            code = 1
    row["status"] = (
        "PASS" if not code else "BLOCKED" if name == "live" and code == 2 else "FAIL"
    )
    steps.append(row)
    report()
    if code:
        print(log.read_text()[-1500:], file=sys.stderr)
    return code == 0


def tests(folder, names):
    dist = "dist" if folder == "host" else "dist-electron"
    return run(
        folder,
        ["node", "--test", "--test-reporter=tap"]
        + [f"{dist}/test/{n}.test.js" for n in names.split()],
        tap=True,
        cwd=root / folder,
    )


def main():
    if not re.match(r"v22\.(19|[2-9]\d)\.", meta["node"]):
        parser.error("Use Node 22.19+ (22.x)")
    if not run("host-build", ["npm", "--prefix", "host", "run", "build"]):
        return
    if args.suite in ("all", "engineering"):
        run("engineering-oracle", [sys.executable, "evals/engineering/oracle.py"])
        run("engineering-comparison", [sys.executable, "evals/engineering/test_compare.py"])
        run("engineering-sandbox", ["node","--test","evals/engineering/sandbox.test.mjs"],tap=True)
        if args.suite == "engineering":
            tests("host","pi-runner coding-change-sets")
    if args.suite in ("all", "quick"):
        for folder, commands in [
            ("host", ["typecheck", "lint", "syntax"]),
            ("desktop", ["check", "build", "syntax"]),
        ]:
            for cmd in commands:
                if not run(folder + "-" + cmd, ["npm", "--prefix", folder, "run", cmd]):
                    return
        tests(
            "host",
            """actions approval-http artifacts blender-workflow browser-workflow channel-adapter chat checkpoints
          coding-change-sets config conversation conversation-upgrade create-conflict create-transaction cross-domain database-init
          domain-packages duplicate-create extension-flow faults file-tools get-events get-task health
          mcp memory model-budget model-context model-routing pi-runner pi-tools preview-jobs protocol
          release-diagnostics resume run-table scheduler skills snapshots start step-table storage
          task-api task-table tool-catalog""",
        )
        tests(
            "desktop",
            "conversation event-feed host-paths host-process package preview-selection recent-task task-client task-reconnect workspace-view",
        )
    if args.suite in ("all", "ui") and run(
        "pack", ["npm", "--prefix", "desktop", "run", "pack:linux"], 600
    ):
        exe = root / "desktop/release/linux-unpacked/amp-desktop"
        with exe.open("rb") as f:
            meta["executableSha256"] = hashlib.sha256(f.read()).hexdigest()
        xvfb = ["xvfb-run", "-a", "-s", "-screen 0 2560x1440x24"]
        for name in ["package", "task", "workbench", "fault", "workbench-cases"]:
            script = "workbench" if name == "fault" else name
            prefix = ["bash", "evals/record.sh"] if name == "workbench-cases" else []
            run(
                name,
                xvfb
                + prefix
                + [
                    "node",
                    f"desktop/dist-electron/scripts/smoke-{script}.js",
                    str(exe),
                    str(out / (name + ".json")),
                ]
                + (["--fault"] if name == "fault" else []),
            )
        run("layout", xvfb + ["node", "desktop/scripts/smoke-layout.mjs"])
        run("theme", xvfb + ["node", "desktop/scripts/smoke-theme.mjs"])
        run("chat-ui", xvfb + ["node", "desktop/scripts/smoke-chat-ui.mjs"])
        run("workspace-ui", xvfb + ["node", "desktop/scripts/smoke-workspace-ui.mjs"])
        run(
            "domains",
            xvfb + ["node", "desktop/scripts/smoke-domains.mjs", "--core-only"],
        )
    for name in ["agent", "recovery", "stress", "live", "replay"]:
        if name == "stress" and any(s["status"] != "PASS" for s in steps):
            print("Stress withheld after earlier failure")
            continue
        if args.suite == name or (
            args.suite == "all" and name not in ("live", "replay")
        ):
            run(
                name,
                [
                    "node",
                    "evals/"
                    + ("agent" if name in ("live", "replay") else name)
                    + ".mjs",
                    name,
                    str(args.rounds),
                    str(args.seed),
                    str(args.tasks),
                    str(args.seconds),
                    args.tape,
                ],
                args.seconds + 600,
            )


main()
report()
print(out / "index.html")
sys.exit(int(any(s["status"] != "PASS" for s in steps)))
