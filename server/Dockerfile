# The trip recorder's receiver (server/README.md), and from the same image the camera builder (server/cams/main.js) and
# the Telegram bridge (server/tg/main.js): compose.yaml runs the three with their own command. Build from the repo root,
# which compose.yaml does:
#   docker compose -f server/compose.yaml up -d --build
# Only what runs is copied (server/receiver.js, server/lib/, server/cams/, server/tg/, shared/rec_format.js, the segment
# format the car itself runs, shared/runs.js, the car's run timer that the trip reports search old apps' rows with, and
# shared/cams_pack.js, the camera pack format the car will read), never the whole server/ folder: whichever builder
# runs, the image never holds .env, data/ or the docs. The context is cut down to the same seven by
# server/Dockerfile.dockerignore (BuildKit) and by the repo root's .dockerignore (the classic builder: DOCKER_BUILDKIT=0,
# docker-compose v1, a Docker without buildx, which reads only that one).
# NODE_IMAGE: node:24-alpine on the server; a local build with what is already pulled, e.g.
#   docker build --pull=false --build-arg NODE_IMAGE=node:22-bookworm-slim -f server/Dockerfile .
ARG NODE_IMAGE=node:24-alpine

# The owner's web page (server/web: React, Tailwind, shadcn/ui), built here: only its dist/ goes into the image.
FROM ${NODE_IMAGE} AS web
WORKDIR /web
COPY server/web/package.json server/web/package-lock.json ./
RUN npm ci --no-audit --no-fund --loglevel=error
COPY server/web/index.html server/web/login.html server/web/vite.config.ts server/web/tsconfig.json server/web/components.json ./
COPY server/web/public/ ./public/
COPY server/web/src/ ./src/
# the droplet has 2 GB and no swap, with the other containers running: keep the build's heap small
RUN NODE_OPTIONS=--max-old-space-size=512 npm run build

FROM ${NODE_IMAGE}

ENV NODE_ENV=production
WORKDIR /app
COPY --chown=root:root server/receiver.js /app/server/receiver.js
COPY --chown=root:root server/lib/ /app/server/lib/
COPY --chown=root:root server/cams/ /app/server/cams/
COPY --chown=root:root server/tg/ /app/server/tg/
COPY --chown=root:root shared/rec_format.js /app/shared/rec_format.js
COPY --chown=root:root shared/runs.js /app/shared/runs.js
COPY --chown=root:root shared/cams_pack.js /app/shared/cams_pack.js
COPY --from=web --chown=root:root /web/dist /app/server/web/dist

# the image's own "node" user (uid 1000); the data folder on the host must belong to it (README: chown -R 1000:1000 data)
USER node
EXPOSE 8080
# the receiver's; compose turns it off for cams and tg (they listen on nothing)
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "server/receiver.js"]
