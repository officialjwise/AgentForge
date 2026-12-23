<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/login-oauth-grant.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#assign application = (client.name?has_content)?then(advancedMsg(client.name!""), client.clientId)>
<@layout.registrationLayout bodyClass="oauth"; section>
  <#if section = "header">
    ${msg("oauthGrantTitle", application)}
  <#elseif section = "form">
    <div id="kc-oauth" class="auth-stack">
      <p class="auth-lede">${msg("afGrantLede", application)}</p>
      <h2>${msg("oauthGrantRequest")}</h2>
      <ul class="auth-list">
        <#list oauth.clientScopesRequested![] as clientScope>
        <li><#if clientScope.parameterizedScopeParameter??>${advancedMsg(clientScope.consentScreenText, clientScope.parameterizedScopeParameter)}<#else>${advancedMsg(clientScope.consentScreenText)}</#if></li>
        </#list>
      </ul>
      <#if client.attributes.policyUri?? || client.attributes.tosUri??>
      <p class="auth-note">
        ${msg("oauthGrantInformation", application)}
        <#if client.attributes.tosUri??>${msg("oauthGrantReview")} <a href="${client.attributes.tosUri}" target="_blank" rel="noopener">${msg("oauthGrantTos")}</a></#if>
        <#if client.attributes.policyUri??>${msg("oauthGrantReview")} <a href="${client.attributes.policyUri}" target="_blank" rel="noopener">${msg("oauthGrantPolicy")}</a></#if>
      </p>
      </#if>
      <form action="${url.oauthAction}" method="POST">
        <input type="hidden" name="session_code" value="${oauth.code}">
        <div class="auth-actions-row">
          <button class="af-btn is-primary" type="submit" id="kc-login" name="accept">${msg("doYes")}</button>
          <button class="af-btn is-secondary" type="submit" id="kc-cancel" name="cancel">${msg("doNo")}</button>
        </div>
      </form>
    </div>
  </#if>
</@layout.registrationLayout>
