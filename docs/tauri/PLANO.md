# Migração para Tauri

Base analisada: commit 295f6b3 (release 1.3.1), em 2026-12-21.

## Decisões
- Tauri, com o backend reescrito em Rust (sem sidecar Node).
- Manter React na interface, com o redesign dos mockups.
- Visual denso de ferramenta de dev, temas escuro e claro.

## Situação
- Feito (etapa 2): cliente Memcached em Rust (`src-tauri/src/memcached.rs`).
- Feito (etapa 3, parcial): base Tauri e conexões (criar, testar, status, desconectar), com a
  interface atual. A tela de estatísticas funciona, inclusive com SASL.
- Feito (etapa 4): chaves (`keys.rs`) e linguagem de busca (`query.rs`). O gabarito em
  `src-tauri/tests/fixtures/key_query.json` foi gerado com o parser TypeScript original.
- Feito (etapa 5): armazenamento (`storage.rs`), túnel SSH (`ssh.rs`) e export/import
  (`keys.rs`, `transferSocket.ts`). Todas as rotas do backend antigo têm equivalente em Rust.
- Feito (etapa 6): UI nova, comum ao Tauri e ao Electron. Testada nos dois, no Linux (WSL), com
  servidor sem senha; SASL e SSH só no Tauri.
- Não testado: Windows e macOS. Na UI nova: SSH pelo Electron e botão Copiar.
- O Electron continua funcionando: `src/ui/services/api.ts` usa HTTP fora do Tauri e
  `tauriAdapter.ts` dentro dele. Cada comando novo entra no `switch` do adaptador.
- Feito (etapa 7): updater (`src-tauri/src/updater.rs`), pacotes NSIS, deb e AppImage e os
  workflows `ci.yml` e `release.yml`.
- Próximo passo: validar a release candidate da 2.0.0 e decidir a migração do Electron (abaixo).
- Rodar: `yarn tauri dev`. Testes: `cargo test` em `src-tauri/` (precisa de Docker).
- Pouco disco na máquina: rodar `cargo clean` em `src-tauri/` ao terminar.

## Ordem sugerida
1. Testes que registram o comportamento atual (não vi testes no repositório).
2. Cliente Memcached: texto, binário/SASL, stats, stats slabs, cachedump.
3. Base Tauri e troca das chamadas HTTP (os WebSockets de export/import vão na etapa 5).
4. Chaves (índice, listagem, contagem, CRUD) e linguagem de busca.
5. Export/import, túnel SSH, armazenamento criptografado.
6. UI nova.
7. Updater, empacotamento e CI.

## Mapa do código atual
- Rotas: `src/api/routes/{connections,keys,storages}.ts`, sob `/api`.
- WebSockets: `/ws/dump` e `/ws/import` (`src/api/ws/`).
- Maior arquivo: `src/api/controllers/KeyController.ts` (cerca de 2 mil linhas).
- Busca: `src/api/utils/keyQuery.ts`.
- SSH: `src/api/utils/sshTunnel.ts`; fingerprint `SHA256:<base64>`.
- Electron: `src/electron/main.cjs`.

## Compatibilidade obrigatória
- Banco: `database.db` (formato `@seald-io/nedb`) em `%APPDATA%\MemGUI`,
  `~/Library/Application Support/MemGUI` ou `$XDG_CONFIG_HOME/MemGUI` (padrão `~/.config`).
  `MEMGUI_DATA_DIR` tem prioridade.
- Criptografia: scrypt com os parâmetros padrão do Node (N=16384, r=8, p=1), 64 bytes;
  os 32 primeiros são a chave e o restante o verificador. AES-256-GCM, IV de 12 bytes,
  `value`, `iv` e `tag` em base64; o texto cifrado é o JSON do valor.

## Pontos de atenção
- `memcached` 2.2.2 (npm) ignora usuário e senha. Testado contra Memcached 1.6.47 com `-S`:
  a conexão nem abre no app atual (timeout); só `stats slabs`, feito à mão, autentica.
- Com SASL (protocolo binário) não existe `cachedump`: a listagem depende do índice
  `__MEM_INDEXES__`.
- Sem SASL, o Tauri lista com `lru_crawler metadump` e não grava mais o índice no servidor.
  Usa o modo `hash`; o modo `all` perdeu chaves recém-lidas em 34% das listagens medidas.
  Servidores antigos caem para `all` e depois para `cachedump` (que atrasa cerca de 1 s).
- A listagem é cortada em 500 mil chaves; a UI nova avisa.
- Com SASL, o índice expira em 24 h se ninguém criar, abrir ou excluir uma chave pelo app; a
  lista então fica vazia, embora as chaves existam. É o comportamento original, mantido.
  Decidir se o índice deve durar mais.
- Filtro e ordenação por `ttl` só funcionam sem SASL (o protocolo binário não informa).
- Ao editar, o Tauri preserva as `flags` do valor se ele for texto. Valores binários aparecem
  com caracteres trocados, e salvá-los corrompe o dado: a UI nova bloqueia a edição.
- A UI ainda valida a busca com `src/api/utils/keyQuery.ts`; não apagar junto com o backend Node.
- `flush_all` do Memcached 1.6.47 às vezes (20 em 24 mil, medido sem o nosso cliente) deixa
  viva uma chave lida naquele instante; repetir o comando limpa. "Limpar tudo" não repete.
- Um `set` recusado por tamanho também apaga o valor antigo no servidor: a UI avisa perto de 1 MB.
- O cliente Rust muda o comportamento atual em três pontos: credencial em servidor sem SASL
  dá erro ao conectar; valores com `flags` de JSON não viram mais `[object Object]`; TTL
  acima de 30 dias é convertido em data absoluta (ao criar ou editar, ia cru e a chave
  expirava na hora). A importação atual já converte (`KeyController.ts:742`): ao migrar,
  passar o TTL relativo, senão converte em dobro.
- O cliente Rust não reconecta sozinho; `connections.rs` reabre a conexão no comando seguinte
  a um erro ou após ficar ociosa. O comando que encontrou o erro falha.
- O Tauri usa o mesmo `database.db` do Electron, nos dois sentidos (os gabaritos em
  `src-tauri/tests/fixtures/storage_*.db` foram gravados pelo Electron). Não usar os dois apps
  ao mesmo tempo: o Electron guarda o banco em memória e sobrescreve o que o outro gravou.
- Linhas ilegíveis do banco são copiadas para `database.db.damaged` antes de sair do arquivo.
- SSH: o cliente fala direto com o canal SSH, sem abrir porta local. Não aceita chave privada
  com senha nem autenticação keyboard-interactive (o app atual também não). Algoritmos
  antigos, como SHA-1 e AES-CBC, ficaram de fora: servidores muito antigos podem recusar.
- Export/import em vez de canais do Tauri: a UI pede um lote de 50 por vez, então cancelar é
  só parar de pedir. `transferSocket.ts` imita o WebSocket para os modais; trocar por
  chamadas diretas quando o Electron sair.
- O export deixa de fora valores que não são texto e os conta como falha (o app atual os grava
  corrompidos). O arquivo não guarda as `flags`, então importar as perde (já era assim).
- Desconectar fecha a conexão e o túnel no Tauri. Trocar de conexão sem desconectar mantém a
  anterior aberta até fechar o app.
- Corrigido em `ConnectionsProvider.tsx`: a confirmação da fingerprint SSH quebrava ao conectar
  (`resolvedParams` fora de escopo). Vale também para o Electron.
- Identificador do app: `com.memgui.desktop` (o Tauri desaconselha terminar em `.app`, como o
  `com.memgui.app` do Electron). Avaliar na etapa 7 a migração de quem já tem o app instalado.
- Tauri não gera Snap direto como o electron-builder. O Snap já não saía desde a 1.2.0; não tem mais.
- Paleta de comandos (Ctrl K) aparece nos mockups e é função nova: confirmar se entra.

## Mockups
Canvas: https://claude.ai/artifact/MoCxjFkP3nUNfJzXRQnu8k

Os `.dc.html` em `mockups/` são o código-fonte do canvas: servem para copiar cores e
medidas, mas não renderizam sozinhos no navegador. Os dados são de exemplo. As imagens
`telas-*.png` são a referência visual (o modal "Nova chave" nelas ainda mostra
"JSON válido" com o campo vazio; o fonte já está corrigido).

## UI nova (etapa 6)
- Cores e classes comuns em `src/ui/index.css`; todo diálogo usa `components/Modal.tsx`.
- Incluído do mockup: busca rápida com Ctrl K (conexões, chaves e ações).
- Fora do mockup: campos de prefixo, tamanho e TTL no export. A query cobre prefixo e TTL; filtrar
  por tamanho exige mudar o backend.
- Fontes embutidas (`@fontsource-variable`), porque a CSP bloqueia o Google Fonts;
  `assetsInlineLimit: 0` no Vite pelo mesmo motivo.
- `dragDropEnabled: false` no Tauri: sem isso, arrastar o dump para o modal não funciona.
- Limite padrão da busca: 50 (era 10).

## Release e updater (etapa 7)
- Versão: só em `package.json` (o `tauri.conf.json` aponta para ele). Notas: `CHANGELOG.md`; uma
  release candidate usa a seção da versão final.
- Publicar: mudar a versão, commitar e enviar a tag `v<versão>`. O workflow testa, gera os pacotes
  e cria um rascunho no GitHub; só chega aos usuários quando alguém publicar.
- Chave do updater: privada em `~/.tauri/memgui.key` e no secret `TAURI_SIGNING_PRIVATE_KEY`; a
  pública está no `tauri.conf.json`. Guardar uma cópia: sem ela, quem já instalou não atualiza mais.
- `yarn tauri build` local não precisa da chave; o release usa `tauri.release.conf.json`.
- O updater olha só o último release estável; release candidate não é oferecida a ninguém.
- Falha ao procurar atualização não aparece na tela (seria um aviso a cada início sem internet).
- Pacotes de macOS não são gerados (o Electron também não gerava) e o Windows não é assinado.

### Migração de quem usa o Electron
- O Electron 1.3.1 procura `latest.yml` e `latest-linux.yml` no último release estável. O workflow
  de release gera os dois (`.github/electron-update-files.sh`), apontando para os pacotes do Tauri.
  Todo release estável precisa deles enquanto houver gente na 1.x.
- Windows: o instalador remove o app antigo antes de instalar
  (`src-tauri/windows/installer-hooks.nsh`) e preserva `%APPDATA%\MemGUI`. O workflow
  `windows-upgrade.yml` testa isso com o instalador real da 1.3.1.
- AppImage: ao fechar, a 1.x roda o pacote novo com `APPIMAGE_EXIT_AFTER_INSTALL` e espera; o
  `main.rs` sai na hora nesse caso.
- Deb: o pacote novo (`mem-gui`) remove o antigo (`memgui`) ao instalar; testado com o 1.3.1.
- As conexões salvas são as mesmas nos dois apps.

## Logo e site
- O logo é um desenho só: `logo.svg` (azul-claro, tema claro), `logo-white.svg` (tema escuro) e
  `icon.svg` (ícone do app). Os PNG e ICO saem deles.
- O site (`website/`) usa `asset/` e `docs/screenshots/`, copiados na publicação, que acontece a
  cada push na `main`. Os links de download têm a versão escrita: trocar a cada release.
