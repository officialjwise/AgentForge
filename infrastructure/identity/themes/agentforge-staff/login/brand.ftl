<#-- Brand panel and environment band of the staff sign-in, from the staff console design. -->
<#import "icons.ftl" as icons>
<#macro mark size=26>
<svg width="${size?c}" height="${size?c}" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M13.4 4h5.2l9.4 24h-5.4L16 10.6 9.4 28H4z" fill="currentColor"/><rect x="13.75" y="18.25" width="4.5" height="4.5" rx="1.1" fill="var(--af-color-accent)"/></svg>
</#macro>

<#macro band environment="">
<header class="env-band"><p role="note"><strong>${msg("afStaffBand")}</strong><#if environment?has_content><span class="env-sep" aria-hidden="true"></span><span class="env-detail">${environment}</span></#if></p></header>
</#macro>

<#macro name>
<span class="auth-brand-text"><span class="brand-name">${msg("afProductName")}</span><span class="auth-brand-sub">${msg("afStaffConsole")}</span></span>
</#macro>

<#macro compact><@mark size=24/><@name/></#macro>

<#macro aside page="">
<aside class="auth-aside" aria-label="${msg('afAbout')}">
  <div class="auth-aside-brand"><@mark/><@name/></div>
  <div class="auth-aside-copy">
    <p class="auth-tagline">${msg("afTagline")}</p>
    <p class="auth-aside-lede">${msg("afTaglineLede")}</p>
  </div>
  <ul class="staff-points">
    <#list [["shield-check", "afPointRealm"], ["smartphone", "afPointFactor"], ["key-round", "afPointAccess"]] as point>
    <li><@icons.icon name=point[0]/><span>${msg(point[1])}</span></li>
    </#list>
  </ul>
</aside>
</#macro>
