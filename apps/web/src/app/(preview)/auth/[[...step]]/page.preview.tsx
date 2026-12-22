import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AuthScreen } from "@/components/screens/auth";
import { AUTH_STEPS, AUTH_TITLES, type AuthStep } from "@/preview/auth-steps";

type Params = Promise<{ step?: string[] }>;

function resolve(step: string[] | undefined): { step: AuthStep; token?: string } | null {
  const [first, second, ...rest] = step ?? ["sign-in"];
  if (rest.length) return null;
  // `/auth/invitation` reads its token from the fragment (the 3B link form); the path form stays for
  // the preview's own sample links.
  if (first === "invitation")
    return second === undefined
      ? { step: "invitation" }
      : /^[a-z0-9-]{1,40}$/.test(second)
        ? { step: "invitation", token: second }
        : null;
  if (second !== undefined) return null;
  return (AUTH_STEPS as readonly string[]).includes(first ?? "")
    ? { step: first as AuthStep }
    : null;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const r = resolve((await params).step);
  return { title: r ? AUTH_TITLES[r.step] : "Not found" };
}

/** Signed-out journeys. Where the identity provider owns a screen, this shows the handoff and a clearly labelled sample. */
export default async function AuthPage({ params }: { params: Params }) {
  const r = resolve((await params).step);
  if (!r) notFound();
  return (
    <Suspense>
      <AuthScreen step={r.step} token={r.token} />
    </Suspense>
  );
}
