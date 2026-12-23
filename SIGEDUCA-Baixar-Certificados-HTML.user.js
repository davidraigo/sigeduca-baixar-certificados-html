// ==UserScript==
// @name         SIGEDUCA - Baixar Certificados em PDF/HTML
// @namespace    https://github.com/davidraigo/sigeduca-baixar-certificados-html
// @version      2.0.2
// @description  Baixa em lote os certificados de conclusão do Ensino Médio no SIGEDUCA-MT diretamente em PDF vetorial (2 páginas A4 paisagem sem cortes) ou em HTML corrigido (2 páginas A4 paisagem em escala 100%).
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
// @require      https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js
// @icon         https://www.google.com/s2/favicons?sz=64&domain=gov.br
// @grant        none
// @run-at       document-end
// ==/UserScript==

/*
 * Projeto: SIGEDUCA - Baixar Certificados em PDF/HTML
 * Repositório: https://github.com/davidraigo/sigeduca-baixar-certificados-html
 * Autor: @davidraigo
 * Licença: MIT
 *
 * Funcionalidades:
 * - Consulta cada código de aluno na tela Emissão de Certificado de Conclusão do Ensino Médio (hwgedemissaocertificado.aspx)
 * - Aciona exclusivamente o botão de Impressão (#vIMPRIMIR_0001) com blindagem contra emissão dupla, pulando alunos disponíveis apenas via reimpressão sem sair da tela
 * - Intercepta temporariamente window.open (com fallback em XMLHttpRequest) para capturar a URL criptografada de hwgedhistcertificado.aspx sem abrir popup ou diálogo de impressão
 * - Faz o primeiro e único GET no certificado, extrai os dados estruturados de #HTML e embute imagens (brasões e marca d'água) em Base64
 * - Salva diretamente em PDF vetorial com exatamente 2 páginas A4 paisagem (frente e verso completos, sem cortes) usando jsPDF
 * - Opcionalmente salva em HTML corrigido (2 páginas A4 paisagem em escala 100%, sem a quebra de tfoot do Chrome)
 * - Suporta carimbos opcionais de Diretor(a) e Secretário(a) (desativados por padrão; mesma chave de localStorage do script de históricos)
 */

(function () {
    "use strict";

    // Guarda contra dupla instância do script na mesma aba (ex.: v1.0.0 e v2.x ativas simultaneamente)
    if (window.__sigeCertScriptAtivo || document.getElementById("cabecalhoPainelCert")) {
        console.warn("[Certificados] Instância duplicada detectada e ignorada.");
        return;
    }
    window.__sigeCertScriptAtivo = true;

    const STORAGE_KEY = "sige_fila_certificados_html_v1";
    const CARIMBOS_KEY = "sige_carimbos_html_v1";
    const FORMATO_KEY = "sige_cert_formato_v1";

    let paused = false;
    let cancelled = false;
    let executando = false;
    let lista = [];
    let index = 0;
    let painelAberto = true;
    let carimbosAberto = false;
    let formatoSaida = "pdf";
    let carimbosConfig = { ativo: false, diretor: "", secretario: "" };
    let resultados = { ok: 0, erro: [] };

    const controleXhr = {
        aguardandoConsulta: false,
        consultaConcluida: false,
        janelaEmissaoAtiva: false,
        emissoesEnviadas: 0,
        emissaoConcluida: false,
        onUrlCapturada: null
    };

    // Cache em memória para recursos estáticos e imagens processadas em canvas
    const imageCache = new Map();
    const cssCache = new Map();
    const pngConvertCache = new Map();
    const watermarkCache = new Map();

    function salvarFormato() {
        try {
            localStorage.setItem(FORMATO_KEY, formatoSaida);
        } catch (_) {}
    }

    function carregarFormato() {
        try {
            const val = localStorage.getItem(FORMATO_KEY);
            if (val === "pdf" || val === "html") {
                formatoSaida = val;
            }
        } catch (_) {}
    }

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
        return null;
    }

    function obterListaCodigosUnicos(texto) {
        const vistos = new Set();
        const saida = [];
        for (const item of String(texto || "").split(/[\n,;\s]+/)) {
            const limpo = item.trim();
            if (!limpo) continue;
            const norm = normalizarCodigo(limpo);
            if (vistos.has(norm)) continue;
            vistos.add(norm);
            saida.push(limpo);
        }
        return saida;
    }

    function bodyParaTextoDebug(body) {
        if (!body) return "";
        if (typeof body === "string") return body;
        if (body instanceof URLSearchParams) return body.toString();
        if (typeof FormData !== "undefined" && body instanceof FormData) {
            try {
                return Array.from(body.entries())
                    .map(([k, v]) => `${k}=${typeof v === "string" ? v : "[blob]"}`)
                    .join("&");
            } catch (_) {
                return "[FormData]";
            }
        }
        try {
            return String(body);
        } catch (_) {
            return "";
        }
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

        // Se a grid já exibe este mesmo aluno e a data já confere, evita reenviar BCONSULTAR
        const dataTela = inputData ? inputData.value.trim() : "";
        const dataDesejada = dataEmissao ? dataEmissao.trim() : dataTela;
        const rowAtual = document.getElementById("GriddetalhesContainerRow_0001");
        const spanCodAtual = document.getElementById("span_vGERPESCODCHAR_0001");
        const temBotaoLinha = Boolean(
            document.getElementById("vIMPRIMIR_0001") || document.getElementById("vREIMPRIMIR_0001")
        );
        if (
            rowAtual &&
            spanCodAtual &&
            temBotaoLinha &&
            normalizarCodigo(spanCodAtual.textContent) === codNorm &&
            (!dataDesejada || dataTela === dataDesejada)
        ) {
            const spanNomRow = document.getElementById("span_vGERPESNOM_0001");
            const spanNomCampo = document.getElementById("span_vGEDALUNOM");
            const nomeRow = spanNomRow ? spanNomRow.textContent.replace(/\s+/g, " ").trim() : "";
            const nomeCampo = spanNomCampo ? spanNomCampo.textContent.replace(/\s+/g, " ").trim() : "";
            const nome = nomeRow || (/incorreto/i.test(nomeCampo) ? "" : nomeCampo);
            await esperar(150);
            return { codigo: spanCodAtual.textContent.trim() || codStr, nome };
        }

        if (inputData && dataDesejada && inputData.value.trim() !== dataDesejada) {
            inputData.value = dataDesejada;
            dispararEventosCampo(inputData);
            await esperar(120);
        }

        const erroAnterior = obterTextoErroTela();

        controleXhr.janelaEmissaoAtiva = false;
        controleXhr.aguardandoConsulta = true;
        controleXhr.consultaConcluida = false;

        inputCod.focus();
        inputCod.value = codStr;
        dispararEventosCampo(inputCod);
        await esperar(300);

        const ev = document.getElementById("gxErrorViewer");
        if (ev) ev.innerHTML = "";

        btnConsultar.click();

        const inicio = Date.now();
        const timeoutMs = 15000;

        try {
            while (Date.now() - inicio < timeoutMs) {
                if (cancelled || paused) {
                    throw new Error("Operação interrompida.");
                }

                const row = document.getElementById("GriddetalhesContainerRow_0001");
                const spanCodRow = document.getElementById("span_vGERPESCODCHAR_0001");
                if (row && spanCodRow) {
                    const codGrid = normalizarCodigo(spanCodRow.textContent);
                    const consultaPronta = controleXhr.consultaConcluida || Date.now() - inicio > 1200;
                    if (codGrid === codNorm && consultaPronta) {
                        const spanNomRow = document.getElementById("span_vGERPESNOM_0001");
                        const spanNomCampo = document.getElementById("span_vGEDALUNOM");
                        const nomeRow = spanNomRow ? spanNomRow.textContent.replace(/\s+/g, " ").trim() : "";
                        const nomeCampo = spanNomCampo ? spanNomCampo.textContent.replace(/\s+/g, " ").trim() : "";
                        const nome = nomeRow || (/incorreto/i.test(nomeCampo) ? "" : nomeCampo);
                        await esperar(200);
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
        } finally {
            controleXhr.aguardandoConsulta = false;
        }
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

    // Clica SOMENTE em #vIMPRIMIR_0001 (nunca em #vREIMPRIMIR_0001), bloqueando submit nativo do form e qualquer POST duplicado de emissão
    async function obterUrlCertificado() {
        const alvo = obterBotaoImpressaoAtivo();
        if (!alvo) {
            const btnReimprimir = document.getElementById("vREIMPRIMIR_0001");
            if (botaoImpressaoAtivo(btnReimprimir)) {
                throw new Error(
                    "Limite de emissões atingido (disponível apenas via reimpressão) — pulado."
                );
            }
            throw new Error("Botão de impressão indisponível para este aluno.");
        }

        let erroMonitorTimer = null;

        try {
            const urlCapturada = await new Promise((resolve, reject) => {
                let finalizado = false;
                const concluir = (fn, valor) => {
                    if (finalizado) return;
                    finalizado = true;
                    clearTimeout(timeoutId);
                    if (erroMonitorTimer) clearInterval(erroMonitorTimer);
                    controleXhr.onUrlCapturada = null;
                    fn(valor);
                };

                controleXhr.janelaEmissaoAtiva = true;
                controleXhr.emissoesEnviadas = 0;
                controleXhr.emissaoConcluida = false;
                controleXhr.onUrlCapturada = (url) => {
                    concluir(resolve, url);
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

                const ev = document.getElementById("gxErrorViewer");
                if (ev) ev.innerHTML = "";

                // Impede submit nativo do <form> disparado pelo <input type="image"> durante o clique síncrono
                const bloquearSubmit = (e) => {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                };
                document.addEventListener("submit", bloquearSubmit, true);
                try {
                    alvo.el.click();
                } finally {
                    document.removeEventListener("submit", bloquearSubmit, true);
                }
            });

            // Aguarda conclusão do XHR de emissão (mantendo janelaEmissaoAtiva=true para bloquear eventual 2º POST tardio)
            const inicioEspera = Date.now();
            while (!controleXhr.emissaoConcluida && Date.now() - inicioEspera < 2000) {
                if (cancelled || paused) break;
                await esperar(80);
            }

            return { url: urlCapturada, modo: alvo.modo };
        } finally {
            controleXhr.onUrlCapturada = null;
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

    function normalizarEspacos(texto) {
        return String(texto || "")
            .replace(/\u00a0/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    function extrairRunsDeNo(rootEl) {
        const runs = [];
        function visitar(node, bold, italic) {
            if (!node) return;
            if (node.nodeType === Node.TEXT_NODE) {
                const raw = String(node.nodeValue || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
                if (raw) {
                    runs.push({ text: raw, bold: Boolean(bold), italic: Boolean(italic) });
                }
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const tag = node.tagName.toUpperCase();
            if (tag === "SCRIPT" || tag === "STYLE") return;
            if (tag === "BR") {
                runs.push({ text: "\n", bold: false, italic: false });
                return;
            }
            const styleStr = node.getAttribute("style") || "";
            const novoBold = bold || tag === "STRONG" || tag === "B" || /font-weight\s*:\s*(bold|[6-9]00)/i.test(styleStr);
            const novoItalic = italic || tag === "EM" || tag === "I" || /font-style\s*:\s*italic/i.test(styleStr);
            for (const filho of node.childNodes) {
                visitar(filho, novoBold, novoItalic);
            }
        }
        visitar(rootEl, false, false);
        return normalizarRuns(runs);
    }

    function normalizarRuns(runs) {
        const out = [];
        for (const r of runs) {
            if (!r || !r.text) continue;
            if (r.text === "\n") {
                out.push({ text: "\n", bold: false, italic: false });
                continue;
            }
            let txt = r.text;
            if (out.length === 0 || out[out.length - 1].text === "\n") {
                txt = txt.replace(/^ +/, "");
            } else if (out[out.length - 1].text.endsWith(" ")) {
                txt = txt.replace(/^ +/, "");
            }
            if (!txt) continue;
            if (
                out.length > 0 &&
                out[out.length - 1].text !== "\n" &&
                out[out.length - 1].bold === Boolean(r.bold) &&
                out[out.length - 1].italic === Boolean(r.italic)
            ) {
                out[out.length - 1].text += txt;
            } else {
                out.push({ text: txt, bold: Boolean(r.bold), italic: Boolean(r.italic) });
            }
        }
        while (out.length > 0 && out[out.length - 1].text !== "\n") {
            const trimmed = out[out.length - 1].text.replace(/ +$/, "");
            if (!trimmed) out.pop();
            else {
                out[out.length - 1].text = trimmed;
                break;
            }
        }
        return out;
    }

    function runsParaLinhas(runs) {
        const linhas = [[]];
        for (const r of runs) {
            if (r.text === "\n") {
                linhas.push([]);
            } else {
                linhas[linhas.length - 1].push(r);
            }
        }
        return linhas
            .map((linha) => normalizarRuns(linha))
            .filter((linha) => linha.some((r) => normalizarEspacos(r.text).length > 0));
    }

    function runsParaHtml(runs) {
        return (runs || [])
            .map((r) => {
                if (r.text === "\n") return "<br>";
                let txt = escaparHtml(r.text);
                if (r.bold) txt = `<strong>${txt}</strong>`;
                if (r.italic) txt = `<em>${txt}</em>`;
                return txt;
            })
            .join("");
    }

    function runsParaTexto(runs) {
        return normalizarEspacos((runs || []).map((r) => (r.text === "\n" ? " " : r.text)).join(""));
    }

    function parseTamanhoPt(el, fallbackPt) {
        if (!el) return fallbackPt;
        const nodes = [el, ...el.querySelectorAll("[style*='font-size' i]")];
        for (const n of nodes) {
            const st = n.getAttribute("style") || "";
            const mPt = st.match(/font-size\s*:\s*([\d.]+)\s*pt/i);
            if (mPt) return parseFloat(mPt[1]);
            const mPx = st.match(/font-size\s*:\s*([\d.]+)\s*px/i);
            if (mPx) return parseFloat(mPx[1]) * 0.75;
        }
        return fallbackPt;
    }

    function extrairLinhasComEstilo(containerEl, fallbackPt, defaultBold) {
        if (!containerEl) return [];
        const linhas = [];
        let atual = { runs: [], maxPt: fallbackPt };

        function flush() {
            const norm = normalizarRuns(atual.runs);
            const txt = runsParaTexto(norm);
            if (txt) {
                const temBold = norm.some((r) => r.bold) || Boolean(defaultBold);
                linhas.push({
                    text: txt,
                    fontSizePt: atual.maxPt || fallbackPt,
                    bold: temBold
                });
            }
            atual = { runs: [], maxPt: fallbackPt };
        }

        function visitar(node, bold, pt) {
            if (!node) return;
            if (node.nodeType === Node.TEXT_NODE) {
                const t = String(node.nodeValue || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
                if (t) {
                    atual.runs.push({ text: t, bold: Boolean(bold), italic: false });
                    if (pt && (!atual.maxPt || pt > atual.maxPt)) atual.maxPt = pt;
                }
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const tag = node.tagName.toUpperCase();
            if (tag === "IMG" || tag === "SCRIPT" || tag === "STYLE") return;
            if (tag === "BR") {
                flush();
                return;
            }
            const st = node.getAttribute("style") || "";
            let novoPt = pt;
            const mPt = st.match(/font-size\s*:\s*([\d.]+)\s*pt/i);
            if (mPt) novoPt = parseFloat(mPt[1]);
            else {
                const mPx = st.match(/font-size\s*:\s*([\d.]+)\s*px/i);
                if (mPx) novoPt = parseFloat(mPx[1]) * 0.75;
            }
            const novoBold = bold || tag === "STRONG" || tag === "B" || /font-weight\s*:\s*(bold|[6-9]00)/i.test(st);
            const isBlock = tag === "P" || tag === "DIV";
            if (isBlock && atual.runs.length > 0) flush();
            for (const filho of node.childNodes) {
                visitar(filho, novoBold, novoPt);
            }
            if (isBlock) flush();
        }

        visitar(containerEl, Boolean(defaultBold), fallbackPt);
        flush();
        return linhas;
    }

    function extrairDadosCertificado(clone) {
        const mainTable = clone.querySelector("table");
        const thead = mainTable ? mainTable.querySelector(":scope > thead") : null;
        const tbody = mainTable ? mainTable.querySelector(":scope > tbody") : null;
        const tfoot = mainTable ? mainTable.querySelector(":scope > tfoot") : null;

        const imgSrcValid = (img) => {
            if (!img) return "";
            const s = (img.getAttribute("src") || "").trim();
            return s || "";
        };

        // Marcas d'água
        let imgWatermark1 = "";
        let imgWatermark2 = "";
        if (thead) {
            const wm1 = Array.from(thead.querySelectorAll("img")).find((i) =>
                /position\s*:\s*absolute/i.test(i.getAttribute("style") || "") ||
                /Brasao_de_Mato_Grosso/i.test(i.getAttribute("src") || "")
            );
            if (wm1) imgWatermark1 = imgSrcValid(wm1);
        }
        if (tfoot) {
            const wm2 = Array.from(tfoot.querySelectorAll("img")).find((i) =>
                /position\s*:\s*absolute/i.test(i.getAttribute("style") || "") ||
                /Brasao_de_Mato_Grosso/i.test(i.getAttribute("src") || "")
            );
            if (wm2) imgWatermark2 = imgSrcValid(wm2);
        }
        if (!imgWatermark2 && imgWatermark1) imgWatermark2 = imgWatermark1;
        if (!imgWatermark1 && imgWatermark2) imgWatermark1 = imgWatermark2;

        // Cabeçalho (Brasão esq, textos, Selo dir, 2º Via, escola, título)
        let imgBrasaoEsq = "";
        let imgSeloDir = "";
        let textoVia = "";
        let linhasTopo = [];
        let linhasEscola = [];
        let tituloCertificado = "CERTIFICADO";

        const headerTable = thead ? thead.querySelector("table") : null;
        const headerRows = headerTable ? Array.from(headerTable.querySelectorAll(":scope > tbody > tr, :scope > tr")) : [];

        if (headerRows.length > 0) {
            const innerTable = headerRows[0].querySelector("table");
            const tds = innerTable ? Array.from(innerTable.querySelectorAll(":scope > tbody > tr > td, :scope > tr > td")) : [];
            if (tds.length >= 3) {
                imgBrasaoEsq = imgSrcValid(tds[0].querySelector("img"));
                imgSeloDir = imgSrcValid(tds[2].querySelector("img"));
                const viaRaw = normalizarEspacos(tds[2].textContent);
                if (viaRaw) textoVia = viaRaw;
                linhasTopo = extrairLinhasComEstilo(tds[1], 12, false).map((l, idx) => ({
                    text: l.text,
                    fontSizePt: idx === 0 ? 15.5 : idx === 1 ? 13.5 : 11.5,
                    bold: l.bold || idx < 3
                }));
            }
        }

        if (headerRows.length > 1) {
            const tdEscola = headerRows[1].querySelector("td");
            const extraidas = extrairLinhasComEstilo(tdEscola, 9, false);
            linhasEscola = extraidas.map((l, idx) => ({
                text: l.text,
                fontSizePt: idx === 0 ? 11.5 : 8.5,
                bold: l.bold || idx === 0
            }));
        }

        if (headerRows.length > 2) {
            const t = normalizarEspacos(headerRows[2].textContent);
            if (t) tituloCertificado = t;
        }

        // Corpo (texto do certificado)
        const paragrafosCorpo = [];
        if (tbody) {
            const tdCorpo = tbody.querySelector(":scope > tr > td") || tbody;
            const ps = Array.from(tdCorpo.querySelectorAll("p"));
            if (ps.length > 0) {
                for (const p of ps) {
                    const runs = extrairRunsDeNo(p);
                    if (runsParaTexto(runs).length > 0) {
                        paragrafosCorpo.push(runs);
                    }
                }
            } else {
                const runs = extrairRunsDeNo(tdCorpo);
                if (runsParaTexto(runs).length > 0) {
                    paragrafosCorpo.push(runs);
                }
            }
        }

        // Rodapé da Frente + Verso
        let dataExpedicaoTexto = "";
        let dataExpedicaoLegenda = "Data de Expedição";
        let registroTitulo = "REGISTRO";
        let registroLinhas = [];
        let autenticidadeBlocos = [];
        let observacaoTitulo = "Observação:";
        let observacaoLinhas = [];
        let observacaoExtra = [];

        const tfootCell = tfoot ? tfoot.querySelector(":scope > tr > td") : null;
        if (tfootCell) {
            const topTables = Array.from(tfootCell.querySelectorAll(":scope > table"));
            const tableDataReg = topTables[0] || null;
            const tableObs = topTables.length > 1 ? topTables[topTables.length - 1] : null;

            // Data de expedição + REGISTRO
            if (tableDataReg) {
                const rowDataReg = tableDataReg.querySelector(":scope > tbody > tr, :scope > tr");
                const cols = rowDataReg ? Array.from(rowDataReg.querySelectorAll(":scope > td")) : [];
                if (cols[0]) {
                    const subTrs = Array.from(cols[0].querySelectorAll("tr"));
                    if (subTrs.length >= 1) {
                        dataExpedicaoTexto = normalizarEspacos(subTrs[0].textContent);
                    }
                    if (subTrs.length >= 2) {
                        const leg = normalizarEspacos(subTrs[1].textContent);
                        if (leg) dataExpedicaoLegenda = leg;
                    }
                    if (!dataExpedicaoTexto) {
                        dataExpedicaoTexto = normalizarEspacos(cols[0].textContent);
                    }
                }
                const regCol = cols[cols.length - 1];
                if (regCol && regCol !== cols[0]) {
                    const nestedTables = regCol.querySelectorAll("table");
                    const regInner = nestedTables.length > 0 ? nestedTables[nestedTables.length - 1] : regCol;
                    const regRows = Array.from(regInner.querySelectorAll(":scope > tbody > tr, :scope > tr"));
                    regRows.forEach((tr, idx) => {
                        const td = tr.querySelector("td");
                        if (!td) return;
                        const txt = normalizarEspacos(td.textContent);
                        if (!txt) return;
                        if (idx === 0 && /REGISTRO/i.test(txt)) {
                            registroTitulo = txt;
                        } else {
                            const styleTd = td.getAttribute("style") || "";
                            registroLinhas.push({
                                runs: extrairRunsDeNo(td),
                                justify: /justify/i.test(styleTd) || txt.length > 35
                            });
                        }
                    });
                }
            }

            // Autenticidade / Solicitado em
            const directPs = Array.from(tfootCell.querySelectorAll(":scope > p"));
            for (const p of directPs) {
                const txt = normalizarEspacos(p.textContent);
                if (!txt) continue;
                if (/autenticidade|solicitado\s+em/i.test(txt)) {
                    const mAut = txt.match(/(Autenticidade:\s*)(.*?)(?=\s*Solicitado\s+em:|$)/i);
                    const mSol = txt.match(/(Solicitado\s+em:\s*)(.*)$/i);
                    if (mAut) {
                        autenticidadeBlocos.push([
                            { text: mAut[1], bold: true },
                            { text: mAut[2].trim(), bold: false }
                        ]);
                    }
                    if (mSol) {
                        autenticidadeBlocos.push([
                            { text: mSol[1], bold: true },
                            { text: mSol[2].trim(), bold: false }
                        ]);
                    }
                    if (autenticidadeBlocos.length === 0) {
                        autenticidadeBlocos.push(extrairRunsDeNo(p));
                    }
                }
            }

            // Tabela de Observação (Verso)
            if (tableObs && tableObs !== tableDataReg) {
                const obsRows = Array.from(tableObs.querySelectorAll(":scope > tbody > tr, :scope > tr"));
                if (obsRows[0]) {
                    const tdObs = obsRows[0].querySelector("td");
                    if (tdObs) {
                        const runsObs = extrairRunsDeNo(tdObs);
                        const linhasObs = runsParaLinhas(runsObs);
                        if (linhasObs.length > 0) {
                            const primeira = runsParaTexto(linhasObs[0]);
                            if (/observa[cç][aã]o/i.test(primeira)) {
                                observacaoTitulo = primeira;
                                observacaoLinhas = linhasObs.slice(1).map((l) => runsParaTexto(l)).filter(Boolean);
                            } else {
                                observacaoLinhas = linhasObs.map((l) => runsParaTexto(l)).filter(Boolean);
                            }
                        }
                    }
                }
                if (obsRows[1]) {
                    const tdExtra = obsRows[1].querySelector("td");
                    if (tdExtra) {
                        const runsExtra = extrairRunsDeNo(tdExtra);
                        const linhasExtra = runsParaLinhas(runsExtra)
                            .map((l) => runsParaTexto(l))
                            .filter(Boolean);
                        if (linhasExtra.length > 0) {
                            observacaoExtra = linhasExtra;
                        }
                    }
                }
            }
        }

        // Fallbacks de segurança caso o cabeçalho não tenha sido detectado na tabela esperada
        if (!imgBrasaoEsq || !imgSeloDir) {
            const todasImgs = Array.from(clone.querySelectorAll("img"))
                .filter((i) => !/position\s*:\s*absolute/i.test(i.getAttribute("style") || "") && !/Brasao_de_Mato_Grosso/i.test(i.getAttribute("src") || ""))
                .map(imgSrcValid)
                .filter(Boolean);
            if (!imgBrasaoEsq && todasImgs[0]) imgBrasaoEsq = todasImgs[0];
            if (!imgSeloDir && todasImgs[1]) imgSeloDir = todasImgs[1];
        }

        return {
            imgWatermark1,
            imgWatermark2,
            imgBrasaoEsq,
            imgSeloDir,
            textoVia,
            linhasTopo,
            linhasEscola,
            tituloCertificado,
            paragrafosCorpo,
            dataExpedicaoTexto,
            dataExpedicaoLegenda,
            registroTitulo,
            registroLinhas,
            autenticidadeBlocos,
            observacaoTitulo,
            observacaoLinhas,
            observacaoExtra,
            assinaturas: ["Secretário (a)", "Aluno (a)", "Diretor (a)"]
        };
    }

    function carregarImagemElemento(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("Falha ao decodificar imagem em canvas."));
            img.src = src;
        });
    }

    async function converterImagemParaPng(dataUrl) {
        if (!dataUrl) return null;
        if (pngConvertCache.has(dataUrl)) return pngConvertCache.get(dataUrl);

        try {
            const img = await carregarImagemElemento(dataUrl);
            const width = img.naturalWidth || img.width || 100;
            const height = img.naturalHeight || img.height || 100;
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, width, height);
            const result = {
                dataUrl: canvas.toDataURL("image/png"),
                width,
                height
            };
            pngConvertCache.set(dataUrl, result);
            return result;
        } catch (err) {
            console.warn("[Certificados] Erro ao converter imagem para PNG:", err);
            return null;
        }
    }

    async function gerarMarcaDaguaCanvas(dataUrl, opacity) {
        if (!dataUrl) return null;
        const opKey = `${dataUrl.slice(0, 64)}|${dataUrl.length}|${opacity}`;
        if (watermarkCache.has(opKey)) return watermarkCache.get(opKey);

        try {
            const img = await carregarImagemElemento(dataUrl);
            const natW = img.naturalWidth || img.width || 1000;
            const natH = img.naturalHeight || img.height || 930;
            const maxW = 1000;
            const scale = natW > maxW ? maxW / natW : 1;
            const w = Math.max(1, Math.round(natW * scale));
            const h = Math.max(1, Math.round(natH * scale));

            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);

            const imgData = ctx.getImageData(0, 0, w, h);
            const d = imgData.data;

            // Renderiza novamente em canvas transparente para ler o canal alpha real do PNG
            const cAlpha = document.createElement("canvas");
            cAlpha.width = w;
            cAlpha.height = h;
            const ctxA = cAlpha.getContext("2d");
            ctxA.drawImage(img, 0, 0, w, h);
            const rawData = ctxA.getImageData(0, 0, w, h).data;

            for (let i = 0; i < d.length; i += 4) {
                const r = rawData[i];
                const g = rawData[i + 1];
                const b = rawData[i + 2];
                const aNorm = (rawData[i + 3] / 255) * opacity;
                const gray = 0.299 * r + 0.587 * g + 0.114 * b;
                const out = Math.round(255 * (1 - aNorm) + gray * aNorm);
                d[i] = out;
                d[i + 1] = out;
                d[i + 2] = out;
                d[i + 3] = 255;
            }
            ctx.putImageData(imgData, 0, 0);

            const result = {
                dataUrl: canvas.toDataURL("image/jpeg", 0.9),
                width: w,
                height: h
            };
            watermarkCache.set(opKey, result);
            return result;
        } catch (err) {
            console.warn("[Certificados] Erro ao gerar marca d'água:", err);
            return null;
        }
    }

    // Tokeniza runs preservando espaços e estilos bold/italic para quebra e justificação fiel no jsPDF
    function runsParaPalavras(runs) {
        const palavras = [];
        let atual = [];
        for (const r of runs || []) {
            if (!r.text || r.text === "\n") continue;
            const partes = r.text.split(/( +)/);
            for (const p of partes) {
                if (!p) continue;
                if (/^ +$/.test(p)) {
                    if (atual.length > 0) {
                        palavras.push(atual);
                        atual = [];
                    }
                } else {
                    atual.push({ text: p, bold: Boolean(r.bold), italic: Boolean(r.italic) });
                }
            }
        }
        if (atual.length > 0) palavras.push(atual);
        return palavras;
    }

    function definirFonteRun(doc, run, fontSizePt) {
        let style = "normal";
        if (run && run.bold && run.italic) style = "bolditalic";
        else if (run && run.bold) style = "bold";
        else if (run && run.italic) style = "italic";
        doc.setFont("helvetica", style);
        doc.setFontSize(fontSizePt);
    }

    function medirPalavra(doc, palavra, fontSizePt) {
        let largura = 0;
        for (const seg of palavra) {
            definirFonteRun(doc, seg, fontSizePt);
            largura += doc.getTextWidth(seg.text);
        }
        return largura;
    }

    function desenharRunsJustificados(doc, runs, x, y, maxWidth, lineHeight, fontSizePt, justify) {
        const palavras = runsParaPalavras(runs);
        if (palavras.length === 0) return y;

        doc.setFont("helvetica", "normal");
        doc.setFontSize(fontSizePt);
        const espacoBase = doc.getTextWidth(" ");

        const linhas = [];
        let linhaAtual = [];
        let larguraAtual = 0;

        for (const palavra of palavras) {
            const wPalavra = medirPalavra(doc, palavra, fontSizePt);
            const adicional = linhaAtual.length > 0 ? espacoBase + wPalavra : wPalavra;
            if (linhaAtual.length > 0 && larguraAtual + adicional > maxWidth) {
                linhas.push(linhaAtual);
                linhaAtual = [{ palavra, width: wPalavra }];
                larguraAtual = wPalavra;
            } else {
                linhaAtual.push({ palavra, width: wPalavra });
                larguraAtual += adicional;
            }
        }
        if (linhaAtual.length > 0) linhas.push(linhaAtual);

        let curY = y;
        linhas.forEach((linha, idxLinha) => {
            const ehUltima = idxLinha === linhas.length - 1;
            const totalPalavrasW = linha.reduce((acc, item) => acc + item.width, 0);
            const numEspacos = Math.max(0, linha.length - 1);
            let gap = espacoBase;
            if (justify && !ehUltima && numEspacos > 0) {
                const sobra = maxWidth - totalPalavrasW;
                if (sobra > 0 && sobra < maxWidth * 0.45) {
                    gap = sobra / numEspacos;
                }
            }

            let curX = x;
            linha.forEach((item, idxPal) => {
                for (const seg of item.palavra) {
                    definirFonteRun(doc, seg, fontSizePt);
                    doc.text(seg.text, curX, curY);
                    curX += doc.getTextWidth(seg.text);
                }
                if (idxPal < linha.length - 1) {
                    curX += gap;
                }
            });
            curY += lineHeight;
        });

        return curY;
    }

    function calcularEncaixeProporcional(imgObj, maxW, maxH) {
        if (!imgObj || !imgObj.width || !imgObj.height) return { w: maxW, h: maxH };
        const ratio = imgObj.width / imgObj.height;
        let w = maxW;
        let h = w / ratio;
        if (h > maxH) {
            h = maxH;
            w = h * ratio;
        }
        return { w, h };
    }

    // Gera PDF vetorial exatamente em 2 páginas A4 paisagem (297mm × 210mm) espelhando o modelo do usuário
    async function gerarPdfCertificado(dados, carimbos) {
        const JsPDFCtor = (typeof jspdf !== "undefined" && jspdf && jspdf.jsPDF) || (window.jspdf && window.jspdf.jsPDF);
        if (!JsPDFCtor) {
            throw new Error(
                "Biblioteca jsPDF não carregada. Verifique o @require no Tampermonkey ou alterne o formato para HTML."
            );
        }

        const [wm1, wm2, brasaoEsq, seloDir] = await Promise.all([
            dados.imgWatermark1 ? gerarMarcaDaguaCanvas(dados.imgWatermark1, 0.09) : Promise.resolve(null),
            dados.imgWatermark2 ? gerarMarcaDaguaCanvas(dados.imgWatermark2, 0.30) : Promise.resolve(null),
            dados.imgBrasaoEsq ? converterImagemParaPng(dados.imgBrasaoEsq) : Promise.resolve(null),
            dados.imgSeloDir ? converterImagemParaPng(dados.imgSeloDir) : Promise.resolve(null)
        ]);

        const doc = new JsPDFCtor({
            orientation: "landscape",
            unit: "mm",
            format: "a4",
            compress: true
        });

        const pageW = 297;
        const pageH = 210;
        const marginX = 14;
        const contentW = pageW - marginX * 2; // 269mm
        const centerX = pageW / 2; // 148.5mm

        // ==================== PÁGINA 1: FRENTE ====================
        doc.setTextColor(0, 0, 0);
        doc.setDrawColor(0, 0, 0);

        if (wm1 && wm1.dataUrl) {
            const fitWm1 = calcularEncaixeProporcional(wm1, 188, 178);
            const wm1X = (pageW - fitWm1.w) / 2;
            const wm1Y = 16;
            doc.addImage(wm1.dataUrl, "JPEG", wm1X, wm1Y, fitWm1.w, fitWm1.h, undefined, "FAST");
        }

        // Brasão esquerdo e selo direito
        if (brasaoEsq && brasaoEsq.dataUrl) {
            const fitEsq = calcularEncaixeProporcional(brasaoEsq, 28, 25);
            const posY = 20 + (25 - fitEsq.h) / 2;
            doc.addImage(brasaoEsq.dataUrl, "PNG", marginX, posY, fitEsq.w, fitEsq.h, undefined, "FAST");
        }

        if (dados.textoVia) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(9.5);
            doc.text(dados.textoVia, pageW - marginX, 18.5, { align: "right" });
        }

        if (seloDir && seloDir.dataUrl) {
            const fitDir = calcularEncaixeProporcional(seloDir, 28, 25);
            const posX = pageW - marginX - fitDir.w;
            const posY = 20 + (25 - fitDir.h) / 2;
            doc.addImage(seloDir.dataUrl, "PNG", posX, posY, fitDir.w, fitDir.h, undefined, "FAST");
        }

        // Cabeçalho institucional centralizado
        let y = 27;
        const topoLinhas = dados.linhasTopo.length > 0
            ? dados.linhasTopo
            : [
                { text: "REPÚBLICA FEDERATIVA DO BRASIL", fontSizePt: 15.5, bold: true },
                { text: "ESTADO DE MATO GROSSO", fontSizePt: 13.5, bold: true },
                { text: "SISTEMA ESTADUAL DE ENSINO", fontSizePt: 11.5, bold: true }
            ];

        for (let i = 0; i < topoLinhas.length; i++) {
            const l = topoLinhas[i];
            const pt = l.fontSizePt || (i === 0 ? 15.5 : i === 1 ? 13.5 : 11.5);
            doc.setFont("helvetica", l.bold ? "bold" : "normal");
            doc.setFontSize(pt);
            doc.text(l.text, centerX, y, { align: "center" });
            y += i === 0 ? 6.4 : i === 1 ? 5.8 : 6.2;
        }

        y += 3.5;
        for (let i = 0; i < dados.linhasEscola.length; i++) {
            const l = dados.linhasEscola[i];
            const pt = l.fontSizePt || (i === 0 ? 11.5 : 8.5);
            doc.setFont("helvetica", l.bold ? "bold" : "normal");
            doc.setFontSize(pt);
            doc.text(l.text, centerX, y, { align: "center", maxWidth: contentW - 60 });
            y += i === 0 ? 4.8 : 3.9;
        }

        y += 6.2;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(14);
        doc.text(dados.tituloCertificado || "CERTIFICADO", centerX, y, { align: "center" });

        // Corpo do texto
        y += 16.5;
        for (const runs of dados.paragrafosCorpo) {
            y = desenharRunsJustificados(doc, runs, marginX, y, contentW, 5.5, 11.8, true);
            y += 2;
        }

        // Bloco Data de Expedição + Quadro REGISTRO
        const regW = 85;
        const regX = 169;
        const regPadX = 3;

        // Medir altura necessária do quadro REGISTRO
        let regContentH = 7.5; // título
        const regLineLayouts = [];
        for (const rl of dados.registroLinhas) {
            const palavras = runsParaPalavras(rl.runs);
            doc.setFont("helvetica", "normal");
            doc.setFontSize(10.5);
            const sp = doc.getTextWidth(" ");
            let nLines = 0;
            let curW = 0;
            let hasAny = false;
            for (const p of palavras) {
                const pw = medirPalavra(doc, p, 10.5);
                if (!hasAny) {
                    nLines = 1;
                    curW = pw;
                    hasAny = true;
                } else if (curW + sp + pw > regW - regPadX * 2) {
                    nLines++;
                    curW = pw;
                } else {
                    curW += sp + pw;
                }
            }
            const hLinhas = Math.max(1, nLines) * 4.8;
            regLineLayouts.push({ rl, hLinhas });
            regContentH += hLinhas + 1.0;
        }
        const regH = Math.max(27.5, regContentH + 3.0);

        const blocoY = Math.max(y + 15, 130);
        const maxBlocoY = pageH - 54 - (regH - 27.5);
        const regY = Math.min(blocoY, maxBlocoY);

        // Data de Expedição à esquerda
        if (dados.dataExpedicaoTexto) {
            const dataY = regY + 7.5;
            doc.setFont("helvetica", "normal");
            doc.setFontSize(11.2);
            doc.text(dados.dataExpedicaoTexto, 135, dataY, { align: "right" });
            doc.setFontSize(6.5);
            doc.text(dados.dataExpedicaoLegenda || "Data de Expedição", 135, dataY + 3.8, { align: "right" });
        }

        // Quadro REGISTRO à direita
        doc.setLineWidth(0.35);
        doc.rect(regX, regY, regW, regH);

        let ry = regY + 5.2;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        const regTit = dados.registroTitulo || "REGISTRO";
        doc.text(regTit, regX + regW / 2, ry, { align: "center" });
        const regTitW = doc.getTextWidth(regTit);
        doc.setLineWidth(0.3);
        doc.line(regX + regW / 2 - regTitW / 2, ry + 0.7, regX + regW / 2 + regTitW / 2, ry + 0.7);
        ry += 5.5;

        for (const item of regLineLayouts) {
            ry = desenharRunsJustificados(
                doc,
                item.rl.runs,
                regX + regPadX,
                ry,
                regW - regPadX * 2,
                4.8,
                10.5,
                item.rl.justify
            );
            ry += 0.9;
        }

        // Linhas de Assinatura
        const sigLineY = Math.max(regY + regH + 11, 171);
        const sigFinalY = Math.min(sigLineY, 174);
        const sigSpecs = [
            { center: 81.5, width: 67, label: "Secretário (a)", tipo: "secretario" },
            { center: 148.5, width: 51, label: "Aluno (a)", tipo: "aluno" },
            { center: 215.5, width: 67, label: "Diretor (a)", tipo: "diretor" }
        ];

        doc.setLineWidth(0.3);
        for (const s of sigSpecs) {
            doc.line(s.center - s.width / 2, sigFinalY, s.center + s.width / 2, sigFinalY);
            let linhasRotulo = [s.label];
            if (carimbos && carimbos.ativo) {
                if (s.tipo === "secretario") {
                    const ls = formatarTextoCarimbo(carimbos.secretario);
                    if (ls.length) linhasRotulo = ls;
                } else if (s.tipo === "diretor") {
                    const ld = formatarTextoCarimbo(carimbos.diretor);
                    if (ld.length) linhasRotulo = ld;
                }
            }

            if (linhasRotulo.length === 1 && linhasRotulo[0] === s.label) {
                doc.setFont("helvetica", "normal");
                doc.setFontSize(10.5);
                doc.text(s.label, s.center, sigFinalY + 4.4, { align: "center" });
            } else {
                doc.setFont("helvetica", "normal");
                doc.setFontSize(7.5);
                let cy = sigFinalY + 3.6;
                for (const lTxt of linhasRotulo) {
                    doc.text(lTxt, s.center, cy, { align: "center", maxWidth: s.width + 6 });
                    cy += 3.1;
                }
            }
        }

        // Autenticidade / Solicitado em (rodapé inferior esquerdo)
        if (dados.autenticidadeBlocos.length > 0) {
            let ax = marginX;
            const ay = 196;
            dados.autenticidadeBlocos.forEach((bloco, bIdx) => {
                for (const seg of bloco) {
                    definirFonteRun(doc, seg, 7);
                    doc.text(seg.text, ax, ay);
                    ax += doc.getTextWidth(seg.text);
                }
                if (bIdx < dados.autenticidadeBlocos.length - 1) {
                    ax += 12;
                }
            });
        }

        // ==================== PÁGINA 2: VERSO ====================
        doc.addPage("a4", "landscape");
        doc.setTextColor(0, 0, 0);
        doc.setDrawColor(0, 0, 0);

        const boxX = 14;
        const boxY = 12;
        const boxW = 269;
        const boxH = 186;

        if (wm2 && wm2.dataUrl) {
            const fitWm2 = calcularEncaixeProporcional(wm2, 188, 174);
            const wm2X = boxX + (boxW - fitWm2.w) / 2;
            const wm2Y = boxY + (boxH - fitWm2.h) / 2;
            doc.addImage(wm2.dataUrl, "JPEG", wm2X, wm2Y, fitWm2.w, fitWm2.h, undefined, "FAST");
        }

        // Cabeçalho de Observação
        let oy = boxY + 5.5;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11.5);
        doc.text(dados.observacaoTitulo || "Observação:", boxX + 2.5, oy);
        oy += 4.5;

        doc.setFont("helvetica", "normal");
        doc.setFontSize(9.5);
        const obsLinhas = dados.observacaoLinhas.length > 0 ? dados.observacaoLinhas : [""];
        for (const linha of obsLinhas) {
            if (!linha) continue;
            const wrapped = doc.splitTextToSize(linha, boxW - 5);
            for (const wl of wrapped) {
                doc.text(wl, boxX + 2.5, oy);
                oy += 4.2;
            }
        }

        const dividerY = Math.max(boxY + 13, oy - 1.5);
        doc.setLineWidth(0.35);
        doc.line(boxX, dividerY, boxX + boxW, dividerY);

        // Conteúdo extra da célula inferior do verso (caso exista além de &nbsp;)
        if (dados.observacaoExtra && dados.observacaoExtra.length > 0) {
            let ey = dividerY + 6;
            doc.setFont("helvetica", "normal");
            doc.setFontSize(10);
            for (const linha of dados.observacaoExtra) {
                const wrapped = doc.splitTextToSize(linha, boxW - 6);
                for (const wl of wrapped) {
                    if (ey > boxY + boxH - 4) break;
                    doc.text(wl, boxX + 3, ey);
                    ey += 4.5;
                }
            }
        }

        // Borda externa do verso (desenhada por último para ficar sempre nítida)
        doc.setLineWidth(0.6);
        doc.rect(boxX, boxY, boxW, boxH);

        return doc.output("blob");
    }

    // Monta HTML corrigido em Standards Mode com exatamente 2 páginas A4 paisagem (sem quebra de tfoot do Chrome)
    function gerarHtmlCorrigidoCertificado(dados, titulo, carimbos) {
        const renderAssinatura = (label, tipo) => {
            if (carimbos && carimbos.ativo) {
                const linhas =
                    tipo === "secretario"
                        ? formatarTextoCarimbo(carimbos.secretario)
                        : tipo === "diretor"
                        ? formatarTextoCarimbo(carimbos.diretor)
                        : [];
                if (linhas.length > 0) {
                    return `<div class="cert-sig-stamp">${linhas.map(escaparHtml).join("<br>")}</div>`;
                }
            }
            return `<div class="cert-sig-label">${escaparHtml(label)}</div>`;
        };

        const topoHtml = (dados.linhasTopo.length > 0
            ? dados.linhasTopo
            : [
                { text: "REPÚBLICA FEDERATIVA DO BRASIL", fontSizePt: 15.5, bold: true },
                { text: "ESTADO DE MATO GROSSO", fontSizePt: 13.5, bold: true },
                { text: "SISTEMA ESTADUAL DE ENSINO", fontSizePt: 11.5, bold: true }
            ]
        )
            .map((l, i) => {
                const pt = l.fontSizePt || (i === 0 ? 15.5 : i === 1 ? 13.5 : 11.5);
                return `<div class="cert-topo-line" style="font-size:${pt}pt;font-weight:${l.bold ? "bold" : "normal"};">${escaparHtml(l.text)}</div>`;
            })
            .join("\n");

        const escolaHtml = dados.linhasEscola
            .map((l, i) => {
                const pt = l.fontSizePt || (i === 0 ? 11.5 : 8.5);
                return `<div class="cert-escola-line" style="font-size:${pt}pt;font-weight:${l.bold ? "bold" : "normal"};">${escaparHtml(l.text)}</div>`;
            })
            .join("\n");

        const corpoHtml = dados.paragrafosCorpo
            .map((runs) => `<p class="cert-body-text">${runsParaHtml(runs)}</p>`)
            .join("\n");

        const regLinhasHtml = dados.registroLinhas
            .map(
                (rl) =>
                    `<div class="cert-reg-line${rl.justify ? " justify" : ""}">${runsParaHtml(rl.runs)}</div>`
            )
            .join("\n");

        const autHtml = dados.autenticidadeBlocos
            .map((bloco) => `<span>${runsParaHtml(bloco)}</span>`)
            .join("\n");

        const obsLinhasHtml = dados.observacaoLinhas
            .map((l) => `<div>${escaparHtml(l)}</div>`)
            .join("\n");

        const obsExtraHtml = (dados.observacaoExtra || [])
            .map((l) => `<div>${escaparHtml(l)}</div>`)
            .join("\n");

        return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>${escaparHtml(titulo)}</title>
<style>
  @page {
    size: A4 landscape;
    margin: 10mm;
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    font-family: Arial, Helvetica, sans-serif;
    color: #000000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  @media screen {
    body {
      background: #e5e7eb;
      padding: 18px 0;
    }
    .cert-page {
      background: #ffffff;
      margin: 0 auto 20px auto;
      padding: 10mm;
      width: 297mm;
      height: 210mm;
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.18);
    }
  }
  @media print {
    body {
      background: #ffffff;
    }
    .cert-page {
      width: 277mm;
      height: 186mm;
      margin: 0;
      padding: 0;
      box-shadow: none;
    }
    .cert-page-front {
      page-break-after: always;
      break-after: page;
    }
    .cert-page-back {
      page-break-after: auto;
      break-after: auto;
    }
  }
  .cert-page {
    position: relative;
    overflow: hidden;
  }
  .cert-watermark {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 188mm;
    max-height: 92%;
    object-fit: contain;
    filter: grayscale(100%);
    pointer-events: none;
    z-index: 0;
  }
  .cert-watermark-front {
    opacity: 0.09;
  }
  .cert-watermark-back {
    opacity: 0.30;
  }
  .cert-front-inner {
    position: relative;
    z-index: 1;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 4mm 4mm 2mm 4mm;
  }
  .cert-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8mm;
  }
  .cert-logo-slot {
    width: 30mm;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .cert-logo-slot-right {
    align-items: flex-end;
  }
  .cert-via {
    font-size: 9.5pt;
    font-weight: bold;
    margin-bottom: 1mm;
    min-height: 4mm;
  }
  .cert-logo {
    max-width: 28mm;
    max-height: 25mm;
    object-fit: contain;
    display: block;
  }
  .cert-header-center {
    flex: 1;
    text-align: center;
    padding-top: 2mm;
  }
  .cert-topo-line {
    line-height: 1.2;
  }
  .cert-escola-wrap {
    margin-top: 3mm;
  }
  .cert-escola-line {
    line-height: 1.32;
  }
  .cert-doc-title {
    text-align: center;
    font-size: 14pt;
    font-weight: bold;
    margin-top: 4.5mm;
  }
  .cert-body {
    margin-top: 6mm;
    flex: 1;
  }
  .cert-body-text {
    margin: 0 0 3mm 0;
    font-size: 11.8pt;
    line-height: 1.42;
    text-align: justify;
  }
  .cert-date-reg {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10mm;
    margin-top: 4mm;
    padding: 0 12mm 0 18mm;
  }
  .cert-date-col {
    flex: 1;
    text-align: right;
  }
  .cert-date-text {
    font-size: 11.2pt;
  }
  .cert-date-label {
    font-size: 6.5pt;
    margin-top: 1mm;
  }
  .cert-reg-box {
    width: 85mm;
    border: 1px solid #000000;
    padding: 2mm 3mm;
    font-size: 10.5pt;
    line-height: 1.32;
    flex-shrink: 0;
  }
  .cert-reg-title {
    text-align: center;
    font-weight: bold;
    text-decoration: underline;
    margin-bottom: 1.2mm;
  }
  .cert-reg-line.justify {
    text-align: justify;
  }
  .cert-signatures {
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 10mm;
    margin-top: 10mm;
    padding: 0 28mm;
  }
  .cert-sig-col {
    flex: 1;
    text-align: center;
  }
  .cert-sig-col-mid {
    flex: 0.78;
  }
  .cert-sig-line {
    border-top: 1px solid #000000;
    width: 100%;
    margin-bottom: 1.2mm;
  }
  .cert-sig-label {
    font-size: 10.5pt;
  }
  .cert-sig-stamp {
    font-size: 7.5pt;
    line-height: 1.25;
  }
  .cert-auth {
    display: flex;
    gap: 14mm;
    font-size: 7pt;
    margin-top: 5mm;
  }
  .cert-back-box {
    position: relative;
    width: calc(100% - 8mm);
    height: calc(100% - 4mm);
    margin: 2mm 4mm;
    border: 2px solid #000000;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .cert-obs-header {
    position: relative;
    z-index: 1;
    padding: 1.8mm 2.5mm;
    border-bottom: 1px solid #000000;
    min-height: 13mm;
  }
  .cert-obs-title {
    font-size: 11.5pt;
    font-weight: bold;
    margin-bottom: 0.6mm;
  }
  .cert-obs-text {
    font-size: 9.5pt;
    line-height: 1.28;
  }
  .cert-obs-body {
    position: relative;
    z-index: 1;
    flex: 1;
    padding: 3mm;
    font-size: 10pt;
    line-height: 1.35;
  }
</style>
</head>
<body>
  <section class="cert-page cert-page-front">
    ${dados.imgWatermark1 ? `<img class="cert-watermark cert-watermark-front" src="${dados.imgWatermark1}" alt="">` : ""}
    <div class="cert-front-inner">
      <div>
        <div class="cert-header">
          <div class="cert-logo-slot">
            <div class="cert-via">&nbsp;</div>
            ${dados.imgBrasaoEsq ? `<img class="cert-logo" src="${dados.imgBrasaoEsq}" alt="Brasão">` : ""}
          </div>
          <div class="cert-header-center">
            ${topoHtml}
            <div class="cert-escola-wrap">
              ${escolaHtml}
            </div>
          </div>
          <div class="cert-logo-slot cert-logo-slot-right">
            <div class="cert-via">${escaparHtml(dados.textoVia || "") || "&nbsp;"}</div>
            ${dados.imgSeloDir ? `<img class="cert-logo" src="${dados.imgSeloDir}" alt="Selo Nacional">` : ""}
          </div>
        </div>
        <div class="cert-doc-title">${escaparHtml(dados.tituloCertificado || "CERTIFICADO")}</div>
        <div class="cert-body">
          ${corpoHtml}
        </div>
      </div>

      <div>
        <div class="cert-date-reg">
          <div class="cert-date-col">
            <div class="cert-date-text">${escaparHtml(dados.dataExpedicaoTexto)}</div>
            <div class="cert-date-label">${escaparHtml(dados.dataExpedicaoLegenda)}</div>
          </div>
          <div class="cert-reg-box">
            <div class="cert-reg-title">${escaparHtml(dados.registroTitulo)}</div>
            ${regLinhasHtml}
          </div>
        </div>

        <div class="cert-signatures">
          <div class="cert-sig-col">
            <div class="cert-sig-line"></div>
            ${renderAssinatura("Secretário (a)", "secretario")}
          </div>
          <div class="cert-sig-col cert-sig-col-mid">
            <div class="cert-sig-line"></div>
            ${renderAssinatura("Aluno (a)", "aluno")}
          </div>
          <div class="cert-sig-col">
            <div class="cert-sig-line"></div>
            ${renderAssinatura("Diretor (a)", "diretor")}
          </div>
        </div>

        <div class="cert-auth">
          ${autHtml}
        </div>
      </div>
    </div>
  </section>

  <section class="cert-page cert-page-back">
    <div class="cert-back-box">
      ${dados.imgWatermark2 ? `<img class="cert-watermark cert-watermark-back" src="${dados.imgWatermark2}" alt="">` : ""}
      <div class="cert-obs-header">
        <div class="cert-obs-title">${escaparHtml(dados.observacaoTitulo)}</div>
        <div class="cert-obs-text">${obsLinhasHtml}</div>
      </div>
      <div class="cert-obs-body">${obsExtraHtml}</div>
    </div>
  </section>
</body>
</html>`;
    }

    // Prepara o clone com imagens embutidas em Base64 e retorna os dados estruturados do certificado
    async function prepararDadosCertificado(contentOriginal, urlOrigem) {
        const clone = contentOriginal.cloneNode(true);
        clone.querySelectorAll("script").forEach((s) => s.remove());
        clone.querySelectorAll("style").forEach((s) => s.remove());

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
        return extrairDadosCertificado(clone);
    }

    function baixarBlobImediato(nomeArquivo, blob) {
        // Usa octet-stream para evitar que o Firefox abra o PDF em uma nova aba em vez de baixar diretamente
        const downloadBlob = new Blob([blob], { type: "application/octet-stream" });
        const url = URL.createObjectURL(downloadBlob);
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

    function baixarHtmlImediato(nomeArquivo, conteudoHtml) {
        const blob = new Blob([conteudoHtml], { type: "text/html;charset=utf-8" });
        baixarBlobImediato(nomeArquivo, blob);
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
            .sige-cert-select {
                width: 100%;
                padding: 5px 8px;
                font-family: inherit;
                font-size: 11.5px;
                font-weight: 600;
                color: #1d357f;
                background: #ffffff;
                border: 1px solid #bec9cf;
                border-radius: 5px;
                outline: none;
                cursor: pointer;
            }
            .sige-cert-select:focus {
                border-color: #0071bb;
                box-shadow: 0 0 0 2px rgba(0, 113, 187, 0.18);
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
    carregarFormato();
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
                    <div class="sige-cert-subtitle">SIGEDUCA • SEDUC-MT • v2.0.2</div>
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

            <div class="sige-cert-field">
                <label for="selFormatoCert" class="sige-cert-field-label">Formato de saída</label>
                <select id="selFormatoCert" class="sige-cert-select">
                    <option value="pdf">PDF (2 páginas A4 paisagem)</option>
                    <option value="html">HTML (2 páginas A4 paisagem)</option>
                </select>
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
    const selFormato = document.getElementById("selFormatoCert");
    const inputDataPagina = document.getElementById("vDATAEMISSAO");

    selFormato.value = formatoSaida;
    selFormato.addEventListener("change", () => {
        formatoSaida = selFormato.value === "html" ? "html" : "pdf";
        salvarFormato();
    });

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
        const qtd = obterListaCodigosUnicos(campoLista.value).length;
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

        // Mantém window.open e XHR interceptados durante TODO o lote para impedir popups tardios e POST duplicado de emissão
        const originalOpen = window.open;
        const originalXhrOpen = XMLHttpRequest.prototype.open;
        const originalXhrSend = XMLHttpRequest.prototype.send;

        window.open = function (url) {
            const urlStr = url ? String(url) : "";
            if (/hwgedhistcertificado\.aspx/i.test(urlStr)) {
                const absUrl = resolverUrl(urlStr, window.location.href);
                if (typeof controleXhr.onUrlCapturada === "function") {
                    controleXhr.onUrlCapturada(absUrl);
                }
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

        XMLHttpRequest.prototype.open = function (method, url) {
            this.__sigeMethod = String(method || "").toUpperCase();
            this.__sigeUrl = String(url || "");
            return originalXhrOpen.apply(this, arguments);
        };

        XMLHttpRequest.prototype.send = function (body) {
            const method = this.__sigeMethod || "";
            const url = this.__sigeUrl || "";
            const ehTelaCertificado = /hwgedemissaocertificado\.aspx/i.test(url);
            const bodyStr = bodyParaTextoDebug(body);
            const ehPostEmissao =
                method === "POST" && (ehTelaCertificado || /EVIMPRIMIR|IMPRIMIR/i.test(bodyStr));

            if (controleXhr.janelaEmissaoAtiva && ehPostEmissao) {
                if (controleXhr.emissoesEnviadas >= 1) {
                    console.warn(
                        "[Certificados] POST duplicado de emissão bloqueado!",
                        { url, body: bodyStr.slice(0, 240) },
                        new Error("stack").stack
                    );
                    return;
                }
                controleXhr.emissoesEnviadas = 1;
                console.log("[Certificados] POST único de emissão enviado.", {
                    url,
                    body: bodyStr.slice(0, 160)
                });
                this.addEventListener("load", () => {
                    try {
                        const extraida = extrairUrlCertificadoDeTexto(this.responseText);
                        if (extraida && typeof controleXhr.onUrlCapturada === "function") {
                            controleXhr.onUrlCapturada(extraida);
                        }
                    } catch (_) {}
                });
                this.addEventListener("loadend", () => {
                    controleXhr.emissaoConcluida = true;
                });
            } else if (controleXhr.aguardandoConsulta && method === "POST" && ehTelaCertificado) {
                this.addEventListener("loadend", () => {
                    controleXhr.consultaConcluida = true;
                });
            }

            return originalXhrSend.apply(this, arguments);
        };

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
                    const ext = formatoSaida === "html" ? "html" : "pdf";
                    const nomeArquivo = `${titulo}.${ext}`;

                    log(`(${index + 1}/${lista.length}) Salvando ${nomeArquivo} (${modo})...`);
                    const dadosCert = await prepararDadosCertificado(contentEl, respCert.url);

                    if (formatoSaida === "pdf") {
                        const pdfBlob = await gerarPdfCertificado(dadosCert, carimbosConfig);
                        baixarBlobImediato(nomeArquivo, pdfBlob);
                    } else {
                        const htmlCorrigido = gerarHtmlCorrigidoCertificado(dadosCert, titulo, carimbosConfig);
                        baixarHtmlImediato(nomeArquivo, htmlCorrigido);
                    }

                    resultados.ok++;
                    setUltimoArquivo(nomeArquivo);
                    console.log(`[Certificados] OK (${modo}, ${ext.toUpperCase()}): ${nomeArquivo}`);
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
            controleXhr.aguardandoConsulta = false;
            controleXhr.janelaEmissaoAtiva = false;
            controleXhr.onUrlCapturada = null;
            window.open = originalOpen;
            XMLHttpRequest.prototype.open = originalXhrOpen;
            XMLHttpRequest.prototype.send = originalXhrSend;
            executando = false;
        }
    }

    document.getElementById("btnIniciarCert").onclick = function () {
        const texto = campoLista.value || "";
        lista = obterListaCodigosUnicos(texto);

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
