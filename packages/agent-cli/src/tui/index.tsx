import { render } from 'ink'
import { bootstrap } from '../bootstrap.js'
import type { RuntimeOptions } from '../exec/protocol.js'
import { App } from './App.js'

export async function startTUI(options: RuntimeOptions) {
  const runtime = await bootstrap(options)
  const app = render(<App initial={runtime} options={options} />, {
    alternateScreen: true,
    incrementalRendering: true,
    interactive: true,
    exitOnCtrlC: false,
  })
  await app.waitUntilExit()
}
