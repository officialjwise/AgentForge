<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/social-providers.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#-- Buttons for the configured identity providers: GitHub, then Google, then any other. The provider
     marks are used unmodified and only to name the provider (themes/NOTICE.md). -->
<#import "divider.ftl" as divider>
<#macro show social label="afContinueWith">
  <#local known = ["github", "google"]>
  <#local ordered = []>
  <#list known as id><#list social.providers as p><#if p.providerId == id><#local ordered += [p]></#if></#list></#list>
  <#list social.providers as p><#if !known?seq_contains(p.providerId)><#local ordered += [p]></#if></#list>
<div id="kc-social-providers" class="provider-choices">
  <ul class="provider-grid" data-count="${ordered?size}">
    <#list ordered as p>
    <li><a data-once-link data-disabled-class="is-disabled" id="social-${p.alias}" class="provider-btn" href="${p.loginUrl}">
      <#if p.providerId == "github">
      <span class="provider-mark" aria-hidden="true"><img class="mark-on-dark" src="${url.resourcesPath}/img/github-invertocat-white.svg" alt="" width="18" height="18"><img class="mark-on-light" src="${url.resourcesPath}/img/github-invertocat-black.svg" alt="" width="18" height="18"></span>
      <#elseif p.providerId == "google">
      <span class="provider-mark" aria-hidden="true"><img src="${url.resourcesPath}/img/google-g.svg" alt="" width="18" height="18"></span>
      </#if>
      <span>${msg(label, p.displayName!p.alias)}</span>
    </a></li>
    </#list>
  </ul>
  <@divider.or/>
</div>
</#macro>
