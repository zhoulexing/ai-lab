import { createModels, type FauxResponseStep, fauxProvider } from '@earendil-works/pi-ai'
import { obj, str } from '@earendil-works/pi-schema'
import { defineTool } from '../src/index.js'

export function scripted(...responses: FauxResponseStep[]) {
  const models = createModels()
  const faux = fauxProvider()
  faux.setResponses(responses)
  models.setProvider(faux.provider)
  return { models, model: faux.getModel() }
}

export const echo = defineTool({
  name: 'echo',
  description: '返回输入',
  parameters: obj({ text: str() }),
  execute: ({ text }) => text,
})
