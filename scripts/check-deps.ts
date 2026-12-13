import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = `${import.meta.dirname}/..`
const workspaces = new Map<string, { group: string; path: string; deps: Set<string> }>()
for (const group of ['packages', 'plugins', 'apps']) {
  if (!existsSync(join(root, group))) continue
  for (const name of readdirSync(join(root, group))) {
    const path = join(root, group, name)
    if (!existsSync(join(path, 'package.json'))) continue
    const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
    if (!manifest.name.startsWith('@ai-lab/') || workspaces.has(manifest.name)) throw Error(path)
    const deps = Object.keys({
      ...manifest.dependencies,
      ...manifest.peerDependencies,
      ...manifest.devDependencies,
    }).filter((s) => s.startsWith('@ai-lab/'))
    workspaces.set(manifest.name, { group, path, deps: new Set(deps) })
  }
}
function check(name: string, chain: string[]) {
  if (chain.includes(name)) throw Error([...chain, name].join(' -> '))
  const current = workspaces.get(name)
  if (!current) throw Error(`Unknown workspace ${name}`)
  for (const dep of current.deps) {
    const target = workspaces.get(dep)
    if (
      !target ||
      target.group === 'apps' ||
      (target.group === 'plugins' && current.group !== 'apps')
    )
      throw Error(`Invalid dependency ${name} -> ${dep}`)
    check(dep, [...chain, name])
  }
}
for (const name of workspaces.keys()) check(name, [])
console.log('Workspace dependency checks passed:', workspaces.size)
