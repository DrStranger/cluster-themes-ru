# The trip recorder's receiver (server/README.md). Build from the repo root, which compose.yaml does:
#   docker compose -f server/compose.yaml up -d --build
# Only what runs is copied (server/receiver.js, server/lib/ and shared/rec_format.js, the segment format the car itself
# runs), never the whole server/ folder: whichever builder runs, the image never holds .env or data/. The context is
# cut down to the same three by server/Dockerfile.dockerignore (BuildKit) and by the repo root's .dockerignore (the
# classic builder: DOCKER_BUILDKIT=0, docker-compose v1, a Docker without buildx, which reads only that one).
FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app
COPY --chown=root:root server/receiver.js /app/server/receiver.js
COPY --chown=root:root server/lib/ /app/server/lib/
COPY --chown=root:root shared/rec_format.js /app/shared/rec_format.js

# the image's own "node" user (uid 1000); the data folder on the host must belong to it (README: chown 1000:1000 data)
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "server/receiver.js"]
