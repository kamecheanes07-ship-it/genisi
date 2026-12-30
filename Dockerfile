# Hugging Face Docker Space image.
# Uses the local repository/ZIP files directly so updates to static/index.html
# and app/main.py take effect immediately on rebuild (no stale git clone).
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

COPY requirements.txt /app/requirements.txt
RUN python -m pip install --upgrade pip \
    && python -m pip install -r /app/requirements.txt

COPY app/ /app/app/
COPY static/ /app/static/
COPY docforge/ /app/docforge/
COPY default_templates/ /app/default_templates/

RUN useradd --create-home --uid 10001 genisi \
    && mkdir -p /app/data /tmp/genisi-workspaces \
    && chown -R genisi:genisi /app /tmp/genisi-workspaces
USER genisi

EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
