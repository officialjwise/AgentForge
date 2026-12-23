<#-- Brand panel of the customer sign-in, from the approved Forge Web design (publish revision adc8530).
     The panel follows the journey: the product loop on sign-in and sign-up, how sign-in is protected
     on verification, recovery and second-factor pages, and the brand line alone on closing pages. -->
<#import "icons.ftl" as icons>
<#assign panels = {
  "login": "workflow", "login-username": "workflow", "register": "workflow",
  "info": "quiet", "error": "quiet", "login-page-expired": "quiet", "logout-confirm": "quiet", "webauthn-error": "quiet"
}>

<#macro mark size=26>
<svg width="${size?c}" height="${size?c}" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M13.4 4h5.2l9.4 24h-5.4L16 10.6 9.4 28H4z" fill="currentColor"/><rect x="13.75" y="18.25" width="4.5" height="4.5" rx="1.1" fill="var(--af-color-accent)"/></svg>
</#macro>

<#macro band environment=""></#macro>

<#macro compact>
<@mark size=24/><span class="brand-name">${msg("afProductName")}</span>
</#macro>

<#macro row icon key>
<li class="auth-flow-step">
  <span class="auth-flow-icon" aria-hidden="true"><@icons.icon name=icon size=15/></span>
  <span class="auth-flow-text"><span class="auth-flow-label">${msg(key)}</span><span class="auth-flow-detail">${msg(key + "Detail")}</span></span>
</li>
</#macro>

<#macro aside page="">
<#local panel = panels[page]!"security">
<#local copy = (panel == "security")?then("afSecurity", "afWorkflow")>
<aside class="auth-aside" aria-label="${msg('afAbout')}" data-panel="${panel}">
  <div class="auth-aside-brand"><@mark/><span class="brand-name">${msg("afProductName")}</span></div>
  <div class="auth-aside-copy">
    <p class="auth-tagline">${msg(copy + "Tagline")}</p>
    <p class="auth-aside-lede">${msg(copy + "Lede")}</p>
  </div>
  <#if panel == "workflow">
  <figure class="auth-flow">
    <ol>
      <@row icon="clipboard-list" key="afFlowTask"/>
      <@row icon="list-checks" key="afFlowPlan"/>
      <@row icon="file-diff" key="afFlowChanges"/>
      <@row icon="flask-conical" key="afFlowTests"/>
      <@row icon="git-pull-request" key="afFlowReview"/>
    </ol>
    <figcaption>${msg("afFlowCaption")}</figcaption>
  </figure>
  <#elseif panel == "security">
  <ul class="auth-points">
    <@row icon="key-round" key="afSecurityCredentials"/>
    <@row icon="shield-check" key="afSecurityStep"/>
    <@row icon="log-out" key="afSecuritySessions"/>
  </ul>
  <#else>
  <div></div>
  </#if>
</aside>
</#macro>
