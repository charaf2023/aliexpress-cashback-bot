import { defineConfig } from 'drizzle-kit'

const databaseUrl = process.env.CASHLY_DRIZZLE_DATABASE_URL
const mode = process.env.CASHLY_DRIZZLE_MODE
const guard = process.env.CASHLY_DRIZZLE_GUARD

if (typeof databaseUrl !== 'string' || databaseUrl.trim().length === 0) {
  throw new Error('Direct Drizzle execution is disabled. Use db:migrate, migrate:production, or db:generate.')
}
if ((mode === 'local' && guard !== 'DISPOSABLE_LOCAL_DATABASE_ONLY')
    || (mode === 'production' && guard !== 'APPLY_CASHLY_PRODUCTION_MIGRATIONS')
    || (mode !== 'local' && mode !== 'production')) {
  throw new Error('Drizzle execution refused: the guarded database mode is invalid.')
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: mode === 'production' && process.env.CASHLY_DRIZZLE_MIGRATIONS_OUT
    ? process.env.CASHLY_DRIZZLE_MIGRATIONS_OUT
    : './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: databaseUrl,
  },
})
