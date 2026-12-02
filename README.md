# Auditoria de Fretes · Nexxa

Portal para auditar os pagamentos de frete a partir de quatro planilhas do mês:

| Arquivo | Uso |
|---|---|
| Base de frete (fechamento, aba `Fechmanto_BASE` + `APOIO`) | Valores pagos por viagem, adicionais, região, modal e capacidade |
| Relatório Protheus (`.xls`) | CT-e, peso e cidades por viagem |
| Programação do mês | Rota, modal e transportadora programados |
| Tabela de frete da transportadora | Valor por rota, franquias 200 km, grade R$/km e variáveis |

O portal reconhece cada arquivo pelo conteúdo, lê tudo no navegador e calcula:

- **Custo por kg** por rota, cidade, estado, região × modal e transportadora
- **Frete distribuição** (valores de tabela: frete da rota + KM adicional) × **frete não distribuição** (reposições, extras, reentregas, coletas, backups, adicionais e valores pagos sem viagem atrelada)
- **Aderência à tabela** (tabela da rota, valores citados nas observações, aba Variáveis e franquia 200 km, com tolerância ajustável)
- **Ocupação** (peso das notas ÷ capacidade do modal, editável em Parâmetros)
- **Rotas duplicadas**: mesmo código de rota na mesma data, no fechamento e na programação
- **Conciliação** entre fechamento, Protheus e programação
- **Justificativas**: todas as anomalias do mês (acima/abaixo da tabela, rotas duplicadas, pagos sem viagem, sem CT-e, sem valor na tabela, peso e modal divergentes, ocupação) com situação (pendente, em análise, justificado, cobrar transportadora) e texto, gravados por mês
- **Fora da auditoria** (com observação): rotas com sufixo -A, -B… (rota quebrada para carros menores) e viagens da Cariocarga (crossdocking RJ) entram no custo, mas não na conferência com a tabela, nas duplicidades nem nos alertas. A lista de transportadoras de crossdocking fica em `CROSSDOCK`, no `engine.js`
- **Mapa do Brasil** com o custo para atender cada estado (verde → vermelho pelo R$/kg) e a conta geral Brasil

## Estrutura

| Arquivo | Conteúdo |
|---|---|
| `index.html` | Página do portal (layout Nexxa, abas, mapa, upload) |
| `engine.js` | Leitura das planilhas e regras da auditoria |
| `brasil.js` | Contorno dos estados (o mesmo da Torre de Controle) |
| `favicon.svg`, `*.png` | Ícone da aba (moeda $ do portal) |
| `site/config.js` | URL e chave pública do Supabase |
| `site/web.js` | Login e gravação/leitura dos meses no Supabase |
| `supabase/frete.sql` | Tabelas e regras de acesso (já aplicadas) |
| `vercel.json` | Cabeçalhos de cache e segurança |

## Publicar na Vercel

1. Em vercel.com → **Add New… → Project** → importar `Auditoria-de-Frete-Nexxa`.
2. **Application Preset: Other**, Root Directory `./`, sem comando de build e sem Output Directory.
3. **Deploy**. Cada novo commit na `main` publica sozinho.

## Banco (Supabase)

Os dados ficam no projeto **torre-de-controle-nexxa**, tabela `frete_meses` (um registro por mês). O login é o mesmo da Torre de Controle.

- **Quem vê:** perfis listados em `frete_perfis` — hoje `admin`, `fechamento` e `financeiro`.
- **Quem carrega arquivos:** quem vê e é editor na Torre, ou está em `frete_carregadores` (carrega só aqui, sem virar editor da Torre).
- Logins e perfis continuam sendo criados no SQL Editor com `public.criar_login(...)`, como na Torre.

## Dados

Planilhas e dados de frete **não** ficam neste repositório (`.gitignore`). O primeiro mês é carregado pelo próprio portal: entrar com um usuário editor → **Carregar arquivos do mês**.

---
W ARRAES – Gerência Transporte
