FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 g++ default-jdk-headless \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json server.js judge.js problems.js ./
COPY public ./public

ENV HOST=0.0.0.0 PORT=3000
USER node
EXPOSE 3000
CMD ["node", "server.js"]