"use client";

import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import type { Outcome } from "@/preview/runtime";

export interface Toast {
  id: number;
  tone: "success" | "danger" | "info" | "warning";
  title: string;
  body?: string;
  href?: string;
  hrefLabel?: string;
}

let toasts: Toast[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(t: Omit<Toast, "id">) {
  seq += 1;
  toasts = [...toasts.slice(-3), { ...t, id: seq }];
  emit();
}

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

/** Announces a simulated outcome as a toast, with a link to its audit record. */
export function toastOutcome(o: Outcome, title?: string) {
  toast({
    tone: o.ok ? (o.code === "single_operator_cooling_off" ? "warning" : "success") : "danger",
    title: title ?? (o.ok ? "Done (simulated)" : "Refused"),
    body: o.message,
    href: o.approvalId
      ? `/approvals/${o.approvalId}`
      : o.auditId
        ? `/audit/${o.auditId}`
        : undefined,
    hrefLabel: o.approvalId
      ? `Approval ${o.approvalId}`
      : o.auditId
        ? `Audit record ${o.auditId}`
        : undefined,
  });
}

const ICON = { success: CircleCheck, danger: CircleAlert, warning: CircleAlert, info: Info };

function Item({ t }: { t: Toast }) {
  useEffect(() => {
    const timer = setTimeout(() => dismissToast(t.id), t.tone === "danger" ? 10000 : 6000);
    return () => clearTimeout(timer);
  }, [t.id, t.tone]);
  const Icon = ICON[t.tone];
  return (
    <div className="toast" data-tone={t.tone} role={t.tone === "danger" ? "alert" : "status"}>
      <Icon size={16} aria-hidden="true" className="toast-icon" />
      <div className="toast-body">
        <p className="toast-title">{t.title}</p>
        {t.body ? <p className="toast-text">{t.body}</p> : null}
        {t.href ? (
          <Link href={t.href} className="toast-link" onClick={() => dismissToast(t.id)}>
            {t.hrefLabel ?? "Open"}
          </Link>
        ) : null}
      </div>
      <button
        type="button"
        className="toast-close"
        aria-label="Dismiss notification"
        onClick={() => dismissToast(t.id)}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export function Toaster() {
  const list = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
    () => toasts,
  );
  return (
    <div className="toaster" aria-label="Notifications" role="region">
      {list.map((t) => (
        <Item key={t.id} t={t} />
      ))}
    </div>
  );
}
