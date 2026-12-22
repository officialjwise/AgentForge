<#-- Adapted by AgentForge from Keycloak 26.8.4 keycloak.v2/login/login-recovery-authn-code-config.ftl (Apache License 2.0). See themes/NOTICE.md. -->
<#import "template.ftl" as layout>
<#import "icons.ftl" as icons>
<#import "password-commons.ftl" as passwordCommons>
<@layout.registrationLayout displayMessage=(message?has_content && message.type != "warning"); section>
<#if section = "header">
    ${msg("recovery-code-config-header")}
<#elseif section = "form">
    <div class="af-alert is-warning" role="note">
        <span class="af-alert-icon"><@icons.icon size=16 name="triangle-alert"/></span>
        <div>
            <p class="af-alert-title">${msg("recovery-code-config-warning-title")}</p>
            <p class="af-alert-body">${msg("recovery-code-config-warning-message")}</p>
        </div>
    </div>

    <div class="af-panel">
        <div class="af-panel-body">
            <ol id="kc-recovery-codes-list" class="auth-list" role="list" aria-label="${msg("recovery-code-config-header")}">
                <#list recoveryAuthnCodesConfigBean.generatedRecoveryAuthnCodesList as code>
                    <li>${code[0..3]}-${code[4..7]}-${code[8..]}</li>
                </#list>
            </ol>
        </div>
    </div>

    <div class="auth-row">
        <button id="printRecoveryCodes" class="af-btn is-ghost is-small" type="button" onclick="printRecoveryCodes()"><span class="af-i af-i-print" aria-hidden="true"></span> ${msg("recovery-codes-print")}</button>
        <button id="downloadRecoveryCodes" class="af-btn is-ghost is-small" type="button" onclick="downloadRecoveryCodes()"><span class="af-i af-i-download" aria-hidden="true"></span> ${msg("recovery-codes-download")}</button>
        <button id="copyRecoveryCodes" class="af-btn is-ghost is-small" type="button" onclick="copyRecoveryCodes()"><span class="af-i af-i-copy" aria-hidden="true"></span> ${msg("recovery-codes-copy")}</button>
    </div>

    <form action="${url.loginAction}" class="auth-form" id="kc-recovery-codes-settings-form" method="post">
        <input type="hidden" name="generatedRecoveryAuthnCodes" value="${recoveryAuthnCodesConfigBean.generatedRecoveryAuthnCodesAsString}">
        <input type="hidden" name="generatedAt" value="${recoveryAuthnCodesConfigBean.generatedAt?c}">
        <input type="hidden" id="userLabel" name="userLabel" value="${msg("recovery-codes-label-default")}">
        <label class="af-check-row" for="kcRecoveryCodesConfirmationCheck">
            <input class="af-check" type="checkbox" id="kcRecoveryCodesConfirmationCheck" name="kcRecoveryCodesConfirmationCheck" onchange="document.getElementById('saveRecoveryAuthnCodesBtn').disabled = !this.checked;">
            <span class="af-check-label">${msg("recovery-codes-confirmation-message")}</span>
        </label>
        <@passwordCommons.logoutOtherSessions/>
        <div class="auth-actions">
            <button type="submit" class="af-btn is-primary is-block" id="saveRecoveryAuthnCodesBtn" disabled>${msg("recovery-codes-action-complete")}</button>
            <#if isAppInitiatedAction??>
            <button type="submit" class="af-btn is-ghost is-block" id="cancelRecoveryAuthnCodesBtn" name="cancel-aia" value="true">${msg("recovery-codes-action-cancel")}</button>
            </#if>
        </div>
    </form>

    <script>
        <#outputformat "JavaScript">
        /* copy recovery codes  */
        function copyRecoveryCodes() {
            const tmpTextarea = document.createElement("textarea");
            tmpTextarea.innerHTML = parseRecoveryCodeList();
            document.body.appendChild(tmpTextarea);
            tmpTextarea.select();
            document.execCommand("copy");
            document.body.removeChild(tmpTextarea);
        }

        /* download recovery codes  */
        function formatCurrentDateTime() {
            const dt = new Date();
            const options = {
                month: 'long',
                day: 'numeric',
                year: 'numeric',
                hour: 'numeric',
                minute: 'numeric',
                timeZoneName: 'short'
            };

            return dt.toLocaleString('en-US', options);
        }

        function parseRecoveryCodeList() {
            const recoveryCodes = document.getElementById("kc-recovery-codes-list").getElementsByTagName("li");
            let recoveryCodeList = "";

            for (let i = 0; i < recoveryCodes.length; i++) {
                const recoveryCodeLiElement = recoveryCodes[i].innerText;
                <#noparse>
                recoveryCodeList += `${i+1}: ${recoveryCodeLiElement}\r\n`;
                </#noparse>
            }

            return recoveryCodeList;
        }

        function buildDownloadContent() {
            const recoveryCodeList = parseRecoveryCodeList();
            const dt = new Date();
            const options = {
                month: 'long',
                day: 'numeric',
                year: 'numeric',
                hour: 'numeric',
                minute: 'numeric',
                timeZoneName: 'short'
            };

            return fileBodyContent =
                ${msg("recovery-codes-download-file-header")?c} + "\n\n" +
                recoveryCodeList + "\n" +
                ${msg("recovery-codes-download-file-description")?c} + "\n\n" +
                ${msg("recovery-codes-download-file-date")?c} + " " + formatCurrentDateTime();
        }

        function setUpDownloadLinkAndDownload(filename, text) {
            const el = document.createElement('a');
            el.setAttribute('href', 'data:text/plain;charset=utf-8,' + encodeURIComponent(text));
            el.setAttribute('download', filename);
            el.style.display = 'none';
            document.body.appendChild(el);
            el.click();
            document.body.removeChild(el);
        }

        function downloadRecoveryCodes() {
            setUpDownloadLinkAndDownload('kc-download-recovery-codes.txt', buildDownloadContent());
        }

        /* print recovery codes */
        function buildPrintContent() {
            const recoveryCodeListHTML = document.getElementById('kc-recovery-codes-list').parentNode.innerHTML;
            const styles =
                `@page { size: auto;  margin-top: 0; }
                body { width: 480px; }
                div { font-family: monospace }
                p:first-of-type { margin-top: 48px }`;

            return printFileContent =
                "<html><style>" + styles + "</style><body>" +
                "<title>kc-download-recovery-codes</title>" +
                "<p>" + ${msg("recovery-codes-download-file-header")?c} + "</p>" +
                "<div>" + recoveryCodeListHTML + "</div>" +
                "<p>" + ${msg("recovery-codes-download-file-description")?c} + "</p>" +
                "<p>" + ${msg("recovery-codes-download-file-date")?c} + " " + formatCurrentDateTime() + "</p>" +
                "</body></html>";
        }

        function printRecoveryCodes() {
            const w = window.open();
            w.document.write(buildPrintContent());
            w.print();
            w.close();
        }
        </#outputformat>
    </script>
</#if>
</@layout.registrationLayout>
