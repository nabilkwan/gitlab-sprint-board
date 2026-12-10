# The page is built in its own stage, so the image only holds the server and the built files.
FROM node:22-slim AS page
WORKDIR /app
COPY package.json package-lock.json tsconfig.json vite.config.ts ./
RUN npm ci --ignore-scripts
COPY web ./web
COPY shared ./shared
COPY public ./public
RUN npm run build

FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY *.js ./
COPY shared ./shared
COPY --from=page /app/public ./public
USER node
CMD ["node", "hub.js"]
