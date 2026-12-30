# =============================================================================
# languagetool-mcp-server - All-in-one Image
# LanguageTool server + MCP server (stdio) + bundled Grammaria engine
# =============================================================================
# Base: erikvl87/languagetool (Community Apps, shell entrypoint)
# Adds: Node.js + MCP server (TypeScript) + Grammaria (grammaria serve)
# =============================================================================

# --- Stage 1: Build MCP server ---
FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm install
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# --- Stage 2: Build Grammaria (French engine, no crate dependencies) ---
FROM rust:1.82-alpine AS grammaria-builder
RUN apk add --no-cache curl tar
WORKDIR /build
ARG GRAMMARIA_VERSION=0.2.1
ARG GRAMMARIA_SHA256=7e31526749fc139d9a07f10b249ab72cdf9a1fade5752fcadb81df0b1b62ea37
RUN curl -fsSL -A "languagetool-mcp-server-image" \
      "https://crates.io/api/v1/crates/grammaria/${GRAMMARIA_VERSION}/download" -o grammaria.crate \
 && echo "${GRAMMARIA_SHA256}  grammaria.crate" | sha256sum -c - \
 && tar -xzf grammaria.crate \
 && mv "grammaria-${GRAMMARIA_VERSION}" src \
 && cd src \
 && cargo build --release --locked --bin grammaria

# --- Stage 3: Final image ---
FROM erikvl87/languagetool:latest

USER root

# Install Node.js
RUN apk add --no-cache nodejs npm tini

WORKDIR /LanguageTool

# Copy production deps + built code from builder
COPY --from=builder /app/package.json /app/package-lock.json /app/
COPY --from=builder /app/dist/ /app/dist/
RUN cd /app && npm install --production && npm cache clean --force

# Copy custom entrypoint
COPY entrypoint-mcp.sh /entrypoint-mcp.sh
RUN chmod +x /entrypoint-mcp.sh

# Copy bundled Grammaria engine and its French data
COPY --from=grammaria-builder /build/src/target/release/grammaria /usr/local/bin/grammaria
COPY --from=grammaria-builder /build/src/assets/fr /opt/grammaria/fr
COPY --from=grammaria-builder /build/src/LICENSE /build/src/THIRD_PARTY_LICENSES.md /opt/grammaria/

USER languagetool

# Default env vars
ENV LANGUAGETOOL_URL="http://127.0.0.1:8010/v2" \
    LANGUAGETOOL_CHAR_LIMIT="40000" \
    GRAMMAR_ENGINE="languagetool" \
    GRAMMARIA_BIN="/usr/local/bin/grammaria" \
    GRAMMARIA_DATA="/opt/grammaria/fr" \
    Java_Xms="512m" \
    Java_Xmx="2g"

# Expose MCP HTTP port
EXPOSE 3456

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- http://localhost:8010/v2/languages || exit 1

ENTRYPOINT ["tini", "--"]
CMD ["/entrypoint-mcp.sh"]