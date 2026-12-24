import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, CloudOff, Loader2, RefreshCw } from 'lucide-react';
import { subscribeSyncState, SyncState } from '../api/syncStatus';

const COPY: Record<Exclude<SyncState, 'idle'>, { text: string; Icon: React.FC<{ className?: string }>; tone: string }> = {
  saving: { text: 'Saving…', Icon: Loader2, tone: 'text-[var(--color-muted)]' },
  saved: { text: 'Saved', Icon: Check, tone: 'text-[#2F6B4F]' },
  offline: { text: 'Will sync when online', Icon: CloudOff, tone: 'text-[var(--color-muted)]' },
  retrying: { text: 'Couldn’t save, retrying', Icon: RefreshCw, tone: 'text-[#B8432A]' },
  error: { text: 'Couldn’t save. Please try again', Icon: AlertCircle, tone: 'text-[#B8432A]' },
};

/** Small save status for the signed-in reader's changes (see api/syncStatus.ts). Hidden when idle. */
export const SyncStatus: React.FC = () => {
  const [state, setState] = useState<SyncState>('idle');
  useEffect(() => subscribeSyncState(setState), []);
  const c = state === 'idle' ? null : COPY[state];
  return (
    <span role="status" aria-live="polite" className="text-xs min-h-[1rem]">
      {c && (
        <span className={`inline-flex items-center gap-1.5 ${c.tone}`}>
          <c.Icon className={`w-3.5 h-3.5 ${state === 'saving' ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
          {c.text}
        </span>
      )}
    </span>
  );
};
