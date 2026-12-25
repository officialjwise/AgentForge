import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Standalone, type BrandPanel } from "@/components/workspace/standalone";
import { describeProblem, type Problem } from "@/lib/problems";

/** The parts every live standalone page uses: the heading, the frame and a refusal's reference. */

export function Heading({
  icon,
  title,
  children,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="auth-heading">
      {icon ? (
        <span className="auth-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <h1 className="auth-title">{title}</h1>
      {children ? <p className="auth-lede">{children}</p> : null}
    </div>
  );
}

export function Page({
  panel,
  foot,
  children,
}: {
  panel: BrandPanel;
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Standalone panel={panel} foot={foot}>
      {children}
    </Standalone>
  );
}

/** The reference of a refusal, so support can find the request. Never a secret. */
export function Reference({ problem }: { problem: Problem }) {
  const ref = describeProblem(problem).reference;
  return ref ? (
    <p className="auth-note">
      Reference: <span className="af-mono break-anywhere">{ref}</span>
    </p>
  ) : null;
}

export function BackTo({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="auth-back">
      <ArrowLeft size={14} aria-hidden="true" /> {children}
    </Link>
  );
}
