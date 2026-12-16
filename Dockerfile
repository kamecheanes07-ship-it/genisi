# Hugging Face Docker Space image — self-contained with Genisi 5 Nexus (zai-openai-proxy)
FROM node:22-bookworm-slim AS frontend
WORKDIR /src
COPY . /src
WORKDIR /src/web
RUN npm ci --no-audit --no-fund \
    && npm run build

FROM node:22-bookworm-slim AS zai-proxy
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && git clone --depth 1 https://github.com/xaoLiu1222/zai-openai-proxy.git /zai-openai-proxy \
    && cd /zai-openai-proxy \
    && npm install --omit=dev --no-audit --no-fund

FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000 \
    HOME=/home/genisi

WORKDIR /app

COPY --from=frontend /usr/local/bin/node /usr/local/bin/node
COPY --from=frontend /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm

COPY requirements.txt /app/requirements.txt
RUN python -m pip install --upgrade pip \
    && python -m pip install -r /app/requirements.txt

COPY app/ /app/app/
COPY static/ /app/static/
COPY --from=frontend /src/web/build/ /app/web/build/
COPY --from=zai-proxy /zai-openai-proxy/ /app/zai-openai-proxy/

RUN useradd --create-home --uid 10001 genisi \
    && mkdir -p /app/data /tmp/genisi-workspaces \
    && chown -R genisi:genisi /app /tmp/genisi-workspaces
USER genisi

EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
