<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/select-authenticator.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<@layout.registrationLayout displayInfo=false; section>
  <#if section = "header">
    ${msg("loginChooseAuthenticator")}
  <#elseif section = "form">
    <ul class="auth-choices" role="list">
      <#list auth.authenticationSelections as selection>
      <li>
        <form action="${url.loginAction}" method="post">
          <button class="auth-choice" type="submit" name="authenticationExecution" value="${selection.authExecId}">
            <span class="auth-choice-icon"><i class="${properties[selection.iconCssClass]!properties.kcAuthenticatorDefaultClass}" aria-hidden="true"></i></span>
            <span class="auth-choice-text">
              <span class="auth-choice-title">${msg(selection.displayName)}</span>
              <span class="auth-choice-detail">${msg(selection.helpText)}</span>
            </span>
            <i class="af-i af-i-right auth-choice-arrow" aria-hidden="true"></i>
          </button>
        </form>
      </li>
      </#list>
    </ul>
  </#if>
</@layout.registrationLayout>
