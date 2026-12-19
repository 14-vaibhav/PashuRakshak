# Server for hosting (Railway). The dashboard is hosted separately (Vercel).
FROM node:22-slim
# ffmpeg converts voice notes: the farmer's (to text) and our spoken replies (server/src/a/speech/ffmpeg.js).
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev --ignore-scripts
COPY data ./data
COPY rag/sources.json ./rag/sources.json
COPY server ./server
ENV NODE_ENV=production
WORKDIR /app/server
CMD ["node", "src/server.js"]
