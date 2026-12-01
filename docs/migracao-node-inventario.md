# Migração para Node.js — inventário inicial

Objetivo: preservar integralmente a interface e o comportamento do sistema, mantendo o projeto Python como referência até a validação da nova versão.

- Origem: aplicação Flask, SQLite, templates Jinja, CSS e JavaScript existentes.
- A aplicação possui 57 declarações de rota e 13 migrações versionadas. A suíte existente contém 34 funções de teste; cada uma pode verificar diversos comportamentos.
- O CSS e o JavaScript do navegador podem ser preservados. Os templates dependem de Jinja e exigem adaptação cuidadosa do mecanismo de renderização.
- O banco contém usuários, clientes, diagnósticos, projetos, etapas, cobranças, pagamentos, contratos e auditoria, além de tabelas e campos acrescentados pelas migrações.
- A migração deve preservar centavos inteiros, validações, controle de acesso, CSRF, bloqueios de login, histórico, estornos, relatórios, PDFs e documentos anexados.
- Para a Vercel, persistência deve ficar fora do sistema de arquivos da função. Uma opção é PostgreSQL hospedado com plano gratuito, sujeito aos limites atuais do fornecedor.
- Não usar a versão migrada com dados reais antes de validar equivalência e testar a importação e restauração de cópia do banco.
- Estado: inventário inicial; código Node.js e migração de dados ainda não implementados.

## Progresso da implementação

- A suíte Python original passou: 34 testes.
- Em `node-migration/`, entrada, datas de parcelas e juros simples foram portados para JavaScript com aritmética decimal. Três testes iniciais passaram.
- A aplicação Node, persistência e demais regras ainda não foram implementadas. Esta pasta não é uma versão utilizável do sistema.
