"use client";

import { X } from "lucide-react";
import { useEffect } from "react";
import { usePreviewState, useStore } from "@/preview/store";

/** The result of a simulated action, announced politely and dismissed after a few seconds. */
export function Notice() {
  const { notice } = usePreviewState();
  const store = useStore();
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => store.dismissNotice(), 7000);
    return () => clearTimeout(t);
  }, [notice, store]);
  return (
    <div className="notice-region" role="status" aria-live="polite">
      {notice ? (
        <div className="notice" data-tone={notice.tone} key={notice.id}>
          <span className="flex-1">{notice.text}</span>
          <button
            type="button"
            className="icon-button"
            aria-label="Dismiss message"
            onClick={() => store.dismissNotice()}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
