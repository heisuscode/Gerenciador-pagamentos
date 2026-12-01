# Referências de UX/UI e decisões de design

Pesquisa feita em dezembro de 2026 para o redesenho do painel financeiro. As fontes são, em boa parte, análises
de terceiros sobre os produtos (não a documentação oficial de design deles).

## Referências

| Referência | O que aproveitamos |
|---|---|
| **Mercury** (citado como referência de design em finanças) | Hierarquia em três faixas: KPIs no topo, gráficos de tendência no meio, transações recentes embaixo. Cada KPI mostra a variação contra o período anterior com seta e cor. |
| **Stripe Dashboard** (forte em tabelas financeiras) | Tabelas densas com números tabulares alinhados à direita; filtros de período em uma linha acima dos dados; todo número leva ao detalhe. |
| **Linear / Vercel** | Tema escuro sóbrio, uma cor de destaque, navegação lateral enxuta com contadores, busca global com `Ctrl+K`, breadcrumbs. |
| **Análises de dashboards fintech** | "Dashboards financeiros são listas de tarefas com gráficos": a aba **Alertas** concentra o que exige ação (atrasos, prejuízo, renovações), com gravidade por cor + texto. Legibilidade dos números é o que faz um tema escuro funcionar. |

Fontes:
- Eleken — exemplos de dashboards financeiros: https://www.eleken.co/blog-posts/financial-dashboard-examples
- AdminLTE — exemplos de design de dashboards fintech: https://adminlte.io/blog/fintech-dashboard-design-examples/
- AdminLTE — 25 exemplos de dashboards para 2026: https://adminlte.io/blog/25-best-dashboard-design-examples-for-2026-real-products-principles/
- Merge Rocks — design de dashboards fintech: https://merge.rocks/blog/fintech-dashboard-design-or-how-to-make-data-look-pretty
- Toptal — boas práticas de dashboard: https://www.toptal.com/designers/ui/dashboard-design-best-practices

## Decisões

- **Identidade**: paleta do site heisuscode.dev (fundo `#05060f`, cartões `#0a0f1e`, bordas `#1e2a3a`, destaque `#6875f5`, links `#b4bcff`), títulos em Space Grotesk (com fallback para Inter/system-ui, já que a CSP não permite fontes externas), botões em pílula.
- **Tokens**: espaçamento em múltiplos de 4px (`--space-1`…`--space-6`), raio de 12px nos cartões e pílula nos controles, números grandes em `--num-xl`/`--num-lg`.
- **Números**: `font-variant-numeric: tabular-nums`, alinhamento à direita em tabelas, lucro positivo em verde e negativo em vermelho.
- **Cores dos gráficos** (validadas com o validador da skill dataviz contra a superfície `#0a0f1e`: faixa de luminosidade, croma, separação para daltonismo ≥ 8 e contraste ≥ 3:1): Receita `#7c86f7`, Custos `#d0742a`, Lucro `#1f9e8f`. Cores de status (verde/amarelo/vermelho) ficam reservadas para alertas e sempre acompanham texto.
- **Gráficos** em SVG puro, sem biblioteca: um único eixo em R$ (sem eixo duplo), barras finas com cantos de 2px, linha de 2px com marcadores, legenda sempre presente, tooltip nativo (`<title>`) em cada marca e tabela equivalente em "Ver dados em tabela".
- **Organização**: abas por assunto em cada página, busca global, breadcrumbs, botão "+ Novo", contadores de pendências no menu, filtros rápidos em chips e ordenação por coluna nas listas, configurações reunidas numa área com abas. Ações perigosas ficam separadas, em vermelho, com confirmação.
- **Acessibilidade**: abas com `role="tab"`/`tabpanel`, navegação por setas, foco visível, link "Pular para o conteúdo", rótulos em todos os campos, alertas com ícone + texto (nunca só cor).
