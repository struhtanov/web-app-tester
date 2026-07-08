FROM mcr.microsoft.com/playwright:v1.54.1-noble AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY public ./public
RUN npm run build

FROM mcr.microsoft.com/playwright:v1.54.1-noble

WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/src ./src
COPY --from=build /app/public ./public
RUN mkdir -p /app/data/runs

EXPOSE 3000
CMD ["node", "--experimental-strip-types", "src/index.ts"]
