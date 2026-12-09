FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY *.js ./
COPY public ./public
USER node
CMD ["node", "hub.js"]
