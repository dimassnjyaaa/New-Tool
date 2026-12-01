import React, { useState } from 'react';
import { ChevronDown, ChevronUp, History } from 'lucide-react';
import type { AuditLogEntry } from '../types/wfm';

interface AuditHistoryToggleProps {
  entries?: AuditLogEntry[];
}

function formatAuditTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const AuditHistoryToggle: React.FC<AuditHistoryToggleProps> = ({ entries }) => {
  const [open, setOpen] = useState(false);

  if (!entries || entries.length === 0) return null;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
      >
        <History className="h-3 w-3 shrink-0" />
        <span>Audit Trail ({entries.length})</span>
        {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
      </button>

      {open && (
        <ol className="mt-2 space-y-1.5 rounded-xl bg-zinc-50 dark:bg-white/[0.03] px-3 py-2.5 text-[11px]">
          {entries.map((entry, idx) => (
            <li
              key={`${entry.at}-${idx}`}
              className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-3"
            >
              <div className="min-w-0 text-zinc-700 dark:text-zinc-300">
                <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                  {entry.action}
                </span>{' '}
                <span className="text-zinc-500 dark:text-zinc-400">
                  by {entry.actorName} ({entry.actorRole})
                </span>
                {entry.note && (
                  <span className="text-zinc-500 dark:text-zinc-400"> — {entry.note}</span>
                )}
              </div>
              <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500 tabular-nums shrink-0">
                {formatAuditTime(entry.at)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};
