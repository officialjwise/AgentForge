<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/login-config-totp.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>
<#import "password-commons.ftl" as passwordCommons>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('totp','userLabel'); section>
  <#if section = "header">
    ${msg("loginTotpTitle")}
  <#elseif section = "form">
    <form action="${url.loginAction}" class="auth-form" id="kc-totp-settings-form" method="post" novalidate>
    <ol id="kc-totp-settings" class="auth-steps">
      <li>
        <p class="auth-step-title">${msg("loginTotpStep1")}</p>
        <p id="kc-totp-supported-apps" class="auth-note">${msg("afForExample", totp.supportedApplications?map(app -> msg(app))?join(", "))}</p>
      </li>
      <#if mode?? && mode = "manual">
      <li>
        <p class="auth-step-title">${msg("loginTotpManualStep2")}</p>
        <p><code id="kc-totp-secret-key" class="auth-secret">${totp.totpSecretEncoded}</code></p>
        <p class="auth-note">${msg("loginTotpManualStep3")}</p>
        <dl class="auth-facts">
          <div id="kc-totp-type"><dt>${msg("loginTotpType")}</dt><dd>${msg("loginTotp." + totp.policy.type)}</dd></div>
          <div id="kc-totp-algorithm"><dt>${msg("loginTotpAlgorithm")}</dt><dd>${totp.policy.getAlgorithmKey()}</dd></div>
          <div id="kc-totp-digits"><dt>${msg("loginTotpDigits")}</dt><dd>${totp.policy.digits}</dd></div>
          <#if totp.policy.type = "totp">
          <div id="kc-totp-period"><dt>${msg("loginTotpInterval")}</dt><dd>${msg("afSeconds", totp.policy.period)}</dd></div>
          <#elseif totp.policy.type = "hotp">
          <div id="kc-totp-counter"><dt>${msg("loginTotpCounter")}</dt><dd>${totp.policy.initialCounter}</dd></div>
          </#if>
        </dl>
        <p><a href="${totp.qrUrl}" id="mode-barcode">${msg("loginTotpScanBarcode")}</a></p>
      </li>
      <#else>
      <li>
        <p class="auth-step-title">${msg("loginTotpStep2")}</p>
        <div class="auth-qr"><img id="kc-totp-secret-qr-code" src="data:image/png;base64, ${totp.totpSecretQrCode}" alt="${msg("afQrAlt")}" width="184" height="184"></div>
        <p><a href="${totp.manualUrl}" id="mode-manual">${msg("loginTotpUnableToScan")}</a></p>
      </li>
      </#if>
      <li>
        <p class="auth-step-title">${msg("loginTotpStep3")}</p>
        <@field.input name="totp" label=msg("authenticatorCode") required=true autocomplete="one-time-code"/>
        <#-- Keycloak asks for a name only when the account already has another app. -->
        <@field.input name="userLabel" label=msg("loginTotpDeviceName") hint=msg("loginTotpStep3DeviceName") required=(totp.otpCredentials?size gte 1) optional=(totp.otpCredentials?size == 0)/>
      </li>
    </ol>
      <input type="hidden" id="totpSecret" name="totpSecret" value="${totp.totpSecret}">
      <#if mode??><input type="hidden" id="mode" name="mode" value="${mode}"></#if>
      <@passwordCommons.logoutOtherSessions/>
      <#if isAppInitiatedAction??>
        <@buttons.actionGroup horizontal=true>
          <@buttons.button id="saveTOTPBtn" label="afSaveAuthenticator"/>
          <@buttons.button id="cancelTOTPBtn" name="cancel-aia" label="doCancel" type="secondary" value="true"/>
        </@buttons.actionGroup>
      <#else>
        <@buttons.actionGroup><@buttons.button id="saveTOTPBtn" label="afSaveAuthenticator"/></@buttons.actionGroup>
      </#if>
    </form>
  </#if>
</@layout.registrationLayout>
