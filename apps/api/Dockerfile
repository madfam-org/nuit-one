# Two images from one build: `api` (the default target) serves requests, `worker` runs the heavy
# jobs. Both carry the migration tool (`node dist/migrate.js`).
FROM node:22-bookworm-slim AS base
RUN corepack enable

# ── Build stage ──────────────────────────────────────────────────────────────
FROM base AS build
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml turbo.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm --filter @nuit-one/api build

# Produce a self-contained prod-only deployment for the api workspace.
# tsup leaves dependencies external, so the runtime image must ship node_modules.
RUN pnpm --filter @nuit-one/api deploy --prod /deploy

# What both images run: the bundles, their dependencies and the SQL migrations.
RUN mkdir /release \
    && mv /deploy/package.json /deploy/node_modules /release/ \
    && mv apps/api/dist /release/dist \
    && cp -r packages/db/src/migrations /release/migrations

# ── Worker image ─────────────────────────────────────────────────────────────
FROM base AS worker

# ffmpeg for every media tool; libgl and glib for the video reader (OpenCV, MediaPipe); the
# certificates Python and ffmpeg need for https
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates python3 ffmpeg libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# One locked Python environment holds all the engines: demucs, basic-pitch, yt-dlp and
# nuit-transcribe (apps/transcriber/uv.lock).
COPY --from=ghcr.io/astral-sh/uv:0.9.18 /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/opt/transcriber UV_PYTHON=/usr/bin/python3 UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1
WORKDIR /src/transcriber
COPY apps/transcriber/pyproject.toml apps/transcriber/uv.lock apps/transcriber/README.md ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache
COPY apps/transcriber/src ./src
RUN uv sync --frozen --no-dev --no-editable --no-cache && rm -rf /src
ENV PATH=/opt/transcriber/bin:$PATH

# Model weights live outside any home directory, readable by every user and writable by none. Demucs
# looks in the Hugging Face cache and Beat This! in the torch one, so both are set, here and at run time.
ENV HF_HOME=/opt/models/huggingface TORCH_HOME=/opt/models/torch
RUN python -c "from demucs.pretrained import get_model; get_model('htdemucs')" \
    && python -c "from beat_this.inference import load_model; load_model('final0')" \
    && chmod -R a+rX /opt/models

# The uid the production pods run as, with a home directory for tools that keep one.
RUN useradd --uid 1001 --create-home nuit
ENV HOME=/home/nuit HF_HUB_OFFLINE=1

WORKDIR /app
COPY --from=build /release ./

USER 1001
# The build fails here if the runtime user cannot load what was cached above.
RUN python -c "from demucs.pretrained import get_model; get_model('htdemucs')" \
    && python -c "from beat_this.inference import load_model; load_model('final0')" \
    && nuit-transcribe --version

ENV NODE_ENV=production WORKER_PORT=3002
EXPOSE 3002
CMD ["node", "dist/worker.js"]

# ── API image ────────────────────────────────────────────────────────────────
FROM base AS api
WORKDIR /app
COPY --from=build /release ./

ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001
CMD ["node", "dist/index.js"]
