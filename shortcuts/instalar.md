# Instalar os Atalhos sem os montar à mão

Os quatro Atalhos são gerados por um comando. Um Mac assina-os (o iPhone só aceita ficheiros assinados) e no iPhone só se carrega em **Adicionar atalho** e se cola o token.

> **Estado (22/12/2026):** o gerador está testado, mas nenhum ficheiro foi ainda assinado num Mac nem aberto num iPhone. A primeira prova é a do Salvador, com o staging. Até lá, `suplementos.md` e `guardar.md` (montagem à mão) ficam como plano B.

## 1. Gerar (no Windows)

```
pnpm --filter @health-hub/server shortcuts:build --env staging --url https://<domínio da api de staging>
pnpm --filter @health-hub/server shortcuts:build --env production --url https://<domínio definitivo>
```

Os ficheiros ficam em `shortcuts/dist/<ambiente>/` (fora do git). **O token nunca vai nos ficheiros.** Os de staging têm "(teste)" no nome.

O endereço fica gravado nos Atalhos: em produção, gerar só depois de haver o domínio definitivo.

## 2. Assinar (num Mac com sessão no iCloud)

`bash instalar-no-mac.sh`, na pasta dos ficheiros. Cria a pasta `assinados` e abre cada Atalho. A Apple recebe uma cópia para validar; não leva token nem dados de saúde. Os ficheiros assinados servem para qualquer iPhone: assina-se uma vez por ambiente.

## 3. Lembretes de hora a hora

- **iPhone com iOS 27.2 e Mac com macOS 27:** juntar `--reminders` ao comando. O "Suplementos" leva os 17 lembretes (07:00 a 23:00), que chegam desligados e se ligam um a um. O formato foi observado por terceiros e a Apple não o documenta: testar antes do setup. Um Mac mais antigo apaga os lembretes ao assinar, sem avisar.
- **Restantes casos:** criar as 17 automações à mão (`suplementos.md`, parte 3).

## 4. Limites conhecidos do "Guardar no Health Hub"

- **Vários PDF partilhados de uma vez ficam num só documento** no servidor. Até isso mudar, partilhar um PDF de cada vez. Várias fotografias do mesmo exame, sim, de uma vez.
- Se uma fotografia de um conjunto falhar, repetir a partilha guarda a que faltava como documento separado.
- O servidor espera 2 minutos antes de ler, mesmo com um só ficheiro.

## 5. Dia do setup

Antes:

- [ ] Domínio definitivo a funcionar e Atalhos de produção gerados, assinados e experimentados num iPhone nosso.
- [ ] iPhone dele atualizado.
- [ ] Token de produção à mão, no cofre (nunca por WhatsApp).
- [ ] Ficheiros assinados prontos a enviar por AirDrop.

No iPhone dele:

1. [ ] Abrir cada ficheiro, **Adicionar atalho**, colar o token quando for pedido (ao instalar ou na primeira vez que corre).
2. [ ] Correr **Teste Health Hub** e escolher **Permitir sempre**. Esperado: `Health Hub ligado.`
3. [ ] Correr **Suplementos agora** e **Suplementos** uma vez cada, para dar as autorizações.
4. [ ] Partilhar um PDF para **Guardar no Health Hub**. Esperado: `Guardado. Vou ler e aviso no Claude.` É produção: usar um documento dele, não um de teste.
5. [ ] Ligar os lembretes (secção 3).
6. [ ] Pôr a app Atalhos nas apps permitidas dos modos de Foco que ele usa.
