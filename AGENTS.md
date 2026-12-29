# Princípios de interface, automação e autonomia do operador

- Priorize a simplicidade. Mantenha o menor número possível de campos, botões e configurações. Corrija a causa do problema na lógica interna e reutilize os controles existentes.
- Automatize decisões quando a geometria e o contexto da operação fornecerem evidência confiável. Se faltar um parâmetro indispensável para uma decisão segura, interrompa a operação e indique o que falta. Nunca invente esse valor.
- Respeite a escolha consciente do operador no contexto em que foi feita. Evite pop-ups, confirmações repetitivas a cada cálculo ou recálculo e avisos redundantes. Prefira orientações discretas junto ao controle relevante.
- Preserve as verificações objetivas de segurança e os bloqueios de combinações incompatíveis. Reavalie as condições que mudarem. Não presuma autorização para a IA ou para plugins. Ao registrar a escolha de uma ferramenta, vincule-a à operação correspondente. Mantenha a revisão humana prevista antes da liberação do programa de usinagem.
- Antes de propor um novo controle, demonstre por que a lógica interna e os controles atuais são insuficientes. Justifique sua necessidade e explique o impacto para o operador.
- Preserve a compatibilidade com projetos existentes, a fluidez e os fluxos das versões desktop e web. Atualize os manuais e execute os testes pertinentes às mudanças, incluindo percursos, simulação e G-code quando aplicável.

# Regras de código

- Rode `npm run lint`, `npm run typecheck` e `npm test` completo antes de cada commit que altere `src/cam`, `src/assembly`, `src/simulation` ou `src/postprocessors`. Se algo falhar, não faça o commit.
- Teste em peça única, montagem e 3+1 toda prova ou otimização nova aplicada ao resultado de `generate()`.
- Não adicione funções nem variáveis globais a `src/app/app.js`. Crie um módulo com dependências explícitas e teste-o por `import`. O lint limita o tamanho do arquivo. Reduza esse limite a cada extração.
- Não use `typeof nome!=='undefined'` para nomes declarados no mesmo módulo.
- Em código novo, escreva uma instrução por linha, com até 140 caracteres, e comece o arquivo com `// @ts-check` sempre que possível.
- Trabalhe em uma branch e abra um pull request. Integre somente com o CI aprovado.

## Regressão de usinagem

- Rode `npm run cam:quick -- ../base` em cada PR e `npm run cam:complete -- ../base` antes de integrar mudanças de cálculo.
- Confira cada peça e operação, inclusive os defeitos conhecidos, em [Comparação CAM](benchmarks/cam-comparison.md).
- Nunca altere referências ou limites só para passar. Uma perda deliberada exige PR prévio aprovado pelo mantenedor.
  Violações de segurança não admitem exceção.
