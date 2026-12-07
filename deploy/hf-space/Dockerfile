# Hugging Face Docker Space for RouteWise: builds the app from the public GitHub repo at a pinned commit.
# To deploy a new version, change REF to the new commit and save this file in the Space.
FROM node:20-slim
ARG REF=main
ADD https://github.com/safrancop/routewise/archive/${REF}.tar.gz /tmp/src.tgz
RUN mkdir /app && tar -xzf /tmp/src.tgz -C /app --strip-components=1 && rm /tmp/src.tgz
WORKDIR /app
RUN npm ci --omit=dev && npm cache clean --force
ENV PORT=7860 DATA_DIR=/data NODE_ENV=production
RUN node -e "import('./ai.mjs').then(m=>Promise.all([m.loadLocal(),m.loadAsr()])).then(()=>process.exit(0))" \
 && mkdir -p /data && chown -R node:node /app /data
USER node
EXPOSE 7860
CMD ["node", "server.mjs"]
