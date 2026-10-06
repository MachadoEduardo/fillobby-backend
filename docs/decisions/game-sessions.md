# Separação de sugestões e partidas

`QueueItem` representa a sugestão e sua votação. `GameSession` representa a partida escolhida, seus participantes, prontidão e execução. Não há agenda, RSVP ou notificações neste incremento.

## Regras

- O fechamento de uma rodada cria exatamente uma partida e marca a origem como `SELECTED` na mesma transação. Votações antigas sem rodada podem usar a ação administrativa de preparação.
- Enquanto a partida estiver ativa, a origem reserva o jogo: não é permitido sugeri-lo novamente no mesmo grupo. Concluir ou cancelar arquiva essa origem e libera uma nova sugestão.
- Partidas seguem `DRAFT ↔ READY → PLAYING → COMPLETED`; cancelamento é permitido antes da conclusão. `READY` exige participantes e unanimidade de prontidão. Apenas administradores iniciam e encerram.
- Título, plataformas, capa e capacidade são registrados na escolha. IDs, nomes e avatares dos participantes são registrados no início ou cancelamento. Alterações posteriores não reescrevem esses registros.
- Início e encerramento usam datas do servidor. O histórico contém somente partidas concluídas, com duração calculada a partir das datas reais.
- Saída, remoção e desativação retiram o membro apenas de partidas ainda não iniciadas. Votos de decisões encerradas e participantes de partidas iniciadas permanecem registrados.

## API e transição local

O contrato passou para `3.0.0`: participação e execução usam `/game-sessions`; os antigos endpoints equivalentes em `/queue` foram removidos. Backend e frontend precisam ser atualizados juntos.

Como não existem dados de produção, não há framework de migração ou adaptador legado. Se houver dados locais com o ciclo antigo da fila, use um banco de desenvolvimento novo e descartável para testar esta versão. Recriar um banco ou volume antigo elimina esses dados: faça isso apenas conscientemente, nunca como rotina de inicialização. Esta implementação não apaga automaticamente nenhum banco.

Agenda, fuso horário e `SCHEDULED` ficam para o incremento de disponibilidade/RSVP. A aba Partidas lista apenas sessões ativas, com paginação de 20; o Histórico conserva as concluídas.

Para validar uma mudança coordenada antes de integrar os dois repositórios, a CI manual aceita `companion_ref` (branch ou SHA do repositório irmão). Push e pull request continuam comparando com `main`.
