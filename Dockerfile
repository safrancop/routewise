# RouteWise Exception Desk on a Hugging Face Docker Space (port 7860).
# The two Hugging Face models are downloaded at build time so the first voice note does not wait for them.
FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
ENV PORT=7860 DATA_DIR=/data NODE_ENV=production
RUN node -e "import('./ai.mjs').then(m=>Promise.all([m.loadLocal(),m.loadAsr()])).then(()=>process.exit(0))" \
 && mkdir -p /data && chown -R node:node /app /data
USER node
EXPOSE 7860
CMD ["node", "server.mjs"]
