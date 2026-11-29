import { Fragment, type ReactNode } from 'react';

/**
 * Renders lesson content written in a small, safe subset of Markdown:
 * # headings, - / * bullets, 1. numbered lists, ``` code blocks ```, blank-line
 * paragraphs, **bold** and `inline code`. It builds React elements only (no
 * HTML strings), so lesson text can never inject markup or scripts.
 */
export function LessonContent({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={key++} className="overflow-x-auto rounded-lg bg-zinc-900 p-4 text-xs leading-relaxed text-zinc-100"><code>{code.join('\n')}</code></pre>);
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const cls = level === 1 ? 'text-xl font-semibold' : level === 2 ? 'text-lg font-semibold' : 'text-base font-semibold';
      blocks.push(level === 1 ? <h2 key={key++} className={`${cls} text-gray-900`}>{inline(heading[2])}</h2>
        : level === 2 ? <h3 key={key++} className={`${cls} text-gray-900`}>{inline(heading[2])}</h3>
        : <h4 key={key++} className={`${cls} text-gray-900`}>{inline(heading[2])}</h4>);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ''));
      blocks.push(<ul key={key++} className="list-disc space-y-1 pl-6">{items.map((t, n) => <li key={n}>{inline(t)}</li>)}</ul>);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\.\s+/, ''));
      blocks.push(<ol key={key++} className="list-decimal space-y-1 pl-6">{items.map((t, n) => <li key={n}>{inline(t)}</li>)}</ol>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|\s*[-*]\s|\s*\d+\.\s|```)/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={key++}>{inline(para.join(' '))}</p>);
  }

  if (!blocks.length) return <p className="text-sm text-gray-400">No content yet.</p>;
  return <div className="space-y-3 text-sm leading-relaxed text-gray-800">{blocks}</div>;
}

function inline(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, n) =>
    p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <strong key={n} className="font-semibold">{p.slice(2, -2)}</strong>
      : p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={n} className="rounded bg-gray-100 px-1 py-0.5 text-[0.85em]">{p.slice(1, -1)}</code>
      : <Fragment key={n}>{p}</Fragment>);
}
