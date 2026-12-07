"use client";
/**
 * Company departments (docs/auth-rbac.md §3a). An administrator adds departments of the company's
 * own and ticks, for each, the functions (data/rules/work_areas.yaml) it receives. Saving replaces the whole
 * list on the server; accounts can then be placed in these departments. Classification is not
 * changed and nothing is reanalysed. Cost visibility is off by default and warns when switched on.
 */
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { IconWarn } from "@/components/ui/icons";
import { Button, ErrorState, ForbiddenState, Panel, Skeleton, cx } from "@/components/ui/primitives";
import { loadDefaults, type DefaultDepartment } from "@/lib/rfq/admin";
import type { OrgDepartment } from "@/lib/rfq/contract";
import { describeError, rfqApi } from "@/lib/rfq/provider";
import { useViewer } from "@/lib/rfq/session";
import { useResource } from "@/lib/rfq/use-resource";

type Row = {
  key: string;
  id: string | null;
  label: string;
  areas: string[];
  cost_visible: boolean;
  receives_all: boolean;
  can_upload: boolean;
};

const MAX_DEPARTMENTS = 30;
const MAX_LABEL = 40;

let nextKey = 0;
const newKey = () => `row-${++nextKey}`;
const toRow = (d: OrgDepartment): Row => ({
  key: newKey(),
  id: d.id,
  label: d.label,
  areas: [...d.areas],
  cost_visible: d.cost_visible,
  receives_all: d.receives_all,
  can_upload: d.can_upload,
});
const emptyRow = (): Row => ({
  key: newKey(),
  id: null,
  label: "",
  areas: [],
  cost_visible: false,
  receives_all: false,
  can_upload: false,
});

export default function DepartmentSettingsPage() {
  const viewer = useViewer();
  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-6 px-4 py-8 md:px-8">
      <PageHeader title="부서 설정" />
      {viewer.can_manage ? (
        <Departments />
      ) : (
        <Panel title="부서 설정" labelId="org-forbidden">
          <ForbiddenState message="부서 설정은 관리자 계정만 할 수 있습니다." />
        </Panel>
      )}
    </main>
  );
}

function Departments() {
  const loaded = useResource("admin:org-departments", (s) => rfqApi.orgDepartments(s));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  // The last answer wins: a successful save writes a readable list, so its warning goes away.
  const [savedLoadError, setSavedLoadError] = useState<boolean | null>(null);

  // Start editing from what the server holds, once it arrives.
  if (rows === null && loaded.status === "ok") setRows(loaded.data.data.departments.map(toRow));
  const areas = loaded.status === "ok" ? loaded.data.data.areas : [];
  const defaults = loaded.status === "ok" ? loaded.data.data.defaults : [];
  const isUnreadable = savedLoadError ?? (loaded.status === "ok" && loaded.data.data.load_error);

  function update(key: string, patch: Partial<Row>) {
    setRows((current) => (current ?? []).map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setNotice(null);
  }

  function toggleArea(row: Row, area: string) {
    const next = row.areas.includes(area) ? row.areas.filter((a) => a !== area) : [...row.areas, area];
    // Keep the rule order so the saved list reads the same way every time.
    update(row.key, { areas: areas.map((a) => a.id).filter((id) => next.includes(id)) });
  }

  function addDefaults(list: Row[]) {
    const { added, skipped } = loadDefaults(
      defaults,
      list.map((r) => r.label),
      MAX_DEPARTMENTS - list.length,
    );
    setRows([...list, ...added.map((d) => ({ key: newKey(), id: null, ...d }))]);
    setNotice(
      added.length === 0
        ? { kind: "error", text: "더 불러올 기본 부서가 없습니다. 같은 이름의 부서가 이미 있거나 부서 수가 최대입니다." }
        : {
            kind: "ok",
            text: `기본 부서 ${added.length}개를 추가했습니다${skipped ? ` (이미 있는 ${skipped}개는 건너뜀)` : ""}. 저장해야 반영됩니다.`,
          },
    );
  }

  async function save(list: Row[]) {
    setIsSaving(true);
    setNotice(null);
    try {
      const res = await rfqApi.saveOrgDepartments({
        departments: list.map(({ id, label, areas: chosen, cost_visible, receives_all, can_upload }) => ({
          id,
          label,
          areas: chosen,
          cost_visible,
          receives_all: receives_all || can_upload,
          can_upload,
        })),
      });
      setRows(res.data.departments.map(toRow));
      setSavedLoadError(res.data.load_error);
      const count = res.data.departments.length;
      setNotice({
        kind: "ok",
        text:
          count === 0
            ? "회사 부서를 모두 지웠습니다. 계정에는 룰셋의 기본 부서만 고를 수 있습니다."
            : `저장했습니다. 계정을 만들거나 바꿀 때 부서 ${count}개를 고를 수 있습니다.`,
      });
    } catch (e) {
      setNotice({ kind: "error", text: describeError(e) });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      <p className="max-w-3xl text-body text-ink-muted">
        회사 부서를 추가하고, 부서마다 받을 <strong className="font-semibold text-ink">기능</strong>을 고르세요. 이 부서의
        계정은 고른 기능에 속한 조항만 봅니다. 조항은 원문에 그 기능의 키워드가 나오면 그 기능에 속하며, 다시 분석하지 않습니다.
        저장한 부서는 <Link href="/admin" className="font-semibold text-ink underline">계정·권한</Link>에서 계정에 지정합니다.
      </p>

      {loaded.status === "error" &&
        (loaded.forbidden ? <ForbiddenState message={loaded.error} /> : <ErrorState message={loaded.error} />)}
      {loaded.status === "loading" && <Skeleton lines={5} />}

      {isUnreadable && (
        <p
          className="flex max-w-3xl items-start gap-1.5 rounded-control bg-warn-tint px-3 py-2 text-label text-warn"
          role="alert"
          data-testid="org-load-error"
        >
          <IconWarn size={14} className="mt-0.5 shrink-0" />
          저장된 회사 부서 설정을 읽지 못했습니다. 그동안 회사 부서 계정은 아무 조항도 볼 수 없습니다. 지금 저장하면 읽지 못한
          파일은 서버의 work/_org 폴더에 departments.json.bad-날짜 이름으로 남깁니다.
        </p>
      )}

      {rows !== null && (
        <Panel
          title={`회사 부서 ${rows.length}개`}
          labelId="org-title"
          actions={
            <div className="flex flex-wrap gap-2">
              <Button
                data-testid="org-load-defaults"
                disabled={isSaving || rows.length >= MAX_DEPARTMENTS || defaults.length === 0}
                onClick={() => addDefaults(rows)}
              >
                기본 부서 불러오기
              </Button>
              <Button
                data-testid="org-add"
                disabled={isSaving || rows.length >= MAX_DEPARTMENTS}
                onClick={() => setRows([...rows, emptyRow()])}
              >
                부서 추가
              </Button>
            </div>
          }
        >
          {rows.length === 0 ? (
            <p className="p-6 text-dense text-ink-muted" data-testid="org-empty">
              아직 회사 부서가 없습니다. 계정은 회사 부서에만 지정할 수 있습니다. &ldquo;기본 부서 불러오기&rdquo;로
              시작하거나 &ldquo;부서 추가&rdquo;로 직접 만든 뒤 저장하세요.
            </p>
          ) : (
            // Disabled while saving: the answer replaces the rows, so an edit made meanwhile would be lost.
            <fieldset disabled={isSaving} className="contents" data-testid="org-rows">
            <ul className="divide-y divide-line">
              {rows.map((row, i) => (
                <li key={row.key} className="flex flex-col gap-3 px-4 py-4" data-testid="org-row">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex min-w-0 flex-1 basis-60 items-center gap-2 text-label text-ink-muted">
                      <span className="shrink-0">부서 이름</span>
                      <input
                        data-testid={`org-label-${i}`}
                        value={row.label}
                        maxLength={MAX_LABEL}
                        placeholder="예: 견적팀"
                        onChange={(e) => update(row.key, { label: e.target.value })}
                        className="min-h-9 min-w-0 flex-1 rounded-control border border-line-control bg-surface px-2 text-dense text-ink"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-dense text-ink">
                      <input
                        type="checkbox"
                        data-testid={`org-cost-${i}`}
                        checked={row.cost_visible}
                        onChange={(e) => update(row.key, { cost_visible: e.target.checked })}
                      />
                      금액 열람 허용
                    </label>
                    <label className="flex items-center gap-2 text-dense text-ink">
                      <input
                        type="checkbox"
                        data-testid={`org-all-${i}`}
                        checked={row.receives_all || row.can_upload}
                        disabled={row.can_upload}
                        onChange={(e) => update(row.key, { receives_all: e.target.checked })}
                      />
                      모든 조항
                    </label>
                    <label className="flex items-center gap-2 text-dense text-ink">
                      <input
                        type="checkbox"
                        data-testid={`org-upload-${i}`}
                        checked={row.can_upload}
                        onChange={(e) =>
                          update(row.key, { can_upload: e.target.checked, receives_all: row.receives_all || e.target.checked })
                        }
                      />
                      업로드 허용
                    </label>
                    <Button variant="ghost" onClick={() => setRows(rows.filter((r) => r.key !== row.key))}>
                      삭제
                    </Button>
                  </div>
                  {(row.receives_all || row.can_upload) && (
                    <p className="flex items-start gap-1.5 rounded-control bg-warn-tint px-3 py-2 text-label text-warn" role="note">
                      <IconWarn size={14} className="mt-0.5 shrink-0" />
                      {row.can_upload
                        ? "이 부서의 계정은 RFQ를 올리고 모든 조항을 봅니다(올린 RFQ는 전부 볼 수 있어야 하므로). 업로드는 분석 비용이 듭니다."
                        : "이 부서의 계정은 기능과 상관없이 모든 조항을 봅니다. 금액 조항은 금액 열람 설정을 따릅니다."}
                    </p>
                  )}
                  {row.cost_visible && (
                    <p className="flex items-start gap-1.5 rounded-control bg-warn-tint px-3 py-2 text-label text-warn" role="note">
                      <IconWarn size={14} className="mt-0.5 shrink-0" />
                      이 부서의 계정은 목표가·단가 같은 금액 조항과 사전원가 화면을 볼 수 있습니다. 금액을 다루는 부서에만 켜세요.
                    </p>
                  )}
                  <fieldset disabled={row.receives_all || row.can_upload} className="disabled:opacity-50">
                    <legend className="mb-1.5 text-label text-ink-muted">
                      받을 기능{(row.receives_all || row.can_upload) && " (모든 조항을 받으므로 고르지 않아도 됩니다)"}
                    </legend>
                    <div className="flex flex-wrap gap-1.5">
                      {areas.map((a) => {
                        const isOn = row.areas.includes(a.id);
                        return (
                          <label
                            key={a.id}
                            className={cx(
                              "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-label font-medium transition-soft",
                              "has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
                              isOn ? "border-ink bg-ink text-white" : "border-line text-ink-muted hover:border-line-control hover:text-ink",
                            )}
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              data-testid={`org-area-${i}-${a.id}`}
                              checked={isOn}
                              onChange={() => toggleArea(row, a.id)}
                            />
                            {a.label}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                </li>
              ))}
            </ul>
            </fieldset>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
            <Button variant="primary" data-testid="org-save" disabled={isSaving} onClick={() => save(rows)}>
              {isSaving ? "저장 중…" : "저장"}
            </Button>
            {notice && (
              <p
                role={notice.kind === "error" ? "alert" : "status"}
                data-testid={`org-${notice.kind}`}
                className={cx("text-dense", notice.kind === "error" ? "text-danger" : "text-ok")}
              >
                {notice.text}
              </p>
            )}
          </div>
        </Panel>
      )}

      {loaded.status === "ok" && <DefaultDepartments defaults={defaults} areas={areas} />}
    </>
  );
}

/** The rule departments ("기본 부서") and the functions they receive, as the rule files say. Read only. */
function DefaultDepartments({
  defaults,
  areas,
}: {
  defaults: readonly DefaultDepartment[];
  areas: readonly { id: string; label: string }[];
}) {
  const label = (id: string) => areas.find((a) => a.id === id)?.label ?? id;
  return (
    <Panel title="기본 부서 목록" labelId="org-defaults-title">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-dense" data-testid="org-defaults">
          <thead className="border-b border-line bg-canvas text-label text-ink-muted">
            <tr>
              <th scope="col" className="px-4 py-2 font-semibold">부서</th>
              <th scope="col" className="px-3 py-2 font-semibold">하는 일</th>
              <th scope="col" className="px-3 py-2 font-semibold">받는 기능</th>
              <th scope="col" className="px-3 py-2 font-semibold">금액 조항</th>
            </tr>
          </thead>
          <tbody>
            {defaults.map((d) => (
              <tr key={d.id} className="border-b border-line last:border-b-0">
                <th scope="row" className="px-4 py-2 font-semibold text-ink">{d.label}</th>
                <td className="px-3 py-2 text-ink-muted">{d.role}</td>
                <td className="px-3 py-2 text-ink" data-testid={`org-default-${d.id}`}>
                  {d.receives_all ? `전체${d.can_upload ? " · 업로드" : ""}` : d.areas.map(label).join(", ") || "지정된 기능 없음"}
                </td>
                <td className={d.cost_visible ? "px-3 py-2 text-ink" : "px-3 py-2 text-ink-muted"}>
                  {d.cost_visible ? "열람함" : "열람하지 않음"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-4 py-3 text-label text-ink-muted">
        기본 부서는 data/rules/departments.yaml에, 받는 기능은 data/rules/work_areas.yaml의 departments에 있습니다.
        &ldquo;기본 부서 불러오기&rdquo;는 이 목록을 회사 부서로 복사합니다(이름 뒤에 &ldquo;팀&rdquo;이 붙습니다). 기본 부서는
        계정에 지정하지 않고 이 틀로만 씁니다.
      </p>
    </Panel>
  );
}
