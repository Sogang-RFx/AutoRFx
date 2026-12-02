/**
 * What an account sees, in words (docs/auth-rbac.md §2, §6): the scope line, the departments offered
 * by the view filter, and wording that does not say why a clause is locked. Values are invented.
 */
import { describe, expect, it } from "vitest";
import type { Department, RtmRow } from "@/lib/rfq/contract";
import { departmentBrief, exportNote, rtmCsv } from "@/lib/rfq/export";
import {
  LOCKED_CLAUSE,
  companyOptions,
  departmentOptions,
  departmentRole,
  functionOptions,
  functionsOf,
  inCompanyDepartment,
  inDepartment,
  inFunction,
  isCompanyDepartment,
  isCostVisible,
  scopeLine,
  scopeName,
  seesWholeSource,
} from "@/lib/rfq/scope";
import { viewer } from "./helpers";

const DEPARTMENTS: Department[] = [
  { id: "sales", label: "영업", role: "총괄", receives_all: true, cost_visible: true },
  { id: "quality", label: "품질", role: "품질", receives_all: false, cost_visible: false },
  { id: "legal", label: "법무", role: "계약", receives_all: false, cost_visible: false },
];

const row = (clause_id: string, primary: string, refs: string[] = [], title = "제목"): RtmRow => ({
  kind: "clause",
  clause_id,
  source_doc: "d01",
  section_id: clause_id,
  title,
  primary_department: primary,
  reference_departments: refs,
  priority: "must",
  red_flag: null,
  page_number: 1,
  sentence_index: 1,
  anchor: null,
  citation_status: "verified",
});
const locked = (clause_id: string): RtmRow => ({ kind: "masked", clause_id, source_doc: "d01", section_id: clause_id });
const rows = [row("1", "quality"), row("2", "legal", ["quality"]), locked("3"), locked("4")];
const labels = { dept: (d: string) => DEPARTMENTS.find((x) => x.id === d)?.label ?? d, file: (f: string) => f };

describe("scope in words", () => {
  it("names the department of a member and the whole scope of the others", () => {
    expect(scopeName(viewer())).toBe("품질 부서 범위");
    expect(scopeName(viewer({ department: "sales", department_label: "영업", full_scope: true }))).toBe("전체 범위");
    expect(scopeName(viewer({ role: "admin", department: null, department_label: null, full_scope: true }))).toBe("전체 범위");
  });

  it("counts what is shown and what is locked", () => {
    expect(scopeLine(viewer(), rows)).toBe("품질 부서 범위 · 조항 2 / 자물쇠 2");
    expect(scopeLine(viewer({ full_scope: true, group: "cost_visible" }), rows.slice(0, 2))).toBe("전체 범위 · 조항 2");
  });

  it("shows the whole source only to an account with the full scope and cost visibility", () => {
    expect(seesWholeSource(viewer({ full_scope: true, group: "cost_visible" }))).toBe(true);
    expect(seesWholeSource(viewer({ full_scope: true }))).toBe(false);
    expect(seesWholeSource(viewer({ group: "cost_visible" }))).toBe(false);
    expect(isCostVisible(viewer({ group: "cost_visible" }))).toBe(true);
  });
});

describe("department view filter", () => {
  it("offers only departments of visible clauses, in the order of the rules", () => {
    expect(departmentOptions(rows, DEPARTMENTS).map((d) => d.id)).toEqual(["quality", "legal"]);
    expect(departmentOptions([locked("3")], DEPARTMENTS)).toEqual([]);
  });

  it("knows lead and reference departments from the clause itself", () => {
    const [own, asReference] = rows;
    expect(own.kind === "clause" && departmentRole(own, "quality")).toBe("primary");
    expect(asReference.kind === "clause" && departmentRole(asReference, "quality")).toBe("reference");
    expect(own.kind === "clause" && departmentRole(own, "legal")).toBeNull();
  });

  it("keeps lock rows under every department, so the filter does not tell whose they are", () => {
    const quality = DEPARTMENTS[1];
    expect(rows.filter((r) => inDepartment(r, quality)).map((r) => r.clause_id)).toEqual(["1", "2", "3", "4"]);
    expect(rows.filter((r) => inDepartment(r, DEPARTMENTS[2])).map((r) => r.clause_id)).toEqual(["2", "3", "4"]);
    expect(rows.filter((r) => inDepartment(r, DEPARTMENTS[0]))).toHaveLength(4);
    expect(rows.filter((r) => inDepartment(r, null))).toHaveLength(4);
  });
});

describe("function view filter", () => {
  const FUNCTIONS = [
    { id: "packaging", label: "포장·재고" },
    { id: "quality-system", label: "품질 시스템·인증 증빙" },
    { id: "contract", label: "계약 조건·책임" },
  ];
  type VisibleRow = Extract<RtmRow, { kind: "clause" }> & { work_areas?: string[] };
  const clause = (id: string, work_areas?: string[]): VisibleRow => ({
    ...(row(id, "legal") as Extract<RtmRow, { kind: "clause" }>),
    work_areas,
  });
  const items = [clause("1", ["quality-system", "packaging"]), clause("2", ["packaging"]), clause("3"), locked("4")];

  it("offers only functions of visible clauses, in catalog order", () => {
    expect(functionOptions(items, FUNCTIONS).map((f) => f.id)).toEqual(["packaging", "quality-system"]);
    expect(functionOptions([locked("4")], FUNCTIONS)).toEqual([]);
  });

  it("reads the functions from the clause, the most specific first, and none when it names none", () => {
    const [first, , none] = items;
    expect(first.kind === "clause" && functionsOf(first)).toEqual(["quality-system", "packaging"]);
    expect(none.kind === "clause" && functionsOf(none)).toEqual([]);
  });

  it("keeps lock rows under every function, so the filter does not tell whose they are", () => {
    expect(items.filter((r) => inFunction(r, "packaging")).map((r) => r.clause_id)).toEqual(["1", "2", "4"]);
    expect(items.filter((r) => inFunction(r, "quality-system")).map((r) => r.clause_id)).toEqual(["1", "4"]);
    expect(items.filter((r) => inFunction(r, null))).toHaveLength(4);
  });
});

describe("company department view filter", () => {
  type VisibleRow = Extract<RtmRow, { kind: "clause" }> & { work_areas?: string[] };
  const clause = (id: string, work_areas?: string[]): VisibleRow => ({
    ...(row(id, "legal") as Extract<RtmRow, { kind: "clause" }>),
    work_areas,
  });
  const company = (id: string, areas: string[], receives_all = false): Department => ({
    id,
    label: id,
    role: "회사 부서",
    receives_all,
    cost_visible: false,
    areas,
  });
  const packing = company("org-000000000001", ["packaging"]);
  const legalTeam = company("org-000000000002", ["contract"]);
  const everyone = company("org-000000000003", [], true);
  const items = [clause("1", ["quality-system", "packaging"]), clause("2", ["packaging"]), clause("3"), locked("4")];

  it("tells company departments from the rule ones, which are only a template", () => {
    expect(isCompanyDepartment(packing)).toBe(true);
    expect(isCompanyDepartment(DEPARTMENTS[1])).toBe(false);
  });

  it("keeps the clauses of the department's functions, all for one that receives every clause, and locks", () => {
    expect(items.filter((r) => inCompanyDepartment(r, packing)).map((r) => r.clause_id)).toEqual(["1", "2", "4"]);
    expect(items.filter((r) => inCompanyDepartment(r, legalTeam)).map((r) => r.clause_id)).toEqual(["4"]);
    expect(items.filter((r) => inCompanyDepartment(r, everyone))).toHaveLength(4);
    expect(items.filter((r) => inCompanyDepartment(r, null))).toHaveLength(4);
  });

  it("offers only company departments with a clause the account may see", () => {
    const all = [...DEPARTMENTS, packing, legalTeam, everyone];
    expect(companyOptions(items, all).map((d) => d.id)).toEqual([packing.id, everyone.id]);
    expect(companyOptions([locked("4")], all)).toEqual([]);
  });
});

describe("exports", () => {
  const engines = { analysis: "rule-only", translation: "none", retrieval: "bm25", llm_connected: false };

  it("say which scope they were made with", () => {
    expect(exportNote(engines, "품질 부서 범위")).toMatch(/^규칙 기반 분석 \(LLM 미연결\).*만든 범위: 품질 부서 범위$/);
    expect(exportNote(null, "품질 부서 범위")).toBeNull();
  });

  it("lock rows without a reason", () => {
    const csv = rtmCsv(rows, labels, null);
    expect(csv).toContain(`3,d01,3,${LOCKED_CLAUSE}`);
    expect(csv).not.toMatch(/팀|금액/);
    expect(departmentBrief("품질", [], ["3", "4"], labels, null)).toContain(`${LOCKED_CLAUSE}: 3, 4`);
  });
});
