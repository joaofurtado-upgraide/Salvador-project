# Imagem do serviço `jobs`: Node 24 e o cliente PostgreSQL 18 (`pg_dump`) do repositório oficial (PGDG).
# O Postgres do Railway é o 18 e o `pg_dump` tem de ser da mesma versão principal ou mais recente
# (ver docs/producao.md). Construir a partir da raiz do repositório:
#   docker build -f railway/jobs.Dockerfile .
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates postgresql-common \
 && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
 && apt-get install -y --no-install-recommends postgresql-client-18=18.7-1.pgdg12+5 \
 && rm -rf /var/lib/apt/lists/*

# O onnxruntime-node não descarrega binários CUDA (os de CPU já vêm no pacote).
ENV ONNXRUNTIME_NODE_INSTALL=skip
# NODE_ENV não se fixa aqui: vem sempre da variável do serviço (staging ou production), como na api.

RUN corepack enable
WORKDIR /app

# Dependências primeiro, para a camada ficar em cache enquanto o lockfile não muda.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY artifact/package.json artifact/
RUN NODE_ENV=development pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY server server
RUN pnpm --filter @health-hub/server build

WORKDIR /app/server
# Equivalente a `pnpm --filter @health-hub/server start:jobs`. O cron do Railway corre-o de 15 em 15 minutos.
CMD ["node", "dist/jobs.js"]
