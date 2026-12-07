"""Company departments (docs/auth-rbac.md §3a): an administrator adds departments, each with the
functions it receives, and accounts can be placed in them. The scope comes from the saved list;
anything the list does not know fails closed."""

from __future__ import annotations

from pathlib import Path

import pytest

from auth_helpers import viewer
from autorfx import access
from autorfx.auth.policy import PolicyError, can_upload, placement_of, scope_of
from autorfx.auth.store import AuthError, AuthStore
from autorfx.org import OrgError, OrgStore, upgrade_areas, validate
from autorfx.rules import Ruleset
from factories import make_analysis, make_clause

FUNCTIONS = ("production-approval", "sourcing")


def draft(label: str = "견적팀", areas: tuple[str, ...] = FUNCTIONS, **change: object) -> dict:
    return {"id": None, "label": label, "areas": list(areas), "cost_visible": False, **change}


@pytest.fixture
def org(tmp_path: Path, ruleset: Ruleset) -> OrgStore:
    return OrgStore(tmp_path, ruleset)


def test_a_saved_department_gets_a_server_made_id_and_is_restricted_by_default(org: OrgStore):
    (saved,) = org.replace([draft()])
    assert saved.id.startswith("org-") and len(saved.id) == len("org-") + 12
    assert (saved.areas, saved.cost_visible) == (FUNCTIONS, False)
    assert saved.group == "cost_restricted"


def test_the_list_survives_a_restart_and_a_broken_file_gives_none(tmp_path: Path, ruleset: Ruleset):
    first = OrgStore(tmp_path, ruleset)
    (saved,) = first.replace([draft()])
    assert OrgStore(tmp_path, ruleset).find(saved.id) == saved
    first.path.write_text("{ not json", encoding="utf-8")
    assert OrgStore(tmp_path, ruleset).departments == ()  # fails closed: every such account is refused


@pytest.mark.parametrize(
    "bad",
    [
        draft(label=" "),
        draft(areas=()),
        draft(areas=("no-such-area",)),
        draft(cost_visible="yes"),
        draft(id="org-000000000000"),
    ],
)
def test_a_list_that_cannot_be_kept_is_refused(ruleset: Ruleset, bad: dict):
    with pytest.raises(OrgError):
        validate([bad], ruleset=ruleset, current=())


def test_two_departments_cannot_share_a_name(ruleset: Ruleset):
    with pytest.raises(OrgError):
        validate([draft("견적팀"), draft("견적팀")], ruleset=ruleset, current=())


def test_an_account_in_a_company_department_sees_by_its_functions(org: OrgStore, ruleset: Ruleset):
    (saved,) = org.replace([draft(cost_visible=True)])
    member = viewer("x", department=saved.id)
    scope = scope_of(member, ruleset, org)
    assert (scope.areas, scope.functions) == (frozenset(), frozenset(FUNCTIONS))
    assert (scope.cost_visible, scope.is_full) == (True, False)
    assert placement_of(saved.id, ruleset, org).label == "견적팀"  # type: ignore[union-attr]


def test_a_company_department_cannot_upload(org: OrgStore, ruleset: Ruleset):
    (saved,) = org.replace([draft(areas=ruleset.work_areas.ids)])
    assert not can_upload(viewer("x", department=saved.id), ruleset, org)


def test_a_department_that_receives_every_clause_needs_no_function(org: OrgStore, ruleset: Ruleset):
    """'모든 조항': every clause whatever its functions, cost still by its own switch, no upload."""
    (saved,) = org.replace([draft(areas=(), receives_all=True)])
    assert (saved.receives_all, saved.can_upload, saved.areas) == (True, False, ())
    member = viewer("x", department=saved.id)
    scope = scope_of(member, ruleset, org)
    assert (scope.areas, scope.cost_visible, scope.is_full) == (None, False, False)
    assert not can_upload(member, ruleset, org)


def test_a_department_that_may_upload_sees_every_clause(org: OrgStore, ruleset: Ruleset):
    """Who uploads a package sees all of it: the server keeps 'receives_all' on with 'can_upload'."""
    (saved,) = org.replace([draft(areas=(), can_upload=True, cost_visible=True)])
    assert (saved.receives_all, saved.can_upload) == (True, True)
    member = viewer("x", department=saved.id)
    assert scope_of(member, ruleset, org).is_full
    assert can_upload(member, ruleset, org)


def test_switches_must_be_booleans_and_a_restricted_department_needs_a_function(org: OrgStore):
    for bad in (draft(receives_all="yes"), draft(can_upload=1), draft(areas=())):
        with pytest.raises(OrgError):
            org.replace([bad])


def test_a_rule_department_id_is_not_a_function(org: OrgStore):
    """The screen offers functions; a rule department id from an older screen is refused."""
    with pytest.raises(OrgError, match="없는 기능"):
        org.replace([draft(areas=("quality",))])


def test_a_list_saved_with_rule_departments_or_topics_is_read_as_functions(tmp_path: Path, ruleset: Ruleset):
    """Lists saved before functions: rule department ids become what they mainly receive, topic ids
    the function that holds them; the next save writes function ids."""
    assert upgrade_areas(("quality", "material", "sourcing"), ruleset) == (
        "quality-system",
        "production-approval",
        "claims",
        "sourcing",
    )
    first = OrgStore(tmp_path, ruleset)
    (saved,) = first.replace([draft()])
    stored = first.path.read_text(encoding="utf-8").replace('"production-approval"', '"quality"')
    first.path.write_text(stored.replace('"sourcing"', '"inventory"'), encoding="utf-8")
    again = OrgStore(tmp_path, ruleset)
    assert again.load_error is None
    assert again.find(saved.id).areas == ("quality-system", "production-approval", "claims", "packaging")  # type: ignore[union-attr]


def test_a_company_department_sees_the_clauses_of_its_functions(org: OrgStore, ruleset: Ruleset):
    """Clauses belong to functions by their own text; rule routing does not widen a company scope."""
    packaging = make_clause("1", ["Parts are shipped in returnable packaging with a VDA label."])
    payment = make_clause("2", ["Invoices are paid within 60 days."])
    clauses = (packaging, payment)
    analyses = tuple(make_analysis(c) for c in clauses)  # both routed to legal
    (saved,) = org.replace([draft(areas=("packaging",))])
    scope = scope_of(viewer("x", department=saved.id), ruleset, org)
    assert access.visible_clauses(clauses, analyses, scope, ruleset) == (packaging,)
    assert access.scope_label(scope, ruleset) == "포장·재고 담당 조항"


def test_a_department_the_list_does_not_hold_has_no_scope(org: OrgStore, ruleset: Ruleset):
    """A deleted department, or a list that could not be read, never turns into a default scope."""
    (saved,) = org.replace([draft()])
    org.replace([])
    with pytest.raises(PolicyError):
        scope_of(viewer("x", department=saved.id), ruleset, org)
    with pytest.raises(PolicyError):
        scope_of(viewer("x", department=saved.id), ruleset, None)  # no list at all


def test_the_account_store_knows_a_department_added_later(tmp_path: Path, ruleset: Ruleset):
    org = OrgStore(tmp_path, ruleset)
    known = lambda: (*ruleset.department_ids, *(d.id for d in org.departments))  # noqa: E731
    store = AuthStore(tmp_path, department_ids=known)
    options = {"display_name": "견적", "role": "member", "must_change": False}
    with pytest.raises(AuthError):
        store.create_user("estimator", "pw-estimator-0f3a9c", department="org-0123456789ab", **options)
    (saved,) = org.replace([draft()])
    user = store.create_user("estimator", "pw-estimator-0f3a9c", department=saved.id, **options)
    assert user.department == saved.id


def test_a_broken_file_is_remembered_and_moved_aside_by_the_next_save(tmp_path: Path, ruleset: Ruleset):
    """An unreadable list is empty for scopes but is not an empty list: nothing of it is lost."""
    first = OrgStore(tmp_path, ruleset)
    first.replace([draft()])
    assert first.load_error is None
    first.path.write_text("{ not json", encoding="utf-8")
    broken = OrgStore(tmp_path, ruleset)
    assert broken.departments == () and broken.load_error is not None

    (saved,) = broken.replace([draft("새 부서")])
    assert broken.load_error is None and OrgStore(tmp_path, ruleset).find(saved.id) == saved
    (aside,) = tmp_path.glob("_org/departments.json.bad-*")
    assert aside.read_text(encoding="utf-8") == "{ not json"


def test_a_refusing_check_writes_nothing(org: OrgStore, ruleset: Ruleset):
    (saved,) = org.replace([draft()])

    def refuse(_: object) -> None:
        raise RuntimeError("no")

    with pytest.raises(RuntimeError):
        org.replace([], check=refuse)
    assert org.departments == (saved,) and OrgStore(org.path.parent.parent, ruleset).departments == (saved,)


def test_a_file_that_is_not_utf8_fails_closed_instead_of_stopping_the_server(
    tmp_path: Path, ruleset: Ruleset
):
    """auth-rbac §3a: a list that cannot be read never stops the process (a bad encoding is no OSError)."""
    path = tmp_path / "_org" / "departments.json"
    path.parent.mkdir()
    path.write_bytes(b"\xff\xfe{")
    broken = OrgStore(tmp_path, ruleset)
    assert broken.departments == () and broken.load_error is not None


def test_a_failed_write_leaves_the_unreadable_file_where_it_was(
    tmp_path: Path, ruleset: Ruleset, monkeypatch: pytest.MonkeyPatch
):
    """The replacement is written before the unreadable file is moved aside, so a full disk cannot
    leave the list missing (which would read as empty and hide the warning)."""
    path = tmp_path / "_org" / "departments.json"
    path.parent.mkdir()
    path.write_text("{ not json", encoding="utf-8")
    broken = OrgStore(tmp_path, ruleset)

    def full_disk(self: Path, *args: object, **kwargs: object) -> int:
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(Path, "write_text", full_disk)
    with pytest.raises(OSError):
        broken.replace([draft()])
    monkeypatch.undo()
    assert path.read_text(encoding="utf-8") == "{ not json"
    assert not list(path.parent.glob("departments.json.bad-*"))
    assert OrgStore(tmp_path, ruleset).load_error is not None


def test_a_save_waits_while_an_account_is_being_placed(org: OrgStore):
    """Placing an account and saving the list cannot interleave: the in-use check would miss the account."""
    import threading

    done = threading.Event()
    with org.held():
        worker = threading.Thread(target=lambda: (org.replace([draft()]), done.set()))
        worker.start()
        assert not done.wait(0.2), "the save must wait for the placement"
    worker.join(5)
    assert done.is_set()


def test_a_failed_final_rename_leaves_the_unreadable_file_in_place(
    tmp_path: Path, ruleset: Ruleset, monkeypatch: pytest.MonkeyPatch
):
    """The unreadable file is copied aside, not moved: the list path only ever changes by one atomic
    rename, so a crash or a failed rename never leaves it missing (missing reads as an empty list)."""
    import os

    path = tmp_path / "_org" / "departments.json"
    path.parent.mkdir()
    path.write_text("{ not json", encoding="utf-8")
    broken = OrgStore(tmp_path, ruleset)
    real_replace = os.replace

    def failing(src: object, dst: object) -> None:
        if Path(str(dst)) == path:
            raise OSError(5, "I/O error")
        real_replace(src, dst)  # type: ignore[arg-type]

    monkeypatch.setattr(os, "replace", failing)
    with pytest.raises(OSError):
        broken.replace([draft()])
    monkeypatch.undo()
    assert path.read_text(encoding="utf-8") == "{ not json"
    assert OrgStore(tmp_path, ruleset).load_error is not None


def test_a_folder_that_cannot_be_searched_fails_closed(
    tmp_path: Path, ruleset: Ruleset, monkeypatch: pytest.MonkeyPatch
):
    """``is_file`` raises PermissionError on a folder without search permission; the server still starts."""

    def denied(self: Path) -> bool:
        raise PermissionError(13, "Permission denied")

    monkeypatch.setattr(Path, "is_file", denied)
    broken = OrgStore(tmp_path, ruleset)
    monkeypatch.undo()
    assert broken.departments == () and broken.load_error is not None


def test_the_server_runs_one_process_whatever_web_concurrency_says(monkeypatch: pytest.MonkeyPatch):
    """Department changes, the placement lock, jobs and login throttling live in one process's memory."""
    import uvicorn

    from autorfx import cli

    seen: dict[str, object] = {}
    monkeypatch.setenv("WEB_CONCURRENCY", "4")
    monkeypatch.setattr(uvicorn, "run", lambda *args, **kwargs: seen.update(kwargs))
    assert cli.main(["serve"]) == 0
    assert seen["workers"] == 1
