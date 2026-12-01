# PRD — Modelos e texturas de Space Marines e Chaos Marines (do Dawn of War para o jogo)

Documento vivo. Registra o que já foi descoberto e decidido, para não reler e reverificar tudo a cada sessão. A memória do assistente tem o resumo; este arquivo tem o detalhe.

## 1. Objetivo
Trazer para o jogo (Three.js, estilo PS1, `public/models/*.glb`) os visuais do Dawn of War Definitive Edition (DoW) e do mod Ultimate Apocalypse, **sem quebrar o esqueleto nem as animações** (`public/anims/*.json`), para Space Marines e Chaos Marines.

## 2. Escopo
- **Dentro:** texturas e UV das ombreiras, trocas de textura por legião, modelo do Alpha Legion Lord, enfeite de capacete dos Night Lords, extração do Army Painter (dados e máscaras).
- **Fora (por enquanto):** Army Painter ativo no jogo (em pausa), demais facções do DoW, conserto do `W40k.exe` do mod.

## 3. Regras técnicas (valem para qualquer mudança)
1. Esqueleto Bip01 (32 juntas no marine padrão, 44 no Lord). As animações são deltas em espaço do modelo.
2. Trocar **só imagem ou UV** não afeta animação. Nunca regenerar esqueleto: o `hero2glb.py` gera um repouso levemente diferente do `chaos_lord.glb` que já funciona.
3. Depois de qualquer edição, conferir que nós, skin, acessores e dados de animação ficaram idênticos ao GLB de origem.
4. Texturas dos GLBs: 512×512, cores assadas (sem máscara de team colour).
5. Compatibilidade de textura = mesmo layout de UV: correlação dos contornos ≥ 0,6 (região y ≥ 120). Abaixo disso a troca bagunça o modelo.
6. Não abrimos o navegador: o usuário testa no jogo. Tudo marcado "a testar" abaixo depende dele.

## 4. Estado atual dos modelos

| Modelo | O que mudou | Script | Status |
|---|---|---|---|
| Death Guard, Emperor's Children, Thousand Sons | Geometria corrigida (torso e bolter nas posições certas, malhas que faltavam), textura de antes das decals, ombreiras escolhidas | `pad_variant.py` | A testar |
| Death Guard | Ombreiras mantidas (L = D trevo, R = B olho vermelho) | `pad_variant.py` | A testar |
| Emperor's Children | L = B (preta/rosa, olho roxo), R = D (preta lisa); mantém `plume` | `pad_variant.py` | A testar |
| Thousand Sons | L = C (espiral dourada), R = B (estrela do Caos) | `pad_variant.py` | A testar |
| Iron Warriors | Textura `chaos_iron_warrior_marine_unit` (mod) | `swap_legion_texture.py` | A testar |
| Word Bearers | Textura `chaos_word_bearer_marine_unit_codex` (mod) | `swap_legion_texture.py` | A testar |
| Night Lords | Textura atual mantida (aprovada). Troca dos chifres pelo enfeite `nightlord_helm_decoration_03` foi tentada e **revertida**: o modelo bugou por completo | `nightlord_horns.py` (não usar) | Original restaurado |
| Alpha Legion | Chaos Lord com capacete: `chaos_lord.glb` + `alpha_legion_lord_unit2` + corpo recolorido | `make_alpha_lord.py` | A testar |
| Black Legion | Sem mudança (usa `chaos_lord.glb`) | — | OK |

Commit `43c2949` já inclui Death Guard, Emperor's Children e Thousand Sons (ombreiras novas) e o código/dados do painter. **Sem commit:** Iron Warriors, Word Bearers e Alpha Legion (e este `prd.md`). Night Lords está no estado do commit.

## 5. Descobertas (resumo)
- **Commits de referência:** `14a9fbc` = extração antes das decals; `1af746c` = correção de geometria + decals da ombreira esquerda (só a cúpula esquerda mudou na textura). Reverter só as decals exige base híbrida (geometria de `1af746c`, textura de `14a9fbc`). A versão do EC com `plume` nunca foi commitada e está em `tools/dow/pad_base/`.
- **Ombreiras:** a textura `unit` tem uma grade de células 128×64; a cúpula mede 106×61. Trocar a variação = deslocar os UVs da malha da ombreira (cada acessor de UV uma vez só: primitivas compartilham acessor).
- **Texturas por legião:** só as famílias de `chaos_marine_unit` encaixam nos modelos de marine. `hh_chaos_night_lord_unit` (0,08), `iron_warriors_champion_unit` (−0,05) e `alpha_legion_lord_backpack` (0,07) não encaixam. Alpha Legion e Night Lords não têm textura de marine própria compatível.
- **Alpha Legion Lord:** `alpha_legion_lord_unit2` tem o layout da `chaos_lord_unit02` (0,87); `alpha_legion_lord_backpack` não tem malha correspondente.
- **Night Lords:** não há `.whm` próprio. O kit `chaos_space_marine_melooo.whm` (170 peças, 88 ossos) usa o mesmo esqueleto, com as mesmas posições de repouso do GLB. Só 3 peças são da legião: `nightlord_helm_decoration_01..03`. Os chifres atuais são 2 componentes isoladas (46 triângulos cada, y > 2,3).
- **Team colour do DoW:** `.wtp` com 6 camadas de máscara (0 Primary, 1 Secondary, 2 Trim, 3 Weapons, 4 Eyes, 5 base), dirt e retângulo do badge. `.teamcolour` traz as 5 cores, badge, banner, pattern e nome da força.

## 6. Army Painter
- **Dados extraídos:** `referencias/army_painter_dow/` e `public/painter/` (presets, 43 badges/banners em PNG, máscaras 512 px).
- **Implementado e desativado:** `src/painter.js`, `src/painter_page.js`, `src/paint_wire.js`, `painter.html`; ganchos em `marine.js`, `net.js`, `room.js`, `remote.js`, `main.js`. Bloqueios: redirect em `painter.html`, `ENABLED = false`, fora do build, botão comentado.
- **Faltou:** banner (sem coordenadas), dirt, camada 5, pattern, e o visual de "trocar a textura de certas partes" que o usuário espera do original.
- **Para reativar:** `ENABLED = true` em `src/painter_page.js`, remover o redirect de `painter.html`, recolocar a entrada em `vite.config.js` e descomentar o botão em `index.html`.

## 7. Pendências e próximos passos
1. O usuário testar no jogo todos os modelos da seção 4 e reportar problemas (ombreira torta, espelhada, borda, enfeite fora de lugar ou de lado errado).
2. Night Lords: diagnosticar por que o `nightlord_horns.py` bugou o modelo (remoção de índices, malha extra com skin, material/UV) antes de tentar de novo. Próximo trabalho combinado: **criar texturas** para os Night Lords.
3. Commitar Iron Warriors, Word Bearers e Alpha Legion depois do teste (os outros três modelos já estão no `43c2949`).
4. Alpha Legion: o recolor do corpo é discreto; ajustar se o usuário achar fraco.
5. Opcional: recolorir Night Lords/Alpha Legion pelo team colour oficial com as máscaras do `.wtp`.
6. Army Painter: retomar quando houver polimento (ver seção 6).
7. `W40k.exe` do mod: segue caindo em `AiExt.Core.dll`; fora de escopo, o usuário decidiu esquecer.

## 8. Riscos conhecidos
- Mudanças só nos UVs/imagens dependem de o layout bater; a checagem de correlação evita trocas erradas, mas não substitui o teste no jogo.
- Apagar ou sobrescrever binários sem commit é irreversível. Antes de reverter um GLB, comparar malhas, posições e texturas entre commits (já aconteceu de a reversão levar junto a correção).
- Console do Windows: scripts Python em heredoc perdem `\` e `\0`. Grave em arquivo.

## 9. Artefatos e como reproduzir
| Artefato | Onde |
|---|---|
| Extratores e conversores | `tools/dow/` (`extract_*`, `build_army_painter.py`, `hero2glb.py`, `pad_variant.py`, `swap_legion_texture.py`, `make_alpha_lord.py`, `nightlord_horns.py`) |
| Base do EC com `plume` | `tools/dow/pad_base/chaos_emperorschildren.glb` |
| Texturas extraídas para consulta | `referencias/texturas_chaos/`, `texturas_chaos_lord/`, `texturas_legioes/`, `ombreiras/`, `army_painter_dow/` |
| Máscaras e badges do painter | `public/painter/` |

Reproduzir: `python tools/dow/pad_variant.py`, `python tools/dow/make_alpha_lord.py`, `python tools/dow/nightlord_horns.py`, `python tools/dow/swap_legion_texture.py <modelo> <png>`. Cada script parte de um GLB de origem fixo e pode ser rodado de novo sem acumular mudanças. Para desfazer um GLB: `git restore public/models/<arquivo>.glb`.
