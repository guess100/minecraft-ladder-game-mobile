# 이미지는 인터넷이 되는 PC에서 만들고(scripts/build-offline-package.sh),
# 사내 서버에서는 `docker load` 로 불러와 실행합니다. 실행할 때는 인터넷·다른 이미지가 필요 없습니다.

# 1) 의존성 설치 단계 (빌드할 때만 인터넷 필요)
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# 2) 실행 이미지
FROM node:22-alpine
LABEL org.opencontainers.image.title="webtoon-contest" \
      org.opencontainers.image.description="사내 웹툰 공모전 투표 서비스"

ENV NODE_ENV=production \
    PORT=38090 \
    DATA_DIR=/data \
    NPM_CONFIG_UPDATE_NOTIFIER=false

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

# 투표(SQLite)와 업로드 이미지는 /data 에 저장 — 볼륨으로 유지합니다.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]

EXPOSE 38090

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" > /dev/null || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
