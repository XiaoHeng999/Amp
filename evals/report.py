"""Generate a self-contained overview. Relative evidence links stay local."""

import json
import sys
from collections import Counter
from html import escape
from pathlib import Path


def table(headers, rows):
    def line(cells, tag):
        return (
            "<tr>"
            + "".join(f"<{tag}>{escape(str(x))}</{tag}>" for x in cells)
            + "</tr>"
        )

    return (
        "<table>"
        + line(headers, "th")
        + "".join(line(row, "td") for row in rows)
        + "</table>"
    )


def render(out):
    def load(name):
        return json.loads((out / (name + ".json")).read_text())

    data = load("summary")
    steps = data["steps"]
    counts = Counter(step["status"] for step in steps)
    title = f"Amp · {data['options']['suite']} · {out.name}"
    page = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Amp Ubuntu</title>
<style>body{background:#f5f7fa;color:#17344c;max-width:1060px;margin:3% auto;padding:0 3%;font:16px/1.6 system-ui}
table{display:block;overflow:auto;border-collapse:collapse;background:white;width:100%}
th,td{text-align:left;padding:.45rem 1rem;border-bottom:1px solid #dde5ed;white-space:nowrap}
th{background:#19465d;color:white}td{min-width:6rem}td:first-child{width:40%}
h2{margin:2em 0 .4em}a{color:#086957}img{width:48%;margin:1%}small{color:#466581}
</style>"""
    page += f"<h1>{escape(title)}</h1><small>{escape(data['commit'])} · {escape(data['node'])}"
    page += " · 工作区有变更" if data["dirty"] else ""
    page += (
        "</small><p>阶段统计　"
        + "　".join(f"{k} {counts[k]}" for k in ("PASS", "FAIL", "BLOCKED"))
        + "</p>"
    )
    page += table(
        ["阶段", "结果", "秒", "用例通过", "跳过"],
        [
            (
                s["name"],
                s["status"],
                s["seconds"],
                s.get("pass", "—"),
                s.get("skipped", "—"),
            )
            for s in steps
        ],
    )
    for name in ["agent", "live", "replay"]:
        if not (out / (name + ".json")).exists():
            continue
        rows = load(name)
        page += f"<h2>{name} · {sum(r['status'] == 'PASS' for r in rows)} / {len(rows)}</h2>"
        if name != "live":
            page += "<p>固定输入与工具链验证，不计入真实模型能力排名。</p>"
        page += table(
            ["题目", "执行方式", "结果", "毫秒", "输入 Token", "输出 Token"],
            [
                (
                    r["id"],
                    r["kind"],
                    r["status"],
                    r["ms"],
                    r.get("inputTokens", "—"),
                    r.get("outputTokens", "—"),
                )
                for r in rows
            ],
        )
    if (out / "recovery.json").exists():
        page += "<h2>进程中断与恢复</h2>" + table(
            ["故障点", "验证次数"], load("recovery")["counts"].items()
        )
    if (out / "stress.json").exists():
        page += "<h2>HTTP 创建任务</h2>" + table(
            ["并发", "任务数", "请求/秒", "P50 ms", "P95 ms", "P99 ms", "RSS MiB"],
            [
                (
                    r["concurrency"],
                    r["count"],
                    r["perSecond"],
                    r["p50ms"],
                    r["p95ms"],
                    r["p99ms"],
                    round(r["rss"] / 2**20, 1),
                )
                for r in load("stress")[-20:]
            ],
        )
    page += "<h2>本地证据</h2>"
    for image in sorted(out.glob("approval-*.png")):
        page += (
            f'<a href="{image.name}"><img src="{image.name}" alt="{image.name}"></a>'
        )
    page += "<p>" + " · ".join(
        f'<a href="{escape(p.name)}">{escape(p.name)}</a>'
        for p in sorted(out.iterdir())
        if p.is_file() and p.name != "index.html"
    )
    (out / "index.html").write_text(page + "</p></html>")


if __name__ == "__main__":
    render(Path(sys.argv[1]))
