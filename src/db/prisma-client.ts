import { PrismaClient } from "@prisma/client";

// Ensure a single instance across hot-reloads in dev (ts-node-dev)
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
const globalPrisma: { prisma?: PrismaClient } = global;

export const prisma: PrismaClient = globalPrisma.prisma || new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalPrisma.prisma = prisma;
}
