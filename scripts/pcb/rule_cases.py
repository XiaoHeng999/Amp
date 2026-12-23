"""Self-contained native CLI regression projects, with explicit IDs across mutations."""

import argparse
import json
import uuid
from pathlib import Path


def uid(seed: int, label: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"amp/{seed}/{label}"))


def board(seed: int, variant: str) -> str:
    x, y = 6 + seed % 4, 8 + seed % 5
    edge = f'(stroke (width 0.05) (type default)) (layer "Edge.Cuts") (uuid "{uid(seed, "edge")}")'
    outline = f"(gr_rect (start 0 0) (end 40 25) (fill none) {edge})"
    if variant == "open":
        outline = f"(gr_line (start 0 0) (end 40 0) {edge})"

    def part(ref: str, at: float, net: int) -> str:
        label = "GND" if net == 1 else "VCC"
        return f"""(footprint "TeachingPad" (layer "F.Cu") (uuid "{uid(seed, ref)}") (at {at} {y})
        {"(locked yes)" if ref == "R1" else ""}
        (property "Reference" "{ref}" (at 0 -2) (layer "F.SilkS") (uuid "{uid(seed, ref + "-ref")}"))
        (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net {net} "{label}")
          (uuid "{uid(seed, ref + "-pad")}")))"""

    parts = ""
    if variant not in {"blank", "open", "dangling", "no_schematic"}:
        tied = variant in {"routed", "disconnected"}
        parts = part("J1", x, 1) + part(
            "R1", x + 1.05 if variant == "clearance" else 24, 1 if tied else 2
        )
        if variant == "routed":
            parts += f'(segment (start {x} {y}) (end 24 {y}) (width 0.3) (layer "F.Cu") (net 1) (uuid "{uid(seed, "track")}"))'
    nets = '(net 1 "GND")' if parts else ""
    if variant in {"base", "clearance"}:
        nets += '(net 2 "VCC")'
    return f"""(kicad_pcb (version 20240108) (generator "pcbnew")
    (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
    (net 0 "") {nets}
    {outline}
    {parts})"""


def schematic(seed: int, dangling: bool) -> str:
    wire = f'(wire (pts (xy 25.4 25.4) (xy 50.8 25.4)) (stroke (width 0) (type default)) (uuid "{uid(seed, "wire")}"))'
    return f"""(kicad_sch (version 20231120) (generator "eeschema")
    (uuid "{uid(seed, "sheet")}") (paper "A4") (lib_symbols)
    {wire if dangling else ""}
    (sheet_instances (path "/" (page "1"))))"""


def generate(root: Path, seed: int) -> None:
    root.mkdir(parents=True)
    expected = {
        "blank": ["clean", "clean"],
        "open": ["invalid_outline", "clean"],
        "base": ["no_errors", "clean"],
        "clearance": ["clearance", "clean"],
        "routed": ["no_errors", "clean"],
        "disconnected": ["unconnected_items", "clean"],
        "dangling": ["clean", "wire_dangling"],
        "no_schematic": ["clean", "not_applicable"],
    }
    for name in expected:
        folder = root / name
        folder.mkdir()
        (folder / "demo.kicad_pro").write_text("{}\n", encoding="utf-8")
        (folder / "demo.kicad_dru").write_text(
            '(version 1)\n(rule "Teaching clearance" (constraint clearance (min 0.2mm)))\n',
            encoding="utf-8",
        )
        (folder / "demo.kicad_pcb").write_text(board(seed, name), encoding="utf-8")
        if name != "no_schematic":
            (folder / "demo.kicad_sch").write_text(
                schematic(seed, name == "dangling"), encoding="utf-8"
            )
    (root / "suite.json").write_text(
        json.dumps({"seed": seed, "expected": expected}, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--seed", type=int, default=42)
    opts = parser.parse_args()
    generate(opts.root, opts.seed)
