# Handoff — SIGEDUCA Baixar Certificados em HTML

## O que foi feito
- Realizada a inspeção técnica real no SIGEDUCA-MT da tela **Emissão de Certificado de Conclusão do Ensino Médio** (`hwgedemissaocertificado.aspx`) e do documento gerado (`hwgedhistcertificado.aspx`) usando o código de aluno de teste `2178285`.
- Estruturado novo repositório dedicado e **privado** (`sigeduca-baixar-certificados-html`) ao lado de `sigeduca-baixar-historicos-html`, mantendo intacto o repositório `sigeduca-exportar-matricula-web` (`lançar historicos`).
- Criada a versão inicial `v1.0.0` do userscript `SIGEDUCA-Baixar-Certificados-HTML.user.js`, seguindo o mesmo padrão técnico e visual de `SIGEDUCA-Baixar-Historicos-HTML.user.js` e da skill `layout-sigeduca`.

## Arquivos principais
- `SIGEDUCA-Baixar-Certificados-HTML.user.js`: userscript Tampermonkey `v1.0.0` com fila em lote (`sessionStorage`), sincronização da data de emissão, consulta via DOM/GeneXus, captura da URL do certificado sem popup/impressão, embutimento de CSS/imagens em Base64, HTML puro em Quirks Mode e carimbos opcionais (`localStorage`).
- `README.md`: documentação geral de funcionamento, instalação e uso no Tampermonkey.
- `.gitignore`: ignora dependências, segredos e arquivos exportados (`*.html`, `*.pdf`, `*.csv`, `*.xlsx`, temporários), mantendo `.agents/` rastreado.
- `.agents/HANDOFF.md`: este documento com todo o contexto técnico e próximos passos para continuar em casa.

## Descobertas técnicas e mapeamento do SIGEDUCA
- **URL de acesso:** `http://sigeduca.seduc.mt.gov.br/ged/hwgedemissaocertificado.aspx` (HTTP simples; tentativas em HTTPS retornaram `ERR_CONNECTION_REFUSED`, e `/ged/` sem arquivo retornou IIS `403.14 Forbidden`; login em `http://sigeduca.seduc.mt.gov.br/geral/wwpbaseobjects.hwlogin2.aspx`).
- **Framework:** GeneXus C# (`Version: 10_1_5-42940`), `Content-Type: text/html; charset=utf-8`.
- **Controles da tela `hwgedemissaocertificado.aspx`:**
  - `#vGEDALUCOD`: campo de texto do código do aluno (`onblur` valida inteiro e busca nome).
  - `#vDATAEMISSAO`: campo de texto da data de emissão (`DD/MM/AAAA`).
  - `#span_vGEDALUNOM`: exibe nome do aluno ao lado do campo (ou `"Valor Informado Incorreto!"`).
  - `input[name="BCONSULTAR"]`: botão **Consultar** (`gx.evt.execEvt('E\'CONSULTAR\'.',this)`).
  - `input[name="VOLTAR"]`: botão **Voltar**.
  - `#gxErrorViewer`: span de avisos/erros do GeneXus (e `#MPW0010gxErrorViewer` na master page).
  - `#vPAG`: `<select>` de paginação.
  - `#GriddetalhesContainerTbl` / `#GriddetalhesContainerRow_0001`: tabela/linha de resultado da consulta.
    - `#span_vGERPESCODCHAR_0001`: código do aluno na linha 1.
    - `#span_vGERPESNOM_0001`: nome do aluno na linha 1.
    - `#span_vGEDALUIDINEPGRID_0001`: matrícula INEP na linha 1.
    - `#vIMPRIMIR_0001`: `<input type="image">` com `/ged/imagem/printer.gif` (ativo) ou `printer_no.gif` (inativo); evento `EVIMPRIMIR.CLICK.0001`.
    - `#vREIMPRIMIR_0001`: `<input type="image">` com `/ged/imagem/printer_no.gif` (inativo) ou `printer.gif` (quando ativo); evento `EVREIMPRIMIR.CLICK.0001`.
    - `#vADICIONAROBSERVACAO_0001`: ícone `visualizar_16x16.png`.
- **Fluxo de rede observado:**
  - Clicar em **Consultar** dispara AJAX `POST` (`gxajaxrequest: 1`) para `hwgedemissaocertificado.aspx?...` e popula `GriddetalhesContainerRow_0001`.
  - Clicar em `#vIMPRIMIR_0001` dispara AJAX `POST` (`gxajaxrequest: 1`) que abre popup/nova aba em `http://sigeduca.seduc.mt.gov.br/ged/hwgedhistcertificado.aspx?<token_criptografado>` (título `"Impressão do Certificado"`), que aciona impressão automaticamente.
- **Comportamento crítico da URL criptografada:**
  - Na inspeção, um segundo `GET` direto na mesma URL `hwgedhistcertificado.aspx?<token>` após o popup já ter consumido a página retornou apenas ~693 bytes (sem o certificado).
  - Por isso, o script intercepta temporariamente `window.open` (com listener `XMLHttpRequest` como fallback) **antes** de o popup abrir, e faz o **primeiro e único** `fetch` direto em memória.
- **Estrutura do HTML de `hwgedhistcertificado.aspx`:**
  - Sem `<!DOCTYPE>` (Quirks Mode) — preservado propositalmente na saída `.html` para manter a mesma escala e renderização.
  - Stylesheet: `Resources/Portuguese/Tema_GED.css?1227211`.
  - Blocos `<style>`: `@font-face` (`TahomaAngle`) e `@media print { @page { size: landscape; } @page :footer { display: none } @page :header { display: none } }`.
  - Container raiz do certificado: `<div class="TextBlock" style=";display:inline;" id="HTML" gxformat="1">`.
  - Imagens encontradas:
    - `imagem/Brasao_de_Mato_Grosso.png` (2 ocorrências absolutas como marca d'água: `opacity: 0.09` e `opacity: 0.3`, `filter: grayscale(100%)`).
    - `http://sigeduca.seduc.mt.gov.br/geral/imagem/BRASAO.jpg` (`width="103" height="88"`).
    - `http://sigeduca.seduc.mt.gov.br/ged/imagem/selo_nacional.gif` (`width="103" height="88"`).
    - Uma tag `<img>` com `src=""` vazio (ignorada pelo script).
  - Rótulos de assinatura no rodapé (com espaço antes dos parênteses): `Secretário (a)`, `Aluno (a)`, `Diretor (a)`.

## Decisões técnicas
- **Reaproveitamento da arquitetura de históricos:** mesmo esquema de fila (`sessionStorage`), decodificação de charset (`UTF-8` / `ISO-8859-1`), detecção de MIME pelos magic bytes, download via Blob com `revokeObjectURL` após 60s e HTML puro em Quirks Mode.
- **Carimbos opcionais compartilhados:** usa a mesma chave `sige_carimbos_html_v1` do `localStorage` do script de históricos, porém iniciando **desmarcado** (`ativo: false`). Obs.: o usuário enviou duas mensagens seguidas (uma dizendo para não imprimir carimbos e outra confirmando manter opcional); mantido desativado por padrão até confirmação final.
- **Botão Imprimir vs. Reimprimir:** o script já tenta `#vIMPRIMIR_0001` primeiro e cai automaticamente em `#vREIMPRIMIR_0001` se o primeiro estiver inativo (`printer_no`).

## Evolução v2.0.2 — Blindagem contra emissão duplicada de vias (Via 1 + Via 2)
- **Sintoma reportado:** um aluno testado apareceu com Via 1 e Via 2 emitidas na tela `Reimpressão do Certificado`.
- **Proteções implementadas:**
  - **Guarda contra dupla instância** (`window.__sigeCertScriptAtivo` / `#cabecalhoPainelCert`) para impedir duas cópias do script ativas na mesma aba.
  - **Deduplicação automática da fila** por `normalizarCodigo()` em `atualizarContadorCodigos()` e `btnIniciarCert.onclick`.
  - **Fim dos eventos duplicados** em `dispararEventosCampo()` (removidas chamadas manuais `el.onchange()` / `el.onblur()` após `dispatchEvent`).
  - **Interceptor centralizado de XHR** (`XMLHttpRequest.prototype.open` e `send`) ativo durante todo o `executarLoop()` e restaurado no `finally`:
    - Bloqueia qualquer 2º `POST` de emissão enquanto `controleXhr.janelaEmissaoAtiva` for `true` (`controleXhr.emissoesEnviadas >= 1`), registrando `console.warn` com trecho do body e stack trace.
    - Acompanha `loadend` do `POST` de consulta (`controleXhr.consultaConcluida`) para evitar clique em `#vIMPRIMIR_0001` no meio de um ciclo AJAX incompleto.
  - **Reuso da grid em `consultarAluno()`:** se o aluno e a data já estiverem carregados na grid, pula novo `BCONSULTAR`.
  - **Bloqueio de `submit` nativo** em fase capture durante o clique síncrono em `#vIMPRIMIR_0001` (`<input type="image">`).
  - **Espera de conclusão do XHR de emissão** (até `2000ms`) mantendo `janelaEmissaoAtiva = true` até o próximo aluno.

## Evolução v2.0.1 — Correção do fluxo em lote (sem entrar em Reimpressão e sem popup/aba do PDF)
- **Descoberta confirmada em uso real:**
  - `#vREIMPRIMIR_0001` **não** abre o certificado em popup como `#vIMPRIMIR_0001`: ele **navega a aba inteira** para a tela **Reimpressão do Certificado** (`hwgedre...`), tirando o script da tela `hwgedemissaocertificado.aspx` e travando o lote.
  - No Firefox, `doc.output("blob")` com `application/pdf` abria o PDF baixado em uma nova aba e roubava o foco.
  - Havia também risco de race condition se o listener XHR resolvesse antes do GeneXus chamar `window.open("hwgedhistcertificado.aspx?...")`, restaurando `window.open` cedo demais.
- **Correções aplicadas:**
  - `obterBotaoImpressaoAtivo()` agora usa **somente** `#vIMPRIMIR_0001`. Quando indisponível e `#vREIMPRIMIR_0001` está ativo, registra `"Limite de emissões atingido (disponível apenas via reimpressão) — pulado."` e segue automaticamente para o próximo aluno **sem clicar** em `#vREIMPRIMIR_0001`.
  - `consultarAluno()` aguarda `180ms` após detectar o aluno na grid para os ícones da linha estabilizarem.
  - `window.open` permanece interceptado durante **todo** o `executarLoop()` (restaurado apenas no `finally`), eliminando popups tardios de `hwgedhistcertificado.aspx`.
  - `baixarBlobImediato()` reempacota o blob como `application/octet-stream` para evitar que o Firefox abra o PDF em aba nova.

## Evolução v2.0.0 — Correção de paginação e PDF vetorial direto
- **Causa raiz do bug da v1.0.0 (reproduzido e confirmado com arquivo real `CODIGO - NOME.html` e prints do usuário):**
  1. O HTML original do SIGEDUCA empacota Frente e Verso em uma única `<table>` com `thead { display: table-header-group; }` e `tfoot { display: table-footer-group; }`. No Chrome, o `<tfoot>` inteiro (Data de Expedição + REGISTRO + Assinaturas + quadro de Observação) estourava e era empurrado para a página 2, sobrepondo a marca d'água e cortando o verso.
  2. A tabela do verso continha `<td height="650px">` + bloco `Observação:` (~60px), ultrapassando a altura útil da folha A4 paisagem (`210mm` − margens) e jogando um pedaço para a **3ª página**, obrigando a reduzir a escala manualmente para `99%`.
- **Solução implementada na v2.0.0:**
  - Parser estruturado `extrairDadosCertificado(clone)` para ler dinamicamente imagens, `textoVia` (`2º Via` etc.), cabeçalho institucional, escola, título, parágrafos com negrito/itálico (`runs`), Data de Expedição, quadro `REGISTRO` (usando `nestedTables[nestedTables.length - 1]` para evitar match em ancestral `tableDataReg`), `Autenticidade` / `Solicitado em` e `Observação` (incluindo conteúdo extra na célula inferior do verso se houver).
  - Pré-processamento em `<canvas>` (`converterImagemParaPng` para GIF/PNG e `gerarMarcaDaguaCanvas` aplicando grayscale + opacidade real sobre fundo branco: `0.09` na frente, `0.30` no verso) com cache em memória.
  - **Modo padrão `PDF` (`gerarPdfCertificado`)**: usa `jsPDF 2.5.1` (`@require`) para gerar PDF vetorial com **exatamente 2 páginas A4 paisagem** (`297mm × 210mm`), espelhando o PDF modelo enviado pelo usuário (textos justificados com negritos preservados, quadro `REGISTRO`, 3 assinaturas + suporte a carimbos, autenticidade e verso com borda externa `rect(14, 12, 269, 186)` e zero cortes).
  - **Modo alternativo `HTML` (`gerarHtmlCorrigidoCertificado`)**: gera HTML em Standards Mode (`<!DOCTYPE html>`) com 2 seções explícitas `.cert-page-front` e `.cert-page-back` (sem `thead`/`tfoot` group e sem `<td height="650px">`), saindo em **exatamente 2 páginas A4 paisagem com Escala 100%** no Chrome/Edge/Firefox.
  - Seletor **Formato de saída** adicionado ao painel (`localStorage` chave `sige_cert_formato_v1`, padrão `"pdf"`).
- **Validação realizada:**
  - `node --check` aprovado (`exit 0`).
  - Harness real executado no Chromium + impressão via Edge headless (`--print-to-pdf`):
    - `teste_vetorial.pdf`: `page_count="2"`, frente e verso completos, sem cortes.
    - `teste_vetorial_carimbos.pdf`: `page_count="2"`, carimbos alinhados sob `Secretário (a)` e `Diretor (a)`.
    - `teste_html_chrome.pdf`: `page_count="2"`, escala 100%, sem sobreposição de `<tfoot>`.
  - Pendente apenas teste ao vivo no SIGEDUCA-MT real (com as imagens originais `Brasao_de_Mato_Grosso.png`, `BRASAO.jpg` e `selo_nacional.gif`) e verificação do fluxo de reimpressão após as 2 emissões.

## Regra de negócio crítica / Próximos passos
1. **Testar a `v2.0.0` ao vivo com 1 aluno** (no Tampermonkey, conferir se o `@require` do `jsPDF` carregou normalmente e testar ambos os formatos: `PDF` e `HTML`).
   - Se o `window.open` (ou fallback XHR) captura a URL `hwgedhistcertificado.aspx?...` corretamente na primeira execução sem abrir aba nem diálogo de impressão.
   - Se o arquivo `CODIGO - NOME.html` baixado abre idêntico ao original (brasões, marca d'água, enquadramento em paisagem e escala de impressão em PDF).
2. **Investigar o limite de 2 impressões e a aba/tela de Reimpressão:**
   - O usuário informou que o SIGEDUCA **só permite 2 impressões**; depois disso é obrigatório ir na **aba/opção de reimprimir**.
   - Verificar em casa com um aluno que já atingiu as 2 impressões:
     - Se `#vIMPRIMIR_0001` vira `printer_no.gif` e `#vREIMPRIMIR_0001` passa a ser `printer.gif` na **mesma tela** `hwgedemissaocertificado.aspx` (nesse caso o fallback já implementado deve funcionar — apenas validar se o popup/HTML de reimpressão é idêntico).
     - Ou se existe **outra tela/aba separada** de reimpressão (com outra URL `.aspx`), exigindo novo mapeamento de seletores e novo `@match`.
     - Verificar também se o clique de reimpressão dispara algum `alert`/`confirm` ou modal intermediário.
3. **Confirmar carimbos:** validar se o usuário prefere remover totalmente o bloco de carimbos da UI ou manter oculto/desmarcado por padrão; se for usar, testar o alinhamento visual das três colunas (`Secretário (a)`, `Aluno (a)`, `Diretor (a)`).
4. **Atualizar links do cabeçalho (se aplicável):** enquanto o repositório permanecer privado, instalação/atualização automática via `raw.githubusercontent.com` exige acesso autenticado; instalar manualmente colando o código no Tampermonkey.

## Como rodar / testar
1. Validar sintaxe JavaScript:
   ```powershell
   node --check "c:\Users\Usuario\Documents\david\SCRIPTS\sigeduca-baixar-certificados-html\SIGEDUCA-Baixar-Certificados-HTML.user.js"
   ```
2. Instalar no Tampermonkey: **Criar novo script...** → colar `SIGEDUCA-Baixar-Certificados-HTML.user.js` → salvar (`Ctrl + S`).
3. Acessar `http://sigeduca.seduc.mt.gov.br/ged/hwgedemissaocertificado.aspx`, conferir a **Data de emissão**, colar um código de aluno de teste e clicar em **Iniciar Downloads**.
