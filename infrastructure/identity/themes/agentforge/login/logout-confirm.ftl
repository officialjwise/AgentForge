<#-- Adapted by AgentForge from Keycloak 26.8.4 base/login/logout-confirm.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<@layout.registrationLayout displayInfo=(!logoutConfirm.skipLink && (client.baseUrl)?has_content); section>
  <#if section = "header">
    ${msg("logoutConfirmTitle")}
  <#elseif section = "form">
    <form id="kc-logout-confirm" class="auth-form" action="${url.logoutConfirmAction}" onsubmit="confirmLogout.disabled = true; return true;" method="POST">
      <input type="hidden" name="session_code" value="${logoutConfirm.code}">
      <div class="auth-actions"><button class="af-btn is-primary is-block" name="confirmLogout" id="kc-logout" type="submit">${msg("doLogout")}</button></div>
    </form>
  <#elseif section = "info">
    <a href="${client.baseUrl}">${msg("backToApplication")}</a>
  </#if>
</@layout.registrationLayout>
