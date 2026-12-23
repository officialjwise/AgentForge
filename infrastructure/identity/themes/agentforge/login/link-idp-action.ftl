<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/link-idp-action.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#-- Asks before somebody who is signed in connects GitHub or Google. Keycloak gives this page the name of
     the provider only. Its kind, for the button and the words, comes from the realm's list of providers. -->
<#import "template.ftl" as layout>
<#import "buttons.ftl" as buttons>
<#import "icons.ftl" as icons>
<#import "social-providers.ftl" as identityProviders>
<#assign kind = (((social.providers)![])?filter(p -> (p.displayName!p.alias) == idpDisplayName)?first).providerId!"">
<#-- What a provider hands over follows from the scopes in customer-realm.json. A provider without a text
     here gets a page that says nothing about it. -->
<#function own key>
  <#local text = msg(key + "." + kind)>
  <#return (text == key + "." + kind)?then("", text)>
</#function>
<@layout.registrationLayout displayMessage=false; section>
  <#if section = "header">
    ${msg("linkIdpActionTitle", idpDisplayName)}
  <#elseif section = "form">
    <dl class="link-summary">
      <div><dt>${msg("afConnectAccount", idpDisplayName)}</dt><dd>${msg("afConnectAccountChosen", idpDisplayName)}</dd></div>
      <#if own("afConnectShared")?has_content>
      <div><dt>${msg("afConnectShared")}</dt><dd>${own("afConnectShared")}</dd></div>
      </#if>
    </dl>
    <#if own("afConnectNotShared")?has_content>
    <p class="link-note"><@icons.icon name="shield-check" size=15/><span>${own("afConnectNotShared")}</span></p>
    </#if>
    <form class="${properties.kcFormClass!}" action="${url.loginAction}" method="post">
      <@buttons.actionGroup>
        <#if ["github", "google"]?seq_contains(kind)>
        <button type="submit" id="kc-continue" name="continue" class="provider-btn is-block" data-provider="${kind}">
          <@identityProviders.face kind=kind name=idpDisplayName/>
        </button>
        <#else>
        <button type="submit" id="kc-continue" name="continue" class="${properties.kcButtonPrimaryClass!} is-block">${msg("afContinueWith", idpDisplayName)}</button>
        </#if>
        <@buttons.button id="kc-cancel" name="cancel-aia" label="doCancel" type="ghost"/>
      </@buttons.actionGroup>
    </form>
  </#if>
</@layout.registrationLayout>
