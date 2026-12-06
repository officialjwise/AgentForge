/**
 * Applies the saved theme before first paint (no flash). Dark is the brand default; "system"
 * follows the OS preference. Also marks the document with data-js so scroll reveals only hide
 * content when JavaScript is known to be running. Kept tiny; the CSP allows inline scripts.
 */
export const THEME_STORAGE_KEY = "af-theme";

const script = `(function(){try{var s=localStorage.getItem("${THEME_STORAGE_KEY}");var t=s==="light"||s==="dark"?s:s==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):"dark";document.documentElement.setAttribute("data-theme",t);document.documentElement.setAttribute("data-theme-pref",s||"dark")}catch(e){}document.documentElement.setAttribute("data-js","")})()`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
