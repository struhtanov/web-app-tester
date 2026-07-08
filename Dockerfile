FROM mcr.microsoft.com/playwright:v1.54.1-noble AS build

WORKDIR /app
COPY package*.json ./
COPY client/package*.json ./client/
COPY server/package*.json ./server/
RUN npm ci
COPY client ./client
COPY server ./server
RUN npm run build && npm run check

FROM mcr.microsoft.com/playwright:v1.54.1-noble

WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
COPY client/package*.json ./client/
COPY server/package*.json ./server/
RUN npm ci --omit=dev
COPY --from=build /app/server ./server
COPY --from=build /app/client/dist ./client/dist
RUN mkdir -p /app/data/runs

EXPOSE 3000
CMD ["node", "--experimental-strip-types", "server/src/index.ts"]
