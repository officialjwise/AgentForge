import { PREFS_STORAGE_KEY } from "@/lib/prefs-keys";

/**
 * Applies the effective theme, density and sidebar state before first paint so there is no flash.
 * It reads only the user's stored overrides and falls back to the same defaults as `effectivePrefs`
 * (the organization layer affects page size only, which is not a pre-paint concern). Nothing is
 * stored here. Inline scripts are allowed by the CSP (see next.config.ts).
 */
const script = `(function(){var d=document.documentElement,o={};try{o=JSON.parse(localStorage.getItem("${PREFS_STORAGE_KEY}")||"{}")||{}}catch(e){}
var p=o["ui.theme"];if(p!=="light"&&p!=="dark"&&p!=="system")p="dark";
var t=p==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):p;
d.setAttribute("data-theme",t);d.setAttribute("data-theme-pref",p);
d.setAttribute("data-density",o["ui.density"]==="compact"?"compact":"comfortable");
var c=o["ui.sidebar.collapsed"]===true,w=window.innerWidth;d.setAttribute("data-sidebar",c?"collapsed":"expanded");
d.setAttribute("data-layout",w<=767.98?"phone":w<=1023.98?"rail":c?"rail":"full");d.setAttribute("data-js","")})()`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
