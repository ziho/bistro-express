import { ChevronRight, FilePen, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDateLabel } from '../../../shared/time';
import { OUTING_LABEL, outingKind } from '../../../shared/venue';
import { deleteDraft, draftHasContent, listDrafts } from '../lib/drafts';
import { Sheet } from './Sheet';

/** Unfinished drafts stored on this device only. */
export function DraftList() {
  const [drafts, setDrafts] = useState(() => listDrafts().filter(draftHasContent));
  const [deleteKey, setDeleteKey] = useState<string | null>(null);
  if (drafts.length === 0) return null;
  const deleting = drafts.find((d) => d.key === deleteKey);
  return (
    <section className="draft-list" aria-labelledby="drafts-title">
      <h2 id="drafts-title" className="section-title">
        <FilePen aria-hidden="true" />
        还没定好的
      </h2>
      <p className="muted small">草稿只存在这台设备，确认后才会同步。</p>
      <ul>
        {drafts.map((d) => {
          const count = d.mode === 'home' ? d.dishIds.length : d.candidateIds.length;
          const href = d.planId ? `/plans/${d.planId}/edit` : `/plans/new?draft=${encodeURIComponent(d.key)}`;
          return (
            <li key={d.key} className="draft-item">
              <Link to={href} className="draft-link">
                <strong>{d.mealLabel || (outingKind(d) === 'treat' ? '还没起名的安排' : '待定的一餐')}</strong>
                <span className="muted small">
                  {formatDateLabel(d.date)} · {OUTING_LABEL[outingKind(d)]} · {d.planId ? '修改中' : '新安排'} · {count} 项
                </span>
                <ChevronRight className="draft-link-chevron" aria-hidden="true" />
              </Link>
              <button
                type="button"
                className="icon-btn"
                aria-label={`删除草稿 ${d.mealLabel || '待定的一餐'}`}
                onClick={() => setDeleteKey(d.key)}
              >
                <Trash2 aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      <Sheet
        open={Boolean(deleting)}
        onClose={() => setDeleteKey(null)}
        title="删除这份草稿？"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleteKey(null)}>继续保留</button>
            <button
              type="button"
              className="btn btn-primary btn-danger-solid"
              onClick={() => {
                if (!deleting) return;
                deleteDraft(deleting.key);
                setDrafts((prev) => prev.filter((d) => d.key !== deleting.key));
                setDeleteKey(null);
              }}
            >
              删除草稿
            </button>
          </>
        }
      >
        <p>「{deleting?.mealLabel || '待定的一餐'}」只保存在这台设备，删除后无法恢复。</p>
      </Sheet>
    </section>
  );
}
