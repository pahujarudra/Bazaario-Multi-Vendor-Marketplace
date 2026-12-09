# Single-image build: the React app plus all four services in one process.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/
COPY services/auth/package.json services/auth/
COPY services/vendors/package.json services/vendors/
COPY services/catalog/package.json services/catalog/
COPY services/orders/package.json services/orders/
COPY services/gateway/package.json services/gateway/
COPY apps/standalone/package.json apps/standalone/
COPY web/package.json web/
RUN npm install
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/services ./services
COPY --from=build /app/apps/standalone/dist ./apps/standalone/dist
COPY --from=build /app/apps/standalone/package.json ./apps/standalone/
COPY --from=build /app/web/dist ./web/dist
EXPOSE 3000
CMD ["node", "apps/standalone/dist/index.js"]
