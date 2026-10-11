import { spawn } from 'node:child_process'
import { neon } from '@neondatabase/serverless'

export async function readDatabaseIdentity(databaseUrl) {
  try {
    const sql = neon(databaseUrl)
    const [row] = await sql`select current_user as database_role, current_database() as database_name`
    return { databaseRole: row?.database_role, databaseName: row?.database_name }
  } catch {
    throw new Error('Database identity verification failed; no migration command was started.')
  }
}

export function runLocalBinary(binaryName, args, env = process.env) {
  const executable = process.platform === 'win32' ? `${binaryName}.cmd` : binaryName
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: 'inherit', env, shell: false })
    child.once('error', () => reject(new Error('The requested local tool could not be started.')))
    child.once('exit', (code, signal) => {
      if (signal) reject(new Error('The requested local tool was interrupted.'))
      else resolve(code ?? 1)
    })
  })
}
