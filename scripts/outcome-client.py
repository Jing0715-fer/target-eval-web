#!/usr/bin/env python3
"""
Target-Eval-Web 下游电镜工具链标准联调客户端（零第三方依赖，仅用 Python 3 标准库）。

支持对接：
  - GET  /api/projects/<projectId>/outcome-contract   拉取脱敏构建体序列与本中心实测先验 JSON
  - GET  /api/projects/<projectId>/structagent-pack   拉取 StructAgent SPA 先验任务包（v1）
  - POST /api/integrations/outcomes/ingest            按 TargetOutcome v1.0 契约幂等回推实测结果

环境变量：
  TARGET_EVAL_BASE_URL   服务地址（必填，或通过 --base-url 传入）
  INTEGRATION_API_TOKEN  回推鉴权 Bearer Token（需与服务端 .env 中配置一致）

示例：
  python scripts/outcome-client.py --base-url <TARGET_EVAL_BASE_URL> pull --project-id <id> --out prior.json
  python scripts/outcome-client.py --base-url <TARGET_EVAL_BASE_URL> push --project-code PRJ-2026-001 --run-id sa-j42-v1 \
    --source struct_agent --stage data_collect --verdict success --resolution 2.65 --particles 185000
  python scripts/outcome-client.py --base-url <TARGET_EVAL_BASE_URL> push --file payload.json --dry-run
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path
from typing import Any

VALID_SOURCES = ("struct_agent", "molvision", "cryosparc", "relion", "lims", "custom")
VALID_STAGES = ("expression", "purification", "neg_stain", "cryo_screen", "data_collect", "model_build")
VALID_VERDICTS = ("success", "partial", "blocked", "failed")


def _build_url(base_url: str, path: str) -> str:
    return base_url.rstrip("/") + "/" + path.lstrip("/")


def _request_json(
    method: str,
    url: str,
    *,
    payload: dict[str, Any] | None = None,
    bearer_token: str | None = None,
    timeout: int = 20,
) -> tuple[int, dict[str, Any]]:
    headers = {"Accept": "application/json"}
    data: bytes | None = None

    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"

    if bearer_token:
        headers["Authorization"] = f"Bearer {bearer_token}"

    req = urllib.request.Request(url=url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            body = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            body = {"ok": False, "error": raw}
        return err.code, body
    except urllib.error.URLError as err:
        return 0, {"ok": False, "error": f"网络连接失败: {err.reason}"}


def cmd_pull(args: argparse.Namespace) -> int:
    if not args.base_url:
        print("[FAIL] 请通过 --base-url 或环境变量 TARGET_EVAL_BASE_URL 指定服务地址", file=sys.stderr)
        return 2
    encoded_id = urllib.parse.quote(args.project_id, safe="")
    url = _build_url(args.base_url, f"/api/projects/{encoded_id}/outcome-contract")
    status, body = _request_json("GET", url, timeout=args.timeout)

    if status != 200 or not body.get("ok"):
        print(f"[FAIL] GET {url} -> HTTP {status}: {body.get('error', body)}", file=sys.stderr)
        return 1

    rendered = json.dumps(body, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(rendered + "\n", encoding="utf-8")
        constructs = len(body.get("constructs", []))
        targets = len(body.get("project", {}).get("targetIds", []))
        print(f"[OK] 已拉取先验契约到 {args.out}（targets={targets}, constructs={constructs}）")
    else:
        print(rendered)
    return 0


def cmd_pull_prior(args: argparse.Namespace) -> int:
    if not args.base_url:
        print("[FAIL] 请通过 --base-url 或环境变量 TARGET_EVAL_BASE_URL 指定服务地址", file=sys.stderr)
        return 2
    encoded_id = urllib.parse.quote(args.project_id, safe="")
    url = _build_url(args.base_url, f"/api/projects/{encoded_id}/structagent-pack")
    status, body = _request_json("GET", url, timeout=args.timeout)

    if status != 200 or not body.get("ok"):
        print(f"[FAIL] GET {url} -> HTTP {status}: {body.get('error', body)}", file=sys.stderr)
        return 1

    rendered = json.dumps(body, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(rendered + "\n", encoding="utf-8")
        fam = body.get("project", {}).get("family", "unknown")
        constructs = len(body.get("activeConstructs", []))
        guard = body.get("spaPriors", {}).get("membraneMicelleGuard", False)
        print(f"[OK] 已拉取 StructAgent 先验包到 {args.out}（family={fam}, membraneGuard={guard}, activeConstructs={constructs}）")
    else:
        print(rendered)
    return 0


def _build_payload_from_args(args: argparse.Namespace) -> dict[str, Any]:
    if args.file:
        return json.loads(Path(args.file).read_text(encoding="utf-8"))

    if not args.run_id:
        raise ValueError("必须提供 --run-id 作为幂等键（或通过 --file 传入完整 JSON）")
    if not (args.project_id or args.project_code):
        raise ValueError("必须提供 --project-id 或 --project-code 之一")

    payload: dict[str, Any] = {
        "schemaVersion": "1.0",
        "sourceSystem": args.source,
        "externalRunId": args.run_id,
        "stage": args.stage,
        "verdict": args.verdict,
        "recordedAt": args.recorded_at or date.today().isoformat(),
    }
    if args.project_id:
        payload["projectId"] = args.project_id
    if args.project_code:
        payload["projectCode"] = args.project_code
    if args.target_id:
        payload["targetId"] = args.target_id.strip().upper()
    if args.construct_name:
        payload["constructName"] = args.construct_name
    if args.host:
        payload["expressionHost"] = args.host
    if args.detergent:
        payload["detergent"] = args.detergent
    if args.grid_type:
        payload["gridType"] = args.grid_type
    if args.grid_verdict:
        payload["gridScreeningVerdict"] = args.grid_verdict
    if args.resolution is not None:
        payload["finalResolutionA"] = args.resolution
    if args.particles is not None:
        payload["particleCount"] = args.particles
    if args.failure:
        payload["failureTaxonomy"] = args.failure
    if args.rescue:
        payload["rescueActionTaken"] = args.rescue
    if args.notes:
        payload["notes"] = args.notes
    return payload


def cmd_push(args: argparse.Namespace) -> int:
    try:
        payload = _build_payload_from_args(args)
    except Exception as exc:
        print(f"[FAIL] 参数无效: {exc}", file=sys.stderr)
        return 2

    if args.dry_run:
        target_label = _build_url(args.base_url, "/api/integrations/outcomes/ingest") if args.base_url else "/api/integrations/outcomes/ingest"
        print(f"[DRY-RUN] POST {target_label}")
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0

    if not args.base_url:
        print("[FAIL] 请通过 --base-url 或环境变量 TARGET_EVAL_BASE_URL 指定服务地址", file=sys.stderr)
        return 2

    token = (args.token or os.environ.get("INTEGRATION_API_TOKEN") or "").strip()
    if not token:
        print("[FAIL] 缺少 Bearer Token：请设置环境变量 INTEGRATION_API_TOKEN 或传入 --token", file=sys.stderr)
        return 2

    url = _build_url(args.base_url, "/api/integrations/outcomes/ingest")
    status, body = _request_json("POST", url, payload=payload, bearer_token=token, timeout=args.timeout)
    if status != 200 or not body.get("ok"):
        print(f"[FAIL] POST {url} -> HTTP {status}: {body.get('error', body)}", file=sys.stderr)
        if body.get("issues"):
            for issue in body["issues"]:
                print(f"  - {issue}", file=sys.stderr)
        return 1

    print(
        f"[OK] 回推成功 | project={body.get('projectCode')} | run={body.get('externalRunId')} "
        f"| idempotentUpdate={body.get('idempotentUpdate')} | updatedTargets={body.get('updatedTargets')}"
    )
    print(json.dumps(body, ensure_ascii=False, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Target-Eval-Web 下游工具链标准联调客户端")
    parser.add_argument(
        "--base-url",
        default=os.environ.get("TARGET_EVAL_BASE_URL", ""),
        help="服务地址（必填，或通过环境变量 TARGET_EVAL_BASE_URL 传入）",
    )
    parser.add_argument("--timeout", type=int, default=20, help="请求超时秒数（默认 20）")

    sub = parser.add_subparsers(dest="command", required=True)

    p_pull = sub.add_parser("pull", help="拉取项目脱敏先验契约 JSON")
    p_pull.add_argument("--project-id", required=True, help="Target-Eval-Web 项目 ID")
    p_pull.add_argument("--out", help="输出 JSON 文件路径（省略则打印到 stdout）")
    p_pull.set_defaults(func=cmd_pull)

    p_prior = sub.add_parser("pull-prior", help="拉取 StructAgent SPA 先验任务包（structagent-prior-pack.v1）")
    p_prior.add_argument("--project-id", required=True, help="Target-Eval-Web 项目 ID")
    p_prior.add_argument("--out", help="输出 JSON 文件路径（省略则打印到 stdout）")
    p_prior.set_defaults(func=cmd_pull_prior)

    p_push = sub.add_parser("push", help="按 TargetOutcome v1.0 幂等回推实测结果")
    p_push.add_argument("--file", help="直接从 JSON 文件读取完整请求体")
    p_push.add_argument("--token", help="Bearer Token（默认读取 INTEGRATION_API_TOKEN）")
    p_push.add_argument("--project-id", help="项目 ID")
    p_push.add_argument("--project-code", help="项目编号或 Genius 编号")
    p_push.add_argument("--run-id", help="幂等运行 ID（externalRunId，2~80 位字母/数字/._:-）")
    p_push.add_argument("--source", choices=VALID_SOURCES, default="struct_agent", help="来源工具链")
    p_push.add_argument("--stage", choices=VALID_STAGES, default="data_collect", help="实验阶段")
    p_push.add_argument("--verdict", choices=VALID_VERDICTS, default="success", help="实测结论")
    p_push.add_argument("--target-id", help="UniProt 靶点 ID")
    p_push.add_argument("--construct-name", help="构建体名称")
    p_push.add_argument("--host", help="表达宿主")
    p_push.add_argument("--detergent", help="去垢剂 / 膜体系")
    p_push.add_argument("--grid-type", help="载网型号")
    p_push.add_argument("--grid-verdict", help="冷冻筛样结论（pass/preferred_orientation/aggregation 等）")
    p_push.add_argument("--resolution", type=float, help="实测分辨率（Å，0.8~25）")
    p_push.add_argument("--particles", type=int, help="有效粒子数")
    p_push.add_argument("--failure", action="append", help="异常分类标签（可重复传入，最多 6 项）")
    p_push.add_argument("--rescue", help="救援或优化措施")
    p_push.add_argument("--notes", help="补充实验备注")
    p_push.add_argument("--recorded-at", help="记录日期（YYYY-MM-DD，默认当天）")
    p_push.add_argument("--dry-run", action="store_true", help="仅打印请求体，不实际发送")
    p_push.set_defaults(func=cmd_push)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
