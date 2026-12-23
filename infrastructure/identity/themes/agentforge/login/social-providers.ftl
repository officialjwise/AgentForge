<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/social-providers.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#-- Buttons for the configured identity providers: GitHub, then Google, then any other. A provider's mark
     is used unmodified and only inside its button, beside the words. The styles of Google's button are
     Google's (themes/NOTICE.md). -->
<#import "divider.ftl" as divider>
<#-- What stands on a provider's button. -->
<#macro face kind name label="afContinueWith">
  <#if kind == "github">
      <span class="provider-mark" aria-hidden="true"><img class="mark-on-dark" src="${url.resourcesPath}/img/github-invertocat-white.svg" alt="" width="20" height="20"><img class="mark-on-light" src="${url.resourcesPath}/img/github-invertocat-black.svg" alt="" width="20" height="20"></span>
  <#elseif kind == "google">
      <span class="provider-mark" aria-hidden="true"><img src="${url.resourcesPath}/img/google-g.svg" alt="" width="20" height="20"></span>
  </#if>
      <span>${msg(label, name)}</span>
</#macro>
<#macro show social label="afContinueWith">
  <#local known = ["github", "google"]>
  <#local ordered = []>
  <#list known as id><#list social.providers as p><#if p.providerId == id><#local ordered += [p]></#if></#list></#list>
  <#list social.providers as p><#if !known?seq_contains(p.providerId)><#local ordered += [p]></#if></#list>
<div id="kc-social-providers" class="provider-choices">
  <ul class="provider-grid" data-count="${ordered?size}">
    <#list ordered as p>
    <li><a data-once-link data-disabled-class="is-disabled" id="social-${p.alias}" class="provider-btn" data-provider="${p.providerId}" href="${p.loginUrl}">
      <@face kind=p.providerId name=p.displayName!p.alias label=label/>
    </a></li>
    </#list>
  </ul>
  <@divider.or/>
</div>
</#macro>
