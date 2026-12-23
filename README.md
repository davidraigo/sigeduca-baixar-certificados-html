# SIGEDUCA - Baixar Certificados em HTML

Userscript para Tampermonkey criado por **[@davidraigo](https://github.com/davidraigo)** para baixar em lote o **HTML puro** dos certificados de conclusão do Ensino Médio no **SIGEDUCA-MT** — com brasões, marca d'água e orientação paisagem embutidos, sem abrir popup nem diálogo de impressão.

## Tela atendida
- **Emissão de Certificado de Conclusão do Ensino Médio:** `http://sigeduca.seduc.mt.gov.br/ged/hwgedemissaocertificado.aspx`

## O que o script faz
- Adiciona um painel flutuante no padrão visual **SEDUC-MT / SIGEDUCA** no canto inferior esquerdo.
- Recebe uma lista de códigos de alunos (um por linha, vírgula ou espaço) e consulta cada um automaticamente via controles da tela (`#vGEDALUCOD` e `BCONSULTAR`).
- Mantém o campo **Data de emissão** sincronizado com `#vDATAEMISSAO` da página.
- Detecta automaticamente o botão ativo da linha: usa **Imprimir** (`#vIMPRIMIR_0001`) ou, se indisponível, faz fallback para **Reimprimir** (`#vREIMPRIMIR_0001`).
- Intercepta temporariamente `window.open` (com fallback em `XMLHttpRequest`) para capturar a URL criptografada de `hwgedhistcertificado.aspx?...` **sem abrir popup nem disparar `window.print()`**.
- Realiza o primeiro e único `GET` no certificado, extrai `#HTML`, embute `Tema_GED.css`, estilos `@media print { @page { size: landscape; } }` e todas as imagens (`Brasao_de_Mato_Grosso.png`, `BRASAO.jpg`, `selo_nacional.gif`) em Base64.
- Gera arquivo HTML puro em **Quirks Mode** (sem `<!DOCTYPE html>`) para preservar layout, margens e escala idênticos ao original, salvo como `CODIGO - NOME.html`.
- Oferece opção recolhível de **Imprimir carimbos** (desmarcada por padrão), compartilhando a mesma chave `sige_carimbos_html_v1` do script de históricos.

## Instalação no Tampermonkey
1. Instale a extensão **Tampermonkey** no navegador (Chrome, Edge ou Firefox).
2. Abra o Tampermonkey → **Criar novo script...**, cole o conteúdo de [`SIGEDUCA-Baixar-Certificados-HTML.user.js`](./SIGEDUCA-Baixar-Certificados-HTML.user.js) e salve com `Ctrl + S`.

## Como usar
1. Acesse **Emissão de Certificado de Conclusão do Ensino Médio** (`hwgedemissaocertificado.aspx`) no SIGEDUCA-MT.
2. Confira a **Data de emissão** desejada.
3. Cole os códigos dos alunos no painel e clique em **Iniciar Downloads**.
4. Cada certificado será baixado automaticamente como `CODIGO - NOME.html`.

> **Nota sobre o limite de 2 impressões:** o SIGEDUCA permite apenas 2 emissões pelo botão principal de imprimir; após esse limite é necessário usar o fluxo de reimpressão. Consulte [`.agents/HANDOFF.md`](./.agents/HANDOFF.md) para o status de validação desse fluxo.

## Licença
MIT
