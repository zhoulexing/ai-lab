import { useRef, useState } from 'react'
import { plain } from '../theme/index.js'

const segmenter = new Intl.Segmenter()
export function graphemes(value: string) {
  return Array.from(segmenter.segment(value), (part) => part.segment)
}

export function useInputHistory() {
  const [draft, setDraft] = useState({ before: '', after: '' })
  const history = useRef<string[]>([])
  const position = useRef(-1)
  const saved = useRef(draft)

  function replace(value: string) {
    position.current = -1
    setDraft({ before: value, after: '' })
  }

  function recall(direction: number) {
    if (position.current === -1) saved.current = draft
    const index = Math.min(history.current.length - 1, Math.max(-1, position.current + direction))
    position.current = index
    setDraft(index < 0 ? saved.current : { before: history.current[index] ?? '', after: '' })
  }

  function commit(text: string) {
    if (text && history.current[0] !== text) history.current.unshift(text)
    replace('')
  }

  function insert(text: string) {
    const value = plain(text.replace(/\r\n?/g, '\n'))
    setDraft(({ before, after }) => ({ before: before + value, after }))
  }

  // 按字素移动，避免拆开复合表情和组合字符。
  function move(direction: 'left' | 'right' | 'backspace' | 'delete') {
    setDraft(({ before, after }) => {
      if (direction === 'left' || direction === 'backspace') {
        const char = graphemes(before).at(-1) ?? ''
        return {
          before: before.slice(0, before.length - char.length),
          after: direction === 'left' ? char + after : after,
        }
      }
      const char = graphemes(after)[0] ?? ''
      return {
        before: direction === 'right' ? before + char : before,
        after: after.slice(char.length),
      }
    })
  }

  const value = draft.before + draft.after
  return {
    draft,
    value,
    insert,
    move,
    replace,
    recall,
    commit,
    home: () => setDraft({ before: '', after: value }),
    end: () => setDraft({ before: value, after: '' }),
  }
}
