// Turns a document into HTML that email clients can show: tables, inline light colours, and one
// style block for narrow screens and for clients that support a dark theme. No script, no remote
// image, no web font.
import type { Block, Document } from "./document.ts";
import {
  button,
  families,
  font,
  glyph,
  layout,
  palette,
  radius,
  space,
  text as sizes,
  tones,
  type EmailPalette,
  type ToneName,
} from "./tokens.ts";

const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escape = (value: string) => value.replace(/[&<>"']/g, (c) => entities[c]!);

interface Colour {
  readonly id: string;
  readonly light: string;
  readonly dark: string;
}
const role = (id: keyof EmailPalette): Colour => ({
  id,
  light: palette.light[id],
  dark: palette.dark[id],
});
const tone = (name: ToneName, part: "fg" | "fill" | "rule"): Colour => ({
  id: name + "-" + part,
  light: tones.light[name][part],
  dark: tones.dark[name][part],
});
const properties = {
  color: "c",
  "background-color": "b",
  "border-color": "l",
  "border-left-color": "r",
} as const;
type Colours = Partial<Record<keyof typeof properties, Colour>>;

// Each colour is written twice: inline for the light theme, and through a class that the dark
// theme replaces. Only classes in use reach the style block, which some clients cut off when long.
class Paint {
  readonly dark = new Map<string, string>();
  style(css: string, colours: Colours = {}, names: readonly string[] = []) {
    const classes = [...names];
    for (const [property, colour] of Object.entries(colours)) {
      const name = properties[property as keyof typeof properties] + "-" + colour.id;
      css += (css && ";") + property + ":" + colour.light;
      this.dark.set(name, property + ":" + colour.dark + "!important");
      classes.push(name);
    }
    return (classes.length ? ` class="${classes.join(" ")}"` : "") + ` style="${css}"`;
  }
}
const face = (family: string) => "font-family:" + family.replaceAll('"', "'");
const type = (
  size: keyof typeof sizes,
  weight: number = font.weightRegular,
  family: string = font.sans,
) =>
  [
    face(family),
    `font-size:${sizes[size].size}px`,
    `line-height:${sizes[size].line}px`,
    `font-weight:${weight}`,
  ].join(";");
const strong = font.weightStrong;
const figures = "font-variant-numeric:tabular-nums";
const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
// Longer than this, an address is noise: nobody can check or type it.
const readable = 120;

function rows(p: Paint, block: Block): string {
  const paragraph = (value: string, muted?: boolean) =>
    `<p${p.style("margin:0;" + type(muted ? "small" : "body"), { color: role(muted ? "textMuted" : "text") })}>${escape(value)}</p>`;
  const panel = (inner: string) =>
    `<table ${table} width="100%"${p.style(`border-radius:${radius.inset}px`, { "background-color": role("inset") })}>${inner}</table>`;
  switch (block.type) {
    case "text":
      return paragraph(block.text, block.muted);
    case "button": {
      const url = escape(block.url);
      const link = `<table ${table} class="wide"><tr><td align="center"${p.style(
        `border-radius:${button.radius}px;mso-padding-alt:${button.paddingY}px ${button.paddingX}px`,
        { "background-color": role("buttonBg") },
      )}><a href="${url}" target="_blank" rel="noopener noreferrer"${p.style(
        `display:inline-block;padding:${button.paddingY}px ${button.paddingX}px;border-radius:${button.radius}px;text-decoration:none;` +
          type("button", strong),
        { color: role("buttonText") },
        ["wide"],
      )}>${escape(block.label)}</a></td></tr></table>`;
      if (!block.hint || block.url.length > readable) return link;
      return (
        link +
        `<p${p.style(`margin:${space[4]}px 0 0;` + type("small"), { color: role("textMuted") })}>${escape(block.hint)}<br><a href="${url}" target="_blank" rel="noopener noreferrer"${p.style(
          "text-decoration:underline;word-break:break-all;overflow-wrap:anywhere",
          { color: role("link") },
        )}>${url}</a></p>`
      );
    }
    case "link":
      return `<p style="margin:0"><a href="${escape(block.url)}" target="_blank" rel="noopener noreferrer"${p.style(
        "text-decoration:underline;" + type("body"),
        { color: role("link") },
      )}>${escape(block.label)}</a></p>`;
    case "steps":
      return `<table ${table} width="100%">${block.items
        .map(
          (item, i) =>
            `<tr><td width="24" valign="top"${p.style(
              `width:24px;padding:${i ? space[3] : 0}px 0 0`,
            )}><div${p.style(
              `width:24px;height:24px;border-radius:12px;text-align:center;font-size:${sizes.small.size}px;line-height:24px;font-weight:${strong};${face(font.sans)}`,
              { color: tone("brand", "fg"), "background-color": tone("brand", "fill") },
            )}>${i + 1}</div></td><td valign="top"${p.style(
              `padding:${i ? space[3] : 0}px 0 0 ${space[3]}px;` + type("body"),
              { color: role("text") },
            )}>${escape(item)}</td></tr>`,
        )
        .join("")}</table>`;
    case "facts":
      return panel(
        (block.title
          ? `<tr><td colspan="2"${p.style(
              `padding:${space[4]}px ${space[4]}px 0;` + type("small", strong),
              { color: role("text") },
            )}>${escape(block.title)}</td></tr>`
          : "") +
          block.rows
            .map(({ label, value }, i) => {
              const top = i ? space[2] : space[block.title ? 2 : 4],
                bottom = i === block.rows.length - 1 ? space[4] : 0;
              return `<tr><td width="34%" valign="top"${p.style(
                `width:34%;padding:${top}px ${space[3]}px ${bottom}px ${space[4]}px;` +
                  type("small"),
                { color: role("textMuted") },
                ["label"],
              )}>${escape(label)}</td><td valign="top"${p.style(
                `padding:${top}px ${space[4]}px ${bottom}px 0;word-break:break-word;overflow-wrap:anywhere;` +
                  type("small", strong),
                { color: role("text") },
                ["value"],
              )}>${escape(value)}</td></tr>`;
            })
            .join(""),
      );
    case "notice": {
      const solid = block.tone === "critical";
      const title = block.title ?? (solid ? block.text : undefined);
      const box = `<table ${table} width="100%"><tr><td${p.style(
        `padding:14px ${space[4]}px;border-left-width:3px;border-left-style:solid;border-radius:${radius.chip}px`,
        {
          "background-color": tone(block.tone, "fill"),
          "border-left-color": tone(block.tone, "rule"),
        },
      )}>${
        title
          ? `<p${p.style("margin:0;" + type("small", strong), { color: tone(block.tone, "fg") })}>${escape(title)}</p>`
          : ""
      }${
        solid
          ? ""
          : `<p${p.style(`margin:${title ? space[1] : 0}px 0 0;` + type("small"), { color: role("text") })}>${escape(block.text)}</p>`
      }</td></tr></table>`;
      // The critical banner is a solid colour that carries only its own label.
      return solid && block.title
        ? box + `<div style="height:${space[3]}px"></div>` + paragraph(block.text)
        : box;
    }
    case "status":
      return `<span${p.style(
        `display:inline-block;padding:${space[1]}px 10px;border-radius:${radius.chip}px;` +
          type("small", strong),
        { color: tone(block.tone, "fg"), "background-color": tone(block.tone, "fill") },
      )}><span aria-hidden="true">${escape(glyph[block.tone])}&nbsp;</span>${escape(block.label)}</span>`;
    case "code":
      return panel(
        `<tr><td style="padding:${space[4]}px">${
          block.label
            ? `<p${p.style(`margin:0 0 ${space[2]}px;` + type("small"), { color: role("textMuted") })}>${escape(block.label)}</p>`
            : ""
        }<pre${p.style(
          "margin:0;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;" +
            type("code", font.weightRegular, font.mono),
          { color: role("text") },
        )}>${escape(block.text)}</pre></td></tr>`,
      );
    case "table": {
      const align = (i: number) => (block.columns[i]?.align === "right" ? "right" : "left");
      const line = (tag: "td" | "th", cells: readonly string[], weight: number, first = false) =>
        `<tr>${cells
          .map(
            (cell, i) =>
              `<${tag}${tag === "th" ? ' scope="col"' : ""} align="${align(i)}" valign="top"${p.style(
                `padding:10px ${i === cells.length - 1 ? 0 : space[3]}px 10px 0;text-align:${align(i)};border-style:solid;border-width:${first ? 0 : 1}px 0 0;${figures};` +
                  type("small", weight),
                {
                  color: role(tag === "th" ? "textMuted" : "text"),
                  "border-color": role("border"),
                },
              )}>${escape(cell)}</${tag}>`,
          )
          .join("")}</tr>`;
      return `<table role="table" width="100%" cellpadding="0" cellspacing="0" border="0">${line(
        "th",
        block.columns.map((c) => c.label),
        strong,
        true,
      )}${block.rows.map((r) => line("td", r, font.weightRegular)).join("")}${
        block.total ? line("td", block.total, strong) : ""
      }</table>`;
    }
    case "divider":
      return `<div role="separator"${p.style(
        "height:0;line-height:0;font-size:0;border-style:solid;border-width:1px 0 0",
        { "border-color": role("border") },
      )}></div>`;
    case "progress": {
      if (!(block.max > 0) || !Number.isFinite(block.value))
        throw Error("A progress block needs a measured value and a limit");
      const share = Math.min(Math.max(block.value, 0), block.max) / block.max;
      const width = share && Math.max(2, Math.round(100 * share));
      const cell = "height:8px;line-height:8px;font-size:0";
      return `<table ${table} width="100%"><tr><td${p.style(`padding:0 0 6px;` + type("small"), {
        color: role("textMuted"),
      })}>${escape(block.label)}</td><td align="right"${p.style(
        `padding:0 0 6px;${figures};` + type("small", strong),
        { color: role("text") },
      )}>${escape(block.value_text)}</td></tr><tr><td colspan="2" style="padding:0"><table ${table} aria-hidden="true" width="100%"${p.style(
        "border-radius:9999px",
        { "background-color": role("inset") },
      )}><tr>${
        width
          ? `<td width="${width}%" height="8"${p.style(cell + ";border-radius:9999px", { "background-color": tone(block.tone ?? "neutral", "fg") })}>&nbsp;</td>`
          : ""
      }${width < 100 ? `<td height="8" style="${cell}">&nbsp;</td>` : ""}</tr></table></td></tr></table>`;
    }
    case "metrics":
      return panel(
        `<tr>${block.items
          .map(
            ({ label, value, tone: name }) =>
              `<td width="${Math.floor(100 / block.items.length)}%" valign="top"${p.style(
                `padding:14px ${space[4]}px`,
                {},
                ["metric"],
              )}><div${p.style(type("caption"), { color: role("textMuted") })}>${escape(label)}</div><div${p.style(
                `font-size:20px;line-height:26px;font-weight:${strong};${figures};${face(font.sans)}`,
                { color: role("text") },
              )}>${
                name
                  ? `<span aria-hidden="true"${p.style("", { color: tone(name, "fg") })}>${escape(glyph[name])}&nbsp;</span>`
                  : ""
              }${escape(value)}</div></td>`,
          )
          .join("")}</tr>`,
      );
    case "amount":
      return `<table ${table} width="100%"${p.style(
        `border-width:1px;border-style:solid;border-radius:${radius.inset}px`,
        { "border-color": role("border") },
      )}><tr><td style="padding:${space[4]}px ${space[5]}px"><div${p.style(type("small"), { color: role("textMuted") })}>${escape(block.label)}</div><div${p.style(
        type("amount", strong) + ";" + figures,
        { color: role("text") },
      )}>${escape(block.value)}</div>${
        block.note
          ? `<div${p.style(`padding-top:${space[1]}px;` + type("small"), { color: role("textSubtle") })}>${escape(block.note)}</div>`
          : ""
      }</td></tr></table>`;
  }
}
// Follows the preheader so a mailbox does not show the start of the message after it.
const filler = "&#847;&zwnj;&nbsp;".repeat(60);
const rightToLeft = /^(ar|fa|he|ps|ur|yi)\b/;

// The mark is the image element for the header; the words beside it name the product.
export function html(d: Document, mark: string): string {
  const p = new Paint();
  const look = families[d.family];
  const wide = `padding-left:${layout.gutter}px;padding-right:${layout.gutter}px`;
  const row = (inner: string, top: number) =>
    `<tr><td${p.style(`${wide};padding-top:${top}px`, {}, ["gutter"])}>${inner}</td></tr>`;
  const small = (value: string, top = 0) =>
    `<p${p.style(`margin:${top}px 0 0;` + type("caption"), { color: role("textSubtle") })}>${value}</p>`;
  const staff = d.audience === "staff";
  const header = `<table ${table} width="100%"><tr><td width="28" valign="middle" style="width:28px;line-height:0;font-size:0">${mark}</td><td valign="middle"${p.style(
    `padding-left:10px;font-size:16px;line-height:24px;font-weight:${strong};${face(font.sans)}`,
    { color: role("text") },
  )}>AgentForge${
    staff
      ? `&nbsp;&nbsp;<span${p.style(
          `padding:2px ${space[2]}px;border-radius:${radius.chip}px;` + type("caption", strong),
          { color: tone("brand", "fg"), "background-color": tone("brand", "fill") },
        )}>Staff</span>`
      : ""
  }</td>${
    d.environment
      ? `<td align="right" valign="middle"${p.style(type("caption"), { color: role("textSubtle") })}>${escape(d.environment)}</td>`
      : ""
  }</tr></table>`;
  const body = [
    row(header, space[6]),
    row(
      `<h1${p.style("margin:0;" + type(look.heading, strong), { color: role("text") })}>${escape(d.heading)}</h1>`,
      28,
    ),
    ...(d.greeting ? [row(rows(p, { type: "text", text: d.greeting }), space[4])] : []),
    ...d.blocks.map((b) =>
      row(rows(p, b), b.type === "text" || b.type === "link" ? space[4] : space[6]),
    ),
  ].join("\n");
  const footer = [
    small(escape(d.reason)),
    small(
      [
        escape(staff ? "AgentForge platform administration" : "AgentForge"),
        ...(d.links ?? []).map(
          ({ label, url }) =>
            `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer"${p.style("text-decoration:underline", { color: role("textSubtle") })}>${escape(label)}</a>`,
        ),
      ].join(" &middot; "),
      space[2],
    ),
  ].join("");
  const strip = d.preview
    ? `<table ${table} width="100%" style="max-width:${layout.width}px"><tr><td${p.style(
        `padding:10px ${space[4]}px;border-radius:${radius.inset}px;` + type("small", strong),
        { color: tone("pending", "fg"), "background-color": tone("pending", "fill") },
      )}>${escape(d.preview.id + ": " + d.preview.note)}</td></tr></table><div style="height:${space[4]}px;line-height:${space[4]}px;font-size:0">&nbsp;</div>`
    : "";
  const bar = p.style(
    `height:4px;line-height:4px;font-size:0;border-radius:${radius.card - 1}px ${radius.card - 1}px 0 0`,
    { "background-color": staff ? role("text") : tone(look.bar, "rule") },
    ["flat"],
  );
  const card = p.style(
    `max-width:${layout.width}px;border-width:1px;border-style:solid;border-radius:${radius.card}px`,
    { "background-color": role("card"), "border-color": role("border") },
    ["card", "flat"],
  );
  const canvas = p.style("margin:0;padding:0;width:100%", { "background-color": role("canvas") });
  const dark = [...p.dark].map(([name, rule]) => [name, rule] as const);
  const language = escape(d.language ?? "en");
  const direction = rightToLeft.test(d.language ?? "") ? "rtl" : "ltr";
  const subject = escape(d.subject);
  return `<!doctype html>
<html lang="${language}" dir="${direction}" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${subject}</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><style>*{font-family:'Segoe UI',Arial,sans-serif!important}</style><![endif]-->
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
body,table,td,p,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table{border-collapse:separate;mso-table-lspace:0;mso-table-rspace:0}
@media (max-width:${layout.mobileBreakpoint}px){
.outer{padding:0!important}
.gutter{padding-left:${layout.gutterMobile}px!important;padding-right:${layout.gutterMobile}px!important}
.flat{border-radius:0!important}
.card{border-left:0!important;border-right:0!important}
table.wide{width:100%!important}
a.wide{display:block!important}
.label{display:block!important;width:auto!important;padding-right:${space[4]}px!important;padding-bottom:0!important}
.value{display:block!important;padding-top:0!important;padding-left:${space[4]}px!important}
.metric{display:block!important;width:100%!important;box-sizing:border-box}
}
@media (prefers-color-scheme:dark){
${dark.map(([name, rule]) => `.${name}{${rule}}`).join("\n")}
}
${dark.map(([name, rule]) => `[data-ogsc] .${name}{${rule}}`).join("\n")}
</style>
</head>
<body${canvas}>
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px">${escape(d.preheader)}${filler}</div>
<table ${table} width="100%"${canvas}>
<tr><td align="center" class="outer" style="padding:${space[8]}px ${space[4]}px">
<!--[if mso]><table ${table} width="${layout.width}"><tr><td><![endif]-->
${strip}<table ${table} width="100%"${card}>
<tr><td height="4"${bar}>&nbsp;</td></tr>
${body}
<tr><td height="${space[8]}" style="height:${space[8]}px;line-height:${space[8]}px;font-size:0">&nbsp;</td></tr>
</table>
<table ${table} width="100%" style="max-width:${layout.width}px">
<tr><td class="gutter" style="${wide};padding-top:${space[5]}px;padding-bottom:${space[6]}px">${footer}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
`;
}
