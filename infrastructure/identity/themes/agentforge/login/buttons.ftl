<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/buttons.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#-- Same macros and parameters as Keycloak's keycloak.v2/login/buttons.ftl, with AgentForge markup. -->
<#macro actionGroup horizontal=false>
<div class="${horizontal?then('auth-actions-row', 'auth-actions')}"><#nested></div>
</#macro>

<#macro button label id="" name="" type="primary" fullWidth=true class=[] extra...>
<button type="submit" class="${properties['kcButton' + type?cap_first + 'Class']}<#if fullWidth> is-block</#if><#list class as c> ${properties[c]!}</#list>"<#if name?has_content> name="${name}"</#if><#if id?has_content> id="${id}"</#if><#list extra as attrName, attrVal> ${attrName}="${attrVal}"</#list>>${msg(label)}</button>
</#macro>

<#macro buttonLink href label id="" class=["kcButtonSecondaryClass", "kcButtonBlockClass"]>
<a<#if id?has_content> id="${id}"</#if> href="${href}" class="<#list class as c>${properties[c]!} </#list>">${msg(label)}</a>
</#macro>

<#macro loginButton label="doLogIn">
<@actionGroup><@button id="kc-login" name="login" label=label/></@actionGroup>
</#macro>
