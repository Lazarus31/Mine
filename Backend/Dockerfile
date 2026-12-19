FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY finance-server.js ./
EXPOSE 1081
CMD ["npm", "run", "start:finance"]
