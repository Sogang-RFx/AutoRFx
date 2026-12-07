"""Who may see and do what (docs/auth-rbac.md §2).

The only inputs are the account behind the session and ``departments.yaml``.
Anything not known — a role, a department, a member without one — is refused
with :class:`PolicyError`, never given a default scope.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, get_args

from autorfx.models import Group
from autorfx.org import OrgStore
from autorfx.rules import Ruleset

Role = Literal["admin", "member"]
ROLES: tuple[Role, ...] = get_args(Role)


class PolicyError(PermissionError):
    """The account has no valid scope. The message is shown to the user."""


@dataclass(frozen=True)
class Viewer:
    """The account behind a session, as it is at this request."""

    user_id: str
    username: str
    display_name: str
    role: Role
    department: str | None
    must_change_password: bool


@dataclass(frozen=True)
class Scope:
    """What an account sees. ``areas`` are rule departments; ``None`` is every clause.

    Otherwise a clause is seen when it is routed to one of ``areas`` or belongs to one of
    ``functions`` (work_areas.yaml, matched on its text). Departments see by ``functions``:
    a rule department the ones work_areas.yaml assigns to it, a company department the ones it
    picked. ``areas`` stays for scopes built by hand (tests, tools); departments leave it empty.

    There are no defaults: a scope that was not decided cannot be built by accident.
    """

    cost_visible: bool
    areas: frozenset[str] | None
    functions: frozenset[str]

    @property
    def is_full(self) -> bool:
        return self.cost_visible and self.areas is None

    @property
    def group(self) -> Group:
        return "cost_visible" if self.cost_visible else "cost_restricted"


@dataclass(frozen=True)
class Placement:
    """Where an account's department puts it: a rule department or a company department."""

    label: str
    cost_visible: bool
    areas: frozenset[str] | None
    """``None`` receives every clause; otherwise empty, and ``functions`` decides."""
    functions: frozenset[str]
    """Functions it receives: assigned in work_areas.yaml (rule department) or picked (company department)."""
    can_upload: bool
    """May upload RFQs: a rule department that receives every RFQ, or a company department allowed to."""


def placement_of(department: str | None, ruleset: Ruleset, org: OrgStore | None) -> Placement | None:
    """The placement of a department id, or ``None`` when no list knows the id.

    ``org`` has no default on purpose: a caller that forgets it would treat every company
    department as unknown. Pass ``None`` only where company departments cannot exist.
    """
    if department is None:
        return None
    rule = ruleset.department(department)
    if rule is not None:
        if rule.receives_all:
            return Placement(rule.label, rule.cost_visible, None, frozenset(), can_upload=True)
        functions = frozenset(ruleset.work_areas.of_department(rule.id))
        return Placement(rule.label, rule.cost_visible, frozenset(), functions, can_upload=False)
    company = org.find(department) if org is not None else None
    if company is not None:
        if company.receives_all or company.can_upload:
            upload = company.can_upload
            return Placement(company.label, company.cost_visible, None, frozenset(), can_upload=upload)
        functions = frozenset(company.areas)
        return Placement(company.label, company.cost_visible, frozenset(), functions, can_upload=False)
    return None


def _placement(viewer: Viewer, ruleset: Ruleset, org: OrgStore | None) -> Placement:
    if viewer.department is None:
        raise PolicyError("부서가 없는 계정입니다. 관리자에게 부서 지정을 요청하세요.")
    placement = placement_of(viewer.department, ruleset, org)
    if placement is None:
        raise PolicyError("계정의 부서가 부서 목록에 없습니다. 관리자에게 확인을 요청하세요.")
    return placement


def scope_of(viewer: Viewer, ruleset: Ruleset, org: OrgStore | None) -> Scope:
    if viewer.role == "admin":
        return Scope(cost_visible=True, areas=None, functions=frozenset())
    if viewer.role != "member":
        raise PolicyError("알 수 없는 역할의 계정입니다. 관리자에게 확인을 요청하세요.")
    placement = _placement(viewer, ruleset, org)
    return Scope(cost_visible=placement.cost_visible, areas=placement.areas, functions=placement.functions)


def can_upload(viewer: Viewer, ruleset: Ruleset, org: OrgStore | None) -> bool:
    """Administrators, the rule department that receives every RFQ, and company departments allowed to."""
    if viewer.role == "admin":
        return True
    try:
        if viewer.role != "member":
            return False
        return _placement(viewer, ruleset, org).can_upload
    except PolicyError:
        return False  # an account without a scope may do nothing


def can_manage(viewer: Viewer) -> bool:
    return viewer.role == "admin"
