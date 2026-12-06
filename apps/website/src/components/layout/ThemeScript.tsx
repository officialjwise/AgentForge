/**
 * Applies the theme before first paint (no flash). A saved "dark" or "light" choice wins. With no
 * saved choice, or "system", the OS preference decides (FR-WEB-023): light only when the browser
 * reports prefers-color-scheme: light, otherwise dark, the brand default. Nothing is stored until
 * the visitor uses a theme control. Also marks the document with data-js so scroll reveals only
 * hide content when JavaScript is known to be running. Kept tiny; the CSP allows inline scripts
 * (accepted risk AR-0A-01).
 */
export const THEME_STORAGE_KEY = "af-theme";

const script = `(function(){try{var s=localStorage.getItem("${THEME_STORAGE_KEY}");var p=s==="light"||s==="dark"?s:"system";var t=p!=="system"?p:matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";document.documentElement.setAttribute("data-theme",t);document.documentElement.setAttribute("data-theme-pref",p)}catch(e){}document.documentElement.setAttribute("data-js","")})()`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
