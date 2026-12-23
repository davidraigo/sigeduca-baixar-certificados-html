# SIGEDUCA - Baixar Certificados em PDF/HTML

Userscript para Tampermonkey criado por **[@davidraigo](https://github.com/davidraigo)** para salvar em lote os certificados de conclusão do Ensino Médio do **SIGEDUCA-MT** diretamente em **PDF vetorial (2 páginas A4 paisagem sem cortes)** ou em **HTML corrigido (2 páginas A4 paisagem em escala 100%)**.

Basta colar os códigos dos alunos e o script consulta e baixa os certificados automaticamente — sem abrir popups, sem entrar na tela de reimpressão e sem disparar o diálogo de impressão.

## Tela atendida
- **Emissão de Certificado de Conclusão do Ensino Médio:** `hwgedemissaocertificado.aspx`

## Instalação rápida no Tampermonkey
1. Instale a extensão **Tampermonkey** no Firefox, Chrome ou Edge.
2. Clique diretamente no link de instalação abaixo (o Tampermonkey abrirá a tela de instalação automaticamente):
   - **[Instalar SIGEDUCA - Baixar Certificados em PDF/HTML](https://raw.githubusercontent.com/davidraigo/sigeduca-baixar-certificados-html/main/SIGEDUCA-Baixar-Certificados-HTML.user.js)**
3. *(Alternativa manual)* Abra o Tampermonkey → **Criar novo script...**, cole o conteúdo de [`SIGEDUCA-Baixar-Certificados-HTML.user.js`](./SIGEDUCA-Baixar-Certificados-HTML.user.js) e salve com `Ctrl + S`.

> O cabeçalho já inclui `@require` do `jsPDF 2.5.1` (`cdnjs.cloudflare.com`), que o Tampermonkey baixa automaticamente ao salvar.

## Como usar no dia a dia
1. Abra a tela **Emissão de Certificado de Conclusão do Ensino Médio** (`hwgedemissaocertificado.aspx`) no SIGEDUCA.
2. No painel flutuante **Download de Certificados** (canto inferior esquerdo), cole os códigos dos alunos (um por linha, vírgula ou espaço).
3. Confira a **Data de emissão** (sincronizada com a tela) e escolha o **Formato de saída**:
   - **PDF (2 páginas A4 paisagem)** *(padrão)* — gera o arquivo pronto em exatamente 2 folhas, sem corte para 3ª página e sem precisar ajustar a escala para 99%.
   - **HTML (2 páginas A4 paisagem)** — salva em HTML corrigido que imprime em 2 páginas exatas com escala 100%.
4. *(Opcional)* Marque **Imprimir carimbos** e clique em **Configurar ▾** para colar os dados de **Diretor(a)** e **Secretário(a)** (salvos no navegador e compartilhados com o script de históricos).
5. Clique em **Iniciar Downloads**.
6. Cada certificado é salvo automaticamente como `CODIGO - NOME.pdf` (ou `.html`) na pasta **Downloads**.

> **Dicas:**
> - Na primeira vez que baixar vários arquivos seguidos, o navegador pode pedir permissão para **"Baixar vários arquivos"** — clique em **Permitir**.
> - No **Firefox**, caso o navegador abra o PDF em uma aba nova em vez de apenas salvar, ajuste em **Configurações → Geral → Aplicativos → Portable Document Format (PDF) → Salvar arquivo**.
> - **Limite de 2 emissões:** o SIGEDUCA permite apenas 2 emissões pelo botão principal de imprimir. Alunos que já atingiram esse limite (disponíveis apenas via reimpressão) são pulados automaticamente sem sair da tela de consulta.

## Principais recursos
- **PDF vetorial direto em 2 páginas A4 paisagem:** gera frente (página 1) e verso/Observação (página 2) completos, com brasões, selo nacional, `2º Via` (quando houver), texto justificado com negritos preservados, quadro `REGISTRO`, assinaturas, autenticidade e marcas d'água em escala de cinza.
- **HTML corrigido em escala 100%:** reestrutura o documento em 2 páginas explícitas em Standards Mode, eliminando a quebra de `<tfoot>` do Chrome e o `<td height="650px">` que empurrava parte do verso para a 3ª página.
- **Sem popups nem perda de contexto:** intercepta `window.open` durante todo o lote e nunca aciona `#vREIMPRIMIR_0001` (que navega a própria aba para outra tela).
- **Blindagem contra emissão dupla:** guarda contra dupla instância do script, deduplicação automática da fila, bloqueio de `submit` nativo no clique em `#vIMPRIMIR_0001` e interceptor centralizado de `XMLHttpRequest` permitindo apenas 1 `POST` de emissão por aluno.
- **Carimbos opcionais no rodapé:** seção recolhível para salvar dados de Diretor(a) e Secretário(a) em `localStorage` (mesma chave `sige_carimbos_html_v1` do script de históricos).
- **Visual institucional clean e controles:** painel com identidade SEDUC-MT / SIGEDUCA, contador de códigos únicos, barra de progresso e botões **Pausar** e **Continuar** (mantendo a fila em `sessionStorage`).

## Licença
MIT
