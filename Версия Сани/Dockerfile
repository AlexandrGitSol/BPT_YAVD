FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir data && chown node data
COPY *.mjs online.js bpt_platform_exchange_v12.html ./
USER node
COPY fonts ./fonts
CMD ["node", "server.mjs"]
