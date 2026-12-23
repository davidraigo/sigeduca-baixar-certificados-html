// ==UserScript==
// @name         SIGEDUCA - Baixar Certificados em HTML
// @namespace    https://github.com/davidraigo/sigeduca-baixar-certificados-html
// @version      1.0.0
// @description  Baixa em lote o HTML puro dos certificados de conclusão do Ensino Médio no SIGEDUCA-MT (com brasões, marca d'água e estilos paisagem embutidos, sem abrir popup ou diálogo de impressão).
// @author       @davidraigo
// @homepageURL  https://github.com/davidraigo/sigeduca-baixar-certificados-html
// @supportURL   https://github.com/davidraigo/sigeduca-baixar-certificados-html/issues
// @downloadURL  https://raw.githubusercontent.com/davidraigo/sigeduca-baixar-certificados-html/main/SIGEDUCA-Baixar-Certificados-HTML.user.js
// @updateURL    https://raw.githubusercontent.com/davidraigo/sigeduca-baixar-certificados-html/main/SIGEDUCA-Baixar-Certificados-HTML.user.js
// @license      MIT
// @match        https://sigeduca.seduc.mt.gov.br/ged/hwgedemissaocertificado.aspx*
// @match        http://sigeduca.seduc.mt.gov.br/ged/hwgedemissaocertificado.aspx*
// @match        https://*.sigeduca.seduc.mt.gov.br/ged/hwgedemissaocertificado.aspx*
// @match        http://*.sigeduca.seduc.mt.gov.br/ged/hwgedemissaocertificado.aspx*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=gov.br
// @grant        none
// @run-at       document-end
// ==/UserScript==

/*
 * Projeto: SIGEDUCA - Baixar Certificados em HTML
 * Repositório: https://github.com/davidraigo/sigeduca-baixar-certificados-html
 * Autor: @davidraigo
 * Licença: MIT
 *
 * Funcionalidades:
 * - Consulta cada código de aluno na tela Emissão de Certificado de Conclusão do Ensino Médio (hwgedemissaocertificado.aspx)
 * - Detecta automaticamente o botão ativo de Impressão (#vIMPRIMIR_0001) ou Reimpressão (#vREIMPRIMIR_0001)
 * - Intercepta temporariamente window.open (com fallback em XMLHttpRequest) para capturar a URL criptografada de hwgedhistcertificado.aspx sem abrir popup ou diálogo de impressão
 * - Faz o primeiro e único GET no certificado, extrai #HTML, embute Tema_GED.css, estilos @page landscape e imagens (brasões e marca d'água) em Base64
 * - Salva cada arquivo em HTML puro (Quirks Mode) como "CODIGO - NOME.html"
 * - Suporta carimbos opcionais de Diretor(a) e Secretário(a) (desativados por padrão; mesma chave de localStorage do script de históricos)
 */

(function () {
    "use strict";

    const STORAGE_KEY = "sige_fila_certificados_html_v1";
    const CARIMBOS_KEY = "sige_carimbos_html_v1";

    let paused = false;
    let cancelled = false;
    let executando = false;
    let lista = [];
    let index = 0;
    let painelAberto = true;
    let carimbosAberto = false;
    let carimbosConfig = { ativo: false, diretor: "", secretario: "" };
    let resultados = { ok: 0, erro: [] };

    // Cache em memória para recursos estáticos (Tema_GED.css, Brasao_de_Mato_Grosso.png, BRASAO.jpg, selo_nacional.gif)
    const imageCache = new Map();
    const cssCache = new Map();

    function salvarEstado() {
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ lista, index }));
        } catch (_) {}
    }

    function carregarEstado() {
        try {
            const raw = sessionStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const data = JSON.parse(raw);
            if (Array.isArray(data.lista) && typeof data.index === "number") {
                lista = data.lista;
                index = data.index;
            }
        } catch (_) {}
    }

    function salvarCarimbos() {
        try {
            localStorage.setItem(CARIMBOS_KEY, JSON.stringify(carimbosConfig));
        } catch (_) {}
    }

    function carregarCarimbos() {
        try {
            const raw = localStorage.getItem(CARIMBOS_KEY);
            if (!raw) return;
            const data = JSON.parse(raw);
            if (data && typeof data === "object") {
                carimbosConfig = {
                    ativo: Boolean(data.ativo),
                    diretor: typeof data.diretor === "string" ? data.diretor : "",
                    secretario: typeof data.secretario === "string" ? data.secretario : ""
                };
            }
        } catch (_) {}
    }

    function esperar(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function normalizarCodigo(valor) {
        const limpo = String(valor || "").replace(/\D/g, "");
        return limpo ? limpo.replace(/^0+/, "") || "0" : String(valor || "").trim();
    }

    function resolverUrl(url, base) {
        if (!url) return "";
        try {
            return new URL(url, base || window.location.href).href;
        } catch (_) {
            return String(url);
        }
    }

    function sanitizarNomeArquivo(texto) {
        return String(texto || "")
            .replace(/[\\/:*?"<>|]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    function escaparHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function obterTextoErroTela() {
        const ev = document.getElementById("gxErrorViewer");
        return ev ? ev.textContent.replace(/\s+/g, " ").trim() : "";
    }

    function extrairErroSigeduca(doc) {
        if (!doc) return "";
        const ev = doc.getElementById("gxErrorViewer");
        if (ev && ev.textContent.trim()) {
            return ev.textContent.replace(/\s+/g, " ").trim();
        }
        return "";
    }

    // Decodifica resposta respeitando UTF-8 / ISO-8859-1 para nunca quebrar acentos
    async function fetchHtml(url) {
        const resp = await fetch(url, {
            credentials: "same-origin",
            redirect: "follow",
            cache: "no-store"
        });

        if (!resp.ok) {
            throw new Error(`HTTP ${resp.status} ao acessar ${url}`);
        }

        const buffer = await resp.arrayBuffer();
        const ct = (resp.headers.get("content-type") || "").toLowerCase();
        let charset = "utf-8";
        const mHeader = ct.match(/charset\s*=\s*([^\s;]+)/i);
        if (mHeader) {
            charset = mHeader[1].replace(/["']/g, "").trim();
        } else {
            const headAscii = new TextDecoder("iso-8859-1").decode(buffer.slice(0, 1500));
            const mMeta = headAscii.match(/charset\s*=\s*["']?([a-z0-9_-]+)/i);
            if (mMeta) charset = mMeta[1].toLowerCase();
        }

        let html;
        try {
            html = new TextDecoder(charset).decode(buffer);
        } catch (_) {
            html = new TextDecoder("utf-8").decode(buffer);
        }

        const doc = new DOMParser().parseFromString(html, "text/html");
        return { html, doc, url: resp.url || url };
    }

    function dispararEventosCampo(el) {
        if (!el) return;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
        if (typeof el.onchange === "function") {
            try { el.onchange(); } catch (_) {}
        }
        if (typeof el.onblur === "function") {
            try { el.onblur(); } catch (_) {}
        }
    }

    function botaoImpressaoAtivo(el) {
        if (!el || el.disabled) return false;
        const src = String(el.getAttribute("src") || el.src || "");
        if (/printer_no/i.test(src)) return false;
        return /printer/i.test(src) || el.classList.contains("Link");
    }

    function obterBotaoImpressaoAtivo() {
        const btnImprimir = document.getElementById("vIMPRIMIR_0001");
        if (botaoImpressaoAtivo(btnImprimir)) {
            return { el: btnImprimir, modo: "impressão" };
        }
        const btnReimprimir = document.getElementById("vREIMPRIMIR_0001");
        if (botaoImpressaoAtivo(btnReimprimir)) {
            return { el: btnReimprimir, modo: "reimpressão" };
        }
        return null;
    }

    // Consulta o aluno usando os controles reais da tela hwgedemissaocertificado.aspx
    async function consultarAluno(codigo, dataEmissao) {
        const codStr = String(codigo).trim();
        const codNorm = normalizarCodigo(codStr);

        const inputCod = document.getElementById("vGEDALUCOD");
        const inputData = document.getElementById("vDATAEMISSAO");
        const btnConsultar = document.querySelector('input[name="BCONSULTAR"]');

        if (!inputCod || !btnConsultar) {
            throw new Error("Campos da tela de emissão não encontrados.");
        }

        if (inputData && dataEmissao && inputData.value.trim() !== dataEmissao.trim()) {
            inputData.value = dataEmissao.trim();
            dispararEventosCampo(inputData);
            await esperar(120);
        }

        const erroAnterior = obterTextoErroTela();

        inputCod.focus();
        inputCod.value = codStr;
        dispararEventosCampo(inputCod);
        await esperar(300);

        const ev = document.getElementById("gxErrorViewer");
        if (ev) ev.innerHTML = "";

        btnConsultar.click();

        const inicio = Date.now();
        const timeoutMs = 15000;

        while (Date.now() - inicio < timeoutMs) {
            if (cancelled || paused) {
                throw new Error("Operação interrompida.");
            }

            const row = document.getElementById("GriddetalhesContainerRow_0001");
            const spanCodRow = document.getElementById("span_vGERPESCODCHAR_0001");
            if (row && spanCodRow) {
                const codGrid = normalizarCodigo(spanCodRow.textContent);
                if (codGrid === codNorm) {
                    const spanNomRow = document.getElementById("span_vGERPESNOM_0001");
                    const spanNomCampo = document.getElementById("span_vGEDALUNOM");
                    const nomeRow = spanNomRow ? spanNomRow.textContent.replace(/\s+/g, " ").trim() : "";
                    const nomeCampo = spanNomCampo ? spanNomCampo.textContent.replace(/\s+/g, " ").trim() : "";
                    const nome = nomeRow || (/incorreto/i.test(nomeCampo) ? "" : nomeCampo);
                    return { codigo: spanCodRow.textContent.trim() || codStr, nome };
                }
            }

            const erroAtual = obterTextoErroTela();
            if (erroAtual && (erroAtual !== erroAnterior || Date.now() - inicio > 800)) {
                throw new Error(erroAtual);
            }

            if (Date.now() - inicio > 1800) {
                const spanNomCampo = document.getElementById("span_vGEDALUNOM");
                const txtNom = spanNomCampo ? spanNomCampo.textContent.trim() : "";
                if (!row && /valor informado incorreto/i.test(txtNom)) {
                    throw new Error("Aluno não encontrado ou sem certificado disponível.");
                }
            }

            await esperar(150);
        }

        throw new Error("Tempo esgotado ao consultar o aluno.");
    }

    function extrairUrlCertificadoDeTexto(texto) {
        if (!texto) return "";
        const m = String(texto).match(/hwgedhistcertificado\.aspx\?[^"'\\\s<>]+/i);
        if (!m) return "";
        const limpo = m[0]
            .replace(/\\u0026/gi, "&")
            .replace(/\\u002f/gi, "/")
            .replace(/\\\//g, "/")
            .replace(/&amp;/gi, "&");
        return resolverUrl(limpo, window.location.href);
    }

    // Intercepta window.open (e escuta XHR como fallback) ao clicar no botão ativo para capturar a URL sem abrir aba nem diálogo de impressão
    async function obterUrlCertificado() {
        const alvo = obterBotaoImpressaoAtivo();
        if (!alvo) {
            throw new Error("Botão de impressão/reimpressão indisponível para este aluno.");
        }

        const originalOpen = window.open;
        const originalXhrSend = XMLHttpRequest.prototype.send;
        let erroMonitorTimer = null;

        try {
            const urlCapturada = await new Promise((resolve, reject) => {
                let finalizado = false;
                const concluir = (fn, valor) => {
                    if (finalizado) return;
                    finalizado = true;
                    clearTimeout(timeoutId);
                    if (erroMonitorTimer) clearInterval(erroMonitorTimer);
                    fn(valor);
                };

                const timeoutId = setTimeout(() => {
                    concluir(reject, new Error("Tempo esgotado ao aguardar URL do certificado."));
                }, 15000);

                erroMonitorTimer = setInterval(() => {
                    if (cancelled || paused) {
                        concluir(reject, new Error("Operação interrompida."));
                        return;
                    }
                    const erro = obterTextoErroTela();
                    if (erro) {
                        concluir(reject, new Error(erro));
                    }
                }, 200);

                window.open = function (url, name, specs) {
                    const urlStr = url ? String(url) : "";
                    if (/hwgedhistcertificado\.aspx/i.test(urlStr)) {
                        concluir(resolve, resolverUrl(urlStr, window.location.href));
                        return {
                            closed: false,
                            focus() {},
                            close() {},
                            print() {},
                            document: { write() {}, close() {} }
                        };
                    }
                    return originalOpen.apply(this, arguments);
                };

                XMLHttpRequest.prototype.send = function () {
                    this.addEventListener("load", () => {
                        try {
                            const extraida = extrairUrlCertificadoDeTexto(this.responseText);
                            if (extraida) {
                                concluir(resolve, extraida);
                            }
                        } catch (_) {}
                    });
                    return originalXhrSend.apply(this, arguments);
                };

                const ev = document.getElementById("gxErrorViewer");
                if (ev) ev.innerHTML = "";

                alvo.el.click();
            });

            return { url: urlCapturada, modo: alvo.modo };
        } finally {
            window.open = originalOpen;
            XMLHttpRequest.prototype.send = originalXhrSend;
            if (erroMonitorTimer) clearInterval(erroMonitorTimer);
        }
    }

    // Detecta o MIME real da imagem pelos magic bytes
    function detectarMimeImagem(bytes) {
        if (!bytes || bytes.length < 4) return "";
        if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
        if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
        if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
        if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
        if (
            bytes.length >= 12 &&
            bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
            bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
        ) {
            return "image/webp";
        }
        return "";
    }

    async function imagemParaDataUrl(absUrl, usarCacheGlobal) {
        if (!absUrl || absUrl.startsWith("data:")) return absUrl;
        if (usarCacheGlobal && imageCache.has(absUrl)) return imageCache.get(absUrl);

        try {
            const resp = await fetch(absUrl, {
                credentials: "same-origin",
                cache: "no-store"
            });
            if (!resp.ok) return absUrl;

            const buffer = await resp.arrayBuffer();
            if (!buffer || buffer.byteLength === 0) return absUrl;

            const bytes = new Uint8Array(buffer);
            let mime = detectarMimeImagem(bytes);
            if (!mime) {
                const ct = (resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
                if (ct.startsWith("image/")) mime = ct;
            }
            if (!mime) {
                console.warn("[Certificados HTML] Recurso não é imagem:", absUrl);
                return absUrl;
            }

            const blob = new Blob([buffer], { type: mime });
            const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });

            if (usarCacheGlobal) {
                imageCache.set(absUrl, dataUrl);
            }
            return dataUrl;
        } catch (_) {
            return absUrl;
        }
    }

    // Coleta Tema_GED.css e todos os <style> (head e body) preservando @media print { @page { size: landscape; } }
    async function obterEstilosDocumento(doc, urlOrigem) {
        const partes = [];

        if (doc) {
            const links = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'));
            for (const link of links) {
                const href = link.getAttribute("href") || "";
                const absHref = resolverUrl(href, urlOrigem);
                if (!absHref) continue;

                if (cssCache.has(absHref)) {
                    partes.push(cssCache.get(absHref));
                    continue;
                }

                try {
                    const resp = await fetch(absHref, { credentials: "same-origin" });
                    if (resp.ok) {
                        const cssTexto = await resp.text();
                        cssCache.set(absHref, cssTexto);
                        partes.push(cssTexto);
                    }
                } catch (_) {}
            }

            const styles = Array.from(doc.querySelectorAll("style"));
            for (const st of styles) {
                if (st.textContent && st.textContent.trim()) {
                    partes.push(st.textContent);
                }
            }
        }

        let combinado = partes.join("\n\n");
        if (!/size\s*:\s*landscape/i.test(combinado)) {
            combinado += "\n\n@media print {\n  @page { size: landscape; }\n  @page :footer { display: none; }\n  @page :header { display: none; }\n}";
        }
        return combinado;
    }

    function formatarTextoCarimbo(texto) {
        return String(texto || "")
            .replace(/\r\n/g, "\n")
            .split("\n")
            .map((linha) => linha.trim())
            .filter((linha) => linha.length > 0);
    }

    function criarHtmlCarimbo(linhas) {
        return `<span style="white-space: pre-line; font-family: Arial, sans-serif; font-size: 11px; line-height: 1.25; display: inline-block; text-align: center; vertical-align: top;">${linhas.map(escaparHtml).join("<br>")}</span>`;
    }

    // Substitui rótulos "Diretor (a)" / "Secretário (a)" tanto em elementos folha quanto em nós de texto agrupados
    function aplicarCarimbosCertificado(contentEl, diretorTexto, secretarioTexto) {
        if (!contentEl) return;
        const linhasDiretor = formatarTextoCarimbo(diretorTexto);
        const linhasSecretario = formatarTextoCarimbo(secretarioTexto);
        if (!linhasDiretor.length && !linhasSecretario.length) return;

        let aplicouDiretor = false;
        let aplicouSecretario = false;

        const folhas = contentEl.querySelectorAll("span, td, p, div");
        for (const el of folhas) {
            if (el.querySelector("span, td, p, div, table")) continue;
            const txt = (el.textContent || "").replace(/\s+/g, " ").trim();

            if (!aplicouDiretor && linhasDiretor.length && /^Diretor\s*\(a\)(?:\s+Escolar)?$/i.test(txt)) {
                el.innerHTML = criarHtmlCarimbo(linhasDiretor);
                aplicouDiretor = true;
            } else if (!aplicouSecretario && linhasSecretario.length && /^Secret[áa]rio\s*\(a\)(?:\s+Escolar)?$/i.test(txt)) {
                el.innerHTML = criarHtmlCarimbo(linhasSecretario);
                aplicouSecretario = true;
            }
        }

        if ((linhasDiretor.length && !aplicouDiretor) || (linhasSecretario.length && !aplicouSecretario)) {
            const walker = document.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT);
            const nos = [];
            while (walker.nextNode()) nos.push(walker.currentNode);

            for (const no of nos) {
                const txt = no.nodeValue || "";
                const temDir = !aplicouDiretor && linhasDiretor.length && /Diretor\s*\(a\)(?:\s+Escolar)?/i.test(txt);
                const temSec = !aplicouSecretario && linhasSecretario.length && /Secret[áa]rio\s*\(a\)(?:\s+Escolar)?/i.test(txt);
                if (!temDir && !temSec) continue;

                let novoHtml = escaparHtml(txt);
                if (temSec) {
                    novoHtml = novoHtml.replace(/Secret[áa]rio\s*\(a\)(?:\s+Escolar)?/i, criarHtmlCarimbo(linhasSecretario));
                    aplicouSecretario = true;
                }
                if (temDir) {
                    novoHtml = novoHtml.replace(/Diretor\s*\(a\)(?:\s+Escolar)?/i, criarHtmlCarimbo(linhasDiretor));
                    aplicouDiretor = true;
                }

                const wrapper = document.createElement("span");
                wrapper.innerHTML = novoHtml;
                if (no.parentNode) {
                    no.parentNode.replaceChild(wrapper, no);
                }
            }
        }
    }

    async function embutirBackgroundsInline(containerEl, urlOrigem) {
        const comBgAttr = Array.from(containerEl.querySelectorAll("[background]"));
        for (const el of comBgAttr) {
            const bg = el.getAttribute("background") || "";
            if (!bg || bg.startsWith("data:")) continue;
            const absUrl = resolverUrl(bg, urlOrigem);
            const dataUrl = await imagemParaDataUrl(absUrl, true);
            el.setAttribute("background", dataUrl);
        }

        const comStyle = Array.from(containerEl.querySelectorAll('[style*="background" i]'));
        for (const el of comStyle) {
            const styleStr = el.getAttribute("style") || "";
            if (!/url\(/i.test(styleStr)) continue;
            const matches = Array.from(styleStr.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi));
            let novoStyle = styleStr;
            for (const m of matches) {
                const rawUrl = (m[2] || "").trim();
                if (!rawUrl || rawUrl.startsWith("data:")) continue;
                const absUrl = resolverUrl(rawUrl, urlOrigem);
                const dataUrl = await imagemParaDataUrl(absUrl, true);
                novoStyle = novoStyle.replace(m[0], `url("${dataUrl}")`);
            }
            if (novoStyle !== styleStr) {
                el.setAttribute("style", novoStyle);
            }
        }
    }

    function extrairNomeDoCertificado(contentEl) {
        if (!contentEl) return "";
        const texto = (contentEl.textContent || "").replace(/\s+/g, " ");
        const m = texto.match(/certifica\s+que\s+([^,]+?),/i);
        return m ? m[1].trim() : "";
    }

    // Monta HTML puro sem <!DOCTYPE html> para preservar o Quirks Mode original do SIGEDUCA
    async function gerarHtmlPuroCertificado(docOriginal, contentOriginal, urlOrigem, titulo, carimbos) {
        const estilosCss = await obterEstilosDocumento(docOriginal, urlOrigem);
        const clone = contentOriginal.cloneNode(true);

        clone.querySelectorAll("script").forEach((s) => s.remove());
        clone.querySelectorAll("style").forEach((s) => s.remove());

        if (carimbos && carimbos.ativo) {
            aplicarCarimbosCertificado(clone, carimbos.diretor, carimbos.secretario);
        }

        const imgs = Array.from(clone.querySelectorAll("img"));
        if (imgs.length > 0) {
            await Promise.all(
                imgs.map(async (img) => {
                    const srcRaw = (img.getAttribute("src") || "").trim();
                    const savedUrl = (img.getAttribute("_fcksavedurl") || "").trim();
                    const refUrl = srcRaw || savedUrl;
                    if (!refUrl) return;

                    const absUrl = resolverUrl(refUrl, urlOrigem);
                    if (!absUrl) return;

                    const dataUrl = await imagemParaDataUrl(absUrl, true);
                    img.setAttribute("src", dataUrl);
                    img.removeAttribute("_fcksavedurl");
                })
            );
        }

        await embutirBackgroundsInline(clone, urlOrigem);

        return `<html>
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<title>${escaparHtml(titulo)}</title>
<style>
${estilosCss}
</style>
</head>
<body class="Form">
${clone.outerHTML}
</body>
</html>`;
    }

    function baixarHtmlImediato(nomeArquivo, conteudoHtml) {
        const blob = new Blob([conteudoHtml], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = nomeArquivo;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        // Mantém o Blob vivo por 60s para Firefox/Chrome concluir o download sem falha
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // --- Interface com identidade visual SEDUC-MT / SIGEDUCA ---
    function injetarEstilosPainel() {
        if (document.getElementById("sige-cert-styles")) return;
        const style = document.createElement("style");
        style.id = "sige-cert-styles";
        style.textContent = `
            .sige-cert-panel {
                position: fixed;
                bottom: 14px;
                left: 14px;
                width: 300px;
                background: #f4f5f7;
                border: 1px solid #bec9cf;
                border-radius: 8px;
                overflow: hidden;
                z-index: 999999;
                font-family: 'Calibri', 'Segoe UI', Arial, Helvetica, sans-serif;
                font-size: 13px;
                color: #212529;
                box-shadow: 0 6px 20px rgba(0, 4, 68, 0.22);
                box-sizing: border-box;
            }
            .sige-cert-panel *, .sige-cert-panel *::before, .sige-cert-panel *::after {
                box-sizing: border-box;
            }
            .sige-cert-header {
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 9px 11px;
                background: linear-gradient(90deg, #000444 0%, #1d357f 40%, #1d357f 60%, #000444 100%);
                border-bottom: 3px solid #0071bb;
                color: #ffffff;
                user-select: none;
            }
            .sige-cert-header:hover {
                background: linear-gradient(90deg, #000444 0%, #152e75 40%, #152e75 60%, #000444 100%);
            }
            .sige-cert-title-group {
                display: flex;
                align-items: center;
                gap: 7px;
                min-width: 0;
            }
            .sige-cert-icon {
                width: 18px;
                height: 18px;
                flex-shrink: 0;
                display: block;
            }
            .sige-cert-title {
                font-size: 12px;
                font-weight: 700;
                letter-spacing: 0.6px;
                text-transform: uppercase;
                line-height: 1.15;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .sige-cert-subtitle {
                font-size: 10px;
                font-weight: 400;
                color: #d0d7df;
                letter-spacing: 0.3px;
                line-height: 1.15;
            }
            .sige-cert-toggle {
                font-size: 11px;
                color: #ffffff;
                background: rgba(255, 255, 255, 0.14);
                border: 1px solid rgba(255, 255, 255, 0.25);
                border-radius: 4px;
                padding: 2px 6px;
                line-height: 1.2;
                flex-shrink: 0;
            }
            .sige-cert-body {
                padding: 10px;
                background: #f4f5f7;
            }
            .sige-cert-label-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                margin-bottom: 4px;
            }
            .sige-cert-label {
                font-size: 11px;
                font-weight: 700;
                color: #1d357f;
                text-transform: uppercase;
                letter-spacing: 0.4px;
            }
            .sige-cert-badge {
                font-size: 10px;
                font-weight: 600;
                color: #1d357f;
                background: #d0d7df;
                padding: 1px 6px;
                border-radius: 10px;
            }
            .sige-cert-textarea,
            .sige-cert-input {
                width: 100%;
                padding: 6px 8px;
                font-family: Consolas, 'Courier New', monospace;
                font-size: 12px;
                color: #212529;
                background: #ffffff;
                border: 1px solid #bec9cf;
                border-radius: 5px;
                outline: none;
                transition: border-color 0.15s ease, box-shadow 0.15s ease;
            }
            .sige-cert-textarea {
                height: 76px;
                resize: vertical;
            }
            .sige-cert-textarea:focus,
            .sige-cert-input:focus {
                border-color: #0071bb;
                box-shadow: 0 0 0 2px rgba(0, 113, 187, 0.18);
            }
            .sige-cert-field {
                display: flex;
                flex-direction: column;
                gap: 3px;
                margin-top: 8px;
            }
            .sige-cert-field-label {
                font-size: 10px;
                font-weight: 700;
                color: #505050;
                text-transform: uppercase;
                letter-spacing: 0.3px;
            }
            .sige-cert-primary-wrap {
                display: flex;
                justify-content: center;
                margin: 10px 0 7px;
            }
            .sige-cert-actions {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px;
            }
            .sige-cert-btn {
                padding: 6px 8px;
                font-family: inherit;
                font-size: 11px;
                font-weight: 700;
                letter-spacing: 0.3px;
                border-radius: 5px;
                cursor: pointer;
                transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
                border: 1px solid #bec9cf;
                background: #ffffff;
                color: #1d357f;
            }
            .sige-cert-btn:hover {
                background: #d0d7df;
                border-color: #818e94;
            }
            .sige-cert-btn:active {
                transform: translateY(0.5px);
            }
            .sige-cert-btn-primary {
                padding: 9px 24px;
                font-size: 12px;
                text-transform: uppercase;
                letter-spacing: 0.6px;
                background: #1d357f;
                border-color: #152e75;
                color: #ffffff;
                min-width: 185px;
            }
            .sige-cert-btn-primary:hover {
                background: #0071bb;
                border-color: #005b96;
                color: #ffffff;
            }
            .sige-cert-status-box {
                margin-top: 8px;
                padding: 6px 8px;
                background: #ffffff;
                border: 1px solid #d0d7df;
                border-left: 3px solid #0071bb;
                border-radius: 4px;
            }
            .sige-cert-progress-track {
                width: 100%;
                height: 5px;
                background: #d0d7df;
                border-radius: 3px;
                overflow: hidden;
                margin-bottom: 5px;
                display: none;
            }
            .sige-cert-progress-fill {
                height: 100%;
                width: 0%;
                background: #0071bb;
                transition: width 0.2s ease;
            }
            .sige-cert-status-text {
                font-weight: 700;
                font-size: 11px;
                color: #1d357f;
                word-break: break-word;
                min-height: 15px;
            }
            .sige-cert-last-file {
                margin-top: 2px;
                font-size: 10px;
                color: #505050;
                word-break: break-word;
            }
            .sige-cert-stamp-box {
                margin-top: 8px;
                background: #eef2f6;
                border: 1px solid #d0d7df;
                border-radius: 5px;
                overflow: hidden;
            }
            .sige-cert-stamp-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 6px;
                padding: 5px 8px;
            }
            .sige-cert-stamp-check {
                display: flex;
                align-items: center;
                gap: 5px;
                font-size: 11px;
                font-weight: 700;
                color: #1d357f;
                cursor: pointer;
                user-select: none;
            }
            .sige-cert-stamp-check input[type="checkbox"] {
                margin: 0;
                accent-color: #1d357f;
                cursor: pointer;
            }
            .sige-cert-stamp-toggle {
                background: #ffffff;
                border: 1px solid #bec9cf;
                border-radius: 4px;
                padding: 2px 7px;
                font-family: inherit;
                font-size: 10px;
                font-weight: 700;
                color: #1d357f;
                cursor: pointer;
                white-space: nowrap;
            }
            .sige-cert-stamp-toggle:hover {
                background: #d0d7df;
            }
            .sige-cert-stamp-drawer {
                display: none;
                padding: 7px 8px 8px;
                border-top: 1px solid #d0d7df;
                background: #f9fafb;
            }
            .sige-cert-stamp-drawer .sige-cert-textarea {
                height: 54px;
                font-family: inherit;
                font-size: 11px;
                margin-bottom: 6px;
            }
            .sige-cert-stamp-save {
                width: 100%;
                padding: 5px 8px;
                font-size: 11px;
            }
            .sige-cert-stamp-hint {
                font-size: 10px;
                color: #505050;
                margin-bottom: 5px;
            }
        `;
        document.head.appendChild(style);
    }

    carregarEstado();
    carregarCarimbos();
    injetarEstilosPainel();

    const painel = document.createElement("div");
    painel.className = "sige-cert-panel";

    painel.innerHTML = `
        <div id="cabecalhoPainelCert" class="sige-cert-header" title="Clique para minimizar ou expandir">
            <div class="sige-cert-title-group">
                <svg class="sige-cert-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="12" cy="8" r="6"></circle>
                    <path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"></path>
                </svg>
                <div>
                    <div class="sige-cert-title">Download de Certificados</div>
                    <div class="sige-cert-subtitle">SIGEDUCA • SEDUC-MT • v1.0.0</div>
                </div>
            </div>
            <span id="toggleIconPainelCert" class="sige-cert-toggle">▼</span>
        </div>
        <div id="conteudoPainelCert" class="sige-cert-body">
            <div class="sige-cert-label-row">
                <label for="listaAlunosCert" class="sige-cert-label">Códigos dos alunos</label>
                <span id="contadorCodigosCert" class="sige-cert-badge">0 itens</span>
            </div>
            <textarea id="listaAlunosCert" class="sige-cert-textarea" placeholder="Cole um código por linha, vírgula ou espaço..."></textarea>

            <div class="sige-cert-field">
                <label for="txtDataEmissaoCert" class="sige-cert-field-label">Data de emissão (sincronizada com a tela)</label>
                <input id="txtDataEmissaoCert" type="text" class="sige-cert-input" maxlength="10" placeholder="DD/MM/AAAA">
            </div>

            <div class="sige-cert-stamp-box">
                <div class="sige-cert-stamp-bar">
                    <label class="sige-cert-stamp-check" title="Insere os dados de Diretor(a) e Secretário(a) no rodapé de cada certificado">
                        <input id="chkImprimirCarimbosCert" type="checkbox">
                        Imprimir carimbos
                    </label>
                    <button id="btnToggleCarimbosCert" type="button" class="sige-cert-stamp-toggle">Configurar ▾</button>
                </div>
                <div id="gavetaCarimbosCert" class="sige-cert-stamp-drawer">
                    <div class="sige-cert-stamp-hint">Cole os dados uma vez — ficam salvos neste navegador.</div>
                    <label for="txtCarimboDiretorCert" class="sige-cert-field-label">Diretor(a)</label>
                    <textarea id="txtCarimboDiretorCert" class="sige-cert-textarea" placeholder="Nome&#10;Diretor(a) Escolar&#10;Portaria nº ...&#10;Matrícula: ..."></textarea>
                    <label for="txtCarimboSecretarioCert" class="sige-cert-field-label">Secretário(a)</label>
                    <textarea id="txtCarimboSecretarioCert" class="sige-cert-textarea" placeholder="Nome&#10;Secretário(a) Escolar&#10;Portaria ...&#10;Matrícula: ..."></textarea>
                    <button id="btnSalvarCarimbosCert" type="button" class="sige-cert-btn sige-cert-stamp-save">Salvar e recolher</button>
                </div>
            </div>

            <div class="sige-cert-primary-wrap">
                <button id="btnIniciarCert" class="sige-cert-btn sige-cert-btn-primary">Iniciar Downloads</button>
            </div>

            <div class="sige-cert-actions">
                <button id="btnPausarCert" class="sige-cert-btn">Pausar</button>
                <button id="btnContinuarCert" class="sige-cert-btn">Continuar</button>
            </div>

            <div class="sige-cert-status-box">
                <div id="barraProgressoWrapCert" class="sige-cert-progress-track">
                    <div id="barraProgressoFillCert" class="sige-cert-progress-fill"></div>
                </div>
                <div id="statusCert" class="sige-cert-status-text">Pronto para iniciar.</div>
                <div id="ultimoArquivoBoxCert" class="sige-cert-last-file"></div>
            </div>
        </div>
    `;
    document.body.appendChild(painel);

    const campoLista = document.getElementById("listaAlunosCert");
    const campoDataEmissao = document.getElementById("txtDataEmissaoCert");
    const inputDataPagina = document.getElementById("vDATAEMISSAO");

    if (inputDataPagina && inputDataPagina.value) {
        campoDataEmissao.value = inputDataPagina.value.trim();
        inputDataPagina.addEventListener("change", () => {
            campoDataEmissao.value = inputDataPagina.value.trim();
        });
    }

    campoDataEmissao.addEventListener("change", () => {
        const elData = document.getElementById("vDATAEMISSAO");
        if (elData && campoDataEmissao.value.trim()) {
            elData.value = campoDataEmissao.value.trim();
            dispararEventosCampo(elData);
        }
    });

    function atualizarContadorCodigos() {
        const badge = document.getElementById("contadorCodigosCert");
        if (!badge || !campoLista) return;
        const qtd = (campoLista.value || "")
            .split(/[\n,;\s]+/)
            .map((item) => item.trim())
            .filter((item) => item.length > 0).length;
        badge.innerText = qtd === 1 ? "1 item" : `${qtd} itens`;
    }

    function atualizarProgresso(atual, total) {
        const wrap = document.getElementById("barraProgressoWrapCert");
        const fill = document.getElementById("barraProgressoFillCert");
        if (!wrap || !fill) return;
        if (!total || total <= 0) {
            wrap.style.display = "none";
            fill.style.width = "0%";
            return;
        }
        wrap.style.display = "block";
        const pct = Math.max(0, Math.min(100, Math.round((atual / total) * 100)));
        fill.style.width = `${pct}%`;
    }

    function log(msg) {
        const el = document.getElementById("statusCert");
        if (el) el.innerText = msg;
    }

    function setUltimoArquivo(nome) {
        const box = document.getElementById("ultimoArquivoBoxCert");
        if (box) box.innerText = nome ? `Último: ${nome}` : "";
    }

    campoLista.addEventListener("input", atualizarContadorCodigos);

    const chkCarimbos = document.getElementById("chkImprimirCarimbosCert");
    const btnToggleCarimbos = document.getElementById("btnToggleCarimbosCert");
    const gavetaCarimbos = document.getElementById("gavetaCarimbosCert");
    const txtCarimboDiretor = document.getElementById("txtCarimboDiretorCert");
    const txtCarimboSecretario = document.getElementById("txtCarimboSecretarioCert");
    const btnSalvarCarimbos = document.getElementById("btnSalvarCarimbosCert");

    function atualizarBotaoCarimbos() {
        if (!btnToggleCarimbos) return;
        const temDados =
            formatarTextoCarimbo(carimbosConfig.diretor).length > 0 ||
            formatarTextoCarimbo(carimbosConfig.secretario).length > 0;
        if (carimbosAberto) {
            btnToggleCarimbos.innerText = "Fechar ▴";
        } else {
            btnToggleCarimbos.innerText = temDados ? "Editar ▾" : "Configurar ▾";
        }
    }

    function definirGavetaCarimbos(aberto) {
        carimbosAberto = Boolean(aberto);
        if (gavetaCarimbos) gavetaCarimbos.style.display = carimbosAberto ? "block" : "none";
        atualizarBotaoCarimbos();
    }

    chkCarimbos.checked = carimbosConfig.ativo;
    txtCarimboDiretor.value = carimbosConfig.diretor;
    txtCarimboSecretario.value = carimbosConfig.secretario;
    atualizarBotaoCarimbos();

    chkCarimbos.addEventListener("change", () => {
        carimbosConfig.ativo = chkCarimbos.checked;
        salvarCarimbos();
        const temDados =
            formatarTextoCarimbo(carimbosConfig.diretor).length > 0 ||
            formatarTextoCarimbo(carimbosConfig.secretario).length > 0;
        if (carimbosConfig.ativo && !temDados) {
            definirGavetaCarimbos(true);
            log("Cole os dados do diretor e secretário e salve.");
        }
    });

    btnToggleCarimbos.addEventListener("click", () => {
        definirGavetaCarimbos(!carimbosAberto);
    });

    const sincronizarCarimbos = () => {
        carimbosConfig.diretor = txtCarimboDiretor.value;
        carimbosConfig.secretario = txtCarimboSecretario.value;
        salvarCarimbos();
        atualizarBotaoCarimbos();
    };
    txtCarimboDiretor.addEventListener("input", sincronizarCarimbos);
    txtCarimboSecretario.addEventListener("input", sincronizarCarimbos);

    btnSalvarCarimbos.addEventListener("click", () => {
        sincronizarCarimbos();
        const temDados =
            formatarTextoCarimbo(carimbosConfig.diretor).length > 0 ||
            formatarTextoCarimbo(carimbosConfig.secretario).length > 0;
        if (temDados && !chkCarimbos.checked) {
            chkCarimbos.checked = true;
            carimbosConfig.ativo = true;
            salvarCarimbos();
        }
        definirGavetaCarimbos(false);
        log(temDados ? "Carimbos salvos." : "Campos de carimbo vazios.");
    });

    if (lista.length > 0) {
        campoLista.value = lista.join("\n");
        atualizarProgresso(index, lista.length);
        log(`Fila salva (${index}/${lista.length}).`);
    }
    atualizarContadorCodigos();

    document.getElementById("cabecalhoPainelCert").onclick = function () {
        const conteudo = document.getElementById("conteudoPainelCert");
        const toggle = document.getElementById("toggleIconPainelCert");
        painelAberto = !painelAberto;
        conteudo.style.display = painelAberto ? "block" : "none";
        if (toggle) toggle.innerText = painelAberto ? "▼" : "▲";
    };

    async function executarLoop() {
        if (executando) return;
        executando = true;

        try {
            while (index < lista.length) {
                if (cancelled) {
                    log("Cancelado.");
                    break;
                }
                if (paused) {
                    log(`Pausado (${index + 1}/${lista.length}).`);
                    break;
                }

                const codigo = lista[index];
                const dataEmissao = campoDataEmissao.value.trim();

                salvarEstado();
                atualizarProgresso(index, lista.length);
                log(`(${index + 1}/${lista.length}) Consultando aluno ${codigo}...`);

                try {
                    const aluno = await consultarAluno(codigo, dataEmissao);
                    if (cancelled || paused) break;

                    log(`(${index + 1}/${lista.length}) Gerando certificado de ${codigo}...`);
                    const { url: urlCert, modo } = await obterUrlCertificado();
                    if (cancelled || paused) break;

                    const respCert = await fetchHtml(urlCert);
                    const contentEl = respCert.doc.getElementById("HTML");
                    if (!contentEl || contentEl.textContent.trim().length < 100) {
                        const erroDoc = extrairErroSigeduca(respCert.doc);
                        throw new Error(
                            erroDoc || "Conteúdo do certificado não encontrado (sessão expirada ou erro na emissão)."
                        );
                    }

                    const codLimpo = sanitizarNomeArquivo(aluno.codigo || codigo);
                    const nomeExtraido = aluno.nome || extrairNomeDoCertificado(contentEl);
                    const nomeLimpo = sanitizarNomeArquivo(nomeExtraido);
                    const titulo = nomeLimpo ? `${codLimpo} - ${nomeLimpo}` : codLimpo;
                    const nomeArquivo = `${titulo}.html`;

                    log(`(${index + 1}/${lista.length}) Salvando ${nomeArquivo} (${modo})...`);
                    const htmlPuro = await gerarHtmlPuroCertificado(
                        respCert.doc,
                        contentEl,
                        respCert.url,
                        titulo,
                        carimbosConfig
                    );
                    baixarHtmlImediato(nomeArquivo, htmlPuro);

                    resultados.ok++;
                    setUltimoArquivo(nomeArquivo);
                    console.log(`[Certificados HTML] OK (${modo}): ${nomeArquivo}`);
                } catch (err) {
                    console.error(`[Certificados HTML] Falha em ${codigo}:`, err);
                    resultados.erro.push(codigo);
                    log(`Falha em ${codigo}: ${err.message}`);
                }

                index++;
                salvarEstado();
                atualizarProgresso(index, lista.length);

                // Pausa para o navegador enfileirar o download e o estado GeneXus estabilizar
                if (index < lista.length && !cancelled && !paused) {
                    await esperar(450);
                }
            }

            if (index >= lista.length && !cancelled && !paused) {
                try {
                    sessionStorage.removeItem(STORAGE_KEY);
                } catch (_) {}
                const falhas = resultados.erro.length ? ` | Falhas: ${resultados.erro.join(", ")}` : "";
                log(`Concluído! Baixados: ${resultados.ok}${falhas}`);
            }
        } finally {
            executando = false;
        }
    }

    document.getElementById("btnIniciarCert").onclick = function () {
        const texto = campoLista.value || "";
        lista = texto
            .split(/[\n,;\s]+/)
            .map((item) => item.trim())
            .filter((item) => item.length > 0);

        if (!lista.length) {
            alert("Nenhum código de aluno encontrado.");
            return;
        }

        cancelled = false;
        paused = false;
        index = 0;
        resultados = { ok: 0, erro: [] };
        salvarEstado();
        executarLoop();
    };

    document.getElementById("btnPausarCert").onclick = function () {
        paused = true;
        log("Pausando...");
    };

    document.getElementById("btnContinuarCert").onclick = function () {
        if (cancelled) return;
        paused = false;
        executarLoop();
    };
})();
