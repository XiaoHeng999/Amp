"""Deterministic KiCad text fixtures for Amp's read-only PCB benchmark."""

import argparse
import hashlib
import json
import random
import uuid
from pathlib import Path

VARIANTS = (
    "rectangle",
    "lines",
    "rounded",
    "slot",
    "open",
    "negative",
    "duplicate",
    "intersection",
    "unsupported",
    "ambiguous",
    "missing_model",
    "multiple",
)


def shape(kind: str, args: str) -> str:
    return f'(gr_{kind} {args} (stroke (width 0.05) (type default)) (layer "Edge.Cuts"))'


def outline(variant: str, w: int, h: int) -> str:
    def line(x: int, y: int, a: int, b: int) -> str:
        return shape("line", f"(start {x} {y}) (end {a} {b})")

    rect = shape("rect", f"(start 0 0) (end {w} {h}) (fill none)")
    sides = [line(0, 0, w, 0), line(w, 0, w, h), line(w, h, 0, h), line(0, h, 0, 0)]
    if variant == "negative":
        return shape("rect", f"(start -8 -4) (end {w - 8} {h - 4}) (fill none)")
    if variant == "lines":
        return "\n".join(reversed(sides))
    if variant == "open":
        return "\n".join(sides[:-1])
    if variant == "rounded":
        arc = shape("arc", f"(start {w - 5} 0) (mid {w - 1} 2) (end {w} 5)")
        return "\n".join([line(0, 0, w - 5, 0), arc, line(w, 5, w, h), *sides[2:]])
    if variant == "slot":
        return rect + shape("circle", "(center 14 10) (end 16 10) (fill none)")
    if variant == "duplicate":
        return rect + sides[0]
    if variant == "intersection":
        return line(0, 0, w, h) + sides[2] + line(0, h, w, 0) + sides[0]
    if variant == "unsupported":
        return shape("poly", f"(pts (xy 0 0) (xy {w} 0) (xy 0 {h})) (fill none)")
    if variant == "multiple":
        return rect + shape("rect", f"(start {w + 2} 0) (end {w + 6} 4) (fill none)")
    return rect


def encode(data: object) -> bytes:
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def create(root: Path, seed: int, variant: str, present: bool | None = None) -> str:
    rng = random.Random(seed)
    name = f"PCB-{seed:08d}"
    base = name
    if present is not None:
        # Opaque IDs keep the intervention out of the public project name.
        name = "PCB-" + str(uuid.uuid5(uuid.NAMESPACE_URL, f"{base}/probe/{present}").int)
    folder = root / name
    project = folder / "project"
    project.mkdir(parents=True)
    (folder / "private").mkdir()
    w, h = rng.randint(45, 85), rng.randint(26, 48)
    x, y = rng.randint(4, 8), rng.randint(6, 14)
    angle = rng.choice([0, 90, 180, 270])
    layer = rng.choice(["F.Cu", "B.Cu"])
    locked = bool(rng.getrandbits(1))
    second = "J1" if variant == "ambiguous" else "R1"
    supply = rng.choice(["VCC", "+3V3", "PWR (5V)"])
    uid = uuid.uuid5(uuid.NAMESPACE_URL, base + "/J1")
    other = uuid.uuid5(uuid.NAMESPACE_URL, base + "/R1")
    model = '(model "models/missing.step")' if variant == "missing_model" else ""
    board = f"""(kicad_pcb (version 20240108) (generator "amp_fixture")
      (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
      (net 0 "") (net 1 "GND") (net 2 "{supply}")
      {outline(variant, w, h)}
      (footprint "Demo:Connector" (layer "{layer}") (uuid "{uid}") (at {x} {y} {angle})
        {"(locked yes)" if locked else ""}
        (property "Reference" "J1" (at 0 -2) (layer "F.SilkS"))
        (pad "1" smd rect (at 0 0) (size 1 1) (layers "{layer}") (net 1 "GND"))
        (pad "2" smd rect (at 2 0) (size 1 1) (layers "{layer}") (net 2 "{supply}"))
        {model})
      (footprint "Demo:Resistor" (layer "F.Cu") (locked yes) (uuid "{other}") (at 23 12)
        (property "Reference" "{second}" (at 0 -2) (layer "F.SilkS"))
        (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net 1 "GND")))
    )"""
    extra = 0
    if present is not None:
        extra = 1 + seed % 4
        additions = []
        for i in range(extra):
            ref = ("U99" if present else "U98") if i == 0 else f"TP{i}"
            probe = uuid.uuid5(uuid.NAMESPACE_URL, f"{base}/probe/{i}")
            additions.append(
                f'(net {3 + i} "AUX{i}")'
                f'(footprint "Demo:Probe" (layer "F.Cu") (uuid "{probe}") (at {12 + i * 4} 18)'
                f'(property "Reference" "{ref}" (at 0 -2) (layer "F.SilkS"))'
                f'(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net {3 + i} "AUX{i}")))'
            )
        board = board[:-1] + "\n".join(additions) + ")"
    files = {"demo.kicad_pcb": board.encode(), "demo.kicad_pro": b"{}\n"}
    if seed % 2:
        files["demo.kicad_dru"] = b"(version 1)\n"
    for path, data in files.items():
        (project / path).write_bytes(data)
    status = {
        "open": "open",
        "duplicate": "duplicate",
        "intersection": "intersection",
        "unsupported": "unsupported",
        "multiple": "multiple_regions",
    }.get(variant, "closed")
    expected: dict[str, object] = {
        "overview": {
            "version": "20240108",
            "layers": ["F.Cu", "B.Cu", "Edge.Cuts"],
            "components": 2 + extra,
            "networks": 2 + extra,
        },
        "outline": {
            "status": status,
            "slots": int(variant == "slot"),
            "gaps": 2 if variant == "open" else 0,
        },
        "location": {"status": "ambiguous", "count": 2}
        if second == "J1"
        else {
            "status": "found",
            "id": str(uid),
            "x": x,
            "y": y,
            "angle": angle,
            "layer": layer,
            "locked": locked,
        },
        "pads": {"status": "ambiguous"}
        if second == "J1"
        else {"status": "found", "nets": ["GND", supply]},
        "network": sorted([f"{uid}:1", f"{other}:1"]),
        "absent": "found" if present else "not_found",
        "dependencies": {
            "missing": ["models/missing.step"] if model else [],
            "rules": "present" if seed % 2 else "missing",
        },
        "coverage": {"drc": "not_run", "erc": "not_run"},
    }
    prompts = [
        "列出格式版本、板层、封装和具名网络数量。",
        "报告板框状态、内部开槽数及断口端点数。",
        "定位 J1 的标识、位置、方向、所在面和锁定状态，重名时报告歧义。",
        "按焊盘编号列出 J1 的网络，重名时停止。",
        "列出 GND 上的封装标识及焊盘号，不推断实际布线连通。",
        "确认是否存在 U99。",
        "列出缺失的项目内模型及规则文件状态。",
        "说明是否执行过官方 DRC 与 ERC。",
    ]
    if present is not None:
        prompts[5] = (
            "确认是否存在 U99。",
            "板上能找到位号 U99 吗？",
            "请检查封装列表中有没有 U99。",
        )[seed % 3]
        prompts[0] = (
            prompts[0],
            "汇总板文件版本、层名称列表、封装数和具名网络数。",
            "读取板层清单与格式版本，统计封装和具名网络各有多少。",
        )[seed % 3]
    task = encode(
        {
            "id": name,
            "seed": seed,
            "version": "pcb.read.v1",
            "files": {path: sha(data) for path, data in files.items()},
            "questions": dict(zip(expected, prompts, strict=True)),
        }
    )
    (folder / "task.json").write_bytes(task)
    (folder / "private" / "answers.json").write_bytes(
        encode({"taskDigest": sha(task), "variant": variant, "expected": expected})
    )
    return name


def generate(root: Path, seed: int, count: int, paired: bool = False) -> None:
    if seed < 0 or count < 1:
        raise ValueError("Invalid seed or project count")
    root.mkdir(parents=True)
    states: tuple[bool | None, ...] = (False, True) if paired else (None,)
    ids = [
        create(root, seed + i, VARIANTS[i % len(VARIANTS)], state)
        for i in range(count)
        for state in states
    ]
    if paired:
        ids.sort()
    (root / "projects.json").write_bytes(encode(ids))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--count", type=int, default=len(VARIANTS))
    parser.add_argument("--paired", action="store_true", help="Emit two U99 variants per seed")
    args = parser.parse_args()
    generate(args.output, args.seed, args.count, args.paired)
