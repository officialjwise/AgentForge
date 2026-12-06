import type { Availability } from "./types";

/**
 * Planned distribution targets. No artifact exists yet, so every target is "planned" and the
 * site renders no download links, install commands or checksums. A target can only move to
 * "available" once a signed build passes clean install, update and uninstall tests on it.
 */
export interface PlatformTarget {
  id: string;
  os: "macOS" | "Windows" | "Linux";
  arch: string;
  label: string;
  formats: string;
  status: Availability;
  note: string;
}

export const platforms: PlatformTarget[] = [
  {
    id: "macos-arm64",
    os: "macOS",
    arch: "ARM64",
    label: "macOS, Apple silicon",
    formats: "Signed and notarized .dmg",
    status: "planned",
    note: "Planned first desktop target. Will be validated on Apple silicon hardware before release.",
  },
  {
    id: "macos-x64",
    os: "macOS",
    arch: "x64",
    label: "macOS, Intel",
    formats: "Signed and notarized .dmg",
    status: "planned",
    note: "Will be offered only if it is validated on Intel hardware.",
  },
  {
    id: "windows-x64",
    os: "Windows",
    arch: "x64",
    label: "Windows, x64",
    formats: "Signed installer",
    status: "planned",
    note: "Requires a Windows code-signing certificate before release.",
  },
  {
    id: "windows-arm64",
    os: "Windows",
    arch: "ARM64",
    label: "Windows, ARM64",
    formats: "Signed installer",
    status: "planned",
    note: "Pending validation; may ship after x64.",
  },
  {
    id: "linux-x64",
    os: "Linux",
    arch: "x64",
    label: "Linux, x64",
    formats: ".deb, .rpm and tarball",
    status: "planned",
    note: "Will be compile-checked in Linux CI first, then install-tested.",
  },
  {
    id: "linux-arm64",
    os: "Linux",
    arch: "ARM64",
    label: "Linux, ARM64",
    formats: ".deb and tarball",
    status: "planned",
    note: "Will be install-tested in an isolated ARM64 Linux lab before release.",
  },
];

export const products = [
  { id: "ide", name: "Forge IDE", detail: "Desktop editor based on Code - OSS" },
  { id: "cli", name: "Forge CLI", detail: "Command-line runs, automation and verification" },
  {
    id: "extension",
    name: "VS Code extension",
    detail: "Through an approved registry or Open VSX",
  },
] as const;

export const channels = [
  { id: "stable", name: "Stable", detail: "Fully tested releases with signed update manifests" },
  { id: "preview", name: "Preview", detail: "Earlier builds for pilot users, clearly labeled" },
] as const;
