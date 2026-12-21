import { PREFS_STORAGE_KEY } from "@/lib/prefs-keys";

/** Applies the stored theme, density and sidebar state before first paint (no flash). */
const script = `(function(){var d=document.documentElement,o={};try{o=JSON.parse(localStorage.getItem("${PREFS_STORAGE_KEY}")||"{}")||{}}catch(e){}
var p=o["ui.theme"];if(p!=="light"&&p!=="dark"&&p!=="system")p="dark";
var t=p==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):p;
d.setAttribute("data-theme",t);d.setAttribute("data-theme-pref",p);
d.setAttribute("data-density",o["ui.density"]==="compact"?"compact":"comfortable");
d.setAttribute("data-sidebar",o["ui.sidebar.collapsed"]===true?"collapsed":"expanded")})()`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
