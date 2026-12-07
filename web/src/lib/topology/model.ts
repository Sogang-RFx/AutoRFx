/**
 * The flow map as data: files, clauses grouped by file, the company departments and the edges between a
 * clause and each department that receives it. Pure: no React, no three.js.
 *
 * A clause goes to every company department that receives it (all clauses, or one of the clause's
 * functions), so it may have several edges, or none. A clause the account may not see (`masked`) is kept
 * exactly as far as the response describes it: its file and its identity. It has no department and no edge,
 * and nothing here is derived from it except the count (INV-8). A department is never guessed.
 */
import type {
  ClauseItem,
  ConsistencyResponse,
  Department,
  PackageFile,
  Priority,
  RedFlagRef,
} from "@/lib/rfq/contract";
import { fileTag } from "@/lib/rfq/package-context";
import { inCompanyDepartment } from "@/lib/rfq/scope";

export interface TopoFile {
  id: string;
  name: string;
  /** A, B, C … in package order, as on the other screens. */
  tag: string;
  /** Clauses the account may see / may not see, in this file. */
  visible: number;
  hidden: number;
  redFlags: number;
  /** Issues whose evidence is in this file; null when the consistency response is not here. */
  issues: number | null;
}

export interface TopoClause {
  id: string;
  /** Index into `files`. */
  file: number;
  isVisible: boolean;
  /** Section number and title; empty for a clause the account may not see. */
  number: string;
  title: string;
  /** Indexes into `departments`: the company departments that receive it; none for a clause the account may not see. */
  to: number[];
  priority: Priority | null;
  redFlag: RedFlagRef | null;
}

export interface TopoDepartment {
  id: string;
  label: string;
  /** Clauses it receives. */
  count: number;
}

/** One line from a visible clause to a department that receives it. */
export interface TopoEdge {
  clause: number;
  department: number;
}

export interface TopoModel {
  files: TopoFile[];
  clauses: TopoClause[];
  departments: TopoDepartment[];
  edges: TopoEdge[];
  hiddenClauses: number;
  /** Visible clauses no company department receives. */
  unrouted: number;
  redFlags: number;
  /** Visible / hidden issues; null when the consistency response is not here. */
  issues: { visible: number; hidden: number } | null;
}

export interface ModelInput {
  /** The files of the package, in package order. */
  files: PackageFile[];
  clauses: ClauseItem[];
  consistency: ConsistencyResponse["data"] | null;
  /** The company departments, in the order the administrator saved them. */
  departments: Department[];
}

/** Package order first; a file only the clauses name comes after, in first-seen order. */
function fileIds(input: ModelInput): string[] {
  const ids = input.files.map((f) => f.id);
  const known = new Set(ids);
  for (const c of input.clauses) {
    if (known.has(c.source_doc)) continue;
    known.add(c.source_doc);
    ids.push(c.source_doc);
  }
  return ids;
}

function issueCounts(
  consistency: ConsistencyResponse["data"] | null,
  ids: string[],
): { perFile: Map<string, number>; summary: TopoModel["issues"] } {
  const perFile = new Map<string, number>(ids.map((id) => [id, 0]));
  if (!consistency) return { perFile, summary: null };
  let visible = 0;
  let hidden = 0;
  for (const issue of consistency.issues) {
    if (issue.kind === "masked") {
      hidden += 1;
      continue;
    }
    visible += 1;
    // An issue counts once for each file its evidence is in.
    for (const file of new Set(issue.evidence.map((e) => e.locus.source_doc))) {
      if (perFile.has(file)) perFile.set(file, (perFile.get(file) ?? 0) + 1);
    }
  }
  return { perFile, summary: { visible, hidden } };
}

function toClause(item: ClauseItem, file: number, departments: Department[]): TopoClause {
  if (item.kind === "masked") {
    return { id: item.clause_id, file, isVisible: false, number: "", title: "", to: [], priority: null, redFlag: null };
  }
  return {
    id: item.clause_id,
    file,
    isVisible: true,
    number: item.section_id,
    title: item.title,
    to: departments.flatMap((d, i) => (inCompanyDepartment(item, d) ? [i] : [])),
    priority: item.priority,
    redFlag: item.red_flag ? { type: item.red_flag.type, label: item.red_flag.label } : null,
  };
}

export function buildModel(input: ModelInput): TopoModel {
  const ids = fileIds(input);
  const fileIndex = new Map(ids.map((id, i) => [id, i]));
  const issues = issueCounts(input.consistency, ids);

  const clauses = input.clauses.map((c) => toClause(c, fileIndex.get(c.source_doc) ?? 0, input.departments));
  // Only a department that receives something is drawn; the order stays the administrator's.
  const used = new Set(clauses.flatMap((c) => c.to));
  const keep = input.departments.map((_, i) => i).filter((i) => used.has(i));
  const renumber = new Map(keep.map((old, i) => [old, i]));
  clauses.forEach((c) => (c.to = c.to.flatMap((i) => renumber.get(i) ?? [])));
  const departments: TopoDepartment[] = keep.map((i) => ({
    id: input.departments[i].id,
    label: input.departments[i].label,
    count: 0,
  }));
  const edges: TopoEdge[] = [];
  clauses.forEach((c, i) =>
    c.to.forEach((d) => {
      departments[d].count += 1;
      edges.push({ clause: i, department: d });
    }),
  );

  const files: TopoFile[] = ids.map((id, i) => {
    const mine = clauses.filter((c) => c.file === i);
    return {
      id,
      name: input.files.find((f) => f.id === id)?.name ?? id,
      tag: fileTag(input.files, id),
      visible: mine.filter((c) => c.isVisible).length,
      hidden: mine.filter((c) => !c.isVisible).length,
      redFlags: mine.filter((c) => c.redFlag !== null).length,
      issues: input.consistency ? (issues.perFile.get(id) ?? 0) : null,
    };
  });

  return {
    files,
    clauses,
    departments,
    edges,
    hiddenClauses: clauses.filter((c) => !c.isVisible).length,
    unrouted: clauses.filter((c) => c.isVisible && c.to.length === 0).length,
    redFlags: clauses.filter((c) => c.redFlag !== null).length,
    issues: issues.summary,
  };
}
