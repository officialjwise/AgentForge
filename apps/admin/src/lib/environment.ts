"use client";

import { useSyncExternalStore } from "react";
import { messages } from "@/messages/en";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const noChanges = () => () => {};

/**
 * What the environment band says in the integrated build: "Local development" on a loopback
 * address, as the hosted sign-in pages do. The server cannot know it while rendering.
 */
export function useEnvironment(): string {
  return useSyncExternalStore(
    noChanges,
    () => (LOOPBACK.has(window.location.hostname) ? messages.env.local : messages.env.integrated),
    () => messages.env.integrated,
  );
}
