FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY finance-server.js ./
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 1081
CMD ["node", "finance-server.js"]
