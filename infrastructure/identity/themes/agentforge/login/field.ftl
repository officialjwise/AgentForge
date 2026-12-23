<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/field.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#--
  Form fields. Same macros and parameters as Keycloak's keycloak.v2/login/field.ftl, so its other
  templates keep working. The differences:
  - AgentForge markup.
  - Every error and hint is tied to its input with aria-describedby, and the first field with an
    error takes the focus, so a screen reader reads the field and what is wrong with it.
  - No asterisks. A field is required unless optional=true, and then its label says so.
-->
<#macro describedBy name error="" hint=""><#if error?has_content || hint?has_content> aria-describedby="<#if hint?has_content>${name}-hint</#if><#if error?has_content> input-error-${name}</#if>"</#if></#macro>
<#macro invalid error=""><#if error?has_content> aria-invalid="true"</#if></#macro>

<#macro group name label error="" required=false hint="" optional=false>
<div class="af-field" data-field="${name}">
  <div class="af-label-row">
    <label for="${name}" class="af-label">${label}<#if optional> <span class="af-optional">${msg("afOptional")}</span></#if></label>
  </div>
  <#nested>
  <#if hint?has_content>
  <p class="af-hint" id="${name}-hint">${hint}</p>
  </#if>
  <div id="input-error-container-${name}" class="af-error-slot">
    <#if error?has_content>
    <p class="af-error" id="input-error-${name}"><i class="af-i af-i-alert" aria-hidden="true"></i><span>${error}</span></p>
    </#if>
  </div>
</div>
</#macro>

<#macro errorIcon error=""></#macro>

<#macro input name label value="" required=false autocomplete="off" fieldName=name error=messagesPerField.get(fieldName) autofocus=false hint="" type="text" optional=false>
  <@group name=name label=label error=error required=required hint=hint optional=optional>
  <span class="af-control<#if error?has_content> is-invalid</#if>">
    <input id="${name}" name="${name}" value="${value}" type="${type}" autocomplete="${autocomplete}"<#if autofocus || error?has_content> autofocus</#if><#if required> aria-required="true"</#if><#if autocomplete == "one-time-code"> inputmode="numeric" class="is-code"</#if><@invalid error=error/><@describedBy name=name error=error hint=hint/>>
  </span>
  </@group>
</#macro>

<#macro password name label value="" required=false forgotPassword=false fieldName=name error=messagesPerField.get(fieldName) autocomplete="off" autofocus=false>
  <#local minimum = (passwordPolicies.length)!0>
  <#local hint = (autocomplete == "new-password" && name != "password-confirm" && minimum?is_number && minimum gt 0)?then(msg("afPasswordLength", minimum), "")>
  <@group name=name label=label error=error required=required hint=hint>
  <span class="af-control<#if error?has_content> is-invalid</#if>">
    <input id="${name}" name="${name}" value="${value}" type="password" autocomplete="${autocomplete}"<#if autofocus || error?has_content> autofocus</#if><#if required> aria-required="true"</#if><@invalid error=error/><@describedBy name=name error=error hint=hint/>>
    <button class="af-control-btn" type="button" aria-label="${msg('showPassword')}" aria-controls="${name}" data-password-toggle data-icon-show="af-i af-i-eye" data-icon-hide="af-i af-i-eye-off" data-label-show="${msg('showPassword')}" data-label-hide="${msg('hidePassword')}" id="${name}-show-password"><i class="af-i af-i-eye" aria-hidden="true"></i></button>
  </span>
  </@group>
  <#local extras><#nested></#local>
  <#if forgotPassword || extras?markup_string?trim?has_content>
  <div class="auth-row auth-row-between">
    ${extras}
    <#if forgotPassword><a href="${url.loginResetCredentialsUrl}">${msg("doForgotPassword")}</a></#if>
  </div>
  </#if>
</#macro>

<#macro clipboard name label ariaLabel=label value="" readonly=true>
  <@group name=name label=label>
  <div class="auth-stack" id="kc-${name}-clipboard">
    <span class="af-control<#if readonly> is-readonly</#if>">
      <button class="af-control-btn" type="button" aria-label="${msg('code-clipboard-label')}" aria-expanded="false" aria-controls="kc-${name}-content" data-icon-expanded-class="af-i af-i-down" data-icon-collapsed-class="af-i af-i-right" data-expanded-class="is-expanded" id="kc-${name}-toggle"><i id="kc-${name}-toggle-icon" class="af-i af-i-right" aria-hidden="true"></i></button>
      <input id="${name}" name="${name}" value="${value}" type="text"<#if readonly> readonly</#if> aria-label="${ariaLabel}">
      <button class="af-control-btn" type="button" aria-label="${msg('code-copy-label')}" data-icon-success="af-i af-i-check" data-icon-failure="af-i af-i-alert" data-success-label="${msg('code-copy-success')}" data-failure-label="${msg('code-copy-failure')}" id="kc-${name}-copy-button"><i id="kc-${name}-copy-icon" class="af-i af-i-copy" aria-hidden="true"></i></button>
    </span>
    <div class="af-panel af-panel-body" id="kc-${name}-content" hidden><pre><code aria-label="${ariaLabel}">${value}</code></pre></div>
  </div>
  </@group>
</#macro>

<#macro checkbox name label value=false required=false>
<label for="${name}" class="af-check-row">
  <input class="af-check" type="checkbox" id="${name}" name="${name}"<#if value> checked</#if><#if required> aria-required="true"</#if>>
  <span class="af-check-label">${label}</span>
</label>
</#macro>
