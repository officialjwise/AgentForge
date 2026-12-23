<#-- Adapted by AgentForge from Keycloak 26.8.4 base/login/login-idp-link-email.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<@layout.registrationLayout displayInfo=true; section>
  <#if section = "header">
    ${msg("emailLinkIdpTitle", idpDisplayName)}
  <#elseif section = "form">
    <p id="instruction1" class="auth-lede">${msg("emailLinkIdp1", idpDisplayName, brokerContext.username)}</p>
    <div class="auth-actions">
      <a id="instruction2" class="af-btn is-secondary is-block" href="${url.loginAction}">${msg("emailVerifyResend")}</a>
      <a id="instruction3" class="af-btn is-ghost is-block" href="${url.loginAction}">${msg("afLinkConfirmed")}</a>
    </div>
  <#elseif section = "info">
    <a href="${url.loginRestartFlowUrl}">${msg("afUseAnotherAccount")}</a>
  </#if>
</@layout.registrationLayout>
