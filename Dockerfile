# Stage 1: Build Vite PWA bundle
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src

# Optional build-time Dropbox App Key (can also be entered at runtime in the app UI)
ARG VITE_DROPBOX_APP_KEY=""
ENV VITE_DROPBOX_APP_KEY=${VITE_DROPBOX_APP_KEY}

RUN npm run build

# Stage 2: Serve static PWA with lightweight Nginx (~15 MB RAM)
FROM nginx:1.27-alpine AS runner

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

# Koyeb default HTTP port is 8000
EXPOSE 8000

CMD ["nginx", "-g", "daemon off;"]
