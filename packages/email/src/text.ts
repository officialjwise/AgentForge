// The plain-text part of a message. It says everything the HTML part says.
import type { Block, Document } from "./document.ts";

function lines(b: Block): string {
  switch (b.type) {
    case "text":
      return b.text;
    case "button":
    case "link":
      return b.label + ":\n" + b.url;
    case "steps":
      return b.items.map((item, i) => `${i + 1}. ${item}`).join("\n");
    case "facts":
      return [
        ...(b.title ? [b.title] : []),
        ...b.rows.map(({ label, value }) => label + ": " + value),
      ].join("\n");
    case "notice":
      return (b.title ? b.title + "\n" : "") + b.text;
    case "status":
      return b.label;
    case "code":
      return (b.label ? b.label + "\n" : "") + b.text;
    case "table":
      // One record per paragraph: columns do not line up in a proportional font.
      return [
        ...b.rows.map((r) => r.map((cell, i) => b.columns[i]!.label + ": " + cell).join("\n")),
        ...(b.total ? [b.total.filter(Boolean).join(" ")] : []),
      ].join("\n\n");
    case "divider":
      return "--------";
    case "progress":
      return b.label + ": " + b.value_text;
    case "metrics":
      return b.items.map(({ label, value }) => label + ": " + value).join("\n");
    case "amount":
      return b.label + ": " + b.value + (b.note ? "\n" + b.note : "");
  }
}
export function text(d: Document): string {
  return (
    [
      ...(d.preview ? ["[" + d.preview.id + ": " + d.preview.note + "]"] : []),
      d.heading,
      ...(d.greeting ? [d.greeting] : []),
      ...d.blocks.map(lines),
      "--------",
      d.reason,
      d.audience === "staff" ? "AgentForge platform administration" : "AgentForge",
      ...(d.environment ? [d.environment] : []),
      ...(d.links ?? []).map(({ label, url }) => label + ": " + url),
    ].join("\n\n") + "\n"
  );
}
