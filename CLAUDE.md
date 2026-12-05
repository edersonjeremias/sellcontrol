# SellControl — regras para quem mexe no código

Sistema SaaS multi-tenant de vendas em live. Vendido por assinatura mensal:
cada empresa paga pelo que tem habilitado.

Arquitetura e padrões de código: [gemini.md](gemini.md).
Visual e comportamento de UI (dark mode, zero scrollbar, sem `alert()`):
[Manifesto de Design.md](Manifesto%20de%20Design.md).
Histórico e decisões: [manifesto.md](manifesto.md).

---

## REGRA Nº 1 — página ou recurso novo entra no catálogo de módulos

**Nada novo no sistema fica fora de Empresas → Módulos por Empresa.** Toda
página é negociável e todo canal público (loja, link da bio, portal, link de
frete, rastreio) é vendável. Se não estiver no catálogo, não dá para cobrar
por ele e todas as empresas o recebem de graça.

Ao criar **qualquer** página nova, módulo novo ou canal público novo, antes de
considerar o trabalho pronto:

### 1. Entre no catálogo — [src/lib/modulos.js](src/lib/modulos.js)

Uma linha no array `MODULOS`, com `slug`, `label`, `categoria`, `tipo`
(`pagina` ou `recurso`), `icon`, `order_index`, `preco` (mensalidade padrão
sugerida), `roles` (cargos que podem abrir, ou `null`), `essencial` (quase
sempre `false`) e `descricao` (uma linha, que o master lê na hora de vender).

Este arquivo é a **fonte única**. Não crie uma segunda lista de páginas em
nenhum serviço ou componente — já existiu uma em `authService.js` e as duas
viviam divergindo.

### 2. Proteja a rota — [src/App.jsx](src/App.jsx)

- Tela normal: `<RequirePage slug="meu-slug">`. Ela checa, nessa ordem,
  o módulo da empresa, o cargo (campo `roles` do catálogo) e a permissão por
  usuário (`pages_access`).
- Tela que é de todo mundo da empresa quando o módulo existe (quiosque de
  ponto, por exemplo): `<RequireModulo slug="meu-slug">`.
- `RequireRole` sozinho é só para as telas do dono do SaaS (`/admin`,
  `/master/empresas`). Usar nas outras deixa a página fora da negociação.

### 3. Canal público trava no banco, nunca no front

Página que abre sem login (`/loja/...`, `/bio/...`, `/portal/...`,
`/f/<codigo>`, rastreio) tem que conferir o contrato onde o visitante não
alcança:

- Edge Function ou rota em `api/`: `supabase.rpc('tenant_tem_modulo', { p_tenant_id, p_slug })`.
- Função SQL `SECURITY DEFINER`: `IF NOT tenant_tem_modulo(v_tenant_id, 'slug')`.
- Canal que abre por slug de empresa: `canal_publico(p_slug, p_canal)` resolve
  e só responde se o módulo estiver ligado.

Erro ao consultar o módulo **deixa passar e registra no log**: loja fora do ar
por engano custa venda de verdade. E operação de dinheiro que já aconteceu
(confirmar pedido pago) nunca é travada.

### 4. Abas e atalhos escondem o que não foi contratado

Em componente, use `const { temModulo } = useAuth()` e esconda a aba, o botão
ou o atalho. Exemplo: as abas Loja e Link da Bio em Configurações.

Detalhes, decisões e o que ainda falta:
[INSTRUCOES_MODULOS_SAAS.md](INSTRUCOES_MODULOS_SAAS.md).

---

## Multi-empresa e segredos

O sistema tem mais de uma empresa dentro do mesmo banco. Três regras que valem
para qualquer código novo:

1. **`tenant_id` é obrigatório, nunca tem padrão.** Não escreva
   `tenantId || import.meta.env.VITE_TENANT_ID`. Esse fallback existe em
   serviços antigos e faz uma chamada sem tenant gravar na empresa do Ederson
   sem dar erro. Em código novo, falte o tenant, estoure.
2. **Credencial de empresa não cai em variável de ambiente.** Token do Mercado
   Pago, token do Melhor Envio e afins vêm de `configuracoes` daquele
   `tenant_id`. Sem token configurado, o certo é erro com mensagem clara —
   cair no token do ambiente é cobrar na conta de outra empresa.
3. **Quem usa `SUPABASE_SERVICE_ROLE_KEY` valida o chamador.** Service role
   ignora RLS. Em rota de `api/` ou Edge Function, confira o
   `Authorization` com `supabase.auth.getUser()` e cheque `tenant_id`/role no
   `users_perfil` antes de agir (modelo: `api/mp-extrato.js`), ou use um
   segredo **por empresa**, guardado no banco (modelo:
   `supabase/functions/receber-solicitacao-envio`). E segredo nenhum mora em
   `src/` — tudo em `src/` vai inteiro para o navegador.

## Campo de dinheiro — um padrão só, em todo o sistema

**Todo** campo que recebe dinheiro digita igual ao preço da tela de Vendas:
preço, promoção, custo, crédito de cliente, vale, salário, conta a pagar,
frete, valor declarado, valor de cobrança, mensalidade de módulo. Não invente
outro, e não escreva outra máscara — já existiram quatro cópias dela
(`rhService`, `freteUi`, `ContasPagarPage` e `utils/moeda`), e o mesmo gesto
dava resultado diferente conforme a tela.

**Como se comporta:** quem digita só aperta números, e o valor se monta da
direita para a esquerda, em centavos — `7` vira `0,07`, `79` vira `0,79`,
`7990` vira `79,90`, `799000` vira `7.990,00`. Sem precisar digitar a vírgula,
sem o cursor pular, e com o separador de milhar aparecendo sozinho.

**Como se faz** — tudo em [src/utils/moeda.js](src/utils/moeda.js), que é a
fonte única:

| momento | função |
|---|---|
| no `onChange` do campo | `formatarAoDigitar(valor, maxDigitos)` |
| abrindo um formulário com valor do banco | `valorParaInput(numero, maxDigitos)` |
| na hora de gravar | `parseMoney(texto)` — ou `parseMoneyOuNulo`, onde vazio precisa ser diferente de zero |

O campo é `inputMode="numeric"` com `placeholder="0,00"`. **Nunca
`type="number"`**: ele traz a setinha, aceita ponto e não deixa mascarar.

**O input nunca tem estado próprio.** O valor vem do estado do pai e volta
por `onChange` — nada de `useState` local espelhando o campo. Foi exatamente
isso que fez a coluna Promoção cobrar `0,79` no lugar de `79,00` de várias
clientes: o estado local não passava pela formatação, e a tela mostrava um
valor enquanto o banco guardava outro.

**Valor que vem do banco passa por `valorParaInput` antes de entrar no
campo.** Número cru (`169`) no campo mascarado é bomba: a tela mostra `169` e
o primeiro toque na tecla relê tudo como centavos.

**O teto é escolhido pelo campo**, com duas constantes exportadas:

- `DIGITOS_PRECO` (6) = `9.999,99` — preço, promoção e custo de peça. É o
  padrão da função. Coluna de tabela que mostre preço precisa caber esse valor:
  abaixo disso o número sai cortado justamente quando passa de mil, que é
  quando o erro custa caro.
- `DIGITOS_VALOR` (9) = `9.999.999,99` — todo o resto. Salário, conta a pagar e
  vale passam de R$ 10 mil sem susto, e limitá-los a `9.999,99` impediria de
  digitar valor legítimo.

Única exceção no sistema: o campo **Desconto** de Cobranças, que aceita
`50,00` ou `10%`. Campo que troca de unidade conforme o que se digita não
comporta máscara de centavos — se nascer outro assim, deixe claro na tela.

## Opção liga/desliga — a chave do iOS, em todo o sistema

**Toda opção que se liga e desliga é a chave no formato do iPhone**: pílula
cinza quando desligada, verde quando ligada, bolinha branca correndo de um
lado ao outro. Configuração, preferência, coluna visível, permissão, módulo
contratado, "pago", "ativo" — todas. Não existe quadradinho de marcar para
isso.

**Você não precisa fazer nada para seguir:** a regra em
[src/index.css](src/index.css) pega `input[type="checkbox"]` direto, então
tela nova nasce certa. Em código novo use
[`<Switch>`](src/components/ui/Switch.jsx), que já traz rótulo, descrição e a
linha toda clicável.

**Nunca ponha `width`, `height` ou `accentColor` no checkbox** — estilo inline
esmaga a chave. Em linha densa (barra rápida, cabeçalho de campo) use
`className="switch-sm"`.

**Lista de opções** (Colunas Visíveis, Mostrar na lista): container com
`className="lista-opcoes"`, cada opção um `<label>` com o `<input>` **antes**
do texto — é isso que faz a linha inteira alternar no clique, e o CSS joga a
chave para a direita.

**Exceção: marcar itens numa lista.** Escolher clientes, linhas de romaneio,
etiquetas para imprimir, dias de vale-transporte — isso é seleção, não
configuração, e leva `className="check-selecao"`, continuando quadrado. Chave
diz "este ajuste está ligado"; caixa diz "este item está escolhido".

Detalhes de medida em
[Manifesto de Design.md](Manifesto%20de%20Design.md), seção 5.1.1.

## Banco de dados

- Mudança de schema vai em `supabase/migrations/<AAAAMMDD>_<assunto>.sql`,
  **idempotente** (`IF NOT EXISTS`, `CREATE OR REPLACE`, `ON CONFLICT`), para
  poder rodar de novo sem quebrar nada.
- Toda tabela nova tem `tenant_id` e RLS por tenant.
- Entregue o SQL como **arquivo inteiro colável**, nunca como trecho solto de
  dentro de um bloco.
- Ao recriar uma função que já existe (`CREATE OR REPLACE`), parta da versão
  mais recente nas migrations — não da que está na sua memória. Já aconteceu
  de uma recriação apagar um campo que outra migration tinha acabado de somar.

## Rotina de trabalho

- Lógica de banco em `src/services/`, nunca `supabase` direto na página.
- Build local quebrado não significa Vercel quebrada: confira antes de alarmar.
- Ao final de cada tarefa, commit e push para `main` — a Vercel publica sozinha.
- Mensagem de commit em português, sem emoji, dizendo o efeito para quem usa.
- **Toda alteração entra no registro abaixo**, na mesma tarefa em que foi
  feita: página ou módulo novo, mudança de regra, migration, correção que muda
  comportamento. Uma linha, com data. Quem abre o projeto amanhã lê daqui.

---

## Registro de alterações

Mais recente em cima. Página nova também entra no catálogo (Regra nº 1).

### 05/12/2026 — o importador diz onde estão as vendas a cobrar

Duas peças enviadas pelo aviãozinho não apareciam em Importar Vendas. Não era
bug: as vendas estavam com **data da live 05/11** (o campo DATA da tela de
Vendas tinha ficado no mês anterior) e a busca era feita em 05/12. Rodando a
mesma consulta nas duas datas, 05/11 trazia as duas peças.

O que custou o diagnóstico foi a tela: **"Nenhuma venda nova encontrada" não
diz se o errado é a data, a live ou o status.** São três filtros e uma frase
só. Agora, quando a busca volta vazia, o modal lista em que datas existe venda
a cobrar — com a live, a contagem de peças e clientes, e um botão que já
preenche a data.

Quatro decisões:

- **As datas candidatas são ordenadas por `created_at`, não por `data_live`.**
  Por data da live, quem lança uma live de semanas atrás — ou erra a data, que
  é justamente o caso — fica atrás de todas as mais novas e nunca entra nas
  candidatas varridas. Por data de lançamento, o que se acabou de digitar vem
  primeiro.
- **A dica ignora o filtro de live.** Escolher a live errada é tão comum quanto
  errar a data, e a dica mostra qual live é cada data.
- **Reusa `buscarVendasParaCobranca` em vez de recontar por fora.** Uma
  segunda contagem divergiria do que o Buscar realmente traz no dia em que o
  filtro mudasse, e a tela passaria a prometer venda que não aparece.
- **Teto de 12 datas varridas e 3 mostradas**, porque roda em cima de um
  clique: cada data custa as três consultas do importador.

Conferido nos dois sentidos, sem alterar dado nenhum: com tudo cobrado a dica
fica vazia; escondendo uma cobrança existente, ela aponta a data certa com a
cliente e a live.

Só front. Sem migration.

### 03/12/2026 (7) — a nota do cliente ao lado do @ na digitação da live

Quem digita a live decidia no escuro: o bloqueio por cobrança pendente, que já
existia, responde "tem dívida agora" e nada mais. Quem pagou com 15 dias de
atraso três vezes e hoje está quitada passava como cliente nova. Agora o @
leva um **chip colorido** com a nota, no dropdown do autocomplete e ao lado do
nome já escolhido: verde ≥90, amarelo 70–89, laranja 50–69, vermelho <50, com
o detalhe no hover ("2 atrasos, pior: 9 dias · 1 peça cancelada").

A nota parte de 100 e desconta o histórico de 12 meses: **1 ponto por dia de
atraso** e **3 por peça cancelada** na Expedição. Cobrança paga no dia **soma
1 de volta**, até o limite de 100.

Quatro decisões, que são o conteúdo da tarefa:

- **Teto de 5 pontos por cobrança atrasada.** Sem teto, uma cobrança de R$ 30
  parada há 8 meses vale −240 e a nota para de comparar clientes: vira só
  "quem tem dívida velha", e a cliente que atrasou dois dias fica igual à que
  nunca pagou.
- **O vencimento não é o dia da live, é `GREATEST(data, created_at)`.** A
  cobrança é gravada quando a loja roda "gerar cobranças do dia"; gerar no dia
  seguinte faria todo mundo nascer com um dia de atraso — atraso da loja
  descontado da cliente.
- **Bônus por pagar no dia**, senão a nota só pune: cliente boa e cliente nova
  ficariam as duas em 100. Com o bônus, quem paga em dia há dois anos tem
  folga para um tropeço, e quem não tem histórico cai no primeiro atraso.
- **Cliente sem histórico não recebe nota**, recebe o selo cinza **novo**. 100
  ali leria como "ótima pagadora" quando o certo é "não sei ainda".

**O cancelamento entra sem motivo gravado, e isso é uma escolha consciente.**
`vendas.status = 'Cancelado'` é um valor só: peça cancelada por falta de
estoque, defeito ou erro de preço desconta da cliente igual a desistência
dela. Preferimos entregar hoje com o detalhe no hover, para a pessoa julgar, a
esperar um campo de motivo na Expedição. Quando esse campo existir, é filtrar
dentro de `cliente_notas`.

A conta é do banco (`cliente_notas`), não do navegador: são duas varreduras de
12 meses em `cobrancas` e `vendas`, e trazer essas linhas para somar na tela
custaria mais que a página inteira. Roda uma vez, na abertura de Vendas, e
vira um mapa que o autocomplete consulta a cada tecla sem ir ao banco. Fica
**fora de `listas`** de propósito: aquele objeto é substituído inteiro pelos
três recarregamentos de cadastro da tela, e a nota iria embora em cada um.

Quatro detalhes que davam erro silencioso:

- **`SECURITY DEFINER` com checagem de `users_perfil` por dentro.** A policy de
  `vendas` é `USING (true)`, então sem a checagem bastaria o `tenant_id` de
  outra empresa para ler a reputação da carteira de clientes dela.
- **Cobrança paga sem `data_pagamento`** (baixa manual antiga) conta zero dia.
  Pelo caminho normal ela cairia no ramo "pendente" e acumularia atraso até
  hoje — cobrando de quem já pagou. Também não ganha bônus: não se sabe
  quando entrou.
- **A chave do cliente é o @ normalizado**, agora em
  [src/lib/cliente.js](src/lib/cliente.js) (`chaveCliente`), com
  `cobrancasService.nomeNorm` delegando. 'bruh.correia' e 'bruhcorreia' são a
  mesma pessoa, e sem isso o histórico dela se dividiria em dois.
- **A seção de pesos em Configurações só aparece depois da migration.**
  `saveConfig` manda o form inteiro num upsert: coluna inexistente derruba o
  salvamento da tela toda. Como a Vercel publica no push e o SQL é aplicado à
  mão, existe uma janela entre os dois — nela a seção fica escondida e fora do
  payload, em vez de quebrar Configurações.

Os seis pesos ficam em `configuracoes` (base, ponto por dia, teto por
cobrança, peso do cancelamento, bônus e janela em meses), editáveis em
Configurações → Configurações da Empresa. Zero em qualquer um desliga aquele
critério. Convenção de cobrança é coisa de cada loja.

Coluna CLIENTE de Vendas foi de 170px para 200px: ela passou a levar o chip ao
lado do nome, e com a largura antiga o input perdia espaço justamente na tela
em que se digita mais rápido.

Não entra no catálogo de módulos: não é página nem canal público, é
comportamento da tela de Vendas, que já é vendida.

Migration:
[20261203_nota_cliente](supabase/migrations/20261203_nota_cliente.sql).

### 03/12/2026 (7) — o estoque baixava da peça errada, e ninguém via

Relato: excluir a linha na lixeira não devolvia a peça ao estoque. O
diagnóstico mostrou outra coisa — os dois gatilhos ativos, **40 de 40**
vendas do dia com `estoque_produto_id` preenchido. A baixa e a devolução
sempre rodaram. O que estava errado era **de qual peça**.

20261121b casou venda com produto pelo código, assumindo que o código
identificasse a peça. Não identifica: **2.493 das 2.909 peças ativas (86%)**
dividem código com outra, e o código 1104 sozinho responde por dez peças —
Regata, Pijama, Blusinha, Manta, Camiseta, Vestido. O desempate
(`publicado_loja DESC, quantidade DESC, created_at DESC`) escolhia uma
qualquer: vendia-se o Vestido e baixava de uma Regata. Ao excluir, a
devolução voltava certinho — para a Regata. Quem olhava o Vestido via o
estoque intacto e concluía que não voltava.

Quando a linha vem da busca de produtos a tela **sabe** qual peça é. O id
ficava em `_produtoId`, em memória, e nunca chegava ao banco. Agora vai em
`vendas.produto_id` e tem prioridade sobre o código
([20261203b](supabase/migrations/20261203b_vendas_estoque_por_produto_id.sql)).
O gatilho passou a escutar `produto_id` além de `cliente_nome` e `codigo`.

**O palpite continua para peça digitada à mão**, que não tem outra pista — e
com 86% de códigos repetidos ele continua errando. A saída para esse caso é
cadastro com código próprio, não código melhor de adivinhar.

Fica em aberto: as vendas antigas têm `estoque_produto_id` apontando para a
peça sorteada, então o estoque de boa parte do catálogo está trocado entre
peças de mesmo código. Corrigir exige saber qual peça era de verdade, e essa
informação não foi guardada.

**Premissa de identificador se confere contando**, não lendo o código que a
usa: a função parecia correta e rodou duas semanas acertando a peça errada.

### 03/12/2026 (6) — Produtos soma o custo e o preço do que está filtrado

Depois de cadastrar o lote do dia não havia como saber quanto ele custou nem
quanto vai render: era somar na calculadora. A engrenagem ganhou **Somar
custo e preço**, que abre uma barra acima da paginação com peças, custo,
preço e a margem entre os dois. Nasce desligada — é número de gestão, não do
dia a dia.

A soma é do **filtro inteiro**, não da página. A paginação é do servidor e
mostra 10 por vez: somar o que está na tela diria R$ 1.400 onde o lote de 44
peças custou R$ 6.000. Como o recorte tem que ser idêntico ao da lista, os
filtros saíram de dentro de `getProdutos` para `aplicarFiltros`, usada pelas
três queries (lista, contagem e soma) — duplicar a condição é garantir que um
dia elas divirjam e o rodapé passe a somar outro conjunto.

**O PostgREST devolve no máximo 1000 linhas e não avisa que cortou.** Uma
soma simples passaria a mentir em silêncio no dia em que o catálogo passasse
de mil peças, mostrando um total menor sem nada na tela indicando o corte.
`getTotaisProdutos` lê em blocos de 1000 até a última página, e acima de 50
mil peças devolve `incompleto` — a barra então diz que a soma é parcial.

A soma fica **fora do efeito da lista**: ela não muda ao virar de página, e
repeti-la a cada página varreria o catálogo à toa. Em compensação ela só
refaz quando um filtro muda — editar um preço na tabela não move o total até
a lista ser recarregada.

Soma o valor de cada peça, **sem multiplicar pela quantidade**: muita peça
tem o estoque em branco, e multiplicar zeraria a maior parte do lote.

Só front. Sem migration.

### 03/12/2026 (5) — a chave colapsada: container que dimensiona input

Duas telas quebraram com a chave: em Vendas a opção "Sem estoque" virou uma
bolinha branca solta fora da barra, e em Configurações → Transportadoras as
Modalidades ocultas viraram círculos por cima do texto.

A causa não eram as duas telas. **Meia dúzia de containers do sistema
dimensiona qualquer `input` que caia dentro** — `.toolbar input`,
`.filter-header-bar input`, `.modal-field input`, `.cp-filtros input`,
`.cc-f input`, todos com `width: 100%` e `height: 36px`. Quem escrevia o
checkbox dentro deles punha `width: auto` para escapar; com `appearance: none`
isso colapsa o trilho e sobra só o `::after`, a bolinha. Em Transportadoras
sobrou um `width: 18px` que eu não tinha limpado, e 18px num raio de 11px é um
círculo.

Limpar caso a caso não resolve: o próximo container com `width: 100%` quebra
de novo. **A medida da chave virou `!important`** (incluindo `min-`/`max-`) e
ganha de container e de estilo inline. É onde o `!important` se paga: é o
invariante do padrão, não um remendo de especificidade.

Duas coisas a mais vieram junto:

- **Trilho desligado passou de `--border-light` (#3c4043) para `#5f6368`.** O
  cinza antigo sumia no fundo do card — a chave desligada lia como bolinha
  branca boiando, sem trilho nenhum.
- `.filter-header-bar`: os dois campos de busca tinham `max-width: 50%` cada,
  então juntos tomavam a barra inteira e empurravam a opção ao lado para fora
  da tela. Viraram `flex: 1 1 0` com `min-width: 0`, que já os deixa iguais e
  ainda cede espaço para o que vem depois. A chave dessa barra é `switch-sm`.

### 03/12/2026 (4) — chave menor e modal que não corta mais

A chave de ontem ficou grande demais numa lista de dez opções: trilho de
`44x26` virou `38x22` (bolinha 18), e `switch-sm` foi de `34x20` para
`30x18`. O respiro da linha caiu de `10px` para `5px` — a chave já dá altura
sozinha. A linha saiu de 46px para 32px, e o modal de colunas de Produtos
encolheu de ~500px para ~370px.

**O corte em cima e embaixo, porém, não era tamanho — era falta de teto.**
`.modal-config` não tinha `max-height` nenhum. Como o overlay centraliza, o
que passa da janela não sobra embaixo: some metade de cada lado ao mesmo
tempo, e quem olha nem percebe que falta opção. Agora tem
`max-height: calc(100vh - 40px)` com rolagem interna e barra escondida
(classe nova `sem-scrollbar`, para reusar). O mesmo teto entrou no modal de
colunas de Vendas; o de Produção já tinha.

**Caixa que cresce com o conteúdo precisa de teto de altura** — a regra
entrou no Manifesto (5.1.1). Modal centralizado que estoura a janela não
mostra barra de rolagem nem corta só embaixo: ele esconde as duas pontas.

### 03/12/2026 (3) — opção liga/desliga virou a chave do iOS

As opções do sistema eram quadradinhos de marcar do navegador, cada tela com
um tamanho (13, 14, 15, 16, 18 ou 20px) e uma cor de `accentColor` diferente.
Viraram uma chave só, no formato dos Ajustes do iPhone: cinza desligada, verde
ligada, bolinha branca correndo. A regra está na seção **Opção liga/desliga**
e, com medidas, no Manifesto de Design (5.1.1).

**A regra pega `input[type="checkbox"]` direto, em [index.css](src/index.css)**
— de propósito. Um componente que precisa ser importado é um componente que a
próxima tela esquece; assim ela nasce certa sem ninguém lembrar. O
[`<Switch>`](src/components/ui/Switch.jsx) existe para código novo e só
acrescenta o que se repetia à mão: rótulo, descrição e a linha toda clicável.

Para a chave caber, tive que **tirar `width`/`height`/`accentColor` inline de
14 telas** e de 4 arquivos de CSS (`produtos.css`, `avisos.css`, `portal.css`,
e a largura das colunas de Produtos): estilo inline esmagava a pílula num
quadrado de 14px. Daí a regra escrita de não dimensionar checkbox.

**Nem tudo virou chave.** Marcar itens numa lista — clientes, linhas de
romaneio, etiquetas para imprimir, assuntos, filtros da loja, dias de
vale-transporte — continua caixa quadrada, com `className="check-selecao"`
(14 pontos). Chave diz "este ajuste está ligado"; caixa diz "este item está
escolhido", e trocar os dois faz ler a tela errado. Se você preferir chave
também ali, é mudar a classe.

A lista de opções ganhou o formato do print: texto à esquerda, chave à
direita, risco fino separando (`className="lista-opcoes"`). Aplicada nos três
modais de coluna que existiam com três estilos diferentes — Produtos, Vendas e
Produção.

Só front e CSS. Sem migration.

### 03/12/2026 (2) — campo de dinheiro igual em todo o sistema

O **Valor** de Créditos de Clientes aceitava texto solto: digitar `169` gravava
R$ 169,00 ali, mas os mesmos `169` na tela de Vendas viram R$ 1,69. O pedido
foi alinhar esse campo com o preço de Vendas — e, já que era para alinhar,
alinhar o sistema inteiro. A regra está na seção **Campo de dinheiro**, que
substituiu a antiga "Campo de preço".

**Havia quatro cópias da mesma máscara** — `utils/moeda`, `rhService`,
`freteUi` e uma local em `ContasPagarPage` — e **cinco** de `parseMoney`
(`vendasService`, `produtosService`, `cobrancasService`, `producaoService`,
`ComprasPage`). [src/utils/moeda.js](src/utils/moeda.js) virou a fonte única;
as outras passaram a delegar, mantendo os nomes antigos (`mascaraValor`,
`parseValor`, `parseMoney`, `parseMoeda`) para não mexer em 30 chamadas.

As duas versões divergiam em duas coisas, e as duas foram conciliadas: o teto
de 6 dígitos virou o parâmetro `DIGITOS_PRECO` / `DIGITOS_VALOR` (salário e
conta a pagar passam de R$ 10 mil, e `9.999,99` os quebraria), e o separador
de milhar, que só o RH tinha, passou a valer para todos. Por isso as colunas
Preço e Promo foram de 92px para 100px: o pior caso virou `9.999,99`, um
caractere mais largo — e foi exatamente esse corte o bug de 27/11.

Campos que não seguiam o padrão e agora seguem: Valor do crédito, Valor Total
da cobrança manual, Valor da Parte 1 da divisão, Preço Unit. de Compras, Valor
Declarado de Etiquetas, mensalidade em Módulos por Empresa, e os **dois campos
de preço de Vendas que escapavam** — o do modal de edição e o de Editar
Vendas, que só filtravam dígito e vírgula. Os cinco primeiros eram
`type="number"` ou texto cru.

Em Módulos por Empresa o `preco_mensal` continua **número** no estado (a soma
da mensalidade e o salvamento contam com isso): a máscara entra no caminho de
ida e o texto do campo sai do próprio número, sem estado espelho.

**Exceção declarada:** o campo Desconto de Cobranças aceita `50,00` ou `10%`.
Campo que troca de unidade conforme o que se digita não comporta máscara de
centavos.

`LinhaVenda.jsx` não é importado por ninguém desde que `TabelaRow` assumiu —
a máscara dele foi corrigida junto, mas o arquivo é candidato a sumir.

Só front. Sem migration.

### 03/12/2026 — pagar as horas numa linha só, para acerto informal

O fechamento só sabia lançar as três verbas separadas, como a folha de
registrado pede. Em acerto informal não há folha para discriminar verba, e o
total de horas saía maior do que o saldo do espelho (8h44 + 4h57 = 13h41
contra 7h51), o que lê como erro de conta.

`separarNoturno` é a segunda escolha do modal, independente da primeira:

- **quais horas** — por dia (13h41) ou saldo do mês (7h51);
- **como lançar** — separado por verba ou uma linha só com o adicional de
  hora extra.

Com uma linha só, as horas noturnas entram como hora extra comum e o adicional
noturno não é lançado. O modal diz isso em amarelo: serve para acerto
informal, e **não dispensa o adicional** se a relação for reconhecida como
emprego.

Como as verbas são ligadas ao fechamento por `verba`, relançar no outro modo
**apaga as linhas que zeraram** e atualiza a que ficou — não há lançamento
órfão a limpar à mão.

Conferido com novembro: R$ 233,79 por dia separado, R$ 134,49 saldo separado,
R$ 117,75 saldo em linha única (7h51 × R$ 10,00 × 1,5).

Só front. Sem migration.

### 01/12/2026 (9) — PDF de comissões saía com o card escuro no fim

O PDF do Relatório de Comissões terminava com um retângulo preto: era o card
**Comissão por vendedora**, da tela, entrando na folha. Ele já tinha
`className="print:hidden"` — só que **o projeto não usa Tailwind**, então a
classe nunca existiu e não escondia nada. Na tela ninguém notava; na
impressão, o card está dentro de `[data-print-area]`, e a regra
`[data-print-area] * { visibility: visible }` o trazia junto, com o fundo
escuro e o botão "Lançar no RH".

A regra `[class~="print:hidden"]` entrou no bloco `@media print` da página e
faz a classe valer de verdade (seletor por atributo, sem precisar escapar o
`:` dentro do template literal). Vale para os dois usos do arquivo: o card e a
barra de filtros.

**Classe utilitária de framework que o projeto não tem é classe morta** — o
`hidden print:block` do cabeçalho do relatório é o mesmo caso ao contrário: o
título aparece na tela porque `hidden` também não existe. Em código novo, use
`.no-print` do [index.css](src/index.css), que é o padrão do projeto.

Só front. Sem migration.

### 01/12/2026 (11) — o desconto da falta escolhe em que acerto entra

Comissão e horas extras de novembro caem no acerto de dezembro, que é quando
a folha sai. O desconto da falta nascia no acerto do **próprio mês** — então a
falta de 10/11 ficou parada num acerto já fechado e não foi descontada do
pagamento. Incoerência minha: fiz o desconto antes e não voltei para alinhá-lo
quando as horas extras definiram a regra.

A ocorrência ganhou **Descontar no acerto de**, com o mês seguinte como padrão
e o campo à vista — nem sempre é o mês seguinte: falta no começo do mês pode
entrar no acerto do próprio mês, se a folha ainda não saiu.

`data_prevista` do lançamento passou a seguir o acerto escolhido, em vez da
data da ocorrência: com os dois apontando para meses diferentes, o mesmo
desconto aparecia num filtro por período e sumia no filtro por acerto — que
foi exatamente como o problema apareceu.

As ocorrências que já existem são preenchidas com o mês da própria ocorrência,
o comportamento de até agora, para nenhum desconto mudar de acerto sozinho.

Migration:
[20261201f_rh_ocorrencia_acerto](supabase/migrations/20261201f_rh_ocorrencia_acerto.sql).

### 01/12/2026 (10) — horas noturnas e horas extras calculadas e lançadas

O espelho marcava **Noturno** no dia mas não calculava nada, e as horas do mês
morriam ali: a folha era feita a mão. Agora o fechamento apura e lança em
Vales e Pagamentos, **uma verba por linha** — somar as três numa só esconde a
base de cálculo, que é o que o contador e a fiscalização pedem.

O que a lei manda e está implementado:

- **Janela noturna 22h–5h** (CLT art. 73), com o cruzamento da meia-noite
  tratado — a janela é verificada contra o dia anterior, o próprio e o
  seguinte, senão uma saída às 23h49 perderia parte do trecho.
- **Hora reduzida**: 52min30s valem uma hora. É vantagem separada do
  adicional e cumulativa com ele — 5h13 de relógio viram 5h58 de pagamento
  antes de qualquer percentual.
- **Hora extra noturna acumula os dois adicionais**, um sobre o outro.
- **Adicional noturno** sozinho nas horas noturnas dentro da jornada: a hora
  já está paga no salário, entra só o percentual.
- A extra do dia é contada **primeiro como noturna**, porque a hora que
  avança noite adentro é justamente a última.

`modo` é a decisão que a lei deixa para a empresa, e o modal mostra as duas:
hora extra é apurada **por dia** (13h41 em novembro), e abater um dia no outro
só vale com **acordo de banco de horas** (saldo líquido 7h51). Sem o acordo, o
modo `extras` é o correto.

O divisor mensal sai da jornada (semanal ÷ 6 × 30 — de onde vêm as 220h de
quem faz 44h) e **aparece na tela** junto do valor da hora, porque convenção
coletiva pode mandar outro. Os percentuais ficam em `configuracoes`
(`rh_adicional_extra`, `rh_adicional_noturno`), com os mínimos legais como
padrão.

Conferido com novembro: R$ 233,79 no modo extras, R$ 134,49 no modo saldo.

Migration:
[20261201e_rh_horas_a_pagar](supabase/migrations/20261201e_rh_horas_a_pagar.sql).

### 01/12/2026 (9) — recibo de pagamento saía com o CPF do dono

O cabeçalho do recibo caía em `configuracoes.cpf_cnpj` quando não havia CNPJ,
e esse campo é o documento do **remetente das encomendas** — serve para o
frete, não para dizer quem emprega num papel que a funcionária assina. Mesmo
erro já corrigido no espelho de ponto em 02/11; o recibo ficou para trás.

Agora o documento do empregador ou é CNPJ ou não sai: CPF de remetente não
vale como documento de empregador, e documento errado é pior que documento
nenhum.

Para o campo não ficar vazio, `meu_tenant_empresa()` (SECURITY DEFINER)
devolve nome e CNPJ **da própria empresa de quem chamou** — a RLS de `tenants`
só deixa o master ler a tabela, e abrir a tabela inteira para resolver um
cabeçalho seria desproporcional. `getEmpresaDocumentos` completa o que falta
ao carregar o RH, e a migration copia `tenants.cnpj` para `configuracoes.cnpj`
quando este estiver vazio.

Conferido gerando o PDF: com só o CPF do remetente não sai documento nenhum;
com o CNPJ preenchido sai o CNPJ.

Migration:
[20261201d_rh_cnpj_do_tenant](supabase/migrations/20261201d_rh_cnpj_do_tenant.sql).

### 01/12/2026 (8) — a ocorrência mostra em que acerto o desconto caiu

O desconto nasce com a **data da ocorrência**, então a falta de 10/11 cai no
acerto de novembro. Quem estava olhando Vales e Pagamentos filtrado em
dezembro não via nada e concluía que o lançamento não tinha sido criado.

A lista de Faltas e Atrasos passa a mostrar o selo **✓ no acerto nov/2026** ao
lado do valor, lendo os lançamentos por `ocorrencia_id`. Ocorrência que devia
ter desconto e ainda não tem lançamento aparece como **fora do acerto** em
amarelo — é o caso das que foram criadas antes desta mudança e precisam ser
abertas e salvas uma vez.

`getDescontosDeOcorrencias` engole o erro de coluna inexistente e devolve
vazio: sem a migration a aba continua funcionando, só sem o selo.

### 01/12/2026 (7) — desconto da falta é calculado e chega ao acerto

Quem lançava a falta tinha que calcular o valor de cabeça, e o número ficava
preso no resumo da aba: **não chegava em Vales e Pagamentos**, que é onde o
acerto acontece. Pior, o mesmo dia era cobrado duas vezes — em dinheiro pelo
desconto e em horas pelo saldo do espelho.

Três partes:

- `valorDescontoOcorrencia` calcula pelo salário: dia de falta é
  **salário ÷ 30** (CLT art. 64 — mês comercial, não o número de dias do mês),
  e atraso é `minutos × valor da hora ÷ 60`, com a hora saindo do dia dividido
  pela jornada. O campo nasce preenchido, mostra a conta ao lado e continua
  editável. **O DSR não entra**: falta sem justificativa também faz perder o
  descanso da semana, mas isso é decisão da loja e sumiria se calculado por
  dentro.
- A ocorrência passa a gerar um lançamento `DESCONTO` em Vales e Pagamentos,
  amarrado por `rh_lancamentos.ocorrencia_id` (índice único, `ON DELETE
  CASCADE`): regravar atualiza o mesmo desconto, apagar a ocorrência leva o
  lançamento junto. Como `DESCONTO` está fora dos tipos que viram conta a
  pagar, não contamina o Contas a Pagar.
- **Dia descontado em folha sai da conta de horas**: `previstas` do dia vira
  zero (ou cai os minutos do atraso), então o saldo não debita o que já foi
  cobrado em dinheiro. O espelho marca **Descontado em folha**.

Conferido: salário de R$ 2.000 dá R$ 66,67 de falta e R$ 4,17 em 30 minutos de
atraso; com o desconto lançado, o dia da falta sai de −8h00 para 0h00 no saldo
e continua contando como falta.

Migration:
[20261201c_rh_ocorrencia_desconto](supabase/migrations/20261201c_rh_ocorrencia_desconto.sql).

### 01/12/2026 (6) — horário flexível, para quem não tem hora fixa de entrar

A jornada é uma só por funcionário e todo dia era medido contra ela: quem
entra às 13h num dia e às 8h no outro aparecia com **Atraso 332min** num dia
de trabalho normal — número falso num documento que a funcionária assina.

Escala por dia da semana não resolveria: não há dia fixo para o turno da
tarde. A marcação `funcionarios.horario_flexivel` troca o critério — a pessoa
deixa de ter atraso apontado, e o que se cobra passa a ser a **carga do dia**
e o **intervalo de almoço**. Os horários da jornada continuam no cadastro
porque são eles que definem quantas horas valem o dia e qual o almoço mínimo;
só deixam de ser hora marcada para entrar.

Conferido com dois dias reais: 19/11 (13:32–23:49) sai de 332 minutos de
atraso para zero, mantendo o saldo de +1h31 e o aviso de almoço curto; 24/11
(08:32) sai de 32 para zero.

Também nessa rodada: dia com saída depois das 22h ou entrada antes das 5h
ganha a observação **Noturno**. Depois das 22h a hora vale mais (CLT art. 73)
e o sistema **não calcula** esse adicional — a marca existe para o dia não
passar batido no fechamento.

Migration:
[20261201b_rh_horario_flexivel](supabase/migrations/20261201b_rh_horario_flexivel.sql).

### 01/12/2026 (5) — ponto recusa a volta do almoço antes da hora

Uma funcionária voltou do almoço em 21 minutos e o ponto aceitou. A CLT
(art. 71) exige no mínimo uma hora de intervalo em jornada acima de seis
horas, e intervalo não cumprido vira hora extra com adicional: o sistema
estava acumulando passivo em silêncio.

A volta do almoço antes do tempo passa a ser **recusada**, dizendo quantos
minutos faltam. A trava está em `rh_registrar_ponto`, não na tela: a hora de
referência é a do servidor, e conferir só no aparelho deixaria a regra na mão
do relógio do celular.

O mínimo sai do próprio cadastro — a diferença entre a saída e a volta do
almoço da jornada. `funcionarios.intervalo_minimo_minutos` sobrepõe quando
preciso, e **0 desliga a trava** para quem tem jornada curta (abaixo de 6h a
lei não exige a hora).

No quiosque, `rh_funcionarios_ponto` passou a devolver o mínimo junto, então a
tela mostra "Volta do almoço em 14 min" no cartão e desabilita o botão com o
motivo — sem isso ela tiraria a selfie e digitaria o PIN para ser recusada no
fim. Mudar o retorno obrigou `DROP FUNCTION` antes do `CREATE`:
`CREATE OR REPLACE` não troca as colunas de saída.

O espelho ganhou a observação **Intervalo 46min** no dia em que o almoço ficou
abaixo do mínimo, com a contagem em `totais.intervalosCurtos`. Conferido com
dois dias reais de novembro: 59 min acusa 1 minuto faltando, 46 min acusa 14.

Fica em aberto: a jornada é uma só por funcionário, então quem faz turno da
tarde em alguns dias aparece com "Atraso 332min" num dia de trabalho normal.
Escala por dia da semana resolveria.

Migration:
[20261201_rh_ponto_intervalo](supabase/migrations/20261201_rh_ponto_intervalo.sql).

### 01/12/2026 (4) — espelho de ponto passou a ler atestado e falta justificada

O espelho não enxergava `rh_ocorrencias`: o dia com atestado aparecia como
**Falta** com -8h00 no saldo, e quem saiu mais cedo para o médico levava o
buraco inteiro como débito. O mês da funcionária fechava devendo horas que a
lei manda pagar — e o documento que ela assina dizia o contrário.

`montarEspelho` recebe as ocorrências e abona o dia:

- **Atestado**, ou qualquer ocorrência com `justificada = true`, abona.
  `FOLGA` continua tratada como dia não útil.
- **Sem `minutos`** informados, abona o que faltou para fechar a jornada:
  serve tanto para o dia inteiro quanto para quem saiu no meio do expediente.
  Com `minutos`, abona só aquilo, limitado ao que falta — atestado de 2h num
  dia completo não vira crédito.
- Dia abonado **deixa de contar como falta**, e as horas abonadas entram no
  saldo como se tivessem sido trabalhadas.

A tolerância do dia passou a ser medida sobre `trabalhadas + abonadas`, senão
o dia do atestado cairia fora dela e apareceria como saldo cheio.

O PDF ganhou a coluna **Abonadas** entre Horas e Saldo, com os totais no rodapé
e a explicação na legenda: sem ela, o dia mostra 3h01 trabalhadas com saldo
zerado e parece erro de conta. A aba Ponto carrega as ocorrências junto das
marcações, no mês e na linha de hoje.

Conferido com os três dias reais de novembro: falta seca continua -8h00 e
falta; saída às 11:10 com atestado abona 4h58 e zera o dia; atestado do dia
inteiro abona 8h00 e sai da contagem de faltas.

Só front. Sem migration — `rh_ocorrencias` já tinha `justificada` e
`minutos` desde 20261031.

### 01/12/2026 (3) — link do Mercado Pago cobrava o valor sem o desconto

Recibo mostrando R$ 59,90 e a tela do Mercado Pago pedindo R$ 99,00: o desconto
de crédito entrava na cobrança mas não no link.

A causa é a trava de 26/11. `api/criar-preferencia-mp` **reescreve o valor do
item com o total que a cobrança tem no banco** — é o que impede alguém de pedir
um link de R$ 1 para uma dívida de R$ 300. Só que `aplicarDesconto` pedia o
link **antes** de gravar o total novo: o servidor lia os R$ 99,00 ainda
gravados e devolvia um link de R$ 99,00, que era então salvo ao lado do total
de R$ 59,90. A tela ficava certa e a cobrança errada.

A ordem passou a ser a mesma que o fluxo de cupom já usava desde 26/11 — grava
o valor, depois pede o link. Corrigido em três lugares:

- `aplicarDesconto`, em [CobrancasPage](src/pages/cobrancas/CobrancasPage.jsx).
- `sincronizarCobrancaComVendas`, que tinha a mesma inversão.
- `dividirPagamento`: redividir em valores diferentes saía com os links da
  divisão anterior, porque o servidor fixa cada parte pelo `valor_pN` gravado.
  Agora os valores novos vão ao banco antes dos links. Na primeira divisão não
  há nada gravado e o passo é pulado.

**`chamarMpApi` passou a conferir o link que voltou.** Se a preferência vier
com valor diferente do pedido, vira erro na tela e o link é descartado. Era
exatamente o que faltava: o servidor reescrever o valor em silêncio é a trava
funcionando, e não havia nada do outro lado para notar que o número mudou.

Cobrança que já ficou com o link errado não se conserta sozinha (cada link é
uma preferência nova no Mercado Pago, e Sincronizar não refaz o link quando o
total não mudou). Para essas, botão **Refazer link de pagamento** no painel da
cobrança, mostrando por quanto o link vai sair.

Só front e `api/`. Sem migration.

### 01/12/2026 (2) — crédito devolvido três vezes ao excluir a cobrança

Cliente com R$ 39,10 de crédito ficou com R$ 117,30 depois que uma cobrança foi
cancelada e refeita: a mesma devolução rodou três vezes. O histórico entregou a
prova — duas das três linhas gravaram **saldo anterior R$ 0,00**, ou seja
rodaram ao mesmo tempo, antes de qualquer uma escrever.

Três coisas estavam erradas, todas no caminho do dinheiro:

- **O botão "Sim" do modal de confirmação de Cobranças não travava.** O modal
  continuava na tela durante a exclusão inteira (várias idas ao banco) e
  `setConfirm(null)` só vinha depois do `await`. Como nada acontecia na tela, o
  clique se repetia — e cada clique rodava a ação completa. Agora o botão
  desabilita, vira "Aguarde…" e o overlay não fecha no meio.
- **A devolução não sabia o que estava devolvendo.** `excluirCobranca` somava os
  itens `🎁` e mandava devolver aquele valor, sem olhar se aquela cobrança já
  tinha sido estornada — e sem olhar se algum crédito chegou a ser debitado:
  desconto `🎁` dado com a caixa "abater crédito" desmarcada virava crédito do
  nada. A fonte passou a ser `creditos_historico` (`devolverCreditoDaCobranca`):
  devolve `DEBITO - CREDITO` daquela `cobranca_id`, e a devolução grava o
  `cobranca_id`, que é o que faz o segundo clique encontrar o serviço feito.
- **`devolverCredito` achava a cliente com `ilike('%nome%')`.** Devolver para a
  @ana alcançava o crédito da @mariana. Virou igualdade com a mesma
  normalização de `abaterCredito` (ignora ponto, traço e underline).

De quebra, abater e devolver passaram a registrar **o que realmente saiu ou
voltou** das linhas de crédito, não o que foi pedido: com saldo menor que o
desconto, o débito gravava a mais e a devolução depois pagava a diferença.

Correção dos dados em
[20261201b](supabase/migrations/20261201b_corrige_credito_devolvido_em_duplicata.sql)
— confere, estorna o excesso e apaga as linhas repetidas; idempotente.

**Modal de confirmação que roda ação assíncrona trava o botão.** Em tela de
dinheiro, o clique repetido não é hipótese: é o que a pessoa faz quando nada
responde.

### 01/12/2026 — data da barra rápida não volta mais para hoje

Em Contas a Pagar, cada **Inserir** devolvia o vencimento para a data de hoje:
quem estava lançando as despesas de um dia anterior remarcava a data a cada
item. A data escolhida agora permanece até ser trocada. Descrição, valor,
"Pago" e a repetição continuam sendo limpos — é o que muda de um lançamento
para o outro.

O reset virou atualização funcional (`setQa(p => ...)`) para ler a data que
está no estado no momento do salvamento.

Só front. Sem migration.

### 30/11/2026 (4) — "Etiqueta gerada" diz quem vem buscar

Com a etiqueta paga, o grupo ficava parado em **Etiqueta gerada** sem dizer o
que ainda faltava. Ao lado aparece agora um segundo chip, em amarelo:
**Aguardando coleta Correios** ou **Aguardando coleta Transportadora**,
conforme a `transportadora` que o romaneio guarda desde a escolha da cotação
([atualizarRomaneioComFrete](src/services/melhorEnvioService.js)). O dado já
vinha de `portal_get_minha_sacolinha` — faltava mostrar.

Grupo com pacotes em transportadoras diferentes mostra só **Aguardando
coleta**: é a única frase verdadeira para todos eles.

Os dois chips passaram a morar num wrapper (`.portal-accordion-etapas`), que é
quem leva o `order` no celular — com `order` em cada chip eles se separariam
em torno da data.

Só front. Sem migration.

### 30/11/2026 (3) — botão de contato acompanha a cliente em todas as abas

Para escrever para a loja, a cliente tinha que sair da aba em que estava e
perder de vista a peça ou o frete sobre o qual ia perguntar. Agora um botão
redondo fixo no canto inferior direito abre o contato num painel — tela cheia
no celular, janela ancorada no canto no computador, como chat de atendimento.

O painel **não é uma segunda tela de contato**:
[ContatoFlutuante](src/components/portal/ContatoFlutuante.jsx) monta o próprio
`MeuContato`, que ganhou a prop `emModal`. Ela só troca o que estava amarrado à
janela — `position: fixed` em `top: 104px` (a altura do cabeçalho do portal) e
`maxHeight: calc(100vh - 220px)` — por medidas do painel. Duas cópias da lista
de conversas divergiriam na primeira mudança.

O botão mostra o badge de mensagens não lidas, pulsa de leve quando há
resposta nova (com `prefers-reduced-motion` respeitado) e **some na aba
Contato**, onde seria o mesmo botão duas vezes.

O toast do portal subiu para `bottom: 88px`: dividia o canto com o botão, que
agora não sai da tela.

Não entra no catálogo de módulos: é atalho para uma aba do recurso `portal`,
que já é vendido. Só front. Sem migration.

### 30/11/2026 (2) — peça baixada à mão não saía da sacolinha

[20261130b](supabase/migrations/20261130b_sacolinha_alinha_enviado.sql) alinha
o portal com a Expedição em duas regras que divergiam:

- O portal exigia `data_envio` para dar a peça como enviada — critério que
  **eu** introduzi em 20261117b para separar o `ENVIADO` da cobrança. Só que
  baixa manual (dropdown da Expedição ou SQL) não grava data nenhuma: a peça
  sumia da Expedição e ficava presa na sacolinha da cliente. Agora vale o
  mesmo critério do painel — `Enviado` é baixa de expedição, `ENVIADO` em
  maiúsculas é cobrança disparada.
- `Crédito gerado` faltava na lista de exclusão do portal. Saía da Expedição
  e continuava na sacolinha.

A comparação passou a ignorar acento, como
[statusVenda.js](src/lib/statusVenda.js) já fazia.

**Critério que depende de campo preenchido por um caminho só é critério
frágil**: toda baixa feita fora daquele caminho vira exceção invisível.

### 30/11/2026 — a cliente vê em que pé está o pacote

A peça já separada ficava na sacolinha sem sinal nenhum: não dava para saber
se faltava pagar o frete, se já tinha sido postada ou se estava a caminho — a
cliente perguntava no WhatsApp.
[20261130](supabase/migrations/20261130_sacolinha_status_romaneio.sql) soma
`status_romaneio` ao retorno de `portal_get_minha_sacolinha`, e o cabeçalho do
grupo mostra a etapa em palavras da cliente: **Pronto · aguardando pagamento
do frete**, Frete pago, Etiqueta gerada, Despachado, A caminho, Entregue.

Quando o grupo tem peças em romaneios diferentes, aparece a etapa **menos
avançada** — é a que ainda falta resolver, e prometer a mais adiantada seria
mentir sobre metade do pedido.

No celular o status ganha linha própria: sem `order` no CSS ele subiria para
antes da data, porque é onde está no html.

Também da mesma rodada: a busca da sacolinha (multi-termo, sem acento) e o
botão **Encerrar Sacolinha** com a linha "Solicitar envio" embaixo — cliente
não entendia o que "encerrar" queria dizer.

### 27/11/2026 (3) — filtros de Produtos foram para a engrenagem

Sem estoque, Inativos e Na loja saíram do cabeçalho e entraram no modal da
engrenagem, numa seção **Mostrar na lista** acima de Colunas Visíveis. Eram
três caixas ocupando a linha da busca no computador e quebrando para outra
linha no celular, à frente dos filtros de data.

Estavam duplicados: um bloco no cabeçalho do computador e outro no do celular,
ligados ao mesmo estado. Agora existe um só, e a engrenagem já aparecia nos
dois cabeçalhos — sem isso o celular ficaria sem acesso aos filtros.

Só JSX. Sem migration e sem mudança de comportamento: o que cada caixa filtra
continua igual.

### 27/11/2026 (2) — Preço e Promo cabem o maior valor, e o padrão virou regra

A coluna Promo saía com o valor cortado (`29,9` no lugar de `29,90`): ela tinha
largura fixa e a Preço, só largura mínima, então a Preço ficava com a sobra da
tabela e a Promo não acompanhava. As duas passaram a ter a mesma largura, agora
dimensionada pelo maior valor que o campo aceita — `formatarAoDigitar` limita a
6 dígitos, então o pior caso é `9999,99`. Com largura menor o número sumia
justamente ao passar de mil.

O padrão de digitação de preço virou regra escrita (seção **Campo de preço**),
para valer em todo campo de dinheiro do sistema, não só na tela de Vendas.
Só CSS e documentação. Sem migration.

### 27/11/2026 — Gestão de Etiquetas mostra quando o romaneio ficou pronto

Coluna **Data Pronto** antes de Data Pago, lendo `romaneios.pronto_em`, que já
era gravado na criação do romaneio e nunca aparecia na tela. Serve para ver há
quanto tempo o pedido espera o pagamento do frete. Sem migration.

### 26/11/2026 (8) — foto achatada: `width` sozinho não mantém proporção

O redimensionamento do Storage, chamado só com `width`, **encolhe a largura e
mantém a altura original**: uma foto 736x1415 voltava 400x1415, achatada. No
card, com `object-fit: cover`, o resultado era a peça cortada como se
estivesse com zoom.

`foto()` passou a mandar `resize=contain` junto. Conferido em três fotos
reais: 736x1415 → 400x769, 864x1227 → 400x568, 960x1100 → 400x458 — proporção
idêntica à original, e 503 KB viraram 179 KB.

**Transformação de imagem se confere medindo o arquivo que volta**, não pela
URL montada: a resposta vem 200, a imagem abre, e só a proporção denuncia.

### 26/11/2026 (7) — fotos da vitrine saíram com 1 pixel

`pecas.map(paraVitrine)` passa **o índice do array** como segundo argumento, e
o segundo argumento de `paraVitrine` é a largura da foto. A primeira peça era
pedida com `width=0`, a segunda com `width=1`, e assim por diante: a vitrine
inteira virou retângulo de cor sólida. Corrigido com
`.map(p => paraVitrine(p))` nas duas chamadas (catálogo e relacionadas).

`foto()` passou a recusar largura fora de 100–2000px, servindo o original e
registrando no log. Nada no código reclamava de uma foto de 1px — só a tela da
cliente.

**Função com parâmetro opcional nunca vai direto em `.map()`.** Vale para
`.filter()`, `.forEach()` e qualquer outra que passe índice.

### 26/11/2026 (6) — correção: o painel não rodava

[20261126g](supabase/migrations/20261126g_loja_painel_dia_ambiguo.sql) recria
`loja_painel`: no gráfico por dia havia três colunas chamadas `dia` no mesmo
escopo (a série de datas e as duas subconsultas), e o Postgres parava em
`column reference "dia" is ambiguous`. A série virou `g(dia)` e as
subconsultas passaram a devolver `dia_visita` e `dia_pago`.

**O SQL aceita a função na criação e só quebra na execução** — rodar a
migration não prova que a função roda. Abra a tela antes de dar por pronto.

A tela também mudou: falha agora limpa os números e mostra o aviso com "tentar
de novo". Antes ficavam zeros na tela com o erro num canto, o que se lê como
"não houve visita nenhuma" em vez de "não deu para carregar".

### 26/11/2026 (5) — Painel da Loja: visita contada no servidor

A loja não deixava rastro: dava para saber o que vendeu, nunca quantas pessoas
entraram e desistiram. Página nova **Painel da Loja** (`/painel-loja`), no
catálogo como `painel-loja` (Financeiro, R$ 49, admin e master).

[20261126f](supabase/migrations/20261126f_loja_eventos.sql) cria
`loja_eventos`, `loja_registrar_evento` e `loja_painel`. Quem grava é a Edge
Function `loja-publica`, no servidor — **sem script de rastreio na página**:
bloqueador de anúncio derruba script de terceiro, o número sairia menor que o
real e não cruzaria com venda nenhuma. **Não guardamos IP nem nada pessoal**: o
visitante é um número sorteado no navegador (`src/pages/loja/visitante.js`),
que só serve para separar "100 visitas" de "100 pessoas".

Metade do funil já existia em `loja_pedidos` e só faltava somar: sacola montada
é pedido em `carrinho`, abandono é `expirado`, venda é `pago`. O painel mostra
visitas → peças abertas → sacolas → checkout → pago, com a conversão de cada
etapa, peças mais olhadas (e se venderam), origem da visita e faturamento.

Três decisões que valem revisita:

- A mesma pessoa conta **uma visita a cada 30 minutos** no mesmo alvo. Sem isso,
  quem volta ao catálogo depois de ver três peças contaria quatro visitas e a
  conversão sairia menor do que é.
- `loja_painel` é `SECURITY DEFINER`, então **confere `users_perfil` por dentro**
  — RLS não protege função assim, e sem a checagem bastaria o `tenant_id` de
  outra empresa para ler o painel dela.
- Só a **primeira página** do catálogo conta visita; "Ver mais peças" é a mesma
  visita rolando.

Dois erros meus que o SQL não acusaria sozinho, caçados na revisão antes do
deploy: `generate_series` devolve timestamp, então o dia do gráfico precisa de
`::date::text` (sairia "2026-11-26 00:00:00"); e `LIMIT 15` sem `ORDER BY` no
agrupamento das mais vistas devolveria 15 peças quaisquer — a lista das "mais
olhadas" sairia aleatória, e ninguém perceberia olhando a tela.

### 26/11/2026 (4) — relatório separa o que veio da loja do que veio da live

Com a loja no ar as duas vendas caem na mesma tabela `vendas` e o relatório as
somava sem distinguir. O seletor **Origem** (Todas / Loja online / Live) resolve
no servidor: `origem = 'loja'` é o que o checkout grava em cada peça
([loja-confirmar-pedido](supabase/functions/loja-confirmar-pedido/index.ts)), e
venda de live é `origem` nula, como sempre foi. A coluna e o índice já existiam
desde [20261121d](supabase/migrations/20261121d_loja_checkout.sql) — faltava
expor. Sem migration.

É um seletor à parte, não mais uma opção na lista de status, para poder cruzar
("o que a loja vendeu e foi cancelado").

Dois tropeços nessa tarefa, que valem como aviso:

- O `useCallback` que aplica os filtros ganhou `origem` no corpo mas não nas
  dependências. O React devolvia a função antiga, que gravava a origem anterior:
  o botão Filtrar ficava verde para sempre e a tela não mudava. **O projeto não
  tem `react-hooks/exhaustive-deps` no lint**, então erro de dependência passa
  direto — confira à mão ao mexer em hook.
- Um commit meu quebrou a Vercel por levar, junto, o `import '../lib/tenant'`
  que outra sessão tinha deixado no arquivo antes de o `tenant.js` estar no git.
  Build local passou porque o arquivo existe em disco. Com duas sessões no mesmo
  arquivo, `git add <caminho>` carimba tudo o que estiver nele: olhe o
  `git diff` antes.

### 26/11/2026 (3) — peça pendente não encerra a sacolinha sozinha

[20261126e](supabase/migrations/20261126e_encerramento_ignora_pendente.sql)
recria `encerrar_sacolinhas_vencidas`: peça com status `Pendente` sai da conta
do prazo, como já saíam `Gerar Crédito` e `Crédito gerado`. Nenhuma delas é
peça para montar, e contando o prazo por elas a rotina encerrava a sacolinha de
quem só tinha peça pendente — a Produção recebia pedido sem nada para fazer.

A regra vale **só na rotina de encerramento**. Na coluna PEÇAS, na lista que a
seta da Produção abre e no filtro "Não enviados" da Expedição a peça pendente
continua à vista: ela ainda tem que ser resolvida. Quem decide isso nas telas é
`pecaNaSacolinha` em [src/lib/statusVenda.js](src/lib/statusVenda.js), que
**não** mudou.

Efeito: cliente só com peça pendente ou com crédito nunca é encerrada sozinha;
quem tem também peça normal é encerrada pelo prazo da peça normal mais antiga.

### 26/11/2026 (2) — o valor quem decide é o servidor, e o portal é por empresa

**Dinheiro.** O link de pagamento era montado no navegador, com o preço dentro,
e a baixa só olhava se o Mercado Pago dizia "approved" — dava para pagar R$ 1
numa cobrança de R$ 300 e ela virava PAGO.

- `api/criar-preferencia-mp` reescreve o valor do item com o total da cobrança
  quando o `external_reference` aponta para uma cobrança que já existe, e
  recusa cobrança paga. Cobrança que ainda não existe (a tela de Vendas cria a
  preferência antes de gravar) segue com o valor do pedido.
- `api/dividir-pagamento` valida no servidor: as duas partes têm que fechar com
  o total, nenhuma pode ser zero, parte já paga não se redivide, e só os campos
  esperados são gravados — antes o `dados_divisao` do corpo ia direto para a
  tabela, inclusive com `status_p1: PAGO`.
- `mercadopago-webhook`, `api/confirmar-pagamento` e `loja-confirmar-pedido`
  conferem o valor pago antes de dar baixa (um centavo de folga; pagar mais
  sempre passa). PIX com desconto compara com `pix_valor` e parte dividida com
  o `valor_pN` gravado. **Pagamento a menos deixa a cobrança pendente e
  registra no log** — a baixa passa a ser manual nesse caso.
- `api/aplicar-cupom` ganhou a ação de remover cupom (ver registro anterior).

**Portal da cliente por empresa** —
[20261126b_portal_por_empresa.sql](supabase/migrations/20261126b_portal_por_empresa.sql).
A conta era identificada só pelo @: a @maria da empresa A e a @maria da empresa
B eram a mesma conta (quem cadastrasse depois trocava a senha da outra), e a
sacolinha mostrava as peças das duas lojas juntas.

- `portal_clientes`, `portal_cobrancas`, `portal_producao` e `portal_produtos`
  ganharam `tenant_id`; a unicidade virou `(tenant_id, instagram)`.
- `portal_get_tenant()` diz de qual empresa é a conta logada, e
  `portal_get_minha_sacolinha` passou a filtrar por ela. As políticas das
  tabelas legadas também.
- O e-mail da conta leva um pedaço do tenant (`maria.7135c82e@...`). O login
  tenta o endereço da empresa e depois o antigo, então **conta já criada
  continua entrando com a mesma senha**.
- `loja-publica` devolve o `tenant_id` da loja (o front precisa dele para
  montar o login), e `loja-checkout` recusa conta de portal de outra empresa.
- No painel, bloquear/desbloquear portal passou a exigir o tenant.

**As sete funções que viviam só dentro do banco** foram trazidas para
`supabase/migrations/` e ganharam o filtro por empresa —
[20261126c](supabase/migrations/20261126c_portal_debitos_por_empresa.sql)
(débitos) e
[20261126d](supabase/migrations/20261126d_portal_conversas_por_empresa.sql)
(conversas e encerramento da sacolinha). Três coisas apareceram na leitura
delas:

- `portal_criar_conversa` descobria a empresa com
  `SELECT tenant_id FROM configuracoes LIMIT 1` — a primeira linha da tabela.
  A cliente escrevia para uma loja e a mensagem caía no atendimento de outra.
- `portal_encerrar_sacolinha` confiava no `@` recebido por parâmetro: dava
  para fechar a sacolinha de outra cliente chamando a função com o @ dela.
  Agora o @ é sempre o de quem está logado.
- As funções de conversa achavam a conversa só pelo `@`, sem empresa.

Lição que ficou: **função criada direto no SQL Editor é código que ninguém
revisa**. Toda função nova entra em `supabase/migrations/`.

### 26/11/2026 — nada mais é fixo na empresa do dono

- `tenant_id` passou a ser obrigatório: `src/lib/tenant.js` (`exigirTenant`)
  substituiu o `tenantId || VITE_TENANT_ID` nos 12 serviços que o tinham.
  Falta de tenant agora é erro na tela, não gravação na empresa errada.
- Cobranças: as 3 chamadas de `gerarPreferenciaMp` em `CobrancasPage` não
  passavam o tenant e caíam no fallback. Agora passam.
- `AppContext` perdeu `lives`, `bloqueados` e `carregarDados` — ninguém
  consumia, e era a única leitura do sistema sem dizer de qual empresa.
- Token do Mercado Pago: fim do fallback para o token do ambiente em
  `api/criar-preferencia-mp`, `api/confirmar-pagamento`, `api/mp-extrato` e no
  `mercadopago-webhook`. Empresa sem token configurado recebe erro claro em
  vez de cobrar na conta de outra. `configService.getMpToken` (sem uso) saiu.
- Rotas de `api/` com service role passaram a conferir quem chamou, via
  `api/_auth.js` (`exigirUsuario`) e `src/lib/apiInterna.js` no front:
  `criar-usuario` (admin só cria na própria empresa e não cria master),
  `reset-senha-usuario` (só gente da mesma empresa, e senha de master só
  master troca), `portal-cliente` (exige login e cliente cadastrada na
  empresa de quem chamou).
- `api/run-migration.js` e `api/portal-migrar.js` **apagados**: rodavam DDL com
  um segredo escrito no front. Junto saíram os botões da tela de Clientes; o
  banner agora manda colar o SQL no Supabase.
- `api/aplicar-cupom` passou a validar o cupom e **calcular o total no
  servidor** — antes gravava o `total` que viesse no corpo, então quem tinha o
  link do recibo zerava a própria dívida. Remover cupom virou ação dessa mesma
  rota e volta a gravar o valor cheio (antes o update saía do navegador, a RLS
  anônima só lê, e o total descontado ficava no banco).
- `receber-pedido-live` (ManyChat): o segredo fixo no código saiu; agora usa o
  `manychat_webhook_token` de cada empresa, como `receber-solicitacao-envio`, e
  a busca da peça filtra por `tenant_id` — sem isso o comentário de uma live
  podia marcar peça de outra empresa. **Exige configurar o token em
  Configurações → Integrações e no header do fluxo do ManyChat.**
- Nome da VM Kids saiu do produto: e-mail do pagador do MP, `'VM KIDS'` na
  impressão de pedidos e no rastreio, `package.json`. O domínio do e-mail da
  conta do portal virou configurável (`VITE_PORTAL_EMAIL_DOMINIO` /
  `PORTAL_EMAIL_DOMINIO`), mas **o padrão continua o antigo**: trocar o valor
  invalida os logins de portal já criados.

### 25/11/2026 — módulos por empresa

- Sistema passou a ser vendido por módulo: catálogo em `src/lib/modulos.js`,
  contrato e preço em `tenant_modulos`, tela em Empresas → Módulos por Empresa,
  travas dos canais públicos no banco. Ver
  [INSTRUCOES_MODULOS_SAAS.md](INSTRUCOES_MODULOS_SAAS.md).
- Link da bio (`/bio/<slug>`) entrou como canal público vendável.
