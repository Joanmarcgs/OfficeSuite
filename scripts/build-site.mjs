// Assembles the deployable OfficeSuite site: the umbrella landing page's own
// build at the root (produced by `npm run build` in the landing workspace,
// an installable PWA in its own right), with each app's build nested under
// <App>/ to match its vite.config.ts base of /OfficeSuite/<App>/.
import { cp, rm, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const siteDir = path.join(root, 'site')

const APPS = ['Documents', 'Sheets']

await rm(siteDir, { recursive: true, force: true })
await mkdir(siteDir, { recursive: true })
await cp(path.join(root, 'landing', 'dist'), siteDir, { recursive: true })
for (const app of APPS) {
  await cp(path.join(root, app, 'dist'), path.join(siteDir, app), { recursive: true })
}

console.log(`Assembled site/ (landing + ${APPS.join('/, ')}/) ready to deploy as /OfficeSuite/`)
