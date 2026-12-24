import type { ProviderBrand } from "@/lib/identity-providers";

/** A provider's mark for each theme, or a neutral placeholder (src/lib/identity-providers.ts). */
export function ProviderMark({ provider, size = 18 }: { provider: ProviderBrand; size?: number }) {
  if (!provider.mark)
    return (
      <span
        className="provider-mark provider-placeholder"
        aria-hidden="true"
        data-placeholder=""
        style={{ width: size, height: size }}
      />
    );
  return (
    <span className="provider-mark" aria-hidden="true" style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed-size local SVG; next/image adds nothing here */}
      <img src={provider.mark.dark} alt="" width={size} height={size} className="mark-on-dark" />
      {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
      <img src={provider.mark.light} alt="" width={size} height={size} className="mark-on-light" />
    </span>
  );
}
