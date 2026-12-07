/**
 * AutoRFx response contract, version 2 (SPEC §4, §13).
 *
 * Single source of truth: these zod schemas. `pnpm contract:emit` writes the
 * JSON Schema files in `/contract`; the Python backend validates its responses
 * against those files (tests/contract). The unit test fails when the committed
 * JSON Schema drifts from these definitions.
 *
 * v2 (2026-11-18): an RFQ is a package of files; a clause has one lead
 * department and reference departments; cross-document consistency issues;
 * engine indicator (rule-based vs. LLM); cost breakdown and Go/No-Go.
 */
import { z } from "zod";

export const CONTRACT_VERSION = 2;

// ── Parts and provenance ────────────────────────────────────────────────────
export const PARTS = [
  "document",
  "parsing",
  "analysis",
  "citation",
  "translation",
  "source",
  "consistency",
  "cost_inputs",
  "precost",
  "chat",
  "evaluation",
] as const;
export const Part = z.enum(PARTS);
export type Part = z.infer<typeof Part>;

export const Provenance = z.enum(["mock", "real"]);
export type Provenance = z.infer<typeof Provenance>;

/** Which parts a response carries, and where each came from. */
export const ProvenanceMap = z.partialRecord(Part, Provenance);
export type ProvenanceMap = z.infer<typeof ProvenanceMap>;

/**
 * How the real parts were computed. `rule-only` means no LLM is connected and
 * every judgement comes from the rule files; the screen says so.
 */
export const Engines = z.object({
  /** "fixture" | "rule-only" | "openai:<model>" */
  analysis: z.string().min(1),
  /** "fixture" | "none" | "deepl" | "openai:<model>" */
  translation: z.string().min(1),
  /** "scripted" | "bm25" | "bm25+dense:<model>" */
  retrieval: z.string().min(1),
  llm_connected: z.boolean(),
});
export type Engines = z.infer<typeof Engines>;

/** Where one clause's judgement came from. */
export const Origin = z.enum(["fixture", "rule", "llm", "rule_fallback"]);
export type Origin = z.infer<typeof Origin>;

// ── Location model ──────────────────────────────────────────────────────────
export const Locus = z.object({
  /** File id inside the package, e.g. "d01". */
  source_doc: z.string().min(1),
  /** Page of that file's canonical PDF, from 1. */
  page_number: z.int().min(1),
  section_id: z.string().min(1),
  paragraph_index: z.int().min(1),
  sentence_index: z.int().min(1),
  /** Spreadsheet cell or table position, e.g. "Part Data!C6"; null for running text. */
  anchor: z.string().nullable(),
});
export type Locus = z.infer<typeof Locus>;

/** Normalized rectangle, origin top-left, 0..1 of page width/height. */
export const Rect = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});
export type Rect = z.infer<typeof Rect>;

export const Sentence = z.object({
  locus: Locus,
  text: z.string().min(1),
  /** One rect per rendered line; a wrapped sentence has several. */
  rects: z.array(Rect),
});
export type Sentence = z.infer<typeof Sentence>;

// ── Analysis ────────────────────────────────────────────────────────────────
export const Priority = z.enum(["must", "should", "optional", "info"]);
export type Priority = z.infer<typeof Priority>;

/** Type ids and labels come from data/rules/red_flags.yaml, not from code. */
export const RedFlagRef = z.object({ type: z.string().min(1), label: z.string().min(1) });
export type RedFlagRef = z.infer<typeof RedFlagRef>;
export const RedFlag = RedFlagRef.extend({ reason: z.string() });
export type RedFlag = z.infer<typeof RedFlag>;

export const CitationStatus = z.enum(["verified", "unverified"]);
export type CitationStatus = z.infer<typeof CitationStatus>;

export const Finding = z.object({
  kind: z.enum(["summary", "priority", "red_flag", "answer", "cost_input", "consistency"]),
  /** Lead department first, then reference departments. */
  departments: z.array(z.string()),
  text: z.string(),
  priority: Priority.nullable(),
  red_flag_reason: z.string().nullable(),
  citations: z.array(Locus),
});
export type Finding = z.infer<typeof Finding>;

export const VerifiedFinding = z.object({
  finding: Finding,
  citation_status: CitationStatus,
  failed_citations: z.array(Locus),
});
export type VerifiedFinding = z.infer<typeof VerifiedFinding>;

export const SourceExcerpt = z.object({ locus: Locus, text: z.string() });
export type SourceExcerpt = z.infer<typeof SourceExcerpt>;

export const Lang = z.enum(["en", "de", "ko", "mixed", "unknown"]);
export type Lang = z.infer<typeof Lang>;

/** Why a clause has a translation or not (TRANS-03). "not_recorded": analysed before this was recorded. */
export const TranslationStatus = z.enum([
  "not_recorded",
  "no_provider",
  "boilerplate",
  "source_ko",
  "translated",
  "partial",
  "withheld",
  "failed",
]);
export type TranslationStatus = z.infer<typeof TranslationStatus>;

export const VisibleClause = z.object({
  kind: z.literal("clause"),
  /** Unique inside the RFQ, e.g. "d01:II.G". */
  clause_id: z.string().min(1),
  source_doc: z.string().min(1),
  section_id: z.string(),
  section_path: z.array(z.string()),
  title: z.string(),
  page_number: z.int().min(1),
  lang: Lang,
  /** The functions this clause belongs to, the most specific match first (data/rules/work_areas.yaml). */
  work_areas: z.array(z.string()).optional(),
  primary_department: z.string().min(1),
  reference_departments: z.array(z.string()),
  priority: Priority,
  red_flag: RedFlag.nullable(),
  excerpt: z.array(SourceExcerpt),
  summary: VerifiedFinding,
  translation_ko: z.string().nullable(),
  translation_status: TranslationStatus.optional(),
  origin: Origin,
});
export type VisibleClause = z.infer<typeof VisibleClause>;

/** INV-8: a masked clause carries its identity and the flag, nothing else. */
export const MaskedClause = z.strictObject({
  kind: z.literal("masked"),
  clause_id: z.string().min(1),
  source_doc: z.string().min(1),
  section_id: z.string(),
});
export type MaskedClause = z.infer<typeof MaskedClause>;

export const ClauseItem = z.discriminatedUnion("kind", [VisibleClause, MaskedClause]);
export type ClauseItem = z.infer<typeof ClauseItem>;

// ── Responses ───────────────────────────────────────────────────────────────
const envelope = <T extends z.ZodType>(data: T) => z.object({ data, provenance: ProvenanceMap });

export const Group = z.enum(["cost_visible", "cost_restricted"]);
export type Group = z.infer<typeof Group>;

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const FileKind = z.enum(["pdf", "doc", "docx", "xlsx"]);
export type FileKind = z.infer<typeof FileKind>;

export const PackageFile = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: FileKind,
  lang: Lang,
  /** Pages of the canonical PDF. */
  page_count: z.int().min(1),
  /** Hash of the original file, which is never modified. */
  sha256,
  /** How the canonical PDF was made: "identity" for PDF originals, else tool and version. */
  canonical_tool: z.string().min(1),
  canonical_sha256: sha256,
  clause_count: z.int().min(0),
  /** Things the reader must know, e.g. pages without a text layer. */
  warnings: z.array(z.string()),
});
export type PackageFile = z.infer<typeof PackageFile>;

export const DocumentInfo = z.object({
  id: z.string(),
  name: z.string(),
  files: z.array(PackageFile).min(1),
  /** Sum over files. */
  page_count: z.int().min(1),
  /** Digest over the sorted (name, sha256) pairs of the files. */
  sha256,
  is_sample: z.boolean(),
  notice: z.string().nullable(),
});
export const DocumentResponse = envelope(DocumentInfo);
export type DocumentResponse = z.infer<typeof DocumentResponse>;

export const StageStatus = z.enum(["pending", "running", "done", "error", "skipped"]);
export type StageStatus = z.infer<typeof StageStatus>;
export const JobStage = z.object({
  id: z.string(),
  label: z.string(),
  detail: z.string(),
  part: Part,
  status: StageStatus,
});
export type JobStage = z.infer<typeof JobStage>;
export const JobResponse = envelope(
  z.object({ started_at: z.int(), done: z.boolean(), stages: z.array(JobStage) }),
);
export type JobResponse = z.infer<typeof JobResponse>;

export const ClausesResponse = envelope(z.object({ group: Group, clauses: z.array(ClauseItem) }));
export type ClausesResponse = z.infer<typeof ClausesResponse>;

export const SentencesResponse = envelope(
  z.object({ source_doc: z.string().min(1), page_number: z.int().min(1), sentences: z.array(Sentence) }),
);
export type SentencesResponse = z.infer<typeof SentencesResponse>;

export const RtmClauseRow = z.object({
  kind: z.literal("clause"),
  clause_id: z.string().min(1),
  source_doc: z.string().min(1),
  section_id: z.string(),
  title: z.string(),
  primary_department: z.string().min(1),
  reference_departments: z.array(z.string()),
  priority: Priority,
  red_flag: RedFlagRef.nullable(),
  page_number: z.int().min(1),
  sentence_index: z.int().min(1),
  anchor: z.string().nullable(),
  citation_status: CitationStatus,
  /** The functions this clause belongs to, the most specific match first (data/rules/work_areas.yaml). */
  work_areas: z.array(z.string()).optional(),
});
export const RtmRow = z.discriminatedUnion("kind", [RtmClauseRow, MaskedClause]);
export type RtmRow = z.infer<typeof RtmRow>;
export const RtmResponse = envelope(z.object({ group: Group, rows: z.array(RtmRow) }));
export type RtmResponse = z.infer<typeof RtmResponse>;

// ── Cross-document consistency ──────────────────────────────────────────────
export const IssueCategory = z.enum(["conflict", "missing_attachment", "broken_reference", "notation"]);
export type IssueCategory = z.infer<typeof IssueCategory>;

export const IssueEvidence = z.object({
  locus: Locus,
  text: z.string(),
  /** The value as written, and its normalized form used for comparison. */
  value: z.string().nullable(),
  normalized: z.string().nullable(),
});
export type IssueEvidence = z.infer<typeof IssueEvidence>;

export const VisibleIssue = z.object({
  kind: z.literal("issue"),
  id: z.string().min(1),
  category: IssueCategory,
  severity: z.enum(["high", "medium", "low"]),
  /** Entity id from data/rules/entities.yaml; null for reference and attachment issues. */
  entity: z.string().nullable(),
  title: z.string(),
  detail: z.string(),
  /** True when the issue changes a cost input, so the quote decision must wait. */
  affects_cost: z.boolean(),
  departments: z.array(z.string()),
  evidence: z.array(IssueEvidence),
  citation_status: CitationStatus,
});
export type VisibleIssue = z.infer<typeof VisibleIssue>;

/** INV-8: an issue whose evidence is cost-sensitive shows only that it exists. */
export const MaskedIssue = z.strictObject({ kind: z.literal("masked"), id: z.string().min(1) });
export type MaskedIssue = z.infer<typeof MaskedIssue>;

export const IssueItem = z.discriminatedUnion("kind", [VisibleIssue, MaskedIssue]);
export type IssueItem = z.infer<typeof IssueItem>;

export const ConsistencyResponse = envelope(
  z.object({
    group: Group,
    issues: z.array(IssueItem),
    /** What was compared, so "no issues" can be told apart from "nothing checked". */
    checked: z.object({ files: z.int().min(0), entities: z.int().min(0), references: z.int().min(0) }),
  }),
);
export type ConsistencyResponse = z.infer<typeof ConsistencyResponse>;

// ── Pre-cost and Go/No-Go ───────────────────────────────────────────────────
const decimalString = z.string().regex(/^\d+(\.\d+)?$/);
const signedDecimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** What the RFQ itself can state for a pre-cost; the supplier's own figures are in the company settings. */
export const COST_FIELDS = [
  "currency",
  "volume",
  "target_price",
  "annual_reduction_rate",
  "payment_days",
  "incoterm",
  "thickness",
  "net_weight",
  "material",
] as const;
export const CostField = z.enum(COST_FIELDS);
export type CostField = z.infer<typeof CostField>;

export const ITEM_CATEGORIES = [
  "material",
  "process",
  "labor",
  "purchased",
  "outsourced",
  "logistics",
  "freight",
  "other",
  "credit",
] as const;
export const ItemCategory = z.enum(ITEM_CATEGORIES);
export type ItemCategory = z.infer<typeof ItemCategory>;

export const CostAlternative = z.object({ value: z.string(), evidence: VerifiedFinding });
export type CostAlternative = z.infer<typeof CostAlternative>;

export const CostInputCandidate = z.object({
  field: CostField,
  label: z.string(),
  unit: z.string().nullable(),
  /** Decimal or code as string; null when the RFQ does not state it or the files disagree. */
  value: z.string().nullable(),
  /**
   * "rfq": stated in the RFQ. "inferred": read from a sentence that does not state it plainly
   * (shown with that sentence, to confirm). "missing": not stated. ("assumption" is kept for old artifacts.)
   */
  source: z.enum(["rfq", "inferred", "assumption", "missing"]),
  note: z.string(),
  evidence: VerifiedFinding.nullable(),
  /** More than one entry when files state different values. */
  alternatives: z.array(CostAlternative),
  /** Consistency issue that must be resolved before this input can be used. */
  issue_id: z.string().nullable(),
});
export type CostInputCandidate = z.infer<typeof CostInputCandidate>;
export const CostInputs = z.object({
  item: z.string(),
  candidates: z.array(CostInputCandidate),
  /** Planned quantity per year, read from the RFQ's volume table; empty when none was found. */
  volumes: z.array(z.object({ year: z.int(), quantity: z.int().min(0) })),
  /** Fraction (0.03 = 3 %) or null when the RFQ states no annual reduction. */
  annual_reduction_rate: decimalString.nullable(),
  /** 1: the reduction starts in the second delivery year. */
  reduction_starts_at_index: z.int().min(0),
});
export type CostInputs = z.infer<typeof CostInputs>;
/** The cost-input artifact the pipeline stores for each RFQ. */
export const CostInputsResponse = envelope(CostInputs);
export type CostInputsResponse = z.infer<typeof CostInputsResponse>;

/** ③ One qualification or contract term the RFQ requires (knockout 1). */
export const RequirementCheck = z.object({
  /** Stable key, e.g. "certification:IATF16949"; answers are given by this key. */
  key: z.string(),
  requirement: z.string(),
  label: z.string(),
  department: z.string(),
  /** "fact": answered once and remembered. "judgment": asked every time. */
  kind: z.enum(["fact", "judgment"]),
  value: z.string(),
  question: z.string(),
  /** "ask": the user has to answer (setup only). After the calculation: pass, fail or unknown. */
  status: z.enum(["ask", "pass", "fail", "unknown"]),
  /** Where a settled status came from. */
  source: z.enum(["profile", "stored", "answer"]).nullable(),
  evidence: VerifiedFinding.nullable(),
});
export type RequirementCheck = z.infer<typeof RequirementCheck>;

export const Classification = z.object({
  /** manufacturing | distribution | construction | other */
  type: z.string(),
  label: z.string(),
  decision_unit: z.enum(["rfq", "item"]),
  baseline: z.enum(["target_price", "none"]),
  /** False: recognised but never judged automatically. */
  automatic: z.boolean(),
  /** Distinct patterns found per type. */
  signals: z.record(z.string(), z.int()),
  note: z.string(),
});
export type Classification = z.infer<typeof Classification>;

/** A cost item: quantity per piece × unit price. Credit items are subtracted. */
export const CostItem = z.object({
  label: z.string().min(1).max(80),
  category: ItemCategory,
  quantity: decimalString,
  unit: z.string().min(1).max(16),
  unit_price: decimalString,
  /** Price-table row the unit price came from; null when typed in. */
  price_id: z.string().nullable(),
});
export type CostItem = z.infer<typeof CostItem>;

/**
 * How the customer awards the lines: split (per line item), all_or_none, or either (the customer
 * chooses after the bids, so each line must stand alone); null mode when the RFQ does not say.
 */
export const AwardMode = z.object({
  mode: z.enum(["split", "all_or_none", "either"]).nullable(),
  label: z.string(),
  evidence: VerifiedFinding.nullable(),
});
export type AwardMode = z.infer<typeof AwardMode>;

/** A row of the RFQ's price sheet: what is bought and its printed quantity (yearly when the sheet says so). */
export const RfqLine = z.object({
  no: z.string(),
  part: z.string().nullable(),
  name: z.string(),
  /** Null on an order form whose quantity column is left for the buyer: the user enters it. */
  quantity: z.number().int().positive().nullable(),
  yearly: z.boolean(),
  group: z.string().nullable(),
  source_doc: z.string(),
  page: z.number().int().positive(),
  /** The table (SheetTable.id) the row was read from. */
  table: z.string(),
  /** The list (SheetList.id) the row belongs to. */
  list: z.string(),
});
export type RfqLine = z.infer<typeof RfqLine>;

/** What a column of a price sheet holds. Same list as COLUMN_ROLES in rules.py. */
export const ColumnRole = z.enum(["no", "part", "description", "spec", "quantity", "unit", "months", "price", "total"]);
export type ColumnRole = z.infer<typeof ColumnRole>;

/**
 * A table found in the RFQ, read or not. ``how``: "rules" (price_sheet.yaml), "layout" (a header a
 * user assigned before), "continued" (the previous table over a page break), "none" (not read).
 * ``rows`` are the first rows as printed; ``header_row`` indexes them (a guess when not read).
 */
export const SheetTable = z.object({
  id: z.string(),
  source_doc: z.string(),
  page: z.number().int().positive(),
  title: z.string(),
  header_row: z.number().int().nonnegative(),
  rows: z.array(z.array(z.string())),
  columns: z.partialRecord(ColumnRole, z.number().int().nonnegative()),
  how: z.enum(["rules", "layout", "continued", "none"]),
  lines: z.number().int().nonnegative(),
});
export type SheetTable = z.infer<typeof SheetTable>;

/** Where a list is printed: a page and a box on it, as fractions of the page. */
export const SheetBox = z.object({
  page: z.number().int().positive(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});
export type SheetBox = z.infer<typeof SheetBox>;

/**
 * One item list of the RFQ: a sheet with one header, over its pages. An RFQ may print the same
 * items twice (a specification and the bid form); the user picks the lists to price, and
 * ``suggested`` ones (with price columns, or not repeating one) are picked at first.
 * ``overlaps`` names the other lists that repeat at least half of this one's items.
 * ``replaced_by`` is set when a revised sheet (an addendum) replaced every item of this list.
 */
export const SheetList = z.object({
  id: z.string(),
  source_doc: z.string(),
  caption: z.string(),
  pages: z.array(z.number().int().positive()).min(1),
  header: z.array(z.string()),
  columns: z.partialRecord(ColumnRole, z.number().int().nonnegative()),
  how: z.enum(["rules", "layout", "continued"]),
  lines: z.number().int().nonnegative(),
  has_price: z.boolean(),
  suggested: z.boolean(),
  replaced_by: z.string().nullable(),
  boxes: z.array(SheetBox).max(60),
  overlaps: z.array(z.object({ list: z.string(), items: z.number().int().nonnegative() })),
});
export type SheetList = z.infer<typeof SheetList>;

/** Items of every list (``total`` of them, at most 600 sent); the screen fills at most ``limit``. */
export const RfqLines = z.object({
  items: z.array(RfqLine).max(3000),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  tables: z.array(SheetTable).max(40),
  lists: z.array(SheetList).max(40),
});
export type RfqLines = z.infer<typeof RfqLines>;

export const PrecostSetupResponse = envelope(
  z.object({
    classification: Classification,
    award: AwardMode,
    requirements: z.array(RequirementCheck),
    /** Clauses that pass a shock to the customer; evidence is null when the RFQ has none. */
    pass_through: z.array(z.object({ id: z.string(), label: z.string(), evidence: VerifiedFinding.nullable() })),
    cost_inputs: CostInputs,
    suggested_items: z.array(CostItem.extend({ expired: z.boolean(), note: z.string() })),
    assumption_note: z.string(),
    /** Price-sheet rows found in the RFQ; total counts rows beyond the limit too. */
    lines: RfqLines,
  }),
);
export type PrecostSetupResponse = z.infer<typeof PrecostSetupResponse>;

// Company settings: the supplier's own figures, entered once (initial setup).
export const PriceRow = z.object({
  id: z.string().regex(/^price-[0-9a-f]{12}$/),
  category: ItemCategory,
  name: z.string().min(1).max(80),
  unit: z.string().min(1).max(16),
  price: decimalString,
  currency: z.string().regex(/^[A-Z]{3}$/),
  valid_until: isoDate,
  department: z.string(),
});
export type PriceRow = z.infer<typeof PriceRow>;
export const CompanySettings = z.object({
  home_currency: z.string().regex(/^[A-Z]{3}$/),
  discount_rate: decimalString,
  min_margin: decimalString,
  scrap_rate: decimalString,
  sga_rate: decimalString,
  max_payment_days: z.int().min(0).max(365).nullable(),
  max_liability: decimalString.nullable(),
});
export type CompanySettings = z.infer<typeof CompanySettings>;
export const CompanyProfile = z.object({
  certifications: z.array(z.string()),
  processes: z.array(z.string()),
  qualifications: z.array(z.string()),
});
export type CompanyProfile = z.infer<typeof CompanyProfile>;
export const CompanyResponse = envelope(
  z.object({
    settings: CompanySettings,
    profile: CompanyProfile,
    prices: z.array(PriceRow).max(300),
    answers: z.array(z.object({ key: z.string(), label: z.string(), answer: z.enum(["yes", "no", "unknown"]), saved_on: isoDate })),
    today: isoDate,
    categories: z.record(z.string(), z.string()),
  }),
);
export type CompanyResponse = z.infer<typeof CompanyResponse>;
/** Body of `PUT /company`: the whole record. A price row with `id: null` is new. Stored answers are kept. */
export const CompanyRequest = z.object({
  settings: CompanySettings,
  profile: CompanyProfile,
  prices: z.array(PriceRow.extend({ id: z.string().nullable() })),
});
export type CompanyRequest = z.infer<typeof CompanyRequest>;

const VolumeYears = z.array(z.object({ year: z.int().min(2000).max(2100), quantity: z.int().min(0) })).max(30);
const Tooling = z.object({
  amount: decimalString,
  payment: z.enum(["lump_sum", "amortized", "deferred"]),
  deferred_years: z.int().min(0).max(10),
});

/** One line item priced on its own. */
export const PrecostLine = z.object({
  item: z.string().min(1).max(200),
  target_price: decimalString.nullable(),
  volumes: VolumeYears.min(1),
  items: z.array(CostItem).min(1).max(60),
  tooling: Tooling.optional(),
  /** Process requirements this line needs (by value); null or absent: all of them. */
  processes: z.array(z.string()).nullable().optional(),
  /** Bid this line. Only a split award lets a line be left out. */
  included: z.boolean().optional(),
});
export type PrecostLine = z.infer<typeof PrecostLine>;

export const PrecostInputs = z.object({
  item: z.string().min(1).max(200),
  currency: z.string().regex(/^[A-Z]{3}$/),
  target_price: decimalString.nullable(),
  /** Empty when the RFQ is priced per line item (`lines`). */
  volumes: VolumeYears,
  /** Fraction: 0.03 = 3 % per year. */
  annual_reduction_rate: decimalString,
  reduction_starts_at_index: z.int().min(0).max(30),
  payment_days: z.int().min(0).max(365).nullable(),
  items: z.array(CostItem).max(60),
  tooling: Tooling,
  /** null: as found in the RFQ. */
  material_indexed: z.boolean().nullable(),
  fx_adjusted: z.boolean().nullable(),
  /** Peak yearly volume ÷ available capacity, e.g. 0.85. */
  capacity_utilization: decimalString.nullable(),
  strategic: z.int().min(0).max(100).nullable(),
  /** Knockout answers by question key. */
  answers: z.record(z.string(), z.enum(["yes", "no", "unknown"])),
  /** Price per line item; the top-level volumes, items, target and tooling are then not used. */
  lines: z.array(PrecostLine).max(200).optional(),
  /** null or absent: as found in the RFQ (all or none when it does not say). */
  award: z.enum(["split", "all_or_none"]).nullable().optional(),
  /** Whole-contract costs every line shares, split by volume. */
  shared_costs: decimalString.optional(),
});
export type PrecostInputs = z.infer<typeof PrecostInputs>;

export const PrecostRequest = z.object({
  /** When given, the RFQ's type, knockout questions, clauses and cost conflicts are taken into account. */
  rfq_id: z.string().nullable(),
  inputs: PrecostInputs,
  /** The value the user chose for each resolved issue: issue id → value. */
  resolved: z.record(z.string(), z.string()),
  /** Keep yes/no answers to fact questions for the next RFQ. */
  remember: z.boolean().optional(),
});
export type PrecostRequest = z.infer<typeof PrecostRequest>;

export const DecisionStatus = z.enum(["go", "conditional", "no_go", "hold", "baseline_undefined", "not_applicable"]);
export type DecisionStatus = z.infer<typeof DecisionStatus>;

const Decision = z.object({
  status: DecisionStatus,
  label: z.string(),
  /** What decided: knockout | rfq_type | unmodelled_conflict | no_target | price_knockout | conflict_dependent | score */
  rule: z.string(),
  reasons: z.array(z.string()),
  score: z.int().min(0).max(100).nullable(),
});

export const PrecostResponse = envelope(
  z.object({
    item: z.string(),
    currency: z.string(),
    classification: Classification.nullable(),
    knockout: z.object({
      status: z.enum(["passed", "open", "failed"]),
      checks: z.array(RequirementCheck.extend({ answer: z.enum(["yes", "no", "unknown"]).nullable() })),
    }),
    cost: z.object({
      lines: z.array(z.object({ category: z.string(), label: z.string(), value: signedDecimal })),
      /** manufacturing: scrap and SG&A uplift; resale: bought-in goods, no uplift. */
      cost_basis: z.enum(["manufacturing", "resale"]),
      piece_cost: decimalString,
      tooling_per_piece: decimalString.nullable(),
      lifetime_factor: decimalString,
      material_indexed: z.boolean(),
      /** Least favourable case of the unresolved conflicts. */
      min_quote: decimalString,
      safe_quote: decimalString,
      /** Units over the whole contract and the revenue at each quote (Σ quantity × price after reductions). */
      total_quantity: z.int(),
      totals: z.object({ min_quote: decimalString, safe_quote: decimalString }),
      /** Resale only: quote over the purchase cost, as a fraction (0.12 = 12 % markup). */
      markup: z.object({ purchased: decimalString, min_quote: signedDecimal, safe_quote: signedDecimal }).nullable(),
      scenarios: z.array(
        z.object({
          label: z.string(),
          choices: z.array(z.object({ issue_id: z.string(), value: z.string() })),
          piece_cost: decimalString,
          min_quote: decimalString,
        }),
      ),
      shocks: z.array(
        z.object({ id: z.string(), label: z.string(), applied: z.boolean(), note: z.string(), min_quote_delta: signedDecimal.nullable() }),
      ),
      /** Reference only: never decides. */
      npv: z.object({
        value: signedDecimal,
        discount_rate: decimalString,
        price_basis: z.enum(["target_price", "min_quote"]),
        payback_year: z.int().nullable(),
      }),
      yearly: z.array(z.object({ year: z.int(), quantity: z.int(), price: decimalString })),
    })
      /** null when the RFQ is priced per line item: see `lines` and `summary`. */
      .nullable(),
    score: z
      .object({
        total: z.int().min(0).max(100),
        band: z.enum(["go", "conditional", "no_go"]),
        items: z.array(z.object({ id: z.string(), label: z.string(), weight: z.int(), score: z.int(), note: z.string() })),
      })
      .nullable(),
    decision: Decision,
    /** Line-item pricing only (null otherwise): how the lines are awarded. */
    award: z
      .object({
        mode: z.enum(["split", "all_or_none"]),
        label: z.string(),
        /** input: chosen on screen · rfq: found in the RFQ · assumed: not stated, all or none assumed */
        source: z.enum(["input", "rfq", "assumed"]),
      })
      .nullable(),
    /** Each line item priced on its own, in input order. */
    lines: z
      .array(
        z.object({
          item: z.string(),
          /** Bid: always true for an all-or-none award. */
          included: z.boolean(),
          target_price: decimalString.nullable(),
          total_quantity: z.int(),
          piece_cost: decimalString,
          min_quote: decimalString,
          safe_quote: decimalString,
          totals: z.object({ min_quote: decimalString, safe_quote: decimalString }),
          markup: z.object({ purchased: decimalString, min_quote: signedDecimal, safe_quote: signedDecimal }).nullable(),
          lines: z.array(z.object({ category: z.string(), label: z.string(), value: signedDecimal })),
          decision: Decision,
        }),
      )
      .nullable(),
    /** The lines that are bid, together. */
    summary: z
      .object({
        lines_bid: z.int(),
        total_quantity: z.int(),
        totals: z.object({ min_quote: decimalString, safe_quote: decimalString }),
        /** Σ yearly quantity × target after reductions; null when a bid line has no target. */
        target_total: decimalString.nullable(),
        shared_costs: decimalString,
        /** Shared costs ÷ the bid lines' total volume, added to every line. */
        shared_per_unit: decimalString,
        /** Indexes of the lines that pass on their own (Go, conditional, or no target to judge). */
        suggested: z.array(z.int()),
      })
      .nullable(),
  }),
);
export type PrecostResponse = z.infer<typeof PrecostResponse>;

// ── Chat ────────────────────────────────────────────────────────────────────
/** One earlier exchange. Used only to resolve what the new question refers to; never as evidence. */
export const ChatTurn = z.object({ question: z.string().min(1).max(500), answer: z.string().max(4000) });
export type ChatTurn = z.infer<typeof ChatTurn>;
export const ChatRequest = z.object({
  question: z.string().min(1).max(500),
  /** The latest turns, oldest first. Optional. */
  history: z.array(ChatTurn).max(6).optional(),
});
export type ChatRequest = z.infer<typeof ChatRequest>;
export const ChatResponse = envelope(
  z.object({
    /** `no_evidence`: nothing in the RFQ supports an answer. `guide`: how to use the chat. */
    status: z.enum(["answered", "no_evidence", "restricted", "guide"]),
    /** "extractive" (original sentences, no LLM), "generative" (LLM), "stored" (saved analysis, no LLM). */
    mode: z.enum(["extractive", "generative", "stored"]),
    /** `text` is the statements joined by newlines; `citations` are theirs, without duplicates. */
    answer: VerifiedFinding.nullable(),
    /** One entry per answer sentence, each with its own citations. Empty when there is no answer. */
    statements: z.array(z.object({ text: z.string(), citations: z.array(Locus).min(1) })),
    /** Conflicts between documents that touch the cited sentences. Empty when none. */
    conflicts: z.array(
      z.object({ id: z.string(), title: z.string(), detail: z.string(), citations: z.array(Locus) }),
    ),
    message: z.string(),
    suggestions: z.array(z.string()),
  }),
);
export type ChatResponse = z.infer<typeof ChatResponse>;

// ── Evaluation ──────────────────────────────────────────────────────────────
export const EvaluationResponse = envelope(
  z.discriminatedUnion("status", [
    z.object({ status: z.literal("not_scored"), message: z.string() }),
    z.object({
      status: z.literal("scored"),
      scored_at: z.int(),
      /** What was scored, e.g. the answer key file name. Held-out sets are never scored here. */
      dataset: z.string(),
      metrics: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          value: z.number(),
          target: z.number().nullable(),
          support: z.int().nullable(),
        }),
      ),
      errors: z.array(
        z.object({ dimension: z.string(), ref: z.string(), expected: z.string(), actual: z.string() }),
      ),
    }),
  ]),
);
export type EvaluationResponse = z.infer<typeof EvaluationResponse>;

// ── Meta and upload ─────────────────────────────────────────────────────────
export const Department = z.object({
  id: z.string(),
  label: z.string(),
  /** What the department does with an RFQ, from data/rules/departments.yaml. */
  role: z.string(),
  /** True for the department that receives every clause of every RFQ. */
  receives_all: z.boolean(),
  /** True for a department whose accounts may see amount and unit-price clauses (the cost-visible group). */
  cost_visible: z.boolean(),
  /** A company department (docs/auth-rbac.md §3a) lists the functions it receives; a rule department has none. */
  areas: z.array(z.string()).optional(),
  /** The labels of `areas`, in the same order (functions are not departments, so the list cannot name them). */
  area_labels: z.array(z.string()).optional(),
  /** A company department whose accounts may upload RFQs (and so see every clause). */
  can_upload: z.boolean().optional(),
});
export type Department = z.infer<typeof Department>;

// ── Company departments (administrators) ────────────────────────────────────
/**
 * A department the company defined. `areas` are function ids ("기능", data/rules/work_areas.yaml);
 * its accounts see the clauses of those functions. Cost visibility is off unless switched on.
 */
export const OrgDepartment = z.object({
  id: z.string().regex(/^org-[0-9a-f]{12}$/),
  label: z.string().min(1).max(40),
  /** Empty only when the department receives every clause. */
  areas: z.array(z.string()),
  cost_visible: z.boolean(),
  /** Every clause, whatever its functions. */
  receives_all: z.boolean(),
  /** May upload RFQs; the server keeps `receives_all` on with it. */
  can_upload: z.boolean(),
});
export type OrgDepartment = z.infer<typeof OrgDepartment>;
/** `areas` are the functions a company department may pick from. */
export const OrgDepartmentsResponse = envelope(
  z.object({
    departments: z.array(OrgDepartment).max(30),
    areas: z.array(z.object({ id: z.string(), label: z.string() })),
    /** The rule departments ("기본 부서") and the functions they receive; "load" adds them as company departments. */
    defaults: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        team_label: z.string(),
        role: z.string(),
        receives_all: z.boolean(),
        cost_visible: z.boolean(),
        can_upload: z.boolean(),
        areas: z.array(z.string()),
      }),
    ),
    /** The saved list could not be read: `departments` is empty for that reason, not because none exist. */
    load_error: z.boolean(),
  }),
);
export type OrgDepartmentsResponse = z.infer<typeof OrgDepartmentsResponse>;
/** Body of `PUT /admin/org-departments`: the whole list. `id: null` is a new department. */
export const OrgDepartmentsRequest = z.object({
  departments: z.array(
    z.object({
      id: z.string().nullable(),
      label: z.string(),
      areas: z.array(z.string()),
      cost_visible: z.boolean(),
      receives_all: z.boolean().optional(),
      can_upload: z.boolean().optional(),
    }),
  ),
});
export type OrgDepartmentsRequest = z.infer<typeof OrgDepartmentsRequest>;
export const MetaResponse = envelope(
  z.object({
    departments: z.array(Department),
    /** The functions (data/rules/work_areas.yaml) in catalog order; a clause's `work_areas` are their ids. */
    functions: z.array(z.object({ id: z.string(), label: z.string() })),
    assumption_note: z.string(),
    engines: Engines,
    /** Packages already on the server that can be opened without an upload. */
    samples: z.array(z.object({ id: z.string(), label: z.string(), file_count: z.int().min(1) })),
    upload: z.object({ max_files: z.int().min(1), max_file_mb: z.int().min(1), accept: z.array(z.string()) }),
    /** Voice features; both false when the server has no speech provider. */
    voice: z.object({
      transcribe: z.boolean(),
      speak: z.boolean(),
      max_seconds: z.int().min(1),
      max_speech_chars: z.int().min(1),
    }),
  }),
);
export type MetaResponse = z.infer<typeof MetaResponse>;

/**
 * JSON body of `POST /rfqs`. Mock mode sends file names only and never the
 * files. A real backend also accepts multipart/form-data with `files` parts.
 */
export const UploadRequest = z.object({
  file_names: z.array(z.string().max(255)).max(50),
  sample_id: z.string().nullable(),
});
export type UploadRequest = z.infer<typeof UploadRequest>;
export const UploadResponse = envelope(
  z.object({ id: z.string(), started_at: z.int(), notice: z.string() }),
);
export type UploadResponse = z.infer<typeof UploadResponse>;

/** Assign the columns of one table by hand; the same header is read this way from now on. */
/** Header rows a table may have above its items (LAYOUT_SCAN in lines.py): a sheet may start with notes. */
export const MAX_HEADER_ROW = 39;

export const SheetColumnsRequest = z.object({
  table: z.string().min(1).max(120),
  header_row: z.number().int().min(0).max(MAX_HEADER_ROW),
  columns: z.partialRecord(ColumnRole, z.number().int().nonnegative()),
});
export type SheetColumnsRequest = z.infer<typeof SheetColumnsRequest>;

/** Ask the AI where the items of one table are. Only that table's first rows are sent. */
export const SheetSuggestRequest = z.object({ table: z.string().min(1).max(120) });
export type SheetSuggestRequest = z.infer<typeof SheetSuggestRequest>;

/**
 * An AI suggestion for a table's columns: positions only. The server read the table with it once
 * (``lines`` items, the first names in ``preview``); nothing is stored until the user accepts it.
 */
export const SheetSuggestResponse = envelope(
  z.object({
    header_row: z.number().int().min(0).max(MAX_HEADER_ROW),
    columns: z.partialRecord(ColumnRole, z.number().int().nonnegative()),
    reason: z.string(),
    lines: z.number().int().positive(),
    preview: z.array(z.string()).max(5),
    rows: z.array(z.array(z.string())),
    engine: z.string(),
  }),
);
export type SheetSuggestResponse = z.infer<typeof SheetSuggestResponse>;

export const SheetColumnsResponse = envelope(z.object({ lines: RfqLines }));
export type SheetColumnsResponse = z.infer<typeof SheetColumnsResponse>;

/** Header words assigned by hand: candidates wait for approval; approved ones are used like price_sheet.yaml. */
export const SheetWordsResponse = envelope(
  z.object({
    candidates: z.array(
      z.object({ role: ColumnRole, text: z.string(), count: z.number().int().positive(), last_seen: z.string() }),
    ),
    approved: z.array(z.object({ role: ColumnRole, text: z.string() })),
  }),
);
export type SheetWordsResponse = z.infer<typeof SheetWordsResponse>;

export const SheetWordRequest = z.object({
  role: ColumnRole,
  text: z.string().min(1).max(80),
  action: z.enum(["approve", "reject", "remove"]),
});
export type SheetWordRequest = z.infer<typeof SheetWordRequest>;

// ── Accounts, sessions and audit (docs/auth-rbac.md §3) ─────────────────────
// Identity comes from the session cookie only; no request body carries a team or a role to trust.
// Times are epoch milliseconds, like `started_at`.
export const Role = z.enum(["admin", "member"]);
export type Role = z.infer<typeof Role>;

/** Who the session belongs to, and what the server lets that account do. The screen hides, the server refuses. */
export const Viewer = z.object({
  user_id: z.string().min(1),
  username: z.string().min(1),
  display_name: z.string().min(1),
  role: Role,
  /** Rule or company department id; null for an admin. */
  department: z.string().nullable(),
  department_label: z.string().nullable(),
  group: Group,
  /** True when no clause is out of scope (admin, or a department that receives all). */
  full_scope: z.boolean(),
  /**
   * Rule departments whose clauses the account sees, sorted; null when it sees every clause. Part of the
   * screen's scope key: a company department whose areas change (docs/auth-rbac.md §3a) is another scope.
   */
  areas: z.array(z.string()).nullable(),
  can_upload: z.boolean(),
  can_manage: z.boolean(),
  must_change_password: z.boolean(),
});
export type Viewer = z.infer<typeof Viewer>;
/** `POST /auth/login`, `GET /auth/me` and `POST /auth/password` (the new session's viewer). */
export const ViewerResponse = envelope(z.object({ viewer: Viewer }));
export type ViewerResponse = z.infer<typeof ViewerResponse>;

/** Body of `POST /auth/login`. Any wrong pair gets the same answer, so no pattern is checked here. */
export const LoginRequest = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) });
export type LoginRequest = z.infer<typeof LoginRequest>;

/** Body of `POST /auth/password`. */
export const PasswordChangeRequest = z.object({
  current_password: z.string().min(1).max(128),
  new_password: z.string().min(8).max(128),
});
export type PasswordChangeRequest = z.infer<typeof PasswordChangeRequest>;

const username = z.string().regex(/^[a-z0-9][a-z0-9_-]{2,31}$/);

export const AdminUser = z.object({
  id: z.string().min(1),
  username,
  display_name: z.string().min(1),
  role: Role,
  department: z.string().nullable(),
  disabled: z.boolean(),
  must_change_password: z.boolean(),
  created_at: z.int(),
  last_login: z.int().nullable(),
  /** Open sessions right now. */
  sessions: z.int().min(0),
});
export type AdminUser = z.infer<typeof AdminUser>;
export const AdminUsersResponse = envelope(z.object({ users: z.array(AdminUser) }));
export type AdminUsersResponse = z.infer<typeof AdminUsersResponse>;
/** Create, update and password reset answer with the account as it is now. */
export const AdminUserResponse = envelope(z.object({ user: AdminUser }));
export type AdminUserResponse = z.infer<typeof AdminUserResponse>;

/** Body of `POST /admin/users`. The admin sets a temporary password; the account must change it. */
export const AdminUserCreateRequest = z.object({
  username,
  display_name: z.string().min(1).max(60),
  password: z.string().min(8).max(128),
  role: Role,
  department: z.string().min(1).nullable(),
});
export type AdminUserCreateRequest = z.infer<typeof AdminUserCreateRequest>;

/** Body of `PATCH /admin/users/{id}`: only what is sent changes. `department: null` clears it. */
export const AdminUserPatchRequest = z.object({
  display_name: z.string().min(1).max(60).optional(),
  role: Role.optional(),
  department: z.string().min(1).nullable().optional(),
  disabled: z.boolean().optional(),
});
export type AdminUserPatchRequest = z.infer<typeof AdminUserPatchRequest>;

/** Body of `POST /admin/users/{id}/password`. */
export const AdminPasswordRequest = z.object({ password: z.string().min(8).max(128) });
export type AdminPasswordRequest = z.infer<typeof AdminPasswordRequest>;

/** One line of the audit log: never a password, token, RFQ text or question. */
export const AuditEntry = z.object({
  at: z.int(),
  /** Username, or null when nobody was signed in (a failed login). */
  actor: z.string().nullable(),
  event: z.string().min(1),
  target: z.string().nullable(),
  outcome: z.enum(["ok", "denied", "failed"]),
  detail: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;
export const AuditResponse = envelope(z.object({ entries: z.array(AuditEntry) }));
export type AuditResponse = z.infer<typeof AuditResponse>;

/** One row of `GET /rfqs`. `name` is a placeholder ("RFQ …") when the account may not see the first file. */
export const RfqListItem = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  status: z.enum(["done", "running", "failed", "stale"]),
  created_at: z.int().nullable(),
  file_count: z.int().min(0),
});
export type RfqListItem = z.infer<typeof RfqListItem>;
export const RfqListResponse = envelope(z.object({ rfqs: z.array(RfqListItem) }));
export type RfqListResponse = z.infer<typeof RfqListResponse>;

/** Logout, delete and force logout (`POST /admin/users/{id}/logout`). */
export const OkResponse = envelope(z.object({ ok: z.literal(true) }));
export type OkResponse = z.infer<typeof OkResponse>;

export const ErrorResponse = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
export type ErrorResponse = z.infer<typeof ErrorResponse>;

// ── Chat stream (`POST /rfqs/{id}/chat/stream`, text/event-stream) ──────────
export const CHAT_STAGES = ["plan", "search", "write", "verify", "rewrite"] as const;
export const ChatStage = z.enum(CHAT_STAGES);
export type ChatStage = z.infer<typeof ChatStage>;

/**
 * One `data: <JSON>` line of the stream. The first event is always
 * `stage: plan`; `done` or `error` is last. No event before `done` carries
 * answer text: the verified answer arrives once, in `done.response`.
 */
export const ChatStreamEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stage"),
    stage: ChatStage,
    /** Sent with `write`: how many evidence sentences the writer was given. */
    evidence: z.int().min(0).optional(),
  }),
  /** Statements written so far; it restarts at 0 after a `rewrite`. */
  z.object({ type: z.literal("progress"), drafted: z.int().min(0) }),
  /** Same body as `POST /chat` for the same input. */
  z.object({ type: z.literal("done"), response: ChatResponse }),
  /** A failure after the stream was opened. Earlier failures use plain HTTP errors. */
  z.object({ type: z.literal("error"), error: ErrorResponse.shape.error }),
]);
export type ChatStreamEvent = z.infer<typeof ChatStreamEvent>;

// ── Voice (`/voice/*`) ──────────────────────────────────────────────────────
/** Longest text the server reads aloud in one request. */
export const MAX_SPEECH_CHARS = 1200;

/** Provenance part is `chat`: speech goes to the chat LLM's provider. */
export const VoiceTranscriptionResponse = envelope(z.object({ text: z.string() }));
export type VoiceTranscriptionResponse = z.infer<typeof VoiceTranscriptionResponse>;

/** JSON body of `POST /voice/speech`; the reply is `audio/mpeg`. */
export const VoiceSpeechRequest = z.object({ text: z.string().min(1).max(MAX_SPEECH_CHARS) });
export type VoiceSpeechRequest = z.infer<typeof VoiceSpeechRequest>;

/** Every schema that is emitted to /contract. Keys become file names. */
export const CONTRACT_SCHEMAS = {
  locus: Locus,
  sentence: Sentence,
  clause: ClauseItem,
  issue: IssueItem,
  document: DocumentResponse,
  job: JobResponse,
  clauses: ClausesResponse,
  sentences: SentencesResponse,
  rtm: RtmResponse,
  consistency: ConsistencyResponse,
  "cost-inputs": CostInputsResponse,
  "precost-setup": PrecostSetupResponse,
  "precost-request": PrecostRequest,
  precost: PrecostResponse,
  company: CompanyResponse,
  "company-request": CompanyRequest,
  "chat-request": ChatRequest,
  chat: ChatResponse,
  evaluation: EvaluationResponse,
  meta: MetaResponse,
  viewer: ViewerResponse,
  "login-request": LoginRequest,
  "password-change-request": PasswordChangeRequest,
  "admin-users": AdminUsersResponse,
  "admin-user": AdminUserResponse,
  "admin-user-create-request": AdminUserCreateRequest,
  "admin-user-patch-request": AdminUserPatchRequest,
  "admin-password-request": AdminPasswordRequest,
  audit: AuditResponse,
  "org-departments": OrgDepartmentsResponse,
  "org-departments-request": OrgDepartmentsRequest,
  "rfq-list": RfqListResponse,
  ok: OkResponse,
  "sheet-columns-request": SheetColumnsRequest,
  "sheet-columns": SheetColumnsResponse,
  "sheet-suggest-request": SheetSuggestRequest,
  "sheet-suggest": SheetSuggestResponse,
  "sheet-words": SheetWordsResponse,
  "sheet-word-request": SheetWordRequest,
  "upload-request": UploadRequest,
  upload: UploadResponse,
  error: ErrorResponse,
  "chat-stream-event": ChatStreamEvent,
  "voice-transcription": VoiceTranscriptionResponse,
  "voice-speech-request": VoiceSpeechRequest,
} as const;
