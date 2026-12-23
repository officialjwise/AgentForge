<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/webauthn-error.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#import "buttons.ftl" as buttons>
<@layout.registrationLayout; section>
  <#if section = "header">
    ${msg("webauthn-error-title")}
  <#elseif section = "form">
    <form id="kc-error-credential-form" class="auth-form" action="${url.loginAction}" method="post">
      <input type="hidden" id="executionValue" name="authenticationExecution" value="${execution}">
      <input type="hidden" id="isSetRetry" name="isSetRetry" value="retry">
      <@buttons.actionGroup><@buttons.button id="kc-try-again" name="try-again" label="doTryAgain"/></@buttons.actionGroup>
    </form>
    <#if isAppInitiatedAction??>
      <form action="${url.loginAction}" class="auth-form" id="kc-webauthn-settings-form" method="post">
        <@buttons.actionGroup><@buttons.button id="cancelWebAuthnAIA" name="cancel-aia" label="doCancel" type="secondary" value="true"/></@buttons.actionGroup>
      </form>
    </#if>
  </#if>
</@layout.registrationLayout>
