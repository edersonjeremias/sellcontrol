# Manifesto de Design (Style Guide) - VM Kids Billing System

Este documento define as diretrizes estéticas, paleta de cores, comportamento de UI/UX e especificações de componentes do sistema de cobrança. O objetivo é manter um visual "Premium Dark Mode" (estilo aplicativo nativo) em qualquer nova implementação (ex: migração para React/Tailwind/Vite).

## 1. Tech Stack & Assets Base
* **CSS Framework Base:** Bootstrap 5.3.0 (ou utilitários equivalentes em Tailwind CSS).
* **Ícones:** FontAwesome 6.0.0.
* **Tipografia:** `system-ui, -apple-system, sans-serif`.
* **Tamanho Base da Fonte:** `0.85rem` (body), `0.95rem` (inputs/buttons).

## 2. Paleta de Cores (Super Dark Theme)
A interface não possui contrastes agressivos entre o fundo da tela e as janelas sobrepostas, criando uma imersão de app nativo.
* **Background Geral (Body & Modals):** `#121212`
* **Background de Superfícies (Navbar):** `#1a1a1a`
* **Background de Elementos (Cards, Inputs, Toasts, Caixas de Destaque):** `#1e1e1e`
* **Background Hover de Elementos:** `#252525`
* **Bordas e Divisórias:** `#2a2a2a` ou `#333333`
* **Texto Principal:** `#ffffff` ou `#e0e0e0`
* **Texto Secundário (Muted, Labels, Placeholders):** `#6c757d` ou `#adb5bd`
* **Cor de Foco/Highlight Principal:** Cyan/Info (`#0dcaf0`)

## 3. Cores de Status (Semântica)
Utilizadas nas bordas esquerdas dos cards e nos badges/ícones:
* **PAGO (Sucesso):** `#198754` (Verde)
* **ENVIADO (Info):** `#0dcaf0` (Cyan)
* **REENVIADO (Destaque):** `#6610f2` (Roxo/Indigo)
* **LEMBRETE (Aviso):** `#ffc107` (Amarelo)
* **PENDENTE (Neutro):** `#6c757d` (Cinza)
* **CANCELADO (Perigo):** `#dc3545` (Vermelho)

## 4. UI/UX Global Regras
* **Barra de Rolagem Invisível:** A rolagem deve funcionar, mas a barra (scrollbar) deve estar oculta.
    * CSS: `::-webkit-scrollbar { width: 0px; background: transparent; } body { -ms-overflow-style: none; scrollbar-width: none; }`
* **Sticky Header Inteligente:** A barra superior de filtros e métricas deve ser `position: sticky; top: 0; z-index: 1040` **apenas** em telas de desktop (`min-width: 768px`). Em mobile, ela deve rolar normalmente junto com a página para economizar espaço de tela.

## 5. Especificações de Componentes

### 5.1. Inputs, Selects e Campos de Texto
* **Background:** `#1e1e1e`
* **Border:** `1px solid #333333`
* **Border Radius:** `8px`
* **Padding (Altura Padronizada):** `12px 15px`
* **Cor do Texto:** `#ffffff`
* **Focus State:** Remove o `box-shadow` padrão do Bootstrap. Background muda para `#252525` e Borda muda para `#0dcaf0`.
* **Autocomplete do Navegador:** Forçar reset de fundo para manter o tema escuro: `input:-webkit-autofill { -webkit-box-shadow: 0 0 0 30px #2b2b2b inset !important; -webkit-text-fill-color: white !important; }`

### 5.1.1. Chave liga/desliga (o padrão para qualquer opção)

**Toda opção que se liga e desliga é a chave no formato do iOS** — pílula com
a bolinha branca correndo de um lado ao outro. Cinza desligada
(`--border-light`), verde ligada (`--green`). Vale para configuração,
preferência, coluna visível, permissão, módulo contratado, "pago", "ativo".
Não existe quadradinho de marcar para isso no sistema.

* **Medidas:** trilho `38x22px`, raio `11px`, bolinha branca `18px` com 2px de
  folga de cada lado. A versão `switch-sm` (`30x18px`, bolinha `14px`) é para
  linha densa — barra rápida, cabeçalho de campo, linha de tabela. A chave é
  menor que a do iOS de propósito: aqui a lista tem dez opções numa janela de
  navegador, não três numa tela de celular.
* **Como se faz:** nada. A regra do `index.css` pega
  `input[type="checkbox"]` direto, então tela nova nasce certa sem importar
  nada. Em código novo, o componente
  [Switch](src/components/ui/Switch.jsx) já traz rótulo, descrição e a área de
  clique inteira.
* **Nunca ponha `width`/`height`/`accentColor` no checkbox.** A chave tem
  tamanho próprio, e estilo inline esmagava ela — foi o que tive que limpar em
  14 telas ao criar o padrão. Hoje a medida da chave é `!important` e ganha de
  qualquer estilo inline e de qualquer container, porque meia dúzia deles
  (`.toolbar input`, `.filter-header-bar input`, `.modal-field input`,
  `.cp-filtros input`, `.cc-f input`) dimensionam **qualquer** input que caia
  dentro. Quem escrevia `width: auto` para escapar deles ficava com o trilho
  colapsado e só a bolinha branca solta na tela.
* **Trilho desligado é `#5f6368`.** Com `--border-light` (`#3c4043`) o trilho
  some no fundo do card e sobra a bolinha branca boiando, sem leitura de
  "chave desligada".
* **Lista de opções** (colunas visíveis, mostrar na lista): container com
  `className="lista-opcoes"`. Cada opção é um `<label>` com o `<input>`
  **antes** do texto — é isso que faz a linha inteira alternar no clique; o
  `row-reverse` do CSS é quem joga a chave para a direita, como nos Ajustes do
  iPhone. A linha é `5px` de respiro em cima e embaixo: a chave já dá altura.
* **Lista de opções pede teto de altura.** O overlay centraliza o modal, então
  o que passa da janela não sobra embaixo — some em cima **e** embaixo ao mesmo
  tempo, e a pessoa nem vê que falta coisa. Toda caixa que pode crescer leva
  `max-height: calc(100vh - 40px)`, `overflow-y: auto` e a classe
  `sem-scrollbar`.

**A única exceção é marcar itens numa lista** — escolher clientes, linhas de
romaneio, etiquetas para imprimir, dias de vale-transporte. Isso é seleção,
não configuração: leva `className="check-selecao"` e continua caixa de marcar
quadrada. Chave quer dizer "este ajuste está ligado"; caixa quer dizer "este
item está escolhido". Trocar os dois faz o usuário ler a tela errado.

### 5.2. Botões (Buttons)
* **Rótulo sem emoji.** O texto do botão é só texto: "Salvar", "Cartão", "Pagar com PIX". Nada de `💾 Salvar` ou `⚡ Pagar`. O sistema é uma ferramenta de trabalho e o emoji no rótulo tira a seriedade, além de renderizar diferente em cada aparelho. Quando precisar de apoio visual, use ícone FontAwesome — que é vetorial, herda a cor do tema e é consistente.
* Devem ter **exatamente a mesma altura** dos Inputs para formar grupos (Input Groups) visualmente perfeitos.
* **Padding:** `12px 15px`
* **Font Weight:** `600` (Semi-bold)
* **Border Radius:** `8px`
* **Display:** `inline-flex` (alinhamento perfeito entre ícones FontAwesome e o texto, com `gap: 8px`).

### 5.3. Cards (Lista de Cobranças)
* **Background:** `#1e1e1e`
* **Border Radius:** `8px`
* **Padding:** `14px`
* **Indicador de Status:** Borda esquerda espessa (`border-left: 4px solid [COR_DO_STATUS]`).
* **Hover State:** Transição suave (`transition: 0.2s`). Background clareia para `#252525`, sofre leve elevação (`transform: translateY(-1px)`) e ganha sombra sutil (`box-shadow: 0 2px 4px rgba(0,0,0,0.2)`).

### 5.4. Modals (Janelas Modais)
* **Foco Principal:** Zero contraste com o fundo.
* **Background do Content:** `#121212` (Idêntico ao Body).
* **Bordas Internas:** Separadores de Header e Footer sutis (`border-color: #2a2a2a`).
* **Comportamento Mobile:** Modais devem abrir em **tela cheia** (Fullscreen) em telas `sm-down` (celulares), agindo como uma nova "página" dentro do app.

### 5.5. Notificações (Toasts)
* **Background:** `#1e1e1e` com texto `#ffffff`.
* **Sombra/Profundidade:** Marcante para sobrepor a UI (`box-shadow: 0 8px 24px rgba(0,0,0,0.8)`).
* **Border Radius:** `8px`
* **Padding:** `16px 20px`
* **Animação:** Deve surgir de baixo para cima (`transform: translateY(20px)` para `translateY(0)` com fade in/out).