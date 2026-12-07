/** Helpers of the account screen. The server decides; these only build requests and say what is missing. */
import { MAX_PASSWORD, MIN_PASSWORD } from "./auth-messages";
import type {
  AdminUser,
  AdminUserCreateRequest,
  AdminUserPatchRequest,
  AuditEntry,
  Department,
  OrgDepartmentsResponse,
  Role,
} from "./contract";

export type DefaultDepartment = OrgDepartmentsResponse["data"]["defaults"][number];
export type LoadedDepartment = {
  label: string;
  areas: string[];
  cost_visible: boolean;
  receives_all: boolean;
  can_upload: boolean;
};

export type AccountDraft = { display_name: string; role: Role; department: string };
export type NewAccountDraft = AccountDraft & { username: string; password: string };

export const ROLE_LABEL: Record<Role, string> = { admin: "관리자", member: "구성원" };
export const OUTCOME_LABEL: Record<AuditEntry["outcome"], string> = { ok: "완료", denied: "거부", failed: "실패" };

const USERNAME = /^[a-z0-9][a-z0-9_-]{2,31}$/;

/** An administrator sees everything and belongs to no department. */
const departmentOf = (d: AccountDraft): string | null => (d.role === "admin" ? null : d.department || null);

/** A company department is its chosen functions, named by `area_labels`; `all` names earlier rule-department ids. */
export const departmentScope = (d: Department, all: readonly Department[] = []): string => {
  if (d.receives_all) return "전체";
  if (d.areas === undefined) return "자기 부서";
  const label = (id: string, i: number) => d.area_labels?.[i] ?? all.find((x) => x.id === id)?.label ?? id;
  return d.areas.map(label).join(", ");
};
/**
 * The default departments as new company departments, named by their team label ("품질팀"), with their functions,
 * cost visibility and, for the one that receives every RFQ, every clause and uploads. One whose name the list
 * already has is skipped, and no more than `room` are given.
 */
export function loadDefaults(
  defaults: readonly DefaultDepartment[],
  taken: readonly string[],
  room: number,
): { added: LoadedDepartment[]; skipped: number } {
  const names = new Set(taken.map((t) => t.trim().toLocaleLowerCase()));
  const fresh = defaults.filter((d) => !names.has(d.team_label.trim().toLocaleLowerCase()) && d.areas.length > 0);
  const added = fresh.slice(0, Math.max(0, room)).map((d) => ({
    label: d.team_label,
    areas: [...d.areas],
    cost_visible: d.cost_visible,
    receives_all: d.receives_all,
    can_upload: d.can_upload,
  }));
  return { added, skipped: defaults.length - added.length };
}

export const departmentCost = (d: Department): string => (d.cost_visible ? "열람함" : "열람하지 않음");

export function toDraft(user: AdminUser): AccountDraft {
  return { display_name: user.display_name, role: user.role, department: user.department ?? "" };
}

/** What changed, or null when nothing did. */
export function toPatch(user: AdminUser, draft: AccountDraft): AdminUserPatchRequest | null {
  const name = draft.display_name.trim();
  const department = departmentOf(draft);
  const patch: AdminUserPatchRequest = {
    ...(name !== user.display_name && { display_name: name }),
    ...(draft.role !== user.role && { role: draft.role }),
    ...(department !== user.department && { department }),
  };
  return Object.keys(patch).length > 0 ? patch : null;
}

export function draftProblem(draft: AccountDraft): string | null {
  if (!draft.display_name.trim()) return "이름을 넣으세요.";
  if (draft.role === "member" && !draft.department) return "구성원 계정은 부서를 골라야 합니다.";
  return null;
}

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD) return `임시 비밀번호는 ${MIN_PASSWORD}자 이상으로 정하세요.`;
  if (password.length > MAX_PASSWORD) return `임시 비밀번호는 ${MAX_PASSWORD}자까지 쓸 수 있습니다.`;
  return null;
}

export function createProblem(draft: NewAccountDraft): string | null {
  if (!USERNAME.test(draft.username.trim()))
    return "아이디는 영문 소문자나 숫자로 시작해 3~32자로 넣으세요(소문자, 숫자, -, _).";
  return draftProblem(draft) ?? passwordProblem(draft.password);
}

export function toCreateRequest(draft: NewAccountDraft): AdminUserCreateRequest {
  return {
    username: draft.username.trim(),
    display_name: draft.display_name.trim(),
    password: draft.password,
    role: draft.role,
    department: departmentOf(draft),
  };
}

export const formatTime = (ms: number): string =>
  new Date(ms).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" });
