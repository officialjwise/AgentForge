<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/login-otp.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('totp'); section>
  <#if section = "header">
    ${msg("afOtpTitle")}
  <#elseif section = "form">
    <form id="kc-otp-login-form" class="auth-form" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post" novalidate>
      <#if otpLogin.userOtpCredentials?size gt 1>
        <fieldset class="auth-choices">
          <legend class="af-label">${msg("afOtpDevice")}</legend>
          <#list otpLogin.userOtpCredentials as otpCredential>
          <label class="auth-choice" for="kc-otp-credential-${otpCredential?index}">
            <input class="af-check" type="radio" id="kc-otp-credential-${otpCredential?index}" name="selectedCredentialId" value="${otpCredential.id}"<#if otpCredential.id == (otpLogin.selectedCredentialId!'')> checked</#if>>
            <span class="auth-choice-text"><span class="auth-choice-title">${otpCredential.userLabel!msg("otp-display-name")}</span></span>
          </label>
          </#list>
        </fieldset>
      <#else>
        <input id="selectedCredentialId" type="hidden" name="selectedCredentialId" value="${otpLogin.selectedCredentialId!''}">
      </#if>
      <@field.input name="otp" label=msg("loginOtpOneTime") autocomplete="one-time-code" fieldName="totp" autofocus=true/>
      <@buttons.loginButton label="doContinue"/>
    </form>
  </#if>
</@layout.registrationLayout>
