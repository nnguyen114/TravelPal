# Build: docker build -t ai-service ai-service
FROM python:3.13-slim
# Patched OS packages, and no pip: uv installs everything, so pip (and what it vendors) is dead weight to scan.
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/* \
 && (python -m pip uninstall -y pip setuptools 2>/dev/null || true)
COPY --from=ghcr.io/astral-sh/uv:0.9.5 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_NO_CACHE=1 PATH="/app/.venv/bin:$PATH"
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app app
RUN useradd --system --uid 10001 app
USER 10001
EXPOSE 8090
# Hosts like Render pick the port through $PORT.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8090} --proxy-headers"]
