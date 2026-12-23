# E-mail blocks: `progress`, `metrics`, `amount` (design spec, revision 0.1)

For the e-mail package's renderer. Values come from `email-tokens.ts` (light shown; the dark
`<style>` block swaps the same roles). Everything is a `role="presentation"` table with inline
styles: no CSS classes are needed for the base rendering, no images and no scripts. The
renderer escapes every value; nothing below is inserted as HTML.

Shared rules:

- Meaning never rests on colour or on the bar alone. Every block shows its numbers as text.
- An unknown or unavailable value is never drawn as zero. The caller passes the words
  ("Unknown", "Not available"), and a progress block with no measured value is not rendered at all.
- Numbers use `font-variant-numeric: tabular-nums` where supported; clients that ignore it still
  read correctly.
- Spacing between blocks is the renderer's usual block gap (`space[6]`, 24 px).

## `progress` {label, value, max, tone, value_text}

`max` is required and must be greater than zero; `value` is clamped to 0..max for the bar only.
`value_text` is the visible reading, formatted by the renderer (for example "7.2 GB of 10 GB,
72 %"). Tone: `neutral` by default, `warning` at or over a caller-chosen threshold, `danger` over
the limit. The bar is decorative (`aria-hidden="true"`); the text carries the reading.

```html
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
  <tr>
    <td style="font:400 13px/20px {font.sans};color:#55525b;padding:0 0 6px 0;">{label}</td>
    <td align="right" style="font:600 13px/20px {font.sans};color:#18171b;padding:0 0 6px 0;font-variant-numeric:tabular-nums;">{value_text}</td>
  </tr>
  <tr>
    <td colspan="2" style="padding:0;">
      <table role="presentation" aria-hidden="true" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;background:#f2f0ec;border-radius:9999px;">
        <tr>
          <!-- width = round(100 * clamp(value) / max) %, at least 2 % when value > 0 so a small reading stays visible -->
          <td width="{pct}%" height="8" style="height:8px;line-height:8px;font-size:0;background:{tones[tone].fg};border-radius:9999px;">&nbsp;</td>
          <td height="8" style="height:8px;line-height:8px;font-size:0;">&nbsp;</td>
        </tr>
      </table>
    </td>
  </tr>
</table>
```

When `value` is 0 the first cell is omitted (no zero-width cell; some clients draw it as 1 px).
When `value >= max` the second cell is omitted. Over the limit, `value_text` says so in words
("12.4 GB of 10 GB, over the limit"); the bar shows full, never longer.

Plain text:

```
{label}: {value_text}
```

## `metrics` {items: [{label, value, tone?}]}

Two to four items. On wide screens they sit in one row of equal cells; below the mobile
breakpoint (480 px), where the client honours media queries, each cell becomes a full-width row.
Clients that ignore the query keep the row, which still fits at 320 px with up to four short
values. `value` is the formatted text from the renderer. A `tone` adds its glyph before the value
in the tone's colour; the value itself stays in body text colour.

```html
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;background:#f2f0ec;border-radius:8px;">
  <tr>
    <!-- one <td> per item; width = 100 / n % -->
    <td class="af-metric" width="25%" valign="top" style="padding:14px 16px;">
      <div style="font:400 12px/18px {font.sans};color:#55525b;">{label}</div>
      <div style="font:600 20px/26px {font.sans};color:#18171b;font-variant-numeric:tabular-nums;">
        <span aria-hidden="true" style="color:{tones[tone].fg};">{glyph[tone]}&nbsp;</span>{value}
      </div>
    </td>
  </tr>
</table>
```

Mobile rule, in the head `<style>`:

```css
@media (max-width: 480px) { .af-metric { display:block !important; width:100% !important; box-sizing:border-box; } }
```

Because the glyph is decorative, the value must say what the tone means on its own
("3 failed", not "3" with a red mark). Plain text, one line per item:

```
{label}: {value}
```

## `amount` {label, value, note?}

`value` is a `money` variable formatted by the renderer (ISO 4217 code and the recipient's
locale). The block never computes, converts or rounds an amount. There is no card number or
payment detail in any amount block.

```html
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border:1px solid #eaeae9;border-radius:8px;">
  <tr>
    <td style="padding:16px 20px;">
      <div style="font:400 13px/20px {font.sans};color:#55525b;">{label}</div>
      <div style="font:600 28px/34px {font.sans};color:#18171b;font-variant-numeric:tabular-nums;">{value}</div>
      <!-- only when note is present -->
      <div style="font:400 13px/20px {font.sans};color:#6b6872;padding-top:4px;">{note}</div>
    </td>
  </tr>
</table>
```

Plain text:

```
{label}: {value}
{note}
```

## Status glyphs (for the existing `status` block)

From `email-tokens.ts`: neutral "–", brand "●", info "i", success "✓", warning "!", danger "✕",
security "◆", critical "!", pending "…", financial "●". Glyphs are `aria-hidden` and always
follow or precede a text label that says the same thing. The plain-text form uses the label only.

## Not claimed

These specs have not been rendered in Outlook, Gmail or Apple Mail. Client behaviour noted
above (media queries, tabular numbers, radius) is the expected fallback, not a tested result.
