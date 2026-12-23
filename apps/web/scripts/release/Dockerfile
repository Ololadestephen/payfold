FROM node:24-bookworm-slim
WORKDIR /app
COPY server.mjs release.json recovery.mjs ./
COPY site ./site
EXPOSE 8080
CMD ["node","server.mjs"]
