# Build context: repository root (needs shared/contract.ts).
#   docker build -f frontend/Dockerfile -t honestprice-frontend .

FROM node:22-alpine AS build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY shared /app/shared
COPY frontend/ ./
RUN npx tsc --noEmit && npx vite build

FROM nginx:1.27-alpine AS runtime
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
