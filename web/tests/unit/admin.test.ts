/** Account screen helpers: only changes are sent, and a member always has a department. Values are invented. */
import { describe, expect, it } from "vitest";
import {
  createProblem,
  departmentCost,
  departmentScope,
  loadDefaults,
  toCreateRequest,
  toPatch,
  type AccountDraft,
  type DefaultDepartment,
} from "@/lib/rfq/admin";
import { AdminUserCreateRequest, AdminUserPatchRequest, type AdminUser, type Department } from "@/lib/rfq/contract";

const USER: AdminUser = {
  id: "u-2",
  username: "quality",
  display_name: "품질 담당",
  role: "member",
  department: "quality",
  disabled: false,
  must_change_password: false,
  created_at: 1,
  last_login: null,
  sessions: 0,
};
const draft = (patch: Partial<AccountDraft> = {}): AccountDraft => ({
  display_name: "품질 담당",
  role: "member",
  department: "quality",
  ...patch,
});

describe("changing an account", () => {
  it("sends only what changed", () => {
    expect(toPatch(USER, draft())).toBeNull();
    expect(toPatch(USER, draft({ department: "legal" }))).toEqual({ department: "legal" });
    expect(toPatch(USER, draft({ display_name: "  품질 2 " }))).toEqual({ display_name: "품질 2" });
  });

  it("clears the department of an administrator in the same request", () => {
    const patch = toPatch(USER, draft({ role: "admin" }));
    expect(patch).toEqual({ role: "admin", department: null });
    expect(AdminUserPatchRequest.safeParse(patch).success).toBe(true);
  });
});

describe("creating an account", () => {
  const full = { ...draft(), username: "new-user", password: "temporary-1" };

  it("builds the request of the contract", () => {
    expect(AdminUserCreateRequest.safeParse(toCreateRequest(full)).success).toBe(true);
    expect(toCreateRequest({ ...full, role: "admin" }).department).toBeNull();
  });

  it("names the first problem", () => {
    expect(createProblem(full)).toBeNull();
    expect(createProblem({ ...full, username: "Bad Name" })).toContain("아이디");
    expect(createProblem({ ...full, display_name: " " })).toContain("이름");
    expect(createProblem({ ...full, password: "short" })).toContain("8자");
    expect(createProblem({ ...full, department: "" })).toContain("부서");
    expect(createProblem({ ...full, role: "admin", department: "" })).toBeNull();
  });
});

describe("scope of a department", () => {
  it("comes from the rules sent by the backend", () => {
    const d = (receives_all: boolean, cost_visible: boolean): Department => ({
      id: "x",
      label: "엑스",
      role: "r",
      receives_all,
      cost_visible,
    });
    // The two are independent: neither is derived from the other.
    expect([departmentScope(d(true, false)), departmentCost(d(true, false))]).toEqual(["전체", "열람하지 않음"]);
    expect([departmentScope(d(false, true)), departmentCost(d(false, true))]).toEqual(["자기 부서", "열람함"]);
  });
});

describe("company departments", () => {
  const rule = (id: string, label: string): Department => ({
    id,
    label,
    role: "룰셋",
    receives_all: false,
    cost_visible: false,
  });
  const company: Department = {
    id: "org-0123456789ab",
    label: "견적팀",
    role: "회사 부서",
    receives_all: false,
    cost_visible: false,
    areas: ["packaging", "sourcing"],
    area_labels: ["포장·재고", "소재·부품 조달"],
  };

  it("lists the functions it receives by their labels", () => {
    const all = [rule("quality", "품질"), company];
    expect(departmentScope(company, all)).toBe("포장·재고, 소재·부품 조달");
    expect(departmentScope(rule("quality", "품질"), all)).toBe("자기 부서");
  });

  it("names an area without a label by the department list, then by its id", () => {
    const older: Department = { ...company, areas: ["quality", "purchasing"], area_labels: undefined };
    expect(departmentScope(older, [rule("quality", "품질")])).toBe("품질, purchasing");
  });
});

describe("loading the default departments", () => {
  const d = (id: string, team_label: string, areas: string[], cost_visible = false): DefaultDepartment => ({
    id,
    label: team_label.replace(/팀$/, ""),
    team_label,
    role: "룰셋",
    receives_all: false,
    cost_visible,
    can_upload: false,
    areas,
  });
  const restricted = { receives_all: false, can_upload: false };
  const defaults = [d("quality", "품질팀", ["quality-system", "claims"]), d("costing", "원가팀", ["pricing"], true)];

  it("adds each default as a company department with its functions and cost visibility", () => {
    expect(loadDefaults(defaults, [], 30)).toEqual({
      added: [
        { label: "품질팀", areas: ["quality-system", "claims"], cost_visible: false, ...restricted },
        { label: "원가팀", areas: ["pricing"], cost_visible: true, ...restricted },
      ],
      skipped: 0,
    });
  });

  it("gives the department that receives every RFQ every clause and uploads", () => {
    const sales = { ...d("sales", "영업팀", ["bidding", "pricing"], true), receives_all: true, can_upload: true };
    expect(loadDefaults([sales], [], 30).added).toEqual([
      { label: "영업팀", areas: ["bidding", "pricing"], cost_visible: true, receives_all: true, can_upload: true },
    ]);
  });

  it("skips a name the list already has and stops at the room left", () => {
    expect(loadDefaults(defaults, [" 품질팀 "], 30).added.map((x) => x.label)).toEqual(["원가팀"]);
    expect(loadDefaults(defaults, [], 1)).toEqual({
      added: [{ label: "품질팀", areas: ["quality-system", "claims"], cost_visible: false, ...restricted }],
      skipped: 1,
    });
    expect(loadDefaults(defaults, [], 0).added).toEqual([]);
  });

  it("skips a default without functions: a company department needs one", () => {
    expect(loadDefaults([d("legal", "법무팀", [])], [], 30)).toEqual({ added: [], skipped: 1 });
  });
});
