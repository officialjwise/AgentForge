<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/login-idp-link-confirm.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#import "buttons.ftl" as buttons>
<#-- Keycloak reports a known address as an error. Nothing went wrong, so it is the introduction here. -->
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    ${msg("confirmLinkIdpTitle")}
  <#elseif section = "form">
    <#if message?has_content><p class="auth-lede">${message.summary}</p></#if>
    <form id="kc-register-form" class="${properties.kcFormClass!}" action="${url.loginAction}" method="post">
      <@buttons.actionGroup>
        <@buttons.button name="submitAction" id="linkAccount" value="linkAccount" label="confirmLinkIdpContinue"/>
        <#if !hideReviewButton?has_content>
        <@buttons.button name="submitAction" id="updateProfile" value="updateProfile" label="confirmLinkIdpReviewProfile" type="secondary"/>
        </#if>
      </@buttons.actionGroup>
    </form>
  </#if>
</@layout.registrationLayout>
