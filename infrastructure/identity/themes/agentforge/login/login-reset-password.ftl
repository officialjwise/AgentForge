<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/login-reset-password.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>
<@layout.registrationLayout displayInfo=true displayMessage=!messagesPerField.existsError('username'); section>
  <#if section = "header">
    ${msg("emailForgotTitle")}
  <#elseif section = "form">
    <form id="kc-reset-password-form" class="auth-form" action="${url.loginAction}" method="post" novalidate>
      <#assign label><#if !realm.loginWithEmailAllowed>${msg("username")}<#elseif !realm.registrationEmailAsUsername>${msg("usernameOrEmail")}<#else>${msg("email")}</#if></#assign>
      <@field.input name="username" label=label value=auth.attemptedUsername!'' autofocus=true autocomplete="username"/>
      <@buttons.actionGroup><@buttons.button id="kc-form-buttons" label="afSendResetLink"/></@buttons.actionGroup>
    </form>
  <#elseif section = "info">
    <a href="${url.loginUrl}">${msg("backToLogin")}</a>
  </#if>
</@layout.registrationLayout>
