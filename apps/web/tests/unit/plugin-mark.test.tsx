import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PluginMark } from "@/components/plugins/PluginMark";
import { PluginStore } from "@/preview/plugins";

describe("PluginMark", () => {
  const catalogue = new PluginStore().catalogue;

  it("draws no provider logo for any listing: a decorative monogram only", () => {
    for (const l of catalogue) {
      const html = renderToStaticMarkup(<PluginMark listing={l} />);
      expect(html, l.id).not.toMatch(/<img|<svg|data:image/i);
      expect(html, l.id).toContain('aria-hidden="true"');
      expect(html, l.id).toContain(`>${l.monogram}</span>`);
    }
  });

  it("keeps every connector grey, whatever hue its listing carries", () => {
    const html = renderToStaticMarkup(
      <PluginMark listing={{ id: "x", monogram: "X", hue: 210, kind: "connector" }} />,
    );
    expect(html).toContain("--mark-hue:0");
    expect(html).toContain("--mark-chroma:0");
  });
});
