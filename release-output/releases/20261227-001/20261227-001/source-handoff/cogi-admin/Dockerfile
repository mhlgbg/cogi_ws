FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime

ARG COGI_RELEASE_ID=UNKNOWN
ARG COGI_GIT_COMMIT=UNKNOWN
ARG COGI_BUILD_TIME=UNKNOWN
ARG COGI_BACKEND_VERSION=0.0.0

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=1337
ENV COGI_RELEASE_ID=${COGI_RELEASE_ID}
ENV COGI_GIT_COMMIT=${COGI_GIT_COMMIT}
ENV COGI_BUILD_TIME=${COGI_BUILD_TIME}
ENV COGI_BACKEND_VERSION=${COGI_BACKEND_VERSION}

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
