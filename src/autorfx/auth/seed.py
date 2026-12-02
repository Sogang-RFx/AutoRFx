"""The first account and the memo with its password (docs/auth-rbac.md §7).

Seeding makes only the administrator, who must choose a new password at the first
login; department accounts are made by that administrator in the admin screen.
``with_departments`` also makes one member per rule department, for development.

The memo is written while the accounts are still uncommitted: when it cannot be
written, nothing is created, so there is never an account whose password nobody
can read. The memo is git-ignored, readable by its owner only and only added to.
"""

from __future__ import annotations

import os
import secrets
import string
from collections.abc import Callable, Sequence
from datetime import datetime
from pathlib import Path
from typing import BinaryIO, TypeVar

from autorfx.auth.policy import Viewer, placement_of, scope_of
from autorfx.auth.store import AuthStore, NewAccount, UserRecord
from autorfx.guard import assert_not_held_out
from autorfx.org import OrgStore
from autorfx.rules import Ruleset

T = TypeVar("T")

ADMIN = "admin"
PASSWORD_ALPHABET = string.ascii_letters + string.digits
PASSWORD_LENGTH = 16
MEMO_NAME = "ACCOUNTS.local.md"
WEB_URL = "http://localhost:3000"
HEADER = "| 아이디 | 비밀번호 | 이름 | 역할 | 부서 | 금액 열람 |\n|---|---|---|---|---|---|\n"
NOT_SAVED = "\n위 표의 비밀번호는 저장되지 않았습니다. 쓰지 마세요.\n"


class SeedError(RuntimeError):
    """The memo cannot be written, so nothing was changed. The message is shown to the user."""


def memo_path(start: Path) -> Path:
    """The memo at the root of the repository that holds ``start`` (next to ``pyproject.toml``)."""
    folder = start.resolve()
    root = next((f for f in (folder, *folder.parents) if (f / "pyproject.toml").is_file()), folder)
    return root / MEMO_NAME


def new_password() -> str:
    return "".join(secrets.choice(PASSWORD_ALPHABET) for _ in range(PASSWORD_LENGTH))


def seed_accounts(
    store: AuthStore,
    ruleset: Ruleset,
    memo_path: Path,
    *,
    with_departments: bool = False,
    web_url: str = WEB_URL,
) -> tuple[UserRecord, ...]:
    """Create the accounts that are missing: the administrator, and with ``with_departments`` one
    member per rule department as well.

    The administrator must choose a new password at the first login: the memo is a way in, not a
    place to keep a password. Department accounts made here keep theirs (development only).
    """
    # Seeded accounts are only ever placed in rule departments, so no company list is needed here.
    accounts = [NewAccount(ADMIN, new_password(), "관리자", "admin", None, True)]
    if with_departments:
        accounts += [
            NewAccount(d.id, new_password(), d.team_label, "member", d.id, False) for d in ruleset.departments
        ]

    def section(created: Sequence[NewAccount]) -> str:
        # Notes go above the table, whose cells stay as tools read them (web/tests/e2e-real/accounts.ts).
        notes = []
        changing = [a.username for a in created if a.must_change]
        if changing:
            notes.append(f"{', '.join(changing)}: 처음 로그인할 때 새 비밀번호를 정해야 합니다.")
        if not with_departments:
            notes.append(f"부서 계정은 admin으로 로그인한 뒤 관리자 화면에서 만듭니다: {web_url}/admin")
        return _section("계정", created, ruleset, None, web_url, notes=notes)

    return _with_memo(
        memo_path,
        lambda write: store.create_missing(accounts, before_commit=lambda created: write(section(created))),
    )


def reset_password(
    store: AuthStore,
    ruleset: Ruleset,
    org: OrgStore | None,
    memo_path: Path,
    username: str,
    *,
    web_url: str = WEB_URL,
) -> UserRecord:
    """A new random password for one account, written to the memo; its sessions end."""
    user = store.find_username(username)
    if user is None:
        raise SeedError(f"'{username}': 없는 계정입니다. `autorfx users list`로 확인하세요.")
    password = new_password()
    renewed = NewAccount(user.username, password, user.display_name, user.role, user.department, False)
    text = _section("새 비밀번호", [renewed], ruleset, org, web_url)
    return _with_memo(
        memo_path,
        lambda write: store.set_password(
            user.id, password, must_change=False, before_commit=lambda: write(text)
        ),
    )


def _with_memo(path: Path, change: Callable[[Callable[[str], None]], T]) -> T:
    """Run ``change``, which writes the memo just before it commits. Text of a change that was not
    committed after all is marked in the memo as not valid."""
    assert_not_held_out(path)
    written = False

    def write(text: str) -> None:
        nonlocal written
        _append(path, text)
        written = True

    try:
        return change(write)
    except BaseException:
        if written:
            _append(path, NOT_SAVED)
        raise


def _append(path: Path, text: str) -> None:
    """Add ``text`` at the end and make sure it is on disk; a write that fails half way is taken back."""
    flags = os.O_RDWR | os.O_CREAT | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with os.fdopen(os.open(path, flags, 0o600), "r+b", buffering=0) as memo:
            path.chmod(0o600)
            size = os.fstat(memo.fileno()).st_size
            try:
                data = _separator(memo, size) + text.encode("utf-8")
                if memo.write(data) != len(data):
                    raise OSError("일부만 기록됐습니다")
                os.fsync(memo.fileno())
            except OSError:
                memo.truncate(size)
                raise
    except OSError as exc:
        raise SeedError(
            f"메모를 쓸 수 없어 계정을 바꾸지 않았습니다: {path} ({exc.strerror or exc})"
        ) from exc


def _separator(memo: BinaryIO, size: int) -> bytes:
    """A blank line between what the file holds and the new section."""
    if size == 0:
        return b""
    memo.seek(size - 1)
    return b"\n" if memo.read(1) == b"\n" else b"\n\n"


def _section(
    title: str,
    accounts: Sequence[NewAccount],
    ruleset: Ruleset,
    org: OrgStore | None,
    web_url: str,
    *,
    notes: Sequence[str] = (),
) -> str:
    rows = "".join(_row(account, ruleset, org) for account in accounts)
    when = datetime.now().strftime("%Y-%m-%d %H:%M")
    extra = "".join(f"- {note}\n" for note in notes)
    return (
        f"## AutoRFx {title} ({when})\n\n"
        f"- 화면 주소: {web_url}\n"
        "- 이 파일은 git에 올리지 않습니다 (저장소가 공개입니다).\n"
        f"{extra}\n"
        f"{HEADER}{rows}"
    )


def _row(account: NewAccount, ruleset: Ruleset, org: OrgStore | None) -> str:
    viewer = Viewer("", account.username, account.display_name, account.role, account.department, False)
    cost = "봄" if scope_of(viewer, ruleset, org).cost_visible else "못 봄"
    placement = placement_of(account.department, ruleset, org)
    cells = (
        account.username,
        f"`{account.password}`",
        _cell(account.display_name),
        account.role,
        _cell(placement.label) if placement else "-",
        cost,
    )
    return f"| {' | '.join(cells)} |\n"


def _cell(text: str) -> str:
    return " ".join(text.replace("|", "/").split())
