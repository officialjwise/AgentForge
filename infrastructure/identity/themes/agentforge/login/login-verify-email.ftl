<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/login-verify-email.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#import "buttons.ftl" as buttons>
<#-- The standing "verify your address" warning would repeat this page's own text, so only errors and confirmations show. -->
<@layout.registrationLayout displayMessage=((message.type)!'') != 'warning' displayInfo=!isAppInitiatedAction??; section>
  <#if section = "header">
    ${msg("emailVerifyTitle")}
  <#elseif section = "form">
    <#assign address = verifyEmail!user.email>
    <p class="auth-lede">${msg((verifyEmail?? || !isAppInitiatedAction??)?then("afVerifySent", "afVerifyWillSend"))} <strong class="break-anywhere">${address}</strong>. ${msg("afVerifyOpen")}</p>
    <#if isAppInitiatedAction??>
      <form id="kc-verify-email-form" class="auth-form" action="${url.loginAction}" method="post">
        <@buttons.actionGroup>
          <#if verifyEmail??>
            <@buttons.button id="kc-resend" label="emailVerifyResend" type="secondary"/>
          <#else>
            <@buttons.button id="kc-send" label="emailVerifySend"/>
          </#if>
          <@buttons.button id="kc-cancel" label="doCancel" type="secondary" name="cancel-aia" value="true"/>
        </@buttons.actionGroup>
      </form>
    <#else>
      <div class="auth-actions"><a class="af-btn is-secondary is-block" id="kc-resend" href="${url.loginAction}">${msg("emailVerifyResend")}</a></div>
      <p class="auth-note">${msg("afVerifyHint")}</p>
    </#if>
  <#elseif section = "info">
    <a href="${url.loginRestartFlowUrl}">${msg("afUseAnotherAccount")}</a>
  </#if>
</@layout.registrationLayout>
