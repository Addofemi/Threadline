// Load the shared .env from the monorepo root (Threadline/.env)
// before reading process.env.DATABASE_URL.

import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

// In ES Modules ("type": "module"), __dirname doesn't exist by default,
// so we derive it from import.meta.url (works on Windows, macOS, and Linux).
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// From apps/api/src/ -> step up 3 levels to reach Threadline/.env
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is missing. Check Threadline/.env");
}

// Prisma 7 connects through a driver adapter instead of its old Rust engine.
// We pass the PostgreSQL connection string straight to PrismaPg.
const adapter = new PrismaPg({ connectionString });

// Export a single reusable PrismaClient instance to avoid exhausting DB connections.
export const prisma = new PrismaClient({ adapter });