# 中継を動かす。使い方は README の「中継アプリ」
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN node build.mjs --relay

FROM node:24-alpine
COPY --from=build /app/dist-relay/relay.cjs /app/relay.cjs
RUN install -d -o node -g node -m 700 /data
ENV BUGBARK_DATA=/data BUGBARK_ADMIN_PORT=47801
VOLUME /data
USER node
CMD ["node", "/app/relay.cjs"]
