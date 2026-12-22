# syntax=docker/dockerfile:1.7
# ---- build ---------------------------------------------------------------
FROM rust:1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock* ./
COPY src ./src
COPY migrations ./migrations
COPY seed ./seed
# Cache the crate registry and target dir between builds.
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --release && cp target/release/matrix-api /usr/local/bin/matrix-api

# ---- runtime -------------------------------------------------------------
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl poppler-utils tesseract-ocr \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 matrix \
    && mkdir -p /data/uploads && chown matrix /data/uploads
COPY --from=build /usr/local/bin/matrix-api /usr/local/bin/matrix-api
USER matrix
ENV BIND_ADDR=0.0.0.0:8080 UPLOAD_DIR=/data/uploads RUST_LOG=matrix_api=info,tower_http=info,opentelemetry=warn
# Large blocks (Argon2's 19 MiB per password check) always come from mmap and
# go back to the system when freed. Without a fixed threshold glibc raises it
# after the first free and keeps each block in a per-thread arena: about
# 19 MiB kept per sign-in, until the container hits its memory limit (FX-18).
ENV MALLOC_MMAP_THRESHOLD_=131072 MALLOC_ARENA_MAX=2
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD curl -fsS http://localhost:8080/api/health || exit 1
CMD ["matrix-api"]
