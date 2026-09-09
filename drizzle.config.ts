import { loadEnvFile } from 'node:process'
import { defineConfig } from 'drizzle-kit'

if (!process.env.DATABASE_URL) {
  loadEnvFile('.dev.vars')
}

const databaseUrl = process.env.DATABASE_URL

if (typeof databaseUrl !== 'string' || databaseUrl.trim().length === 0) {
  throw new Error('DATABASE_URL is required for Drizzle Kit.')
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: databaseUrl,
  },
})
