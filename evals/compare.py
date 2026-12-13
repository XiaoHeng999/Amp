"""Compare F01–F05 results, optionally using user-supplied per-million-token rates."""

import argparse
import json
import math
from pathlib import Path
from statistics import median

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "reports", nargs="+", type=Path, help="live.json, replay.json or agent.json"
)
parser.add_argument(
    "--rates",
    type=Path,
    help="JSON mapping provider/model to [input,output] per 1M tokens",
)
args = parser.parse_args()
rates = json.loads(args.rates.read_text()) if args.rates else {}
baseline = None
for file in args.reports:
    rows = [row for row in json.loads(file.read_text()) if row["id"].startswith("F")]
    hashes = {r["id"]: r.get("fixtureHash") for r in rows}
    if (
        len(rows) != 5
        or set(hashes) != {"F01", "F02", "F03", "F04", "F05"}
        or not all(hashes.values())
    ):
        parser.error(f"incomplete file benchmark in {file}")
    if baseline is not None and hashes != baseline:
        parser.error("fixture versions differ")
    baseline = hashes
    labels = {(r["kind"], r.get("provider"), r.get("model")) for r in rows}
    if len(labels) != 1:
        parser.error("mixed models or modes")
    kind, provider, model = labels.pop()
    label = f"{provider}/{model}" if kind == "Live" else kind
    passed = [r for r in rows if r["status"] == "PASS"]
    usage = None
    cost = None
    if kind == "Live" and all("inputTokens" in r and "outputTokens" in r for r in rows):
        usage = [
            sum(r[field] for r in rows) for field in ("inputTokens", "outputTokens")
        ]
        if label in rates:
            prices = rates[label]
            if len(prices) != 2 or not all(math.isfinite(p) and p >= 0 for p in prices):
                parser.error("invalid prices")
            cost = sum(n * p for n, p in zip(usage, prices)) / 1_000_000
    print(
        json.dumps(
            {
                "file": str(file),
                "mode": label,
                "pass": len(passed),
                "total": len(rows),
                "failed": [r["id"] for r in rows if r["status"] != "PASS"],
                "medianSuccessMs": median(r["ms"] for r in passed) if passed else None,
                "inputOutputTokens": usage,
                "estimatedCost": cost,
                "estimatedCostPerSuccess": cost / len(passed)
                if cost is not None and passed
                else None,
            }
        )
    )
