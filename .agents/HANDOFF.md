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

## Regra de negócio crítica / Próximos passos (continuar em casa)
1. **Testar a `v1.0.0` com 1 aluno** (ex.: `2178285` ou outro com emissão disponível) e confirmar:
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
