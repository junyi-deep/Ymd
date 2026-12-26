import { memo, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { ChevronRight } from 'lucide-react'

type Heading = {
  pos: number; depth: number; expanded: boolean; branch: boolean
  title: string; number: string; id: string
}
type Props = {
  items: Heading[]
  current?: number
  jump: (pos: number) => void
  expand: Dispatch<SetStateAction<Map<string, boolean>>>
}

const pageSize = 40

// Rows have an ellipsized one-line title. Reserve their exact height so that
// keyboard and editor navigation can jump directly to an unmounted page.
const HeadingPage = memo(function HeadingPage({ items, current, jump, expand, first }: Props & { first: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(first)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    const element = root.current!
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: element.parentElement, rootMargin: '650px 0px',
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return <div ref={root} style={{ height: 'calc(max(27px, 1.5em) * ' + items.length + ')' }}
    onFocus={() => setFocused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}>
    {(near || focused || current !== undefined) && <HeadingRows {...{ items, current, jump, expand }} />}
  </div>
})

function HeadingRows({ items, current, jump, expand }: Props) {
  return <>{items.map(heading => <div key={heading.id} className="outline-heading-row"
    data-current={heading.pos === current} style={{ paddingInlineStart: heading.depth * 10 }}>
    {heading.branch ? <button type="button" className="outline-heading-toggle" aria-expanded={heading.expanded}
      aria-label={(heading.expanded ? '折叠 ' : '展开 ') + heading.title} onClick={() =>
        expand(previous => new Map(previous).set(heading.id, !heading.expanded))}><ChevronRight size={13} /></button>
      : <span className="outline-heading-toggle" />}
    <button type="button" className="outline-heading-link" aria-current={heading.pos === current ? 'location' : undefined}
      title={heading.title} onClick={() => jump(heading.pos)}>{heading.number && <span className="outline-heading-number">{heading.number}</span>}
      <span className="outline-heading-title">{heading.title}</span></button>
  </div>)}</>
}

export const MarkdownHeadings = memo(function MarkdownHeadings(props: Props) {
  const { items, current, jump, expand } = props
  const pages = useMemo(() => items.length <= pageSize * 4 ? null : Array.from({ length: Math.ceil(items.length / pageSize) },
    (_, index) => items.slice(index * pageSize, (index + 1) * pageSize)), [items])
  if (!pages) return <HeadingRows {...props} />
  return <>{pages.map((page, index) => <HeadingPage key={index} items={page} first={!index} jump={jump} expand={expand}
    current={current !== undefined && current >= page[0].pos && current <= page.at(-1)!.pos ? current : undefined} />)}</>
})
