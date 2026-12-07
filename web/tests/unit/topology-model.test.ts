import { describe, expect, it } from "vitest";
import { buildModel } from "@/lib/topology/model";
import {
  DEPARTMENTS,
  companyDepartment,
  clausesOf,
  consistencyOf,
  documentOf,
  maskedClause,
  visibleClause,
  visibleIssue,
} from "./topology-fixtures";

function model(consistency = null as ReturnType<typeof consistencyOf> | null) {
  return buildModel({
    files: documentOf("d01", "d02").files,
    clauses: clausesOf(
      visibleClause({ id: "1", file: "d01", functions: ["buy", "qa"] }),
      maskedClause("2", "d01"),
      visibleClause({ id: "3", file: "d02", functions: ["qa"], flag: "일방 해지" }),
      visibleClause({ id: "4", file: "d02", functions: ["buy", "law", "qa"] }),
    ).clauses,
    consistency,
    departments: DEPARTMENTS,
  });
}

describe("buildModel", () => {
  it("keeps files in package order with tags and per-file counts", () => {
    const m = model();
    expect(m.files.map((f) => [f.id, f.tag, f.visible, f.hidden, f.redFlags])).toEqual([
      ["d01", "A", 1, 1, 0],
      ["d02", "B", 2, 0, 1],
    ]);
  });

  it("keeps the departments in the order the administrator saved them and counts the clauses each receives", () => {
    const m = model();
    expect(m.departments.map((d) => [d.id, d.label, d.count])).toEqual([
      ["quality", "품질", 3],
      ["purchasing", "구매", 2],
      ["legal", "법무", 1],
    ]);
  });

  it("draws one edge from a clause to each department that receives it", () => {
    const m = model();
    expect(m.edges).toHaveLength(6);
    for (const e of m.edges) expect(m.clauses[e.clause].to).toContain(e.department);
    expect(m.clauses[3].to).toEqual([0, 1, 2]);
  });

  it("sends every clause to a department that receives all clauses", () => {
    const all = companyDepartment("all", "영업", [], { receives_all: true });
    const m = buildModel({
      files: documentOf("d01").files,
      clauses: [visibleClause({ id: "1", file: "d01" }), visibleClause({ id: "2", file: "d01", functions: ["qa"] })],
      consistency: null,
      departments: [DEPARTMENTS[0], all],
    });
    expect(m.departments.map((d) => [d.id, d.count])).toEqual([
      ["quality", 1],
      ["all", 2],
    ]);
    expect(m.unrouted).toBe(0);
  });

  it("counts a clause no department receives, and draws no edge for it", () => {
    const m = buildModel({
      files: documentOf("d01").files,
      clauses: [visibleClause({ id: "1", file: "d01", functions: ["elsewhere"] }), visibleClause({ id: "2", file: "d01", functions: ["qa"] })],
      consistency: null,
      departments: DEPARTMENTS,
    });
    expect(m.unrouted).toBe(1);
    expect(m.edges).toHaveLength(1);
    expect(m.clauses[0].to).toEqual([]);
  });

  it("gives a hidden clause no department, no title and no edge (INV-8)", () => {
    const m = model();
    const hidden = m.clauses[1];
    expect(hidden).toMatchObject({ isVisible: false, to: [], title: "", number: "", priority: null, redFlag: null });
    expect(m.edges.some((e) => e.clause === 1)).toBe(false);
    expect(m.hiddenClauses).toBe(1);
  });

  it("draws only the departments that receive a clause", () => {
    const m = buildModel({
      files: documentOf("d01").files,
      clauses: [visibleClause({ id: "1", file: "d01", functions: ["law"] })],
      consistency: null,
      departments: DEPARTMENTS,
    });
    expect(m.departments.map((d) => d.id)).toEqual(["legal"]);
    expect(m.clauses[0].to).toEqual([0]);
  });

  it("draws no department when the company has none", () => {
    const m = buildModel({
      files: documentOf("d01").files,
      clauses: [visibleClause({ id: "1", file: "d01", functions: ["qa"] })],
      consistency: null,
      departments: [],
    });
    expect(m.departments).toEqual([]);
    expect(m.unrouted).toBe(1);
  });

  it("adds a file only the clauses name after the package files", () => {
    const m = buildModel({
      files: documentOf("d01").files,
      clauses: [visibleClause({ id: "1", file: "d09", functions: ["qa"] })],
      consistency: null,
      departments: DEPARTMENTS,
    });
    expect(m.files.map((f) => f.id)).toEqual(["d01", "d09"]);
    expect(m.clauses[0].file).toBe(1);
  });

  it("counts issues once per file their evidence is in, and hidden issues apart", () => {
    const m = model(
      consistencyOf([visibleIssue("i1", "d01", "d02", "d02"), visibleIssue("i2", "d02"), { kind: "masked", id: "i3" }]),
    );
    expect(m.files.map((f) => f.issues)).toEqual([1, 2]);
    expect(m.issues).toEqual({ visible: 2, hidden: 1 });
  });

  it("says nothing about issues when the consistency response is missing", () => {
    const m = model(null);
    expect(m.issues).toBeNull();
    expect(m.files.every((f) => f.issues === null)).toBe(true);
  });

  it("handles an empty clause list", () => {
    const m = buildModel({ files: documentOf("d01").files, clauses: [], consistency: null, departments: DEPARTMENTS });
    expect(m.clauses).toEqual([]);
    expect(m.departments).toEqual([]);
    expect(m.edges).toEqual([]);
  });
});
