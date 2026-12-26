"use client";

import { Lock, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { Button, Dialog, EmptyState } from "@agentforge/ui/react";
import { Time } from "@/components/Time";
import { ROLE_LABELS } from "@/preview/capabilities";
import { useOrgContext } from "@/preview/context";
import type { EntryDef } from "@/preview/routes";
import { PageHeader as SharedPageHeader } from "./page-parts";

// Moved to a module without preview imports, so live pages can use them; re-exported unchanged.
export { FilterSelect, NoResults, SearchBox } from "./controls";

export { Time };
export {
  DetailList,
  humanize,
  QueryTabs,
  ResultCount,
  Status,
  STATUS_TONES,
  Toolbar,
} from "./page-parts";

/** Page title block. Where the data will come from is in the preview panel's notes, not in customer copy. */
export function PageHeader({
  title,
  lede,
  actions,
}: {
  title: ReactNode;
  lede?: ReactNode;
  actions?: ReactNode;
  entry?: EntryDef | null;
}) {
  return <SharedPageHeader title={title} lede={lede} actions={actions} />;
}

/** A tag that marks an action or a record as simulated. */
export function Sim({ children = "Simulated" }: { children?: ReactNode }) {
  return <span className="sim-tag">{children}</span>;
}

/** Link tabs between sibling routes (settings sections, billing pages). */
export function RouteTabs({
  tabs,
  label,
}: {
  tabs: readonly { href: string; label: string }[];
  label: string;
}) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="tabs">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={pathname === t.href ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Permission denial: what was blocked, why, and where to go instead. Never shows the protected data. */
export function Denied({ what, need }: { what: string; need: string }) {
  const ctx = useOrgContext();
  return (
    <div className="stack" style={{ maxWidth: "44rem" }}>
      <EmptyState
        headingLevel={1}
        icon={<ShieldAlert size={22} />}
        title={`You don't have access to ${what}`}
        actions={
          <Link href={ctx.href("")} className="af-btn" data-variant="secondary">
            Go to home
          </Link>
        }
      >
        Your role in {ctx.org?.name ?? "this organization"} is{" "}
        <strong>{ROLE_LABELS[ctx.role]}</strong>. {need} Ask an owner or admin if you need access.
      </EmptyState>
      <p className="text-xs subtle" style={{ textAlign: "center" }}>
        In the product the server returns 403 with a stable error code and a correlation ID. This
        preview shows the screen only.
      </p>
    </div>
  );
}

/** Shown when an ID is not part of the current organization. It never confirms whether the ID exists elsewhere. */
export function NotInOrg({
  kind,
  back,
  backLabel,
}: {
  kind: string;
  back: string;
  backLabel: string;
}) {
  const ctx = useOrgContext();
  return (
    <EmptyState
      headingLevel={1}
      icon={<Lock size={22} />}
      title={`${kind} not found`}
      actions={
        <Link href={ctx.href(back)} className="af-btn" data-variant="secondary">
          {backLabel}
        </Link>
      }
    >
      There is no {kind.toLowerCase()} with this identifier in{" "}
      {ctx.org?.name ?? "this organization"}. It may have been removed, or it belongs to an
      organization you are not viewing.
    </EmptyState>
  );
}

/** A confirmation dialog that states impact before a consequential simulated action. */
export function ConfirmDialog({
  open,
  onClose,
  title,
  children,
  confirmLabel,
  onConfirm,
  danger,
  confirmDisabled,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  danger?: boolean;
  confirmDisabled?: boolean;
}) {
  const id = useId();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      titleId={id}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            disabled={confirmDisabled}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <h2 id={id} className="af-panel-title">
        {title}
      </h2>
      <div className="dialog-content">{children}</div>
    </Dialog>
  );
}

export function useConfirm() {
  const [open, setOpen] = useState(false);
  return { open, show: () => setOpen(true), hide: () => setOpen(false) };
}
