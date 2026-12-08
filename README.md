# KIRO Editor

Editor de vídeos curtos para criadores. O vídeo é montado em um fluxo guiado no navegador: **Importação → Corte seco → Velocidade → Volume → Cortes → Legendas → Publicação**.

- A mídia entra direto na montagem. A proposta de corte de silêncio não altera nada até ser revisada e aprovada.
- O projeto e as mídias ficam no aparelho. Arquivar preserva os originais para recuperar cortes; reconectar um arquivo não remove a montagem.
- Em **Meus projetos**, a cópia `.kiroproj` guarda a edição e as mídias (até 512 MB) e abre como projeto independente. A cópia legada `.kiroproj.json` guarda apenas a edição.
- Exportação em 720p ou 1080p no formato que o navegador oferecer (MP4 ou WebM). A exportação é em tempo real e a aba deve ficar visível. Não há conversão automática posterior.
- Não há conta, cobrança, upload de vídeo para servidor ou sincronização em nuvem neste fluxo.

## Desenvolver e validar

```sh
npm ci
npm run dev
npm run check
npm test
npm run build
```

Teste de navegador (requer FFmpeg e Chromium):

```sh
npx playwright install --with-deps chromium
npm run test:e2e
```

Use `KIRO_BROWSER_PATH` para indicar um executável já instalado. Os testes de navegador usam mídia sintética: conferem reprodução de cenas, áudio e dimensões do vídeo exportado, aprovação e restauração de um silêncio, e abertura da cópia completa em outro perfil. Não comprovam compatibilidade de um MOV real com Safari no iPhone.

Veja a [base para criadores e o checklist de iPhone](docs/CREATOR-BASE.md).
