import { useApp, useInput } from 'ink'
import type { Runtime } from '../bootstrap.js'
import type { RuntimeOptions } from '../exec/protocol.js'
import { useAgent } from './hooks/useAgent.js'
import { useCommands } from './hooks/useCommands.js'
import { Chat } from './screens/Chat.js'
import { Panel } from './screens/Panel.js'

export function App({ initial, options }: { initial: Runtime; options: RuntimeOptions }) {
  const agent = useAgent(initial, options)
  const { state, dispatch, interrupt } = agent
  const submit = useCommands(agent)
  const { exit } = useApp()

  useInput((input, key) => {
    if (key.ctrl && input === 'd') {
      interrupt()
      exit()
    }
  })

  const { provider, model } = state.info
  return (
    <>
      <Chat
        state={state}
        submit={submit}
        interrupt={interrupt}
        toggleDebug={() => dispatch({ type: 'debug' })}
      />
      {state.panel && (
        <Panel
          panel={state.panel}
          current={`${provider}/${model}`}
          submit={submit}
          close={() => dispatch({ type: 'panel', panel: null })}
        />
      )}
    </>
  )
}
