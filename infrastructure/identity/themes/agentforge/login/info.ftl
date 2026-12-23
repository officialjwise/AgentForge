<#-- Adapted by AgentForge from Keycloak 26.8.4 base/login/info.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#-- Keycloak's own page after signing out. It appears only when no application asked to be returned to. -->
<#assign signedOut = (message.summary!"") == msg("successLogout")>
<#-- Here Keycloak names a provider by its alias in the realm. -->
<#function named text>
  <#return text?replace(" github account ", " GitHub account ")?replace(" google account ", " Google account ")>
</#function>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    <#if messageHeader??>${kcSanitize(named(msg("${messageHeader}")))?no_esc}<#else>${message.summary}</#if>
  <#elseif section = "form">
    <div id="kc-info-message" class="auth-stack">
      <#if signedOut>
      <p class="auth-lede">${msg("afSignedOut")}</p>
        <#if layout.signInUrl?has_content>
        <div class="auth-actions"><a class="af-btn is-primary is-block" href="${layout.signInUrl}">${msg("afSignInAgain")}</a></div>
        </#if>
      </#if>
      <#if messageHeader?? || requiredActions??>
      <p class="auth-lede"><#if messageHeader??>${named(message.summary)}</#if><#if requiredActions??><#list requiredActions>${msg("afActionsNeeded")} <strong><#items as reqActionItem>${kcSanitize(msg("requiredAction.${reqActionItem}"))?no_esc}<#sep>, </#sep></#items></strong></#list></#if></p>
      </#if>
      <#if !skipLink??>
        <#if pageRedirectUri?has_content>
        <div class="auth-actions"><a class="af-btn is-primary is-block" href="${pageRedirectUri}">${msg("backToApplication")}</a></div>
        <#elseif actionUri?has_content>
        <div class="auth-actions"><a class="af-btn is-primary is-block" href="${actionUri}">${msg("proceedWithAction")}</a></div>
        <#elseif (client.baseUrl)?has_content>
        <div class="auth-actions"><a class="af-btn is-primary is-block" href="${client.baseUrl}">${msg("backToApplication")}</a></div>
        <#elseif properties.afHomeUrl?has_content>
        <div class="auth-actions"><a class="af-btn is-primary is-block" href="${properties.afHomeUrl}">${msg("afGoHome")}</a></div>
        </#if>
      </#if>
    </div>
  </#if>
</@layout.registrationLayout>
