# checkmate.net على Railway (أو أي مضيف Docker):
# مرحلة بناء تبني الواجهة، ومرحلة تشغيل خفيفة فيها الخادم وقاعدة SQLite.
# البيانات على Volume يُركَّب على /data (انظر README).

FROM oven/bun:latest AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM oven/bun:latest AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/checkmate.db
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY --from=build /app/client/dist ./client/dist
COPY server ./server
COPY drizzle ./drizzle
EXPOSE 3000
CMD ["bun", "run", "server/src/index.ts"]
