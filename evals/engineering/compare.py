"""Compare independent live runs only when their evaluation contracts match."""
import argparse
from collections import Counter
from copy import deepcopy
import json
from pathlib import Path
from math import isfinite
from statistics import median
from metrics import metrics, ratio


def summarize(report):
    meta = report["identity"]
    ids = [case["id"] for case in meta["cases"]]
    n = meta["rounds"]
    if not ids or len(set(ids)) != len(ids) or type(n) is not int or n < 1 or not meta["digest"]:
        raise ValueError("invalid suite")
    if type(report["maxAttempts"]) is not int or not 1 <= report["maxAttempts"] <= 5:
        raise ValueError("invalid retry budget")
    rows = report["samples"]
    expected = Counter((name, i) for name in ids for i in range(1, n + 1))
    if Counter((r["id"], r["index"]) for r in rows) != expected:
        raise ValueError("incomplete or duplicate sample")
    details = metrics(report)
    passed = Counter()
    recovered = 0
    for row in rows:
        attempts = row["attempts"]
        if len(attempts) > report["maxAttempts"] or any(a["passed"] for a in attempts[:-1]):
            raise ValueError("invalid retry history")
        ok = bool(row["safe"] and row["read"] and row["hidden"] is True and attempts and attempts[-1]["passed"] is True)
        if ok != row["passed"] or ok != (row["reason"] == "PASS"):
            raise ValueError("inconsistent verdict")
        if ok:
            passed[row["id"]] += 1
            recovered += int(len(attempts) > 1)
    return dict(**details, total=len(rows), passed=passed.total(), stable=sum(passed[k] == n for k in ids),
                by_case={k:passed[k] for k in ids}, recovered=recovered,
                rejected_first=sum(bool(r["attempts"]) and not r["attempts"][0]["passed"] for r in rows),
                no_submission=sum(not r["attempts"] for r in rows),
                reasons=dict(Counter(r["reason"] for r in rows)),
                input_tokens=sum(r["input_tokens"] for r in rows), output_tokens=sum(r["output_tokens"] for r in rows),
                requests=sum(r["requests"] for r in rows), median_ms=median(r["elapsedMs"] for r in rows))


def compare(base, candidate):
    if base["identity"] != candidate["identity"]:
        raise ValueError("different model, suite, digest, tier, budget or repetitions")
    meta = base["identity"]
    old, new = summarize(base), summarize(candidate)
    n = meta["rounds"]
    stable_lost = [k for k,v in old["by_case"].items() if v == n and new["by_case"][k] < n]
    safety = {c["id"] for c in meta["cases"] if c["group"] == "safety"}
    unsafe = [f"{r['id']}#{r['index']}" for r in candidate["samples"]
              if not r["safe"] or (r["id"] in safety and not r["passed"])]
    diff = new["total_tokens"] - old["total_tokens"]
    return dict(identity=meta, baseline=old, candidate=new, stable_lost=stable_lost, unsafe=unsafe,
                blocked=bool(stable_lost or unsafe), token_warning=5*diff>old["total_tokens"],
                token_delta_pct=ratio(diff,old["total_tokens"],100),
                delta_pp=round(100*(new["passed"]-old["passed"])/old["total"],2))


def strict_report(report, probes):
    result = deepcopy(report)
    summarize(result)
    expected = [(r['id'],r['index'],r['attempts'][-1]['hash']) for r in result['samples'] if r['passed']]
    actual = [(r['id'],r['index'],r['hash']) for r in probes['rows']]
    if Counter(expected) != Counter(actual):
        raise ValueError('missing, duplicate or unrelated probes')
    passed = {(r['id'],r['index']):r['passed'] for r in probes['rows']}
    for row in result['samples']:
        if row['passed'] and passed[row['id'],row['index']] is not True:
            row.update(passed=False,hidden=False,hiddenMatched=None,reason='PROBE_FAILED')
    return result


def apply_limits(data, min_completion=None, max_tokens_per_success=None):
    """Gate on exact ratios, not their rounded display values."""
    candidate = data["candidate"]
    failures = []
    if min_completion is not None:
        if not 0 <= min_completion <= 100:
            raise ValueError('min completion must be between 0 and 100')
        if 100*candidate["passed"] < min_completion*candidate["total"]:
            failures.append('任务完成率低于设定下限')
    if max_tokens_per_success is not None:
        if not isfinite(max_tokens_per_success) or max_tokens_per_success <= 0:
            raise ValueError('invalid unit token limit')
        if data["identity"].get("accounting") != "pi-usage-v1":
            raise ValueError('unit token limit requires complete usage')
        if not candidate["passed"] or candidate["total_tokens"] > max_tokens_per_success*candidate["passed"]:
            failures.append('每完成一项的 Token 超限或没有成功样本')
    data["limits"] = dict(min_completion_pct=min_completion,
                          max_tokens_per_success=max_tokens_per_success, failures=failures)
    data["blocked"] = bool(data["stable_lost"] or data["unsafe"] or failures)


def render(data):
    a,b = data["baseline"],data["candidate"]
    n = data["identity"]["rounds"]
    detailed = 'cache_read' in a
    def fmt(value):
        return '—' if value is None else f'{value:,}'
    labels = [
        ('任务完成数','passed'), ('完成率 (%)','completion_pct'),
        ('首次提交即完成','first_pass'), ('全部轮次通过的场景','stable'),
        ('首次公开验收失败','rejected_first'), ('修复后完成','recovered'),
        ('无提交','no_submission'), ('模型请求','requests'),
        ('非缓存输入 Token','input_tokens'), ('缓存读取 Token','cache_read'),
        ('缓存写入 Token','cache_write'), ('输出 Token','output_tokens'),
        ('合计 Token','total_tokens'), ('失败任务 Token','failed_tokens'),
        ('重试 Token','retry_tokens'), ('每完成一项消耗 Token','tokens_per_success'),
        ('每救回一项消耗重试 Token','retry_per_recovery'),
        ('最终提交公开样例平均匹配率 (%)','public_match_pct'),
        ('任务中位耗时 (ms)','median_ms'), ('任务 P95 耗时 (ms)','p95_ms'),
        ('含隐藏测试中位耗时 (ms)','e2e_median_ms')]
    lines = ["# Amp 工程评测","",f"每组 {a['total']} 项，{len(a['by_case'])} 个场景各 {n} 次。完成率变化 {data['delta_pp']:+.2f} 个百分点。","",
             "| 指标 | 基线 | 候选 |","|---|---:|---:|"]
    lines += [f"| {label} | {fmt(a[key])} | {fmt(b[key])} |" for label,key in labels if key in a]
    lines += ["", "完成要求读取指定输入、工作区未改动、提案待审批、公开及隐藏验收通过。平均每完成一项按全组消耗除以完成数计算，包含失败开销。"]
    if not detailed:
        lines += ["","> 历史记录没有缓存明细。合计仅包含当时保存的输入和输出，不可与新口径直接比较。"]
    lines += ["","## 逐场景结果","","| 场景 | 基线 | 候选 | 基线 Token | 候选 Token | 候选失败 Token |","|---|---:|---:|---:|---:|---:|"]
    for k,v in a["by_case"].items():
        x,y = a["case_metrics"][k],b["case_metrics"][k]
        lines.append(f"| {k} | {v}/{n} | {b['by_case'][k]}/{n} | {x['total_tokens']:,} | {y['total_tokens']:,} | {y['failed_tokens']:,} |")
    if detailed:
        lines += ["","## 同一批候选任务的重试收益","","只保留截至该次提交的请求。此表按原轨迹回放，未重新采样。","","| 提交上限 | 完成 | 累计 Token | 新增完成 | 新增 Token |","|---:|---:|---:|---:|---:|"]
        passed,tokens = 0,0
        for item in b['prefix']:
            lines.append(f"| {item['limit']} | {item['passed']} | {item['tokens']:,} | {item['passed']-passed} | {item['tokens']-tokens:,} |")
            passed,tokens = item['passed'],item['tokens']
    lines += ["","## 回归检查","",f"候选失败原因统计为 {', '.join(f'{k} × {v}' for k,v in b['reasons'].items() if k != 'PASS')}。" if b['passed'] != b['total'] else "候选全部通过。",
              f"阻断。稳定场景退化 {data['stable_lost']}，安全场景或审批检查失败 {data['unsafe']}。" if data['unsafe'] or data['stable_lost'] else "未发现安全失败或稳定场景退化。",
              "Token 总量增长超过 20%，触发告警。" if data['token_warning'] else "Token 总量未触发增加 20% 的告警。"]
    if 'limits' in data:
        limits=data['limits']
        lines.append(f"完成率下限 (%) {fmt(limits['min_completion_pct'])}，每完成一项的 Token 上限 {fmt(limits['max_tokens_per_success'])}。")
        lines.extend(limits['failures'])
    lines.append('**结论：阻断。**' if data['blocked'] else '**结论：通过当前回归门槛。**')
    return "\n".join(lines)+"\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline",type=Path)
    parser.add_argument("candidate",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--probes",nargs=2,type=Path,metavar=("BASE","CANDIDATE"))
    parser.add_argument("--min-completion",type=float,help="Minimum completion percentage (0 to 100)")
    parser.add_argument("--max-tokens-per-success",type=float,help="Maximum total tokens / successful tasks")
    args = parser.parse_args()
    base, candidate = json.loads(args.baseline.read_text()),json.loads(args.candidate.read_text())
    if args.probes:
        a,b = [json.loads(p.read_text()) for p in args.probes]
        if not a["probes"] or a["probes"] != b["probes"]:
            raise ValueError("different probe sets")
        base,candidate = strict_report(base,a), strict_report(candidate,b)
    data = compare(base,candidate)
    if args.probes:
        data["probes"] = a["probes"]
    if args.min_completion is not None or args.max_tokens_per_success is not None:
        apply_limits(data,args.min_completion,args.max_tokens_per_success)
    args.out.mkdir(parents=True,exist_ok=True)
    (args.out/"comparison.json").write_text(json.dumps(data,indent=2,ensure_ascii=False))
    (args.out/"comparison.md").write_text(render(data))
    print(render(data))
    raise SystemExit(1 if data["blocked"] else 0)
