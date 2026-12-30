# Genisi — Docker Space for Hugging Face
# Multi-stage build: builds the Next.js frontend (web/) into a static export,
# then bundles it together with the FastAPI backend so the whole app is served
# from one origin on port 8000. No need to upload files individually.

# ────────────────────────────────────────────────────────────────────────────
# Stage 1: build the Next.js frontend (static export into web/build)
# ────────────────────────────────────────────────────────────────────────────
FROM node:22-slim AS frontend

ENV NEXT_TELEMETRY_DISABLED=1

WORKDIR /web

# Install frontend dependencies first (cached layer)
COPY web/package.json web/package-lock.json* ./
RUN npm install --no-audit --no-fund

# Build the static export (NODE_ENV != development → output: "export", distDir: "build")
COPY web/ ./
RUN npm run build

# ────────────────────────────────────────────────────────────────────────────
# Stage 2: runtime — FastAPI backend + prebuilt frontend
# ────────────────────────────────────────────────────────────────────────────
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000 \
    HOME=/home/genisi

# ffmpeg is used for video processing in the backend.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Python dependencies
COPY requirements.txt /app/requirements.txt
RUN python -m pip install --upgrade pip \
    && python -m pip install -r /app/requirements.txt

# Backend code and static assets
COPY app/ /app/app/
COPY static/ /app/static/
COPY docforge/ /app/docforge/
COPY default_templates/ /app/default_templates/

# Prebuilt Next.js frontend (served by the backend at /next and /_next/*)
COPY --from=frontend /web/build /app/web/build

# Non-root user and writable data directories
RUN useradd --create-home --uid 10001 genisi \
    && mkdir -p /app/data /tmp/genisi-workspaces /app/web/build \
    && chown -R genisi:genisi /app /tmp/genisi-workspaces
USER genisi

EXPOSE 8000

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
