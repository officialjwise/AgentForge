<#--
  The AgentForge layout around every sign-in page: brand panel, heading, message, form, footer.
  Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/template.ftl (Apache License 2.0, see
  themes/NOTICE.md). Its scripts (session checks, single-use links, password visibility) are kept
  unchanged; see themes/README.md before upgrading.
-->
<#import "field.ftl" as field>
<#import "icons.ftl" as icons>
<#import "brand.ftl" as brand>
<#import "footer.ftl" as loginFooter>

<#assign pageIcons = {
  "login-verify-email": "mail", "login-idp-link-email": "mail", "update-email": "mail",
  "login-reset-password": "key-round", "login-update-password": "key-round", "login-password": "key-round",
  "login-otp": "shield-check", "login-config-totp": "smartphone", "login-reset-otp": "smartphone",
  "webauthn-authenticate": "fingerprint-pattern", "webauthn-register": "fingerprint-pattern", "webauthn-error": "shield-alert",
  "login-recovery-authn-code-config": "list-checks", "login-recovery-authn-code-input": "list-checks",
  "select-authenticator": "shield-check", "login-page-expired": "clock", "logout-confirm": "log-out",
  "login-idp-link-confirm": "link", "login-idp-link-confirm-override": "link", "link-idp-action": "link",
  "login-oauth-grant": "shield-check", "login-oauth2-device-verify-user-code": "monitor-smartphone",
  "login-update-profile": "user-round", "idp-review-user-profile": "user-round",
  "terms": "file-text", "delete-credential": "trash-2", "delete-account-confirm": "trash-2", "error": "circle-alert"
}>

<#-- A used, expired or damaged link is nobody's mistake: one neutral page, whatever the reason was. -->
<#assign linkGone = pageId == "error" && ["expiredActionMessage", "expiredActionTokenNoSessionMessage", "expiredActionTokenSessionExistsMessage", "invalidCodeMessage"]?map(key -> msg(key))?seq_contains((message.summary)!"")>
<#-- Where a closing page can offer to sign in again. Empty when no application address is configured. -->
<#assign signInUrl = (properties.afHomeUrl!"")?has_content?then((properties.afHomeUrl!"") + (properties.afSignInPath!""), "")>

<#-- Keycloak refuses another email for a while and says how long. In any language the seconds stand where
     the text has its {0}. The answer is 0 for every other message. -->
<#function cooldown text>
  <#local around = msg("emailVerifySendCooldown", "#")?split("#")>
  <#if around?size == 2 && text?starts_with(around[0]) && text?ends_with(around[1])>
    <#local seconds = text?remove_beginning(around[0])?remove_ending(around[1])>
    <#if seconds?matches("[0-9]{1,3}")><#return seconds?number></#if>
  </#if>
  <#return 0>
</#function>

<#macro username>
  <div class="auth-account">
    <span class="auth-account-text">
      <span class="auth-account-label">${msg("afSigningInAs")}</span>
      <span id="kc-attempted-username" class="auth-account-name">${auth.attemptedUsername}</span>
    </span>
    <a id="reset-login" class="af-btn is-ghost is-small" href="${url.loginRestartFlowUrl}">${msg("afUseAnotherAccount")}</a>
  </div>
</#macro>

<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false>
<#local headingHtml><#nested "header"></#local>
<#local heading = headingHtml?is_markup_output?then(headingHtml?markup_string, headingHtml)?replace("<!--.*?-->", "", "rs")?trim>
<#-- Keycloak gives the reason for a required step as a warning. A page with an afStep text says it as its
     own introduction instead of in an alert. -->
<#local stepKey = "afStep." + pageId>
<#local ownStep = message?has_content && message.type == "warning" && !isAppInitiatedAction?? && msg(stepKey) != stepKey>
<#local ledeKey = ownStep?then(stepKey, "afLede." + pageId)>
<#local lede = msg(ledeKey, (idpDisplayName)!"")>
<#local environment = (properties.afEnvironment!"")?trim>
<#-- The staff band already names the environment, so its footer does not repeat it. -->
<#local footerLabel = (properties.afAudience! == "staff")?then("", environment)>
<!DOCTYPE html>
<html class="${properties.kcHtmlClass!}" lang="${lang}"<#if realm.internationalizationEnabled> dir="${(locale.rtl)?then('rtl','ltr')}"</#if> data-surface="workspace" data-theme="dark" data-audience="${properties.afAudience!'customer'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="color-scheme" content="dark light">
  <title>${heading?replace("<[^>]*>", "", "r")?replace("\\s+", " ", "r")?trim?no_esc} · ${msg("afProductName")}</title>
  <link rel="icon" type="image/svg+xml" href="${url.resourcesPath}/img/favicon.svg">
  <link rel="preload" as="font" type="font/woff2" href="${url.resourcesPath}/fonts/inter-latin-opsz-normal.woff2" crossorigin>
  <#list (properties.styles!"")?split(" ") as style>
  <link rel="stylesheet" href="${url.resourcesPath}/${style}?v=${properties.afThemeVersion!}">
  </#list>
  <script>
    <#outputformat "JavaScript">
    // Follows the system's light or dark setting. Dark is the default without script.
    (() => {
      const light = window.matchMedia("(prefers-color-scheme: light)");
      const apply = () => { document.documentElement.dataset.theme = light.matches ? "light" : "dark"; };
      apply();
      light.addEventListener("change", apply);
    })();
    </#outputformat>
  </script>
  <script type="importmap">
    { "imports": { "rfc4648": "${url.resourcesCommonPath}/vendor/rfc4648/rfc4648.js" } }
  </script>
  <#if properties.scripts?has_content>
    <#list properties.scripts?split(' ') as script>
  <script src="${url.resourcesPath}/${script}?v=${properties.afThemeVersion!}" type="text/javascript"></script>
    </#list>
  </#if>
  <#if scripts??>
    <#list scripts as script>
  <script src="${script}" type="text/javascript"></script>
    </#list>
  </#if>
  <script type="module" src="${url.resourcesPath}/js/passwordVisibility.js"></script>
  <script type="module">
    <#outputformat "JavaScript">
    import { startSessionPolling } from ${(url.resourcesPath + "/js/authChecker.js")?c};

    startSessionPolling(${url.ssoLoginInOtherTabsUrl?c});
    </#outputformat>
  </script>
  <script type="module">
    document.addEventListener("click", (event) => {
      const link = event.target.closest("a[data-once-link]");
      if (!link) return;
      if (link.getAttribute("aria-disabled") === "true") {
        event.preventDefault();
        return;
      }
      const { disabledClass } = link.dataset;
      if (disabledClass) link.classList.add(...disabledClass.trim().split(/\s+/));
      link.setAttribute("role", "link");
      link.setAttribute("aria-disabled", "true");
    });
  </script>
  <#if authenticationSession??>
  <script type="module">
    <#outputformat "JavaScript">
    import { checkAuthSession } from ${(url.resourcesPath + "/js/authChecker.js")?c};

    checkAuthSession(${authenticationSession.authSessionIdHash?c});
    </#outputformat>
  </script>
  </#if>
</head>

<body class="${properties.kcBodyClass!}" data-page-id="login-${pageId}">
<@brand.band environment=environment/>
<div class="auth-split">
  <@brand.aside page=pageId/>
  <main id="main" class="auth-main">
    <header class="auth-compact-brand"><@brand.compact/></header>
    <div class="auth-panel">
      <div class="auth-heading">
        <#if linkGone>
        <span class="auth-icon"><@icons.icon name="clock"/></span>
        <#elseif pageIcons[pageId]??>
        <span class="auth-icon"<#if pageId == "error" || pageId == "webauthn-error"> data-tone="danger"</#if>><@icons.icon name=pageIcons[pageId]/></span>
        </#if>
        <h1 class="auth-title" id="kc-page-title">${heading?no_esc}</h1>
        <#if lede != ledeKey>
        <p class="auth-lede">${lede}</p>
        </#if>
      </div>

      <#if auth?has_content && auth.showUsername() && !auth.showResetCredentials()>
        <#nested "show-username">
        <@username/>
      </#if>

      <#-- An action the person started themselves shows no "you must complete this" warning. -->
      <#if displayMessage && message?has_content && !ownStep && (message.type != 'warning' || !isAppInitiatedAction??)>
      <#-- Keycloak marks the reason for a required step as a warning. It is information, so it looks like it. -->
      <#-- Having to wait is no failure either. js/cooldown.js lets the seconds run. -->
      <#local wait = cooldown(message.summary)>
      <#local tone = (wait gt 0)?then("info", {"error": "danger", "success": "success"}[message.type]!"info")>
      <div class="af-alert is-${tone}" role="${(tone == 'danger')?then('alert', 'status')}"<#if wait gt 0> data-af-cooldown="${wait?c}" data-af-many="${msg('emailVerifySendCooldown', '#')}" data-af-one="${msg('afCooldownOne')}" data-af-over="${msg('afCooldownOver')}"</#if>>
        <span class="af-alert-icon"><@icons.icon size=16 name=(wait gt 0)?then("clock", {"danger": "circle-alert", "success": "circle-check", "info": "info"}[tone])/></span>
        <p class="af-alert-text kc-feedback-text">${(wait == 1)?then(msg("afCooldownOne"), message.summary)}</p>
      </div>
      </#if>

      <#nested "socialProviders">

      <#-- displayRequiredFields adds nothing here: a field is required unless its label says "(optional)". -->
      <#nested "form">

      <#if auth?has_content && auth.showTryAnotherWayLink()>
      <form id="kc-select-try-another-way-form" action="${url.loginAction}" method="post" novalidate>
        <button id="try-another-way" class="af-btn is-secondary is-block" type="submit" name="tryAnotherWay" value="on">${msg("doTryAnotherWay")}</button>
      </form>
      </#if>

      <#if switchOrganizationEnabled?? && switchOrganizationEnabled>
      <form id="kc-switch-organization-form" action="${url.loginAction}" method="post" novalidate>
        <button id="switch-organization" class="af-btn is-secondary is-block" type="submit" name="switchOrganization" value="true">${msg("doSwitchOrganization")}</button>
      </form>
      </#if>

      <#if displayInfo>
      <div id="kc-info" class="auth-links"><#nested "info"></div>
      </#if>
      <@loginFooter.content/>
    </div>

    <#local links = [["afPrivacyUrl", "afPrivacy"], ["afTermsUrl", "afTerms"], ["afHelpUrl", "afHelp"]]?filter(l -> (properties[l[0]]!"")?has_content)>
    <#local choose = realm.internationalizationEnabled && locale.supported?size gt 1>
    <#if footerLabel?has_content || links?has_content || choose>
    <footer class="auth-foot">
      <#if footerLabel?has_content>
      <span class="auth-pill">${footerLabel}</span>
      </#if>
      <#if links?has_content>
      <nav class="auth-foot-links" aria-label="${msg('afAbout')}">
        <#list links as l><a href="${properties[l[0]]}" rel="noopener">${msg(l[1])}</a></#list>
      </nav>
      </#if>
      <#if choose>
      <select class="auth-language" aria-label="${msg('languages')}" id="login-select-toggle" onchange="if (this.value) window.location.href = this.value">
        <#list locale.supported?sort_by("label") as l>
        <option value="${l.url}"<#if l.languageTag == locale.currentLanguageTag> selected</#if>>${l.label}</option>
        </#list>
      </select>
      </#if>
    </footer>
    </#if>
  </main>
</div>
</body>
</html>
</#macro>
