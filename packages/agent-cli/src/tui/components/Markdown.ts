import chalk from 'chalk'
import { highlight, supportsLanguage } from 'cli-highlight'
import { marked, Renderer, type Tokens } from 'marked'
import stringWidth from 'string-width'
import { accent, muted, plain } from '../theme/index.js'

class TerminalRenderer extends Renderer {
  override heading({ tokens }: Tokens.Heading) {
    return `${accent.bold(this.parser.parseInline(tokens))}\n`
  }
  override paragraph({ tokens }: Tokens.Paragraph) {
    return `${this.parser.parseInline(tokens)}\n\n`
  }
  override strong({ tokens }: Tokens.Strong) {
    return chalk.bold(this.parser.parseInline(tokens))
  }
  override em({ tokens }: Tokens.Em) {
    return chalk.italic(this.parser.parseInline(tokens))
  }
  override del({ tokens }: Tokens.Del) {
    return chalk.strikethrough(this.parser.parseInline(tokens))
  }
  override codespan({ text }: Tokens.Codespan) {
    return chalk.cyan(text)
  }
  override code({ text, lang }: Tokens.Code) {
    const language = lang?.split(/\s+/)[0]
    const body =
      language && supportsLanguage(language)
        ? highlight(text, { language, ignoreIllegals: true })
        : text
    return (
      muted(`╭─ ${language || 'code'}`) +
      '\n' +
      body
        .split('\n')
        .map((line) => muted('│ ') + line)
        .join('\n') +
      '\n' +
      muted('╰─') +
      '\n\n'
    )
  }
  override list({ items, ordered, start }: Tokens.List) {
    return `${items
      .map((item, i) => {
        const prefix = ordered ? `${Number(start) + i}. ` : '• '
        const body = this.parser.parse(item.tokens).trimEnd()
        return accent(prefix) + body.replaceAll('\n', '\n  ')
      })
      .join('\n')}\n\n`
  }
  override checkbox({ checked }: Tokens.Checkbox) {
    return checked ? '☑ ' : '☐ '
  }
  override blockquote({ tokens }: Tokens.Blockquote) {
    return `${muted(
      this.parser
        .parse(tokens)
        .trimEnd()
        .split('\n')
        .map((line) => `│ ${line}`)
        .join('\n'),
    )}\n\n`
  }
  override table({ header, rows }: Tokens.Table) {
    const cells = [header, ...rows].map((row) =>
      row.map((cell) => this.parser.parseInline(cell.tokens)),
    )
    const widths = header.map((_, i) =>
      cells.reduce((max, row) => Math.max(max, stringWidth(row[i] ?? '')), 0),
    )
    const lines = cells.map((row) =>
      row
        .map((cell, i) => cell + ' '.repeat((widths[i] ?? 0) - stringWidth(cell)))
        .join(muted(' │ ')),
    )
    lines.splice(1, 0, muted(widths.map((width) => '─'.repeat(width)).join('─┼─')))
    return `${lines.join('\n')}\n\n`
  }
  override link({ text, href }: Tokens.Link | Tokens.Image) {
    return chalk.underline(text) + (text === href ? '' : muted(` (${href})`))
  }
  override image(token: Tokens.Image) {
    return this.link(token)
  }
  override text(token: Tokens.Text | Tokens.Escape) {
    return 'tokens' in token && token.tokens ? this.parser.parseInline(token.tokens) : token.text
  }
  override html({ text }: Tokens.HTML | Tokens.Tag) {
    return text
  }
  override hr() {
    return `${muted('────────')}\n`
  }
  override br() {
    return '\n'
  }
}

export function markdown(content: string) {
  const text = plain(content)
  try {
    return marked.parse(text, { renderer: new TerminalRenderer(), async: false }).trimEnd()
  } catch {
    // 流式回复可能只收到半个区块。解析失败时仍保留可读原文。
    return text
  }
}
