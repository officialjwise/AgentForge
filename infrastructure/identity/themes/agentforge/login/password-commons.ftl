<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/password-commons.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "field.ftl" as field>
<#-- On after a password change: whoever knew the old password may still be signed in. -->
<#macro logoutOtherSessions>
  <div id="kc-form-options" class="${properties.kcFormOptionsClass!}">
    <@field.checkbox name="logout-sessions" label=msg("logoutOtherSessions") value=(pageId == "login-update-password") />
  </div>
</#macro>
