# syntax=docker/dockerfile:1.7
# Smash It Up CourtOS — API image (FastAPI + uvicorn). Non-root, reproducible (uv.lock).

FROM python:3.13-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.11.32 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project
COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./
RUN uv sync --frozen

FROM python:3.13-slim AS runtime
RUN useradd --create-home --uid 10001 courtos
WORKDIR /app
COPY --from=build --chown=courtos:courtos /app /app
COPY --chown=courtos:courtos docker-entrypoint.sh /app/docker-entrypoint.sh
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER courtos
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import sys,urllib.request; sys.exit(urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3).status != 200)"
ENTRYPOINT ["/app/docker-entrypoint.sh"]
# X-Forwarded-For is trusted only from FORWARDED_ALLOW_IPS (default: nobody but localhost). Compose sets it to the
# private network the bundled nginx uses; OTP rate limits key on the client IP, so never use "*" in deployments.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers ${WEB_CONCURRENCY:-2} --proxy-headers --forwarded-allow-ips \"${FORWARDED_ALLOW_IPS:-127.0.0.1}\""]
