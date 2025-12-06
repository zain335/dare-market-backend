# Use Node.js 20 Alpine as base image
FROM node:20-alpine

# Install OpenSSL for Prisma
RUN apk add --no-cache openssl

# Set working directory
WORKDIR /app

# Copy package files
COPY package*.json ./
COPY yarn.lock ./


RUN yarn config set network-timeout 600000 -g && \
    yarn config set registry https://registry.npmjs.org
    
# Install dependencies
RUN yarn install --frozen-lockfile

# Copy source code
COPY . .

# Generate Prisma Client
RUN npx prisma generate

# Build the application
RUN yarn build

# Expose port
EXPOSE 3000


# Default command (will be overridden by docker-compose)
CMD ["npm", "run", "start"]

