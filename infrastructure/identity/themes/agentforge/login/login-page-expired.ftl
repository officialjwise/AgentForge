<#-- Adapted by AgentForge from Keycloak 26.8.4 base/login/login-page-expired.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<@layout.registrationLayout; section>
  <#if section = "header">
    ${msg("pageExpiredTitle")}
  <#elseif section = "form">
    <div class="auth-actions">
      <a id="loginRestartLink" class="af-btn is-primary is-block" href="${url.loginRestartFlowUrl}">${msg("afStartAgain")}</a>
      <a id="loginContinueLink" class="af-btn is-secondary is-block" href="${url.loginAction}">${msg("afContinueWhereYouWere")}</a>
    </div>
  </#if>
</@layout.registrationLayout>
