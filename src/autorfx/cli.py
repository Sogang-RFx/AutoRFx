"""Command line: run the API, manage accounts, list samples, analyse a package, compare search modes."""

from __future__ import annotations

import argparse
import logging
import sys
import tempfile
import time
from pathlib import Path

import yaml

from autorfx.analysis import RuleOnlyProvider, SqliteCache, make_provider
from autorfx.analysis.usage import load_prices
from autorfx.auth import AuditLog, AuthError, AuthStore
from autorfx.auth.seed import WEB_URL, SeedError, memo_path, reset_password, seed_accounts
from autorfx.config import Settings, get_settings
from autorfx.guard import GuardError, assert_not_held_out
from autorfx.ingest import list_samples
from autorfx.org import OrgStore
from autorfx.pipeline import PipelineError, load_rfq, retrieval_engine, run_pipeline
from autorfx.retrieval import compare, score
from autorfx.retrieval.dense import load_encoder
from autorfx.rules import RulesError, Ruleset, load_ruleset


def _serve(args: argparse.Namespace) -> int:
    import uvicorn

    # One process: company departments, the placement lock, jobs and login throttling live in its memory,
    # so a WEB_CONCURRENCY in the environment must not start more (uvicorn reads it when workers is None).
    uvicorn.run(
        "autorfx.api:create_app",
        factory=True,
        host=args.host,
        port=args.port,
        reload=args.reload,
        workers=1,
    )
    return 0


def _samples(_: argparse.Namespace) -> int:
    for sample in list_samples(get_settings()):
        sys.stdout.write(f"{sample.id}\t파일 {len(sample.files)}개\t{sample.label}\n")
    return 0


DEFAULT_QUESTIONS = Path("data/questions/retrieval_ko.yaml")
DEFAULT_KEY_NAME = "retrieval_ko.yaml"


def _sources(args: argparse.Namespace, settings) -> tuple[list[Path], str, bool] | None:
    if args.sample:
        sample = next((s for s in list_samples(settings) if s.id == args.sample), None)
        if sample is None:
            sys.stderr.write(f"샘플 '{args.sample}'이(가) 없습니다. `autorfx samples`로 목록을 확인하세요.\n")
            return None
        return list(sample.files), sample.label, True
    if args.files:
        return [Path(f) for f in args.files], Path(args.files[0]).stem, False
    sys.stderr.write("파일 경로를 주거나 --sample을 지정하세요.\n")
    return None


def _analyze(args: argparse.Namespace) -> int:
    settings = get_settings()
    ruleset = load_ruleset(settings.rules_dir)
    found = _sources(args, settings)
    if found is None:
        return 2
    sources, name, is_sample = found
    # Without a key nothing is translated: no price file is read and no cache file is created.
    prices = load_prices(settings.translation_prices_path) if settings.llm_connected else None
    translations = SqliteCache(settings.cache_dir / "translation.sqlite") if settings.llm_connected else None
    try:
        workspace = run_pipeline(
            sources,
            name=name,
            settings=settings,
            ruleset=ruleset,
            provider=make_provider(settings, ruleset),
            is_sample=is_sample,
            now_ms=int(time.time() * 1000),
            translation_cache=translations,
            prices=prices,
        )
    finally:
        if translations is not None:
            translations.close()
    data = load_rfq(workspace, ruleset)
    flagged = sum(analysis.red_flag is not None for analysis in data.analyses)
    llm = "연결" if data.engines["llm_connected"] else "미연결"
    issues = len(data.consistency.issues)
    lines = [
        f"RFQ {data.manifest.id}: 파일 {len(data.manifest.files)}개, {data.manifest.page_count}쪽",
        f"분석 엔진: {data.engines['analysis']} (LLM {llm})",
        f"조항 {len(data.clauses)}개, 독소조항 후보 {flagged}개, 정합성 이슈 {issues}건",
        f"결과 위치: {workspace.root}",
    ]
    record = workspace.read_json(workspace.run_path)["translation"]  # type: ignore[index]
    if record["model"] != "none":
        cost = "단가 없음" if record["cost_usd"] is None else f"${record['cost_usd']}"
        lines.append(f"번역 추정 비용: {cost} ({record['usage']['calls']}회 호출)")
    sys.stdout.write("\n".join(lines) + "\n")
    return 0


def _compare_search(args: argparse.Namespace) -> int:
    """BM25 vs embedding vs hybrid on one RFQ, for a list of questions (report under data/work)."""
    if args.min_score is not None and not -1.0 <= args.min_score <= 1.0:  # before any pipeline work
        sys.stderr.write(f"--min-score 값은 -1에서 1 사이여야 합니다: {args.min_score}\n")
        return 2
    settings = get_settings()
    ruleset = load_ruleset(settings.rules_dir)
    # The questions are checked first, like in score-search: a missing or malformed file, or one from
    # the held-out evaluation set (INV-11), must not be found only after parsing and embedding.
    try:
        assert_not_held_out(Path(args.questions))
        questions = compare.load_questions(Path(args.questions))
    except (GuardError, ValueError, OSError, yaml.YAMLError) as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    model = args.model or settings.embedding_model
    if not model:
        sys.stderr.write("임베딩 모델을 정해 주세요: --model BAAI/bge-m3 또는 .env의 EMBEDDING_MODEL\n")
        return 2
    key = settings.openai_api_key.get_secret_value() if settings.openai_api_key else None
    encoder = load_encoder(model, openai_api_key=key, cache_dir=settings.cache_dir)
    if encoder is None:
        sys.stderr.write(f"임베딩 모델 '{model}'을(를) 불러오지 못했습니다. 위 로그를 확인하세요.\n")
        return 1
    found = _sources(args, settings)
    if found is None:
        return 2
    sources, name, is_sample = found
    gate = args.min_score if args.min_score is not None else settings.min_score_for(model)
    # Retrieval only needs parsing and chunking. The analysis runs on rules in its own temporary
    # workspace, so it neither spends API calls nor replaces the served analysis (possibly GPT) of the
    # same files under data/work. The embedding cache and the report stay where they are.
    with tempfile.TemporaryDirectory(prefix="autorfx-compare-") as tmp:
        scratch = settings.model_copy(update={"data_dir": Path(tmp)})
        workspace = run_pipeline(
            sources,
            name=name,
            settings=scratch,
            ruleset=ruleset,
            provider=RuleOnlyProvider(),
            is_sample=is_sample,
            now_ms=int(time.time() * 1000),
            retrieval=retrieval_engine(encoder),
        )
        data = load_rfq(workspace, ruleset, encoder=encoder, min_score=gate)
        rows = compare.run(data.index, questions, top=args.top)
    out = settings.work_dir / "_compare"
    out.mkdir(parents=True, exist_ok=True)
    stem = f"{data.manifest.id}-{time.strftime('%Y%m%d-%H%M')}"
    report = compare.to_markdown(rows, questions, title=name, model=encoder.name, gate=gate)
    (out / f"{stem}.md").write_text(report, encoding="utf-8")
    compare.to_csv(rows, out / f"{stem}.csv")
    sys.stdout.write(
        f"비교 결과: {out / (stem + '.md')}\n채점용 CSV: {out / (stem + '.csv')}\n"
        "RFQ 원문이 들어 있으니 깃허브에 올리지 마세요.\n"
    )
    return 0


def _parse_gates(text: str | None) -> tuple[float, ...]:
    if not text:
        return score.DEFAULT_GATES
    try:
        gates = tuple(float(g) for g in text.split(",") if g.strip())
    except ValueError as exc:
        raise ValueError(f"--gates는 쉼표로 구분한 숫자여야 합니다 (예: 0.5,0.55,0.6): {text}") from exc
    if not gates or any(not -1.0 <= g <= 1.0 for g in gates):
        raise ValueError(f"--gates 값은 -1에서 1 사이여야 합니다: {text}")
    return gates


def _score_search(args: argparse.Namespace) -> int:
    """Every development sample in the answer key, scored per mode and evidence gate (issue #14).

    Retrieval only needs parsing and chunking, so the analysis runs on rules even when an
    OpenAI key is set: scoring never spends API calls.
    """
    settings = get_settings()
    ruleset = load_ruleset(settings.rules_dir)
    key_path = Path(args.key) if args.key else settings.answer_keys_dir / DEFAULT_KEY_NAME
    questions_path = Path(args.questions)
    try:
        assert_not_held_out(key_path)
        assert_not_held_out(questions_path)
        gates = _parse_gates(args.gates)
        if not key_path.is_file():
            sys.stderr.write(f"정답 표가 없습니다: {key_path}\n")
            return 2
        questions = compare.load_questions(questions_path)
        answer_key = score.load_key(key_path, question_ids=[q.id for q in questions])
    except (GuardError, ValueError, OSError, yaml.YAMLError) as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    model = args.model or settings.embedding_model
    if not model:
        sys.stderr.write("임베딩 모델을 정해 주세요: --model BAAI/bge-m3 또는 .env의 EMBEDDING_MODEL\n")
        return 2
    samples = []
    for sample in list_samples(settings):
        keys = [k.match for k in answer_key.samples if k.match in sample.label]
        if len(keys) > 1:
            sys.stderr.write(
                f"정답 표의 {', '.join(keys)}이(가) 모두 같은 RFQ({sample.label})를 가리킵니다. "
                "하나만 남겨 주세요.\n"
            )
            return 2
        samples.append((sample, answer_key.for_sample(sample.label)))
    found = {k.match for _, k in samples if k is not None}
    missing = [k.match for k in answer_key.samples if k.match not in found]
    if missing and not args.allow_missing:
        sys.stderr.write(
            "정답 표에 있는 개발용 RFQ가 data/raw/dev에 없습니다: "
            + ", ".join(missing)
            + "\n일부만 채점하려면 --allow-missing을 붙이세요 (표에 빠진 RFQ가 표시됩니다).\n"
        )
        return 2
    api_key = settings.openai_api_key.get_secret_value() if settings.openai_api_key else None
    encoder = load_encoder(model, openai_api_key=api_key, cache_dir=settings.cache_dir)
    if encoder is None:
        sys.stderr.write(f"임베딩 모델 '{model}'을(를) 불러오지 못했습니다. 위 로그를 확인하세요.\n")
        return 1
    runs = []
    # A scoring run is rule-only, so it gets its own workspace: the served analysis of the
    # same files (possibly GPT) lives under data/work and must not be replaced (review on #22).
    # The embedding cache and the score report stay where they are.
    with tempfile.TemporaryDirectory(prefix="autorfx-score-") as tmp:
        scratch = settings.model_copy(update={"data_dir": Path(tmp)})
        for sample, sample_key in samples:
            if sample_key is None:
                continue
            workspace = run_pipeline(
                list(sample.files),
                name=sample.label,
                settings=scratch,
                ruleset=ruleset,
                provider=RuleOnlyProvider(),
                is_sample=True,
                now_ms=int(time.time() * 1000),
                retrieval=retrieval_engine(encoder),
            )
            data = load_rfq(workspace, ruleset, encoder=encoder)
            runs.append((sample_key.match, data.index, sample_key))
            sys.stdout.write(f"채점 대상: {sample.label}\n")
    if not runs:
        sys.stderr.write("정답 표의 samples와 맞는 개발용 RFQ가 data/raw/dev에 없습니다.\n")
        return 2
    rows = score.gate_rows(runs, questions, gates=gates, top=args.top)
    report = score.to_markdown(
        rows, model=encoder.name, source=answer_key.source, top=args.top, missing=missing
    )
    out = settings.work_dir / "_compare"
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"score-{time.strftime('%Y%m%d-%H%M')}.md"
    path.write_text(report, encoding="utf-8")
    sys.stdout.write(report + f"\n\n저장: {path}\n")
    return 0


def _accounts() -> tuple[Settings, Ruleset, OrgStore, AuthStore, AuditLog]:
    """The same account stores the server uses, company departments included (docs/auth-rbac.md §3a)."""
    settings = get_settings()
    ruleset = load_ruleset(settings.rules_dir)
    org = OrgStore(settings.work_dir, ruleset)
    store = AuthStore(
        settings.work_dir,
        department_ids=lambda: (*ruleset.department_ids, *(d.id for d in org.departments)),
        session_hours=settings.session_hours,
        placing=org.held,
    )
    return settings, ruleset, org, store, AuditLog(settings.work_dir)


def _memo(args: argparse.Namespace) -> Path:
    return Path(args.memo) if args.memo else memo_path(Path.cwd())


def _web_url(settings: Settings) -> str:
    return next(iter(settings.cors_origin_list), WEB_URL)


def _users_seed(args: argparse.Namespace) -> int:
    """Create the missing accounts. The passwords go to the memo and never to the terminal."""
    settings, ruleset, _, store, audit = _accounts()
    memo = _memo(args)
    created = seed_accounts(store, ruleset, memo, web_url=_web_url(settings))
    for user in created:
        audit.record("user_create", actor=None, target=user.username, detail="cli seed")
    if not created:
        sys.stdout.write("모든 계정이 이미 있습니다. 바꾼 것이 없습니다.\n")
        return 0
    names = ", ".join(user.username for user in created)
    sys.stdout.write(f"계정 {len(created)}개를 만들었습니다: {names}\n비밀번호: {memo}\n")
    admin_page = f"{_web_url(settings)}/admin/departments"
    sys.stdout.write(f"admin으로 로그인해 새 비밀번호를 정한 뒤, 부서와 계정은 {admin_page} 에서 만드세요.\n")
    return 0


def _users_list(_: argparse.Namespace) -> int:
    _, _, _, store, _ = _accounts()
    for user in store.list_users():
        state = "사용 중지" if user.disabled else "사용"
        sys.stdout.write(f"{user.username}\t{user.role}\t{user.department or '-'}\t{state}\n")
    return 0


def _users_reset(args: argparse.Namespace) -> int:
    settings, ruleset, org, store, audit = _accounts()
    memo = _memo(args)
    user = reset_password(store, ruleset, org, memo, args.username, web_url=_web_url(settings))
    audit.record("user_password_reset", actor=None, target=user.username, detail="cli")
    sys.stdout.write(f"'{user.username}'의 새 비밀번호를 적었습니다: {memo}\n")
    return 0


def _add_users(commands: argparse._SubParsersAction) -> None:
    users = commands.add_parser("users", help="로그인 계정을 만들고 관리한다").add_subparsers(
        dest="users_command", required=True
    )
    memo_help = "비밀번호를 적을 파일 (기본: 저장소 루트의 ACCOUNTS.local.md, git 제외)"
    seed = users.add_parser("seed", help="첫 관리자 계정(admin)을 만든다. 이미 있으면 바꾸지 않는다")
    seed.add_argument("--memo", help=memo_help)
    seed.set_defaults(run=_users_seed)
    users.add_parser("list", help="계정을 나열한다").set_defaults(run=_users_list)
    reset = users.add_parser("reset", help="비밀번호를 새로 정하고 로그인을 모두 끊는다")
    reset.add_argument("username", help="아이디")
    reset.add_argument("--memo", help=memo_help)
    reset.set_defaults(run=_users_reset)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="autorfx", description="AutoRFx: RFQ 분석 파이프라인")
    commands = parser.add_subparsers(dest="command", required=True)
    serve = commands.add_parser("serve", help="API 서버를 실행한다")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8000)
    serve.add_argument("--reload", action="store_true")
    serve.set_defaults(run=_serve)
    _add_users(commands)
    commands.add_parser("samples", help="서버에 있는 샘플 RFQ를 나열한다").set_defaults(run=_samples)
    analyze = commands.add_parser("analyze", help="RFQ 패키지를 분석한다")
    analyze.add_argument("files", nargs="*", help="RFQ 파일 경로 (PDF, DOC, DOCX, XLSX)")
    analyze.add_argument("--sample", help="샘플 RFQ의 id")
    analyze.set_defaults(run=_analyze)
    comp = commands.add_parser("compare-search", help="키워드(BM25)·임베딩·하이브리드 검색 결과를 비교한다")
    comp.add_argument("files", nargs="*", help="RFQ 파일 경로 (PDF, DOC, DOCX, XLSX)")
    comp.add_argument("--sample", help="샘플 RFQ의 id")
    comp.add_argument("--questions", default=str(DEFAULT_QUESTIONS), help="질문 YAML")
    comp.add_argument("--model", help="임베딩 모델 (기본: EMBEDDING_MODEL)")
    comp.add_argument(
        "--min-score",
        type=float,
        help="임베딩 근거 기준, -1~1 (기본: EMBEDDING_MIN_SCORE, 없으면 모델별 측정값)",
    )
    comp.add_argument("--top", type=int, default=3, help="질문별로 보여줄 결과 수")
    comp.set_defaults(run=_compare_search)
    sc = commands.add_parser("score-search", help="정답 표로 검색 방식과 근거 기준을 자동 채점한다 (#14)")
    sc.add_argument("--key", help="정답 표 YAML (기본: data/answer_keys/retrieval_ko.yaml)")
    sc.add_argument("--questions", default=str(DEFAULT_QUESTIONS), help="질문 YAML")
    sc.add_argument("--model", help="임베딩 모델 (기본: EMBEDDING_MODEL)")
    sc.add_argument(
        "--gates", help="비교할 근거 기준, 쉼표로 구분 (기본: 0.20,0.30,0.40,0.45,0.50,0.55,0.60,0.65)"
    )
    sc.add_argument("--top", type=int, default=3, help="질문별로 보는 결과 수")
    sc.add_argument(
        "--allow-missing", action="store_true", help="정답 표의 RFQ 일부가 없어도 있는 것만 채점한다"
    )
    sc.set_defaults(run=_score_search)

    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        return args.run(args)
    except (PipelineError, RulesError, AuthError, SeedError, GuardError) as exc:
        sys.stderr.write(f"오류: {exc}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
