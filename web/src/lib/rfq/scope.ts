/**
 * What the signed-in account sees, in words, and the department view filter. Nothing here decides
 * what may be seen: the server already left it out (docs/auth-rbac.md §1). The reason why a clause
 * is locked is not told, so no text here names one.
 */
import type { Department, MaskedClause, Viewer } from "./contract";

export const LOCKED_CLAUSE = "열람 권한이 없는 조항입니다";
export const LOCKED_ISSUE = "열람 권한이 없는 이슈입니다";

type VisibleItem = {
  kind: "clause";
  primary_department: string;
  reference_departments: string[];
  work_areas?: string[];
};
type Item = VisibleItem | MaskedClause;

export const isCostVisible = (v: Viewer): boolean => v.group === "cost_visible";

/** Nothing is grey in this account's source PDF. */
export const seesWholeSource = (v: Viewer): boolean => v.full_scope && isCostVisible(v);

export function scopeName(v: Viewer): string {
  return v.full_scope ? "전체 범위" : `${v.department_label ?? v.department ?? "알 수 없는"} 부서 범위`;
}

/** "품질 부서 범위 · 조항 12 / 자물쇠 48" */
export function scopeLine(v: Viewer, items: readonly Item[]): string {
  const locked = items.filter((i) => i.kind === "masked").length;
  const shown = `${scopeName(v)} · 조항 ${items.length - locked}`;
  return locked > 0 || !v.full_scope ? `${shown} / 자물쇠 ${locked}` : shown;
}

/** Role of a department on a clause the account may see. */
export function departmentRole(item: VisibleItem, department: string): "primary" | "reference" | null {
  if (item.primary_department === department) return "primary";
  return item.reference_departments.includes(department) ? "reference" : null;
}

/** View filter. Lock rows stay under every department: the filter must not tell whose they are. */
export function inDepartment(item: Item, department: Department | null): boolean {
  if (!department || item.kind === "masked" || department.receives_all) return true;
  return departmentRole(item, department.id) !== null;
}

/** Departments of the clauses the account may see, in the order of the rules. */
export function departmentOptions(items: readonly Item[], departments: Department[]): Department[] {
  const present = new Set(
    items.flatMap((i) => (i.kind === "clause" ? [i.primary_department, ...i.reference_departments] : [])),
  );
  return departments.filter((d) => present.has(d.id));
}

// ── functions ───────────────────────────────────────────────────────────────
/** The functions of a clause the account may see, the most specific first; none when its text names none. */
export const functionsOf = (item: VisibleItem): string[] => item.work_areas ?? [];

/** View filter by function. Lock rows stay under every function: the filter must not tell whose they are. */
export function inFunction(item: Item, fn: string | null): boolean {
  if (!fn || item.kind === "masked") return true;
  return functionsOf(item).includes(fn);
}

/** Functions of the clauses the account may see, in catalog order. */
export function functionOptions<F extends { id: string }>(items: readonly Item[], functions: readonly F[]): F[] {
  const present = new Set(items.flatMap((i) => (i.kind === "clause" ? functionsOf(i) : [])));
  return functions.filter((f) => present.has(f.id));
}

// ── company departments ─────────────────────────────────────────────────────
/** A department the administrator added (it lists the functions it receives); the rule ones are a template. */
export const isCompanyDepartment = (d: Department): boolean => d.areas !== undefined;

/** View filter by company department: one that receives every clause keeps all, the others the clauses of
 * their functions. Lock rows stay under every department: the filter must not tell whose they are. */
export function inCompanyDepartment(item: Item, department: Department | null): boolean {
  if (!department || item.kind === "masked" || department.receives_all) return true;
  const functions = functionsOf(item);
  return (department.areas ?? []).some((area) => functions.includes(area));
}

/** Company departments with at least one clause the account may see, in the order the administrator saved. */
export function companyOptions(items: readonly Item[], departments: readonly Department[]): Department[] {
  const visible = items.filter((i) => i.kind === "clause");
  return departments.filter((d) => isCompanyDepartment(d) && visible.some((i) => inCompanyDepartment(i, d)));
}
