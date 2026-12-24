<#-- Adapted by AgentForge from Keycloak 26.8.4 base/login/error.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#-- Staff only: the password is right, and there is no passkey yet that the account could be opened with. -->
<#assign notSetUp = (((message.summary)!"") == msg("afNotSetUp"))>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <#if layout.linkGone>${msg("afLinkGoneTitle")}<#elseif notSetUp>${msg("afNotSetUpTitle")}<#else>${kcSanitize(msg("errorTitle"))?no_esc}</#if>
  <#elseif section = "form">
    <div id="kc-error-message" class="auth-stack">
      <#if layout.linkGone>
      <p class="auth-lede">${msg("afLinkGone")}</p>
      <#else>
      <p class="auth-lede" role="alert">${kcSanitize(message.summary)?no_esc}</p>
      </#if>
      <#if traceId??>
      <p class="auth-note" id="traceId">${msg("traceIdSupportMessage", traceId)}</p>
      </#if>
      <#if !skipLink??>
        <#if client?? && client.baseUrl?has_content>
        <div class="auth-actions"><a class="af-btn is-primary is-block" id="backToApplication" href="${client.baseUrl}">${msg("backToApplication")}</a></div>
        <#elseif layout.linkGone && layout.signInUrl?has_content>
        <div class="auth-actions"><a class="af-btn is-primary is-block" id="backToApplication" href="${layout.signInUrl}">${msg("afSignIn")}</a></div>
        <#elseif properties.afHomeUrl?has_content>
        <div class="auth-actions"><a class="af-btn is-primary is-block" id="backToApplication" href="${properties.afHomeUrl}">${msg("afGoHome")}</a></div>
        </#if>
      </#if>
    </div>
  </#if>
</@layout.registrationLayout>
