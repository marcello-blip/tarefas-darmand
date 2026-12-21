# DARMAND OS

Gestão de tarefas, controle de equipe e prazos, no Railway. É um sistema **separado** do Portal do Gerente: tem pasta, repositório, serviço e banco próprios.

## O que tem

- **Início (calendário):** o lugar para abrir e se achar no mês. **Calendário** com visão de **Mês** ou **7 dias** (no celular começa em 7 dias, com pontinhos coloridos), juntando compromissos do Google Agenda (azul), tarefas da pessoa (roxo; vermelho se atrasada; verde se concluída) e lembretes (amarelo). Clicar num dia abre o dia ao lado, com **+ Tarefa** e **+ Reunião** já naquela data; dia livre mostra o que vem a seguir. **Arrastar** uma tarefa ou lembrete para outro dia muda a data (só quem pode mudar o prazo; o início anda junto). Continuam o resumo do dia, o aviso de **atrasadas** e **Para aprovar**. Os compromissos do mês na tela vêm de `GET /api/agenda/eventos?de=AAAA-MM-DD&ate=AAAA-MM-DD` (até 45 dias).
- **📅 Reuniões pela plataforma:** botão **📅 Reunião** no Início (ou **+ Reunião** no dia escolhido do calendário): assunto, data, horário, convidados da equipe ou e-mails de fora, local e link do **Google Meet** criado sozinho. A reunião entra na agenda de quem criou e o Google envia os convites. O **Narrar** também entende ("marca uma reunião amanhã às 14h com a Ana e o Bruno sobre a vitrine") e mostra a reunião para conferir antes de criar. Precisa do Google Agenda conectado.
- **Anotar rápido:** no topo do Início, escreva e escolha **+ Tarefa** (para você) ou **📌 Lembrete** (só você vê), com data e repetição opcionais; o 🎙 abre o Narrar. Lembretes com data aparecem no dia certo do calendário.
- **Tarefas:** lista com busca e filtros (pessoa, projeto, situação, prazo) ou quadro Kanban de 4 colunas: **A fazer → Fazendo → Aguardando aprovação → Concluído**, arrastando os cartões. Cada pessoa escolhe lista ou quadro, e a escolha fica salva na conta dela (vale em qualquer computador).
- **Aprovação:** quem é responsável por uma tarefa pedida por outra pessoa leva até **Aguardando aprovação** (se arrastar para Concluído, ela para em Aguardando). Quem pediu, ou um gestor, clica em **✅ Aprovar** ou **↩ Devolver**. Tudo fica no histórico.
- **Recorrência:** tarefas e lembretes podem repetir (todo dia, dias úteis, toda semana, a cada 15 dias, todo mês, todo ano). Ao concluir uma tarefa recorrente, a próxima é criada sozinha, com o mesmo responsável, projeto e duração; um lembrete recorrente marcado como feito volta na próxima data.
- **Cronograma (Gantt):** cada tarefa é uma barra do início ao prazo, agrupada por projeto ou por pessoa, em escala de dias ou meses. Arraste a barra para mudar as datas, puxe as pontas para mudar início ou prazo, escolha o responsável na própria linha. Tarefa sem data: clique no dia da linha dela.
- **Prazos:** calendário do mês e lista agrupada (atrasadas, hoje, amanhã, próximos 7 dias, depois, sem prazo).
- **Projetos:** cadastro com objetivo, responsável, início, fim previsto, situação (planejamento, em andamento, pausado, concluído, cancelado) e cor. Cada projeto mostra % concluído, tarefas atrasadas, dias restantes e um indicador (No prazo, Em risco, Fora do prazo). A página do projeto tem o resumo, o cronograma por pessoa e as tarefas.
- **Equipe:** por pessoa, quantas abertas, atrasadas, vencendo em 7 dias, concluídas e % no prazo nos últimos 30 dias.
- **🎙 Narrar (IA):** fale (botão Falar, no Chrome e no Edge) ou escreva o que precisa ser feito: "para a inauguração da loja Norte, a Ana contrata 3 vendedores até sexta…". A IA (Claude, da Anthropic) monta as tarefas com responsável, projeto, início, prazo e prioridade, e o gestor também pode receber projetos novos. **Nada é criado sem revisão:** a tela mostra o que a IA entendeu e as dúvidas dela, você ajusta ou desmarca o que quiser e clica em Criar. As regras de permissão são as mesmas de sempre.
- **📅 Google Agenda:** cada pessoa conecta a própria conta uma vez (aviso no Início ou menu da conta, no canto superior direito). As tarefas sob responsabilidade dela com data viram eventos de dia inteiro na **agenda principal**, do início ao prazo, com projeto, situação e link para o sistema. Mudou no sistema (datas no Gantt, responsável, concluída ✅, apagada), muda na agenda. A sincronização é só do sistema para a agenda: o que for mudado direto no Google Agenda não volta. Na tela Equipe, 📅 indica quem já conectou.
- **Histórico:** cada tarefa guarda comentários e registra sozinha quem mudou situação, prazo, responsável ou prioridade (ninguém "mexe no prazo" sem deixar rastro).

## Privacidade: quem vê o quê

Ninguém vê por cargo, nem gestor nem diretoria.

- **Projeto:** só os **membros** veem o projeto e as tarefas dele. Qualquer pessoa pode criar um projeto; quem cria (e o responsável pelo projeto) é **dono** e convida as pessoas na página do projeto (👥 Membros). Donos editam o projeto, convidam, removem e passam a posse; cada membro pode sair. Ao remover alguém, as tarefas abertas dele(a) no projeto ficam sem responsável.
- **Tarefa sem projeto:** só **quem criou** e **o responsável** veem.
- **Lembretes do mural:** só o dono.
- **Responsável** de uma tarefa de projeto precisa ser membro do projeto: primeiro convide, depois designe.
- O **Narrar** só enxerga os projetos de quem está narrando. Num projeto novo criado por ele, quem for designado para as tarefas entra como membro.
- Projetos que já existiam antes da privacidade receberam como membros o responsável (dono) e todas as pessoas que já tinham tarefas neles.

## Quem pode o quê (entre quem vê a tarefa)

| | Quem criou a tarefa, donos do projeto e gestor | Responsável | Demais membros |
|---|---|---|---|
| Criar tarefa (no projeto, só membros) | sim | sim | sim |
| Mudar título, prazo, responsável, prioridade | sim | não | não |
| Mudar a situação (A fazer, Fazendo, Aguardando aprovação) | sim | sim | não |
| Aprovar (marcar como Concluído) ou devolver | sim | não (vai para Aguardando aprovação) | não |
| Comentar | sim | sim | sim |
| Apagar tarefa | sim | não | não |

O **gestor** cuida do cadastro da equipe (adicionar, editar, desativar pessoas) e só enxerga os projetos dos quais faz parte. Gestores fixos ficam em `ADMIN_EMAILS`; outros podem ser promovidos na tela Equipe. Qualquer conta Google Workspace @darmand.com.br que entrar vira membro; o gestor pode desativar o acesso.

## Testar no computador

Precisa do Node.js 20 ou mais novo.

```
npm install
npm run dev
```

Abra http://localhost:3000/login e use "Entrar sem Google". O banco fica em memória e some ao fechar. `gestor@darmand.com.br` entra como gestor. Esse modo nunca liga dentro do Railway. Sem `ANTHROPIC_API_KEY`, o Narrar devolve uma proposta de exemplo fixa, só para testar a tela.

## Subir no Railway (uma vez)

1. **GitHub.** Crie um repositório **privado novo** (ex.: `tarefas-darmand`) e envie esta pasta. O `.gitignore` já deixa de fora o que não deve subir.
2. **Railway.** Crie um **projeto novo** (não use o do portal): New Project → Deploy from GitHub repo → selecione o repositório.
3. **Banco.** No mesmo projeto: New → Database → PostgreSQL. As tabelas são criadas sozinhas no primeiro início.
4. **Variáveis.** No serviço do app, em Variables, crie as do `.env.example`:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `GOOGLE_CLIENT_ID` (passo 6)
   - `ALLOWED_DOMAIN` = `darmand.com.br`
   - `ADMIN_EMAILS` = e-mails dos gestores, separados por vírgula
   - `SESSION_SECRET` = texto aleatório longo, **diferente** do portal
   - `ANTHROPIC_API_KEY` = chave da API da Anthropic, para o Narrar. Crie em [platform.claude.com](https://platform.claude.com) → Settings → API Keys (precisa de créditos na conta). Sem ela, o resto do sistema funciona e o Narrar avisa que a IA não está configurada. Cada narração custa poucos centavos de dólar; há um limite de 30 narrações por pessoa por hora.
5. **Endereço.** Settings → Networking → Generate Domain (ou um domínio próprio, ex.: `tarefas.darmand.com.br`).
6. **Login Google.** No [Google Cloud Console](https://console.cloud.google.com/apis/credentials), dá para usar o mesmo *ID do cliente OAuth* do portal: abra-o e acrescente o endereço novo em "Origens JavaScript autorizadas". Ou crie um ID novo (tipo Aplicativo da Web) só para este sistema. Coloque o Client ID em `GOOGLE_CLIENT_ID`.
7. Abra o endereço, entre com sua conta e cadastre a equipe em **Equipe → Adicionar pessoa**.

## Ligar o Google Agenda (uma vez)

No [Google Cloud Console](https://console.cloud.google.com), no mesmo projeto do ID de login:

1. **APIs e serviços → Biblioteca:** procure **Google Calendar API** e clique em **Ativar**.
2. **Tela de consentimento OAuth:** tipo de usuário **Interno**, para só contas @darmand.com.br poderem autorizar e não ser preciso verificação do Google. Em **Escopos**, adicione `.../auth/calendar.events`.
3. **Credenciais → o ID do cliente OAuth do login:**
   - Em **URIs de redirecionamento autorizados**, adicione `https://<endereço-do-sistema>/api/google/retorno`. Se houver domínio próprio, adicione também com ele.
   - Copie a **chave secreta do cliente** (`GOCSPX-...`).
4. **Railway → Variables:** crie `GOOGLE_CLIENT_SECRET` com a chave secreta. Se usar domínio próprio, crie também `APP_URL` com ele (ex.: `https://tarefas.darmand.com.br`); sem isso, o sistema usa o domínio gerado pelo Railway.
5. Pronto: o aviso "Veja suas tarefas no Google Agenda" aparece para cada pessoa no Início.

O sistema guarda só a permissão de cada pessoa (refresh token), cifrada com uma chave derivada de `SESSION_SECRET`. Se `SESSION_SECRET` mudar, todos precisam conectar de novo. Ao desconectar, o sistema remove da agenda os eventos que criou e revoga a permissão.

**Google Tarefas:** dá para ligar do mesmo jeito (a API do Google Tasks também aceita criar e atualizar tarefas), mas ela só tem data de entrega, sem início. Fica como próximo passo, se fizer falta.

Para conferir qual versão está no ar: `GET /healthz`.

## Arquivos

| Arquivo | O que é |
|---|---|
| `server.js` | servidor (Node + Express), login Google, API e banco |
| `agenda.js` | Google Agenda: conexão de cada pessoa e sincronização das tarefas com a agenda principal |
| `ia.js` | Narrar: instruções e formato da resposta da IA (modelo `claude-opus-5-5`) |
| `public/app.html` | a tela do sistema |
| `public/login.html` | tela de entrada (quem já entrou volta sozinho pela conta Google; o login dura 90 dias e se renova a cada dia de uso) |
| `public/marca/` | logo e ícones DARMAND |
| `rh.js` e `public/rh.html` | módulo Pessoas (RH e DP) (servidor com as regras de acesso, e a página) |
| `ferramentas/dev.js` | modo de teste no computador |

## Gestão unificada: portal + tarefas

O sistema passou a ter **módulos** numa barra lateral: **Início · Vendas · Produto · Pessoas · Tarefas** (e **Admin** para a diretoria). Cada módulo tem abas no topo.

- **Vendas, Produto, Pessoas e Admin** são as telas do Portal do Gerente. A página do portal (`portal/painel-lojas.html`) abre dentro da Gestão, num quadro, sem o menu vermelho. Os dados ficam na tabela `docs` (coleção + id + JSON), no mesmo formato do portal antigo, e as rotas ficam em `/papi/...` (arquivo `portal.js`).
- **Quem vê:** a diretoria (`ADMIN_EMAILS`) vê todas as lojas; quem está vinculado a uma loja vê os dados; os demais só veem Início e Tarefas.
- **Tarefa diária:** continua gravando em `POST /api/ingest`, com o token `INGEST_TOKEN`. Só muda o endereço.
- **Comunicado que vira tarefa:** em Pessoas → Comunicados, a diretoria marca **Exigir ação** e o prazo. Cada gerente recebe uma tarefa (prioridade Alta) e a diretoria acompanha por loja: quem concluiu, quem está fazendo, quem não começou. O botão **Lembrar quem não fez** sobe a tarefa para Urgente.
- **Início:** mostra a loja no mês (ou a rede, para a diretoria), os comunicados sem "Ciente" e, para a diretoria, as lojas abaixo do ritmo com o botão **Plano de ação**.

### Testar no computador

`npm run dev` carrega os dados das lojas da pasta da tarefa diária (`%LOCALAPPDATA%\DarmandPainel\kit\export` e `kit\db`), quando ela existe. Entradas de teste: `gestor@darmand.com.br` (diretoria), `gerente@darmand.com.br` (Macapá) e `gerente2@darmand.com.br` (Marabá).

### Mudança do portal antigo (uma vez)

Os módulos do portal só aparecem quando existem dados de lojas no banco. Para trazer tudo do portal antigo:

1. No serviço, crie `INGEST_TOKEN` com o **mesmo valor** que o portal antigo usa.
2. Na subida seguinte, o sistema busca todos os dados no portal antigo, pelas rotas `/api/ingest/lista`, `/api/ingest/doc` e `/api/ingest/usuarios` (protegidas pelo token), e grava no banco próprio: vendas, metas, comunicados, cientes, vínculos de gerentes, personagens. Os gerentes vinculados entram na equipe.
3. A cópia só acontece enquanto o banco próprio não tem lojas. As lojas vêm por último: se a cópia parar no meio, ela recomeça sozinha (a cada 2 minutos, e a cada nova subida).
4. Confira em `/healthz`: `portal.lojas` fica `true` e `portal.importacao` mostra o andamento.
5. Aponte a tarefa diária para este endereço (arquivo `railway.json` da pasta `.darmand-portal`, na pasta do usuário do Windows).
6. Depois de uma carga diária conferida, o projeto do portal antigo pode ser apagado.

Quem é "diretoria" nos módulos do portal é quem está em `ADMIN_EMAILS` deste serviço.

## Níveis de acesso

Em **Admin → Pessoas e acessos** (só o administrador geral vê), cada pessoa tem um nível:

| Nível | O que vê | O que faz |
|---|---|---|
| **Administrador geral** | Tudo, todas as lojas | Define o acesso de todo mundo. Quem está em `ADMIN_EMAILS` é sempre administrador e não pode ser alterado pela tela. |
| **Diretoria** | Todas as lojas, em detalhe | Escreve comunicados e define metas. Não mexe nos acessos. |
| **Gerente de loja** | A loja dele (ou as lojas, quando cuida de mais de uma) em detalhe e a comparação com as outras (Grupo, corrida, pódios) | Cadastra a meta da loja e recebe as tarefas dos comunicados. |
| **Administrativo** | Início, Tarefas e Comissão, de todas as lojas ou das escolhidas | Só consulta e baixa a planilha da comissão. |
| **Equipe** | Só Início e Tarefas | Se o administrador marcar módulos, só consulta: uma ou mais lojas, ou todas. |

- **Ajuste fino:** em cada pessoa dá para marcar quais módulos ela vê além de Tarefas (Vendas, Produto, Pessoas, Comissão). Ex.: fábrica com Produto de todas as lojas, sem Vendas.
- **E-commerce (aprovação):** só o administrador geral vê sem pedir. Quem tem Vendas vê a aba E-commerce com o botão **Pedir acesso**; o pedido avisa os administradores no celular (aviso "Pedidos de acesso") e aparece no topo de Admin → Pessoas e acessos, com Aprovar e Recusar. A caixinha "E-commerce" em Módulos aprova ou tira a qualquer momento. Sem aprovação o servidor nem envia as coleções `ecommerce` e `nuvem`, e as telas Visão geral, Vendas e Ano escondem o canal (coluna `pessoas.acesso_ecom`: `ok`, `pedido|<quando>`, `recusado|<quando>`).
- **Só Comissão (ex.: administrativo):** nível Administrativo (já vem só com Comissão e todas as lojas; dá para escolher algumas). A pessoa consulta e baixa a planilha, mas não muda quem entra na conta. Aqui o corte é no servidor: ela recebe só a venda por vendedor e por dia das lojas liberadas, sem metas, 2025, produtos, pagamentos, estoque, e-commerce nem fábrica.
- **No servidor:** quem não é da diretoria recebe os totais de venda e meta de todas as lojas (para a comparação), mas o detalhe das outras lojas não sai do servidor: estoque e movimentação só da própria loja, e da análise das outras só a venda e os vendedores por dia (sem produtos, pagamentos e horários).
- **Limite conhecido:** o corte por módulo vale nas telas. Quem tem Produto e não tem Vendas não vê as telas de Vendas, mas os totais de venda continuam chegando ao navegador dele, porque as telas de Produto usam esses dados.
- **Mais de uma loja:** na coluna Lojas dá para marcar várias (ex.: Manaus 1 e Manaus 2). A primeira marcada é a principal. A pessoa vê o detalhe só dessas lojas, recebe os comunicados e as tarefas de todas elas e, no painel, troca de loja pelo seletor, que mostra só as lojas liberadas.
- "Gestor de tarefas" e "Pode entrar" ficam na mesma tela.

## Importar tarefas

Em **Tarefas → ⬆ Importar** (e dentro de um projeto, ao lado de "+ Tarefa"): a pessoa cola as linhas copiadas de uma planilha (Excel ou Google Planilhas) ou abre um arquivo `.csv`. Uma tarefa por linha.

- Colunas reconhecidas pelo nome da primeira linha: Título (ou Tarefa, Atividade), Detalhes, Responsável (nome ou e-mail), Prazo, Início, Prioridade, Projeto, Repetir e Situação. Sem cabeçalho, o sistema adivinha pelo conteúdo, e dá para trocar na tela.
- Datas aceitas: `05/12`, `05/12/2026`, `2026-12-05`, "hoje", "amanhã".
- **A prévia é editável:** em cada linha dá para escolher o responsável, quem mais participa (tarefa cooperativa), a etapa do projeto, o prazo e a prioridade. Em "Vale para todas as linhas" ficam o projeto, a etapa e os participantes que entram em todas. Por isso basta colar a lista de títulos e completar na tela.
- Na planilha, a coluna **Participantes** aceita vários nomes ("Ana, Bruno"); vários nomes na coluna Responsável viram responsável (o primeiro) e participantes.
- Nada é criado antes de conferir a prévia. O que não foi entendido aparece como aviso; o que o servidor recusar (por exemplo, responsável que não é membro do projeto) fica na lista com o motivo, para corrigir e tentar de novo.
- As tarefas entram pelas rotas normais, com as mesmas permissões de sempre. Limite de 500 linhas por vez. Arquivo `.xlsx` não abre direto: copie e cole, ou salve como CSV.

## Etapas do projeto

Um projeto pode ser dividido em **etapas** (Etapa 1, Etapa 2…), como subprojetos. Na tela do projeto, as tarefas aparecem agrupadas por etapa, cada uma com o seu andamento, e o cronograma também é agrupado por etapa.

- Só os donos do projeto criam, renomeiam, reordenam e apagam etapas; todos os membros veem. Cada etapa tem nome e, se quiser, início e fim previsto.
- A tarefa escolhe a etapa na própria janela (o campo só aparece quando o projeto tem etapas). A etapa tem de ser do mesmo projeto; se a tarefa muda de projeto, sai da etapa.
- Apagar a etapa não apaga as tarefas: elas continuam no projeto, sem etapa. A próxima vez de uma tarefa que se repete fica na mesma etapa.
- Na importação, a coluna **Etapa** aceita o nome da etapa ou o número ("2", "Etapa 2").

## Cronograma

O cronograma (Tarefas → Cronograma, e dentro de cada projeto) é uma tabela à esquerda (Tarefa, Quem, Início, Prazo) e a linha do tempo à direita.

- **Grupos que abrem e fecham:** projeto (com as etapas dentro), etapa ou pessoa. A seta de cada grupo abre e fecha; "Fechar tudo" e "Abrir tudo" valem para todos. O que fica fechado é lembrado no navegador. Cada grupo mostra uma barra com o período dele.
- **Nomes inteiros:** o nome da tarefa quebra em mais linhas em vez de ser cortado, e a coluna pode ser alargada arrastando a divisória do cabeçalho.
- **Editar ali mesmo** (quem criou a tarefa, o dono do projeto ou um gestor): arrastar a barra muda as datas, puxar as pontas muda início ou prazo (as datas novas aparecem ao lado do cursor), clicar na data abre o calendário, e "Quem" troca o responsável.
- **Escalas:** Dias, Semanas e Meses.
- **Dentro do projeto** o cronograma é maior: fica logo abaixo do resumo (os membros vão para o fim da página), usa a largura toda e mais altura da tela (as letras são as mesmas da aba Cronograma), e um projeto curto estica para encher a tela. **⛶ Tela cheia** mostra só o cronograma (Esc ou o botão para sair).

## Excluir projeto e reimportar sem duplicar

- **Editar projeto → "Apagar as tarefas ou excluir o projeto"** (só donos): apaga todas as tarefas do projeto (o projeto, as etapas e os membros continuam) ou exclui o projeto inteiro. Pede dois cliques e não tem volta.
- **Importação cria as etapas que faltam:** se a coluna Etapa cita uma etapa que o projeto não tem, ela é criada na hora (para quem é dono do projeto), na ordem em que aparece na planilha.
- **Importação atualiza em vez de duplicar:** tarefa com o mesmo título já existente no projeto é atualizada só no que a linha informa (etapa, responsável, prazo…); o resto fica como está. Dá para escolher "pular" ou "criar outra igual".
- **Ponto zero:** a linha do tempo começa na primeira data que existe (tarefa ou etapa), com um dia de folga, sem semanas vazias antes. Sem nenhuma data, começa no início do projeto, ou hoje. Ao abrir, mostra o começo; só rola sozinha até hoje quando hoje está fora da primeira tela.

## Avisos no celular (notificações) e aplicativo instalável

O sistema pode ser instalado como aplicativo (ícone na tela do celular ou do computador) e manda notificações, mesmo fechado.

- **Como a pessoa liga:** menu da conta → **Avisos e aplicativo no celular** → **Ativar notificações neste aparelho** (uma vez por aparelho). No iPhone, antes é preciso instalar: Safari → Compartilhar → Adicionar à Tela de Início, e ativar pelo aplicativo.
- **O que chega** (cada pessoa liga e desliga o que quiser):
  - **Resumo da manhã**, às 7h30: reuniões do dia, tarefas de hoje, lembretes, atrasadas e o que espera aprovação. Não sai quando não há nada.
  - **O que vence hoje**, às 15h.
  - **Reunião chegando**, uns 15 minutos antes (para quem ligou o Google Agenda); tocar no aviso abre o Meet.
  - **Tarefa nova para mim**, na hora; várias de uma vez (importação) viram um aviso só. Tocar abre a tarefa.
  - **Liderança da corrida do dia** (quem vê a Visão geral): quando uma loja assume o 1º lugar. Tocar abre a corrida.
  - **Vendas atualizadas** (só administradores), no fim de cada rodada da tarefa diária (8h, 14h, 20h e 23h): grupo no mês, % sobre 2025, melhor e pior loja. A tarefa chama `POST /api/ingest/aviso` (token `INGEST_TOKEN`; `nota` acrescenta um texto, `previa: true` só devolve o texto) pelo `kit\avisar-railway.ps1`.
- **Sem configuração no Railway:** as chaves do servidor são criadas na primeira subida e ficam na tabela `config`. Arquivos: `avisos.js` (servidor), `public/sw.js` (receptor) e `public/manifest.webmanifest` (aplicativo).
- Cada aviso sai uma vez só (tabela `avisos_enviados`), mesmo se o servidor reiniciar. Aparelho que desinstala ou bloqueia é retirado da lista sozinho.
- Teste no computador: `PUSH_FALSO=1 npm run dev` guarda os avisos em `/dev/push/log` em vez de enviar.

## Checklist (comunicado e tarefa)

- **No comunicado:** ao marcar "Exigir ação", aparece o campo **Checklist** (um item por linha). Cada gerente recebe a tarefa com esses itens e vai marcando o que já fez.
- **Acompanhamento:** no card do comunicado, cada loja mostra "3/5 feitos", e "Ver o checklist loja por loja" abre a tabela item × loja. O ✓ mostra quem marcou e quando (o respaldo).
- **Ciente automático:** quando o gerente marca um item do checklist (ou muda a situação da tarefa do comunicado), o comunicado conta como lido por ele, com a indicação "pelo checklist".
- **Na tarefa:** quem faz (responsável e participantes) marca os itens; cada marcação entra no histórico com nome e hora. Ao marcar o primeiro, a tarefa vai para "Fazendo"; quando quem faz marca o último, vai para "Aguardando aprovação" de quem pediu. Depois de aprovada, ninguém além de quem pediu desmarca.
- Quem criou a tarefa (ou o dono do projeto, ou um gestor) inclui, tira e renomeia itens. Toda tarefa pode ter checklist, não só as de comunicado; a próxima vez de uma tarefa que se repete vem com o checklist desmarcado.

## Metas da planilha (tarefa diária)

- As metas do mês, as vendas de 2025 dia a dia e a **meta de ticket médio** (célula "META 330" no quadro da direita) vêm das planilhas META 2026 das lojas, lidas pela tarefa diária (`montar.ps1`, no computador que roda a tarefa).
- Se uma planilha tiver duas abas do mesmo mês, vale a mais preenchida (com meta e com as vendas de 2025); a outra é ignorada e aparece no relatório da tarefa.
- O ticket médio acumulado do mês (Vendas → Visão geral) mostra a comparação com 2025 e a meta de ticket da planilha.
- As metas diárias da planilha repartem a meta do mês: quando a coluna dos dias soma outro valor (outro percentual sobre 2025), o sistema ajusta os dias na mesma proporção para a "meta até o dia" fechar com a meta do mês.

## Percentuais: crescimento sobre 2025

- Todo percentual de venda nas telas de Vendas e no Início é **crescimento sobre 2025** (mesmos dias). A meta aparece em reais: quanto a loja está acima ou abaixo da meta prevista até o dia.
- **Hoje conta até a mesma hora:** enquanto o dia está aberto, a venda e os clientes de 2025 do dia de hoje entram só até a hora da última leitura da Omie (`hora25/<loja>`), nas telas, no Início e no aviso do celular (`ate` em `build()` e `vendasDoMes`). O que falta do dia de 2025 vai para a previsão do mês. Sem `hora25` do dia, vale o dia inteiro. A meta continua sendo a do dia inteiro.
- Pódio das lojas, corrida do mês, cartão de crescimento, velocímetros e placar do Grupo seguem a ordem do crescimento sobre 2025. Na corrida, a 🏁 de cada pista marca o crescimento que a meta pede.
- Vendedores têm dois pódios, no Grupo e na Equipe da loja: **faturamento** e **ticket médio** (mínimo de 10 cupons no mês, sem trocas).
- **Equipe** (da loja e do grupo) tem, além de dia, 7 dias, mês e 30 dias, o botão **Período**: escolha "de" e "até" e a performance, o ranking e os pódios da loja passam a valer para esse intervalo (desde nov/2025, até o último dia com venda). Nas outras telas o período livre volta para o mês.
- **Vendas** e **E-commerce** também têm o botão **De/até**: escolha as duas datas e todos os quadros (faturamento, clientes, ticket, P.A., comparativo das lojas, faturamento por canal) passam a valer para o intervalo, comparado com os mesmos dias da semana de 2025. No E-commerce, enquanto não há ano anterior, compara com o mesmo número de dias logo antes. O intervalo pode começar em 01/01/2026: a venda de cada dia vem da Omie quando o mês tem o detalhe em `vendas`, senão da coluna da planilha META (`base` em ago e set; campo `dias` do documento `ano/<loja>_2026`, `[venda 2026, venda 2025, clientes 2026]`, de jan a jul, gravado pelo `montar.ps1`). Nos meses já fechados, 2025 e a meta contam também os dias em que a loja não abriu, como na tela Ano, e o total do intervalo é o mesmo do Ano. De jan a jul só a venda se compara com 2025; clientes, ticket e meta comparam de agosto em diante.
- No Início, o cartão da loja mostra o crescimento sobre 2025, e "Lojas abaixo de 2025" lista quem está vendendo menos que no ano passado.
- **E se?** é todo em crescimento sobre 2025: mostra o ritmo de hoje por variável (venda por dia, clientes por dia, ticket, P.A. e preço médio da peça, cada um contra 2025), o que está puxando para cima e para baixo, e os últimos 7 dias. As alavancas são o crescimento sobre 2025 de clientes, ticket médio e P.A. no resto do mês (começam no crescimento de hoje; mexer no P.A. leva o ticket junto, com o mesmo preço por peça). **Presente e futuro** compara até hoje com os dias que faltam, no desenho de 2025 dia a dia (o pico do mês, como o Natal em dezembro, entra com o fluxo e o ticket daqueles dias), e mostra semana a semana o que falta, com a semana de pico e o maior dia. Embaixo: o crescimento previsto do mês, quanto cada mudança (1 cliente por dia, R$ 10 de ticket, 0,1 de P.A.) mexe no crescimento em pontos percentuais, e quanto o resto do mês precisa crescer para cada alvo.
- **Ano** mostra venda, clientes, ticket médio, P.A. e preço médio da peça contra 2025, com filtro por ano, semestre ou trimestre: gráfico mês a mês do indicador escolhido, mapa de calor (indicadores × meses, com a linha de **peças**), no grupo o quadro **Lojas mês a mês** (venda, clientes, ticket médio ou peças; mostra o valor e o aumento, só o aumento em %, ou o aumento em R$/número; células coloridas pelo crescimento, lojas da que mais cresceu para a que menos, linha do grupo embaixo; no volume de peças o mês só compara quando os dias com peças de 2025 cobrem pelo menos metade das peças de 2026) e **Trimestres e semestres** (quanto cada um representa no ano em 2025 e 2026, crescimento, contra o anterior e o melhor trimestre). Clientes vêm da planilha META (em várias lojas, só de agosto em diante) e as peças de 2025 só existem nos meses mais recentes; sem o dado de 2025 o crescimento aparece como —.
- **Grupo** tem, ao lado do pódio das lojas, o pódio **Rei do ticket médio**: as três lojas com o maior ticket médio no mês até o dia, com os clientes e quanto o ticket cresce sobre 2025.
- **CAL BARRA** (PRD00606, serviço de barra) aparece na busca da Ficha do produto e na Demanda, com o histórico desde nov/25, na família "BARRA (SERVIÇO)". Ele **não conta peça no P.A.** (assim como as embalagens) e fica fora do Estoque e da reposição. A regra está no `montar.ps1` do kit.
- **Última atualização**: todas as telas do painel mostram no topo o dia e a hora em que as vendas foram atualizadas (o momento em que a rodada montou os dados).
- **Vendas** no grupo tem o quadro **Faturamento por canal**: lojas, e-commerce e, só para a diretoria, a **Receita fábrica** (NF-e de venda da fábrica D LIMA NEIVA, app `d-2z0vxow`, para clientes de fora do grupo e da família, como a Sococo), sem comparativo. A coleção `fabrica` só é entregue a diretoria e administrador. As raízes de CNPJ tratadas como venda interna ficam em `config.json` do kit (`fabrica.interno`).
- **E-commerce** (aba própria, para todos): a loja virtual pela **Nuvemshop**, coleção `nuvem/<mes>` (vendas pagas pela data da compra, visitas, carrinhos, checkout e as quebras do mês: estado, pagamento, entrega, dispositivo, cupom, produtos, origem das visitas, clientes novos e recorrentes). Comparativo com o ano anterior pelos mesmos dias da semana quando houver base; a loja virtual começou a vender em fev/2026, então até lá o comparativo é com o período anterior. A rotina monta `KIT\cache\nuvem\<mes>.json` com o conector da Nuvemshop (só leitura), confere com `nuvem-confere.ps1` e o montar envia ao Railway num lote separado. O quadro Faturamento por canal e o cartão E-commerce do Grupo usam a Nuvemshop quando o mês tem o documento; senão, as NF-e do site na Omie.
- **E-commerce, mapa e funil**: a aba e o **Ano › E-commerce** têm o mapa do Brasil por estado (visitas, pedidos ou faturamento; contornos do IBGE embutidos no painel, sem consulta externa), o funil em duas partes na escala real (na loja: visita, produto visto, carrinho; no caixa: carrinho, início da compra, pagamento, pedido, pago), o gráfico dia a dia, horário das compras, cidades, produtos mais vistos e de onde chegam as visitas. Visita por estado = onde a pessoa estava; pedido por estado = destino da entrega. O mapa e as quebras são do mês inteiro; o funil acompanha o período escolhido. Campos novos de `nuvem/<mes>`: `dias[].prd/pag/ped`, `reg`, `cid`, `hora`, `vist`, `trf`, `ret`. No kit, `nuvem-extrai.ps1` lê as respostas da Nuvemshop na conversa da rodada e grava `cache\nuvem\extra\<mes>.json`; `nuvem-junta.ps1` junta com o documento do mês; sem esses campos a tela esconde os quadros.
- **Ano** tem subtelas: no grupo, **Geral** (total e mês a mês por canal), **Lojas** (resumo de cada loja, gráfico, mapa de calor e trimestres), **E-commerce** e **Fábrica**; numa loja, **Loja** (com os destaques do ano) e **E-commerce**. O filtro de semestre e trimestre vale para todas. A Fábrica, e o total com ela, só aparecem para a diretoria e não têm comparativo. O e-commerce do ano soma os documentos `nuvem/<mes>`: produtos e origens somam os 15 e os 10 maiores de cada mês.
- **Vendas** no grupo tem o **comparativo das lojas** no dia (ou em 7 dias, mês, 30 dias): faturamento, vs 2025, vs meta, clientes, ticket, P.A., preço da peça e parte do grupo, do maior para o menor crescimento, com as células coloridas pelo crescimento e a coluna **O que explica** (o que mais mexeu na venda: clientes ou ticket; no ticket, P.A. e preço da peça).

## Comissão dos vendedores

Módulo **Comissão**, à parte dos outros: liberado por pessoa em Admin → Pessoas e acessos (administrador e diretoria já vêm com ele; o nível Administrativo tem só ele; gerente e equipe só se marcar). Também abre pelo botão "Comissão" em Vendedores.

- **Total da equipe:** 1,5% da venda da própria pessoa + 0,5% da venda **da loja** no dia, em partes iguais entre os vendedores que venderam **naquele dia** (é a presença), o WhatsApp que vendeu, e caixa, estoquista e serviços gerais.
- **Contracheque (igual à folha de pagamento):** 0,5% da venda da loja ÷ vendedores da folha (WhatsApp/consultor digital entra), o mesmo valor para todos; falta marcada tira o dia. O gerente da folha recebe 0,5% da loja (o resto dos 2% é pago na loja). Cada pessoa tem a marca **Folha**; a loja pode ter um **divisor** fixo (vazio = número de vendedores da folha). **Pagar na loja** = total menos o contracheque (se o contracheque passar do total, a tela avisa).
- **Gerência:** 2% de tudo que a loja vendeu, à parte dos 2% da equipe. Onde há subgerente (Boa Vista), 0,5% é dele e o gerente fica com 1,5%. Gerente e subgerente não ganham o 1,5% individual nem dividem o 0,5% quando vendem no próprio nome. **Suporte** não recebe de nenhum modo; a venda dele só entra na venda da loja.
- **Função:** sai do nome na Omie (`cmAuto`: suporte ou a abreviação SUP, PDV, API, Omie, agente de IA e MKT não participam; WhatsApp; "Ger."; "Sub G.") e a diretoria troca em "Função de cada pessoa". Caixa, estoquista e serviços gerais não aparecem na Omie: são cadastrados ali, com desde/até, e contam em todo dia com venda na loja; no dia a dia da pessoa dá para marcar falta ou folga. Se alguém do apoio vender, recebe também o 1,5% dessa venda. Guardado em `comissao/<loja>`: `pessoas: { id: { f, nome, de, ate, faltas } }`.
- **Período:** dia, mês, mês passado ou De/até (a análise por vendedor começa em nov/2025). Clicar na pessoa mostra o dia a dia.
- **Baixar planilha:** arquivo do Excel montado na própria página (`xlsx()` em `portal/painel-lojas.html`, sem biblioteca), com resumo, uma aba por loja e o "Dia a dia" para conferência. Cada valor é arredondado no total do período, então a soma pode diferir de 2% em centavos.

## Corrida do dia (Visão geral)

Um bicho do mar por loja, nas cores do time (`CD_TIME`) e com o escudo (`public/marca/time-<loja>.jpg`). A ordem é o crescimento sobre 2025 **até a mesma hora**: o 1º é um tubarão grande e os outros vão diminuindo (marlim, barracuda, atum, dourado, peixe-anjo, baiacu) até a sardinha (`CD_BICHO`).

- **Eixo = horário (de Brasília).** A loja fica na hora em que 2025 tinha vendido o mesmo tanto. A linha tracejada é onde ela estava em 2025; passou da linha, está crescendo. A bandeira quadriculada é a meta do dia. O que passa do dia inteiro de 2025 continua andando depois da última hora.
- **2025 hora a hora:** uma vez por dia o servidor busca na Omie os cupons do dia de 2025 e grava `hora25/<loja>` (`ritmo25` em `omie-sync.js`): mesmo dia da semana, como na planilha, ou a mesma data de 22 a 24/12. Vale a hora em que a venda entrou na Omie, para comparar com o mesmo atraso de hoje. A tela usa a proporção do dia e aplica no total de 2025 da planilha.
- **Venda nova:** aparece "+R$" ao lado do bicho, ele nada até o lugar novo e, se ultrapassar alguém, troca de raia e de espécie. A partir das 8h a corrida é a de hoje, mesmo sem venda: todos na largada, com o vencedor do último dia. Antes das 8h (ou em dia sem 2025), mostra o resultado final do último dia.
- **Aviso de liderança (`corrida.js`):** no fim de cada leitura da Omie o servidor refaz a ordem e avisa no celular quando o 1º lugar muda. O texto muda para o gerente da loja que assumiu e para o da que foi passada. Regras contra excesso: só depois que o grupo passou de 5% do dia de 2025, com a loja na frente em duas leituras seguidas, no máximo um aviso a cada 15 minutos, das 9h às 22h. O estado fica em `omie_cache` (chave `corrida`).

## Vendas direto da Omie (`omie-sync.js`)

O servidor busca as vendas na Omie (só consultas), sem depender do computador, e monta `vendas`, `analise`, `ecommerce` e `fabrica` com o mesmo critério do kit. Estoque, movimentação, planilhas META e Nuvemshop continuam na tarefa do computador.

- **Chaves:** variáveis do serviço no Railway, um par por aplicativo da Omie: `OMIE_<LOJA>_KEY` e `OMIE_<LOJA>_SECRET` para SANTAREM, MANAUS1, MANAUS2, BOAVISTA, PARAUAPEBAS, MARABA, MACAPA, BELEM e FABRICA; e `OMIE_<LOJA>_S2_KEY` / `_S2_SECRET` (Sistema 2) para PARAUAPEBAS, MARABA, MACAPA e BELEM. Loja sem chave é pulada. A chave nunca aparece em mensagem nem em resposta. Antes de usar, o servidor confere pelo CNPJ de qual empresa é a chave (`POST /api/sync/omie` com `verificar: true` lista todas); chave trocada é recusada e a loja não é gravada.
- **Cupom recriado:** o Sistema 2 às vezes recria um cupom com outro número. Cada dia buscado substitui o guardado (não junta), a rodada da manhã refaz o mês inteiro e um dia antigo com mudança é buscado de novo, para não contar em dobro.
- **Quase na hora:** com a agenda ligada, além das rodadas completas (8h, 14h, 20h e 23h, com aviso no celular), há uma rodada rápida a cada 2 minutos, das 8h à meia-noite, sem aviso. Ela busca só o dia de hoje e o que mudou. A venda leva em geral de 1 a 14 minutos para chegar do caixa à Omie. A tela aberta confere a cada 2 minutos (30 segundos com a corrida do dia à vista) e baixa só os documentos que mudaram (`/papi/col/<col>?desde=`).
- **A planilha META só confere:** a venda do painel é sempre a da Omie. Quando a planilha chega, as diferenças aparecem em `meses[mes].planilha` da última rodada. Venda confirmada como lançada duas vezes sai da conta pela chave fiscal: `POST /api/sync/config` com `{"ignora": ["<chave>", …]}` (a lista enviada substitui a anterior).
- **Rotas** (token `INGEST_TOKEN`): `GET /api/sync/omie` (situação e variáveis que faltam), `POST /api/sync/omie` (`simula: true` compara sem gravar; `agenda: true`, `"conferir"` ou `false`; `rodar: false` só muda a agenda), `POST /api/sync/config` (nomes conferidos de vendedores, catálogo e CNPJs do grupo, vindos do kit).
- **Agenda:** 8h (até ontem), 14h, 20h e 23h (até hoje). Começa desligada. Em `"conferir"` roda nos mesmos horários e só compara com o painel, sem gravar nem avisar.

## Financeiro (posição da Omie, DRE e fluxo de caixa)

Módulo **Financeiro**, visível só para quem o administrador **liberar, um a um**, em Admin → Pessoas e acessos (coluna Pessoas e Financeiro, `pessoas.acesso_fin = 'ok'`, rota `PUT /api/acessos/:email/extra`). Nenhum nível traz o Financeiro sozinho, nem o de administrador (decisão de 21/12/2026). Quem não foi liberado não vê o módulo e o servidor responde 403 em `/papi/financeiro` e `/papi/financeiro/omie`; a coleção não sai por `/papi/col`. A tela usa a largura inteira da janela.

- **Fontes:** a planilha **DRE 2026 NOVO MÉTODO V3** (todas as abas de loja, e-commerce, fábrica e consolidado) e a **BASE DARMAND DFC - 2025 - 2026** (abas DFC MENSAL, APOIO DFC e DFC POR LOJA). Os números vêm prontos das planilhas: o sistema não recalcula DRE nem DFC, só soma meses e calcula margens (% do faturamento) e crescimento sobre 2025.
- **Resumo (operacional, direto da Omie):** saldo em contas hoje, a receber e a pagar em aberto e em atraso (os números do painel de Finanças da Omie), o que vence nos próximos 7 e 30 dias, saldo previsto em 30 dias, a posição no fim de cada mês do ano (saldo no último dia), saldo por loja e por conta, contas a pagar dos próximos 30 dias e as atrasadas (fornecedor e categoria). Filtro por empresa (todas as lojas, uma loja ou a fábrica, à parte) e por conta. Lido por `fin-omie.js` (só consultas: contas correntes, extrato só com saldo, ObterResumoFinancas, PesquisarLancamentos, categorias e nome do fornecedor) com as mesmas chaves das vendas, às 7h, 12h e 17h e pelo botão Atualizar agora (no máximo um a cada 3 minutos); grava o documento `omie` na coleção `financeiro`. O total de saldo soma só as contas que a Omie põe no painel (`cResumoExecutivo`); as outras aparecem à parte. Meses fechados ficam guardados; o anterior é relido até o dia 10 e todos aos domingos.
- **Painel:** os indicadores do resultado e do caixa em gráficos: faturamento, lucros, margens, despesas, CMV; faturamento e lucro líquido mês a mês (toque no mês filtra), margens e despesas mês a mês, para onde vai cada R$ 100 faturados, unidades no período, entradas operacionais 2026 x 2025, geração de caixa operacional e líquido, e a tabela mês a mês.
- **DRE:** a DRE inteira por unidade (lojas, e-commerce e consolidado), mês a mês, trimestre ou semestre, com os grupos que abrem nas contas, em R$, R$ + AV% (o AV% vem embaixo do valor, na mesma coluna) ou só AV%, em valor inteiro ou em mil. A coluna Total fica fixa à direita. O total é igual ao TOTAL da planilha: dezembro aparece marcado (*) enquanto só tiver as provisões (13º, IPTU).
- **Lojas:** margem líquida por unidade (verde acima do grupo, cinza abaixo, vermelho prejuízo) e as lojas lado a lado.
- **Ponto de equilíbrio:** custos fixos ÷ margem de contribuição, por loja e lojas físicas juntas, com velocímetro do mês, o dia em que cada loja bateu o ponto (venda diária da Omie, ajustada ao faturamento da DRE nos meses fechados) e o histórico.
- **Fábrica:** DRE apartada da fábrica e da matriz. Nunca aparece junto com as lojas nem soma no consolidado, porque o custo dela já está no CMV das lojas.
- **Fluxo de caixa:** 2025 e 2026 mês a mês, grupos que abrem nas contas do plano, indicadores (conversão em caixa, fornecedores, pessoal e tributos sobre as entradas) e a DFC por loja do mês escolhido na planilha (a planilha calcula um mês por vez).
- **Atualização:** todo dia na rodada das 8h da tarefa agendada (passo 8h): exporta a DRE em .xlsx, lê as três abas de resumo da DFC (grande demais para exportar) e roda `ferramentas/financeiro/atualiza.js` (cópia em uso em `~/.darmand-portal/financeiro`, com um node.exe próprio). Ele confere os totais com as planilhas e só então grava na coleção `financeiro` (`dre_2026` e `dfc`) por `POST /api/ingest`. Os intervalos da DFC são largos (até a coluna AZ) e a aba vale pelo nome; se a planilha mudar de formato, a conferência falha e nada é enviado.

## Pessoas (RH e DP: fábrica e lojas)

Nasceu do protótipo "Registro de equipes" (feito no chat) e virou um módulo do DARMAND OS em 21/12/2026 (primeiro com o nome RH e DP). O antigo módulo Pessoas do portal (comunicados, vendedores, personagens) passou a se chamar **Equipe loja**, e a **Comissão** virou uma aba do Pessoas: ela abre a página do portal, e quem só tem Comissão vê o módulo só com essa aba. A página é `public/rh.html` (abre em `/rh`, num quadro, como o portal) e o servidor é `rh.js` (rotas `/rapi/...`).

- **Setores (global):** a pessoa fica num **setor** e, se houver, num **time** dentro dele (times são opcionais, ex.: MLH 1). Na fábrica, os setores são cadastrados em Cadastro (coleção rh_setores, id s-...); nas lojas, cada loja já é um setor (id loja-<loja>), sem cadastro. **Mudar de setor**: pela ficha (uma pessoa, com regra de meta) ou marcando várias na aba Equipe; cada mudança fica no histórico. **Adicionar pessoas**: cola a lista do setor (só o nome basta; ou Nome; Função; Matrícula; Admissão) ou lê um .xlsx/.csv; quem já existe (mesma matrícula ou nome) é atualizado e muda de setor, sem duplicar. A importação geral cria sozinha os setores da coluna Setor. Filtro Fábrica e lojas / Fábrica / Lojas nas telas.
- **Liderança (tela própria):** o Início da liderança é simples: Registrar conversa, Enviar atestado ou documento, Avisar o RH, Novo PDI, o que pede atenção e a equipe dela. Ela não vê vendas nem o resto do sistema, só Início, Pessoas e Tarefas. O acesso é por setor (na loja, o gerente recebe a loja) ou por time.
- **Anexos:** foto (no celular abre a câmera) ou PDF, até 8 MB, nas conversas, nos avisos (atestado) e nas ocorrências de RH. A foto é reduzida no aparelho antes de enviar. O arquivo fica em rh_anexos (fora do /rapi/dados) e abre por /rapi/anexo/<id>: o RH abre todos; a liderança abre os da equipe dela e os que ela enviou, nunca os das ocorrências de RH.
- **Quem vê (desde 21/12/2026):** só quem o administrador liberar em Admin → Pessoas e acessos (`pessoas.acesso_rh`): **RH** (vê tudo) ou **Liderança** (vê só os setores e times dela, sem a aba Cadastro). Nenhum nível traz o Pessoas sozinho, nem o de administrador. Os setores de cada liderança ficam em **Cadastro → Lideranças e seus setores** (`rh_acessos.timeIds`); a lista avisa quem ainda não foi liberado. A aba Comissão continua dependendo do módulo Comissão do nível.
- **Sigilo:** as ocorrências de RH (faltas, atrasos, atestados, advertências, suspensões) só chegam ao RH. A liderança recebe apenas o sinal (advertência, suspensão ou período afastado), sem o motivo nem os detalhes. O servidor filtra tudo antes de enviar; a página não esconde nada sozinha.
- **Painel:** pessoas por time, treinamentos e afastamentos, adaptação de meta, movimentações, faltas/atrasos/atestados dos últimos 6 meses e ocorrências de RH por time (só RH), desligamentos e os PDI/PDL que pedem atenção. Todo gráfico mostra o número.
- **Registros:** ocorrência de RH (formulário oficial, com afastamento), ocorrência do setor (líder), treinamento com prazo, movimentação entre times com a regra de meta da mudança de setor, avisos rápidos.
- **Prontuário:** as conversas do dia a dia do líder com cada pessoa (`conversas`), sem formato de reunião. O texto pode ser ditado (reconhecimento de voz do navegador, como no Narrar; nada de áudio é guardado). Assunto novo "Situação pessoal ou familiar". Uma conversa pode ficar **em acompanhamento** (`situacao` aberta, `revisarEm`): aparece em "Pede sua atenção" da liderança quando chega a data de rever, e recebe **atualizações** (`atualizacoes`, com autor gravado pelo servidor) até ser marcada como resolvida. A liderança só pode mexer nesses campos das conversas da equipe dela. Aba Prontuário no Pessoas e parte Prontuário na tela da pessoa.
- **Indicadores:** faltas, atrasos, absenteísmo (horas das faltas ÷ horas previstas na escala), pontualidade e horas extras, por mês, lidos do Pontua com GET `/frequency/daily?collaboratorId=<pontuaId>&initialDate=dd/MM/yyyy&finalDate=dd/MM/yyyy` (uma chamada por pessoa, 4 de cada vez). Falta = dia com a ocorrência FALTA no Pontua; atraso = minutos de `atrasos` do dia. Fica um registro por pessoa e mês em `rh_frequencia` (só números e as datas). O mês corrente vai até ontem. Lê sozinho todo dia depois do cadastro das 8h (e o mês anterior nos 5 primeiros dias, para fechar); o RH pode buscar qualquer mês com Buscar no Pontua. A liderança vê só o grupo dela. A rota `/frequency/team` do Pontua pagina de forma instável, por isso não é usada. Quem **não bate ponto** (gerente, cargo de confiança) recebe a marca `semPonto` no cadastro (só o RH; a atualização do Pontua não apaga) e fica fora dos indicadores e da série mês a mês; a tela sugere a marca para quem faltou todos os dias de trabalho do mês.
- **PDI e PDL:** objetivo; **pontos fortes** e **pontos fracos** (um por linha); **pontos de melhoria**, cada um com nota de 1 a 5 de hoje e a meta (obrigatórias, meta maior que hoje); **missões** com prazo, ligadas a um ponto de melhoria, que vão de A fazer para Fazendo e Cumprida (com "como foi"); **acompanhamentos** com texto e uma nota nova para cada ponto de melhoria. A **evolução** de cada ponto é (nota mais recente − nota do começo) ÷ (meta − nota do começo), e o plano mostra a média, um gráfico por ponto (barra por avaliação, com a nota escrita e a linha da meta) e quantas missões foram cumpridas. Metas individuais continuam opcionais. No PDL, também as competências de liderança. Planos antigos: `acoes` com `feito` viram missões, `desenvolver` vira pontos de melhoria ao editar.
- **Cadastro:** importar planilha (.xlsx ou .csv, lida na própria página, sem biblioteca de fora; quem tem a mesma matrícula é atualizado), times e acessos. Relatório de ocorrências em CSV.
- **Pontua (sistema de ponto):** o cadastro vem do Pontua (api.pontua.com.br, token na variável `PONTUA_TOKEN` do Railway, só consulta). Em **Cadastro → Cadastro vindo do Pontua**, o RH vê antes o que muda e grava; o site também atualiza sozinho todo dia a partir das 8h. Traz só nome, matrícula, função, setor ou loja, time, admissão e desligamento: CPF, PIS, telefone e e-mail ficam no Pontua. Quem está em **rascunho** lá não entra, nem as contas de sistema do Pontua (tipo API ou EXTERNO). Departamento da fábrica vira setor (grafias iguais se juntam), equipe vira time; a loja sai do CNPJ da filial (0002 Parauapebas, 0003 Marabá, 0004 Belém, 0005 Santarém; 0001 é a fábrica), do nome da cidade no departamento, na empresa ou no turno, e a DARMAND LTDA e a A. C. de Paula são Macapá (em 21/12/2026 só Belém e Macapá tinham o ponto). Uma mudança de setor feita no Pessoas vale até o Pontua mudar o setor daquela pessoa; quando muda lá, fica registrada uma movimentação "Atualizado pelo Pontua". Nada daqui é apagado. Rotas: `/rapi/pontua/status`, `/rapi/pontua/previa`, `POST /rapi/pontua/sincronizar` (RH) e `/rapi/pontua/teste` e `/rapi/pontua/get` (administrador, para conferir a API).
- **Fábrica e Lojas:** na Equipe, dois blocos separados (Fábrica com os setores, Lojas com cada loja); o setor abre ao clicar.
- **Liderança e organograma:** cada pessoa pode ter uma liderança (a quem responde, campo `liderId`). Só existe aqui: o Pontua não tem e a atualização do Pontua não apaga. Define-se no cadastro, na ficha (Mais → Definir liderança), em várias de uma vez (marcar na Equipe) ou na aba **Organograma**, arrastando a pessoa (ou um setor inteiro de quem ainda não tem liderança) para cima de quem ela responde. O sistema não deixa alguém virar liderança de quem está acima dele. A liderança vê só a parte dela, sem mexer.
- **Tela do funcionário:** clicar no nome abre uma página só da pessoa (`/rh#pessoa/<id>`, com Voltar): Informações (cadastro, tempo de casa, liderança e quem ela lidera, banco de horas, acompanhamento), Orientações e registros (o histórico), PDI e PDL, e Banco de horas. As ações (ocorrência, conversa, PDI, mudar de setor, Mais) ficam no topo.
- **Banco de horas (benefício de assiduidade):** não é o banco de horas do ponto. Quem passa o ano sem faltar e sem atrasar ganha 40 horas para usar no ano seguinte (o primeiro é 2027). Coleção `rh_banco`: lançamentos de crédito (concedido) e uso, em minutos, por ano; saldo = concedido − usado, e o uso não pode passar do saldo. A aba **Banco de horas** lista todos com concedido, usado e saldo, concede em lote e marca quem não tem falta injustificada nem atraso registrados aqui no ano anterior (e já estava na empresa no começo dele) para o RH conferir. Só o RH lança; a liderança vê o da equipe dela.
- **Dados:** tabela `docs`, coleções `rh_funcionarios`, `rh_times`, `rh_conversas`, `rh_ocorrencias`, `rh_treinamentos`, `rh_movimentacoes`, `rh_avisos`, `rh_planos` e `rh_acessos`. Ficam fora da lista do portal: `/papi/col` não as entrega.
