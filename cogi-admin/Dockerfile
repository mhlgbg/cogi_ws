FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=1337

RUN groupadd --gid "10001" cogi \
  && useradd --uid "10001" --gid "10001" --create-home --shell /usr/sbin/nologin cogi \
  && mkdir -p /app /app/public/uploads /app/storage /app/.tmp \
  && chown -R cogi:cogi /app

WORKDIR /app

COPY --from=build --chown=10001:10001 /app /app
COPY docker/entrypoint.sh /usr/local/bin/cogi-entrypoint
RUN chmod 0755 /usr/local/bin/cogi-entrypoint \
  && chown cogi:cogi /usr/local/bin/cogi-entrypoint

USER cogi

EXPOSE 1337

ENTRYPOINT ["cogi-entrypoint"]
CMD ["npm", "run", "start"]
