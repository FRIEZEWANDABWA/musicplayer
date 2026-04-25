import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const html = join(root, 'out', 'admin', 'index.html')
if (!existsSync(html)) {
  console.log('[ensure-admin] out/admin missing — building admin UI…')
  execSync('npx vite build --config vite.admin.config.ts', {
    cwd: root,
    stdio: 'inherit',
    shell: true
  })
}
