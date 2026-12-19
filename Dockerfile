# Hugging Face Docker Space image.
# At build time, fetch the selected public GitHub branch and package its app.
FROM node:22-bookworm-slim AS source

ARG SOURCE_REPOSITORY=https://github.com/kamecheanes07-ship-it/genisi.git
ARG SOURCE_REF=genisi5

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && git clone --depth 1 --branch "${SOURCE_REF}" "${SOURCE_REPOSITORY}" /src

FROM source AS frontend
WORKDIR /src/web
RUN npm ci --no-audit --no-fund \
    && npm run build

FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000 \
    HOME=/home/genisi

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=source /src/requirements.txt /app/requirements.txt
RUN python -m pip install --upgrade pip \
    && python -m pip install -r /app/requirements.txt

COPY --from=source /src/app/ /app/app/
COPY --from=source /src/static/ /app/static/
COPY --from=frontend /src/web/build/ /app/web/build/

RUN useradd --create-home --uid 10001 genisi \
    && mkdir -p /app/data /tmp/genisi-workspaces \
    && chown -R genisi:genisi /app /tmp/genisi-workspaces
USER genisi

EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
