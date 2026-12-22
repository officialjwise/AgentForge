<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/register.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>
<#import "social-providers.ftl" as identityProviders>
<#import "user-profile-commons.ftl" as userProfileCommons>
<#import "register-commons.ftl" as registerCommons>
<#import "password-validation.ftl" as validator>
<@layout.registrationLayout displayMessage=messagesPerField.exists('global') displayInfo=true; section>
  <#if section = "header">
    ${msg(messageHeader!"registerTitle")}
  <#elseif section = "socialProviders">
    <#if social?? && social.providers?has_content>
      <@identityProviders.show social=social label="afSignUpWith"/>
    </#if>
  <#elseif section = "form">
    <form id="kc-register-form" class="auth-form" action="${url.registrationAction}" method="post" novalidate>
      <div class="auth-grid">
        <@userProfileCommons.userProfileFormFields; callback, attribute>
          <#-- Only when a realm asks for the password on this page. AgentForge asks after the address is confirmed. -->
          <#if callback = "afterField" && passwordRequired?? && (attribute.name == 'username' || (attribute.name == 'email' && realm.registrationEmailAsUsername))>
            <@field.password name="password" required=true label=msg("password") autocomplete="new-password"/>
            <@field.password name="password-confirm" required=true label=msg("passwordConfirm") autocomplete="new-password"/>
          </#if>
        </@userProfileCommons.userProfileFormFields>
      </div>
      <@registerCommons.termsAcceptance/>
      <#if recaptchaRequired?? && (recaptchaVisible!false)>
        <div class="g-recaptcha" data-size="compact" data-sitekey="${recaptchaSiteKey}" data-action="${recaptchaAction}"></div>
      </#if>
      <#if recaptchaRequired?? && !(recaptchaVisible!false)>
        <script>
          function onSubmitRecaptcha(token) {
            document.getElementById("kc-register-form").requestSubmit();
          }
        </script>
        <button class="af-btn is-primary is-block g-recaptcha" data-sitekey="${recaptchaSiteKey}" data-callback="onSubmitRecaptcha" data-action="${recaptchaAction}" type="submit" id="kc-submit">${msg("afCreateAccount")}</button>
      <#else>
        <@buttons.actionGroup><@buttons.button id="kc-submit" label="afCreateAccount"/></@buttons.actionGroup>
      </#if>
    </form>
    <#if passwordRequired??>
      <@validator.templates/>
      <@validator.script field="password"/>
    </#if>
  <#elseif section = "info">
    <span>${msg("afHaveAccount")} <a href="${url.loginUrl}">${msg("afSignIn")}</a></span>
  </#if>
</@layout.registrationLayout>
