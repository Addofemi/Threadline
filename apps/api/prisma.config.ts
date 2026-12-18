// Loads environment variables from a file into process.env.

import dotenv from "dotenv";

// defineConfig gives TypeScript autocomplete/validation for the Prisma config.
// env() reads a required environment variable and throws an error if it's missing.
import { defineConfig, env } from "prisma/config";

// Our single .env file lives in the project root (Threadline/.env).
// Because this file is two folders deeper (Threadline/apps/api/), we step up two levels.
dotenv.config({ path: "../../.env" });

export default defineConfig({
  // Tells the Prisma CLI where our database models live (relative to this config file).
  schema: "prisma/schema.prisma",

  // Tells Prisma where to save SQL migration history files.
  migrations: {
    path: "prisma/migrations",
  },

  // In Prisma 7, the database connection URL is configured here instead of schema.prisma.
  datasource: {
    url: env("DATABASE_URL"),
  },
});