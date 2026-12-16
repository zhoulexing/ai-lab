import { useInput, usePaste } from 'ink'
import { useState } from 'react'
import { commands } from '../commands/index.js'
import { useInputHistory } from './useInputHistory.js'

interface Controls {
  active: boolean
  busy: boolean
  reviewing: boolean
  interrupt: () => void
  toggleDebug: () => void
  submit: (text: string) => void
  scroll: (direction: number) => void
}

export function useKeybindings({
  active,
  busy,
  reviewing,
  interrupt,
  toggleDebug,
  submit,
  scroll,
}: Controls) {
  const editor = useInputHistory()
  const [selection, setSelection] = useState(0)
  const matches =
    editor.value.startsWith('/') && !busy && !commands.some((item) => item.value === editor.value)
      ? commands.filter((command) => command.value.startsWith(editor.value))
      : []
  const index = selection % (matches.length || 1)
  const selected = matches[index]

  usePaste(
    (text) => {
      if (!busy) editor.insert(text)
    },
    { isActive: active },
  )

  useInput(
    (input, key) => {
      if (key.pageUp || key.pageDown) return scroll(key.pageUp ? 1 : -1)
      if (key.ctrl && input === 'o') return toggleDebug()
      if (key.escape || (key.ctrl && input === 'c')) {
        if (busy) return interrupt()
        if (key.escape && reviewing) return scroll(0)
        setSelection(0)
        scroll(0)
        return editor.replace('')
      }
      if (busy) return
      if (key.upArrow || key.downArrow) {
        if (selected)
          setSelection((index + (key.upArrow ? -1 : 1) + matches.length) % matches.length)
        else editor.recall(key.upArrow ? 1 : -1)
        return
      }
      setSelection(0)
      if (key.tab && selected) return editor.replace(`${selected.value} `)
      if (
        input === '\n' ||
        (key.ctrl && input === 'j') ||
        (key.return && (key.meta || key.shift))
      ) {
        return editor.insert('\n')
      }
      if (key.return) {
        const value = selected?.value ?? editor.value.trim()
        editor.commit(value)
        scroll(0)
        submit(value)
        return
      }
      if (key.leftArrow) return editor.move('left')
      if (key.rightArrow) return editor.move('right')
      if (key.backspace) return editor.move('backspace')
      if (key.delete) return editor.move('delete')
      if (key.home || (key.ctrl && input === 'a')) return editor.home()
      if (key.end || (key.ctrl && input === 'e')) return editor.end()
      if (input && !key.ctrl && !key.meta) editor.insert(input)
    },
    { isActive: active },
  )

  return { ...editor.draft, matches, index }
}
