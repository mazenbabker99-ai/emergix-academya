import { useRef, useState, type KeyboardEvent, type TextareaHTMLAttributes } from 'react';
import {
  Bold,
  CornerDownLeft,
  Eye,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Italic,
  Lightbulb,
  List,
  PencilLine,
  Pilcrow,
} from 'lucide-react';
import { Prose } from '@/components/shared/Prose';

export interface RichTextEditorProps {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
  preserveLineBreaks?: boolean;
  compactPreview?: boolean;
  minHeight?: number;
  monospace?: boolean;
  textareaProps?: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'rows' | 'placeholder'>;
}

/**
 * Rich formatting editor built on top of Emergix Academy's safe Markdown/Prose syntax.
 * Supports main headings, subheadings, inline font sizes ([size=sm|lg|xl]),
 * line/paragraph breaks, lists, clinical callout boxes, and instant live preview.
 */
export function RichTextEditor({
  value,
  onChange,
  rows = 5,
  placeholder,
  preserveLineBreaks = false,
  compactPreview = false,
  minHeight,
  monospace = false,
  textareaProps,
}: RichTextEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');

  function applySelectionEdit(
    transform: (
      selected: string,
      full: string,
      start: number,
      end: number,
    ) => { nextValue: string; selStart: number; selEnd: number },
  ) {
    const el = textareaRef.current;
    const start = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const selected = value.slice(start, end);
    const { nextValue, selStart, selEnd } = transform(selected, value, start, end);
    onChange(nextValue);

    if (mode !== 'edit') setMode('edit');
    requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (!target) return;
      target.focus();
      target.setSelectionRange(selStart, selEnd);
    });
  }

  /** Wraps selection with prefix/suffix (toggling off if already wrapped). */
  function wrapSelection(prefix: string, suffix: string, fallbackText: string) {
    applySelectionEdit((selected, full, start, end) => {
      const before = full.slice(0, start);
      const after = full.slice(end);

      // Toggle off when exact wrapper already surrounds selection
      if (before.endsWith(prefix) && after.startsWith(suffix)) {
        const nextValue = before.slice(0, -prefix.length) + selected + after.slice(suffix.length);
        return {
          nextValue,
          selStart: start - prefix.length,
          selEnd: end - prefix.length,
        };
      }

      const content = selected || fallbackText;
      const inserted = `${prefix}${content}${suffix}`;
      return {
        nextValue: before + inserted + after,
        selStart: start + prefix.length,
        selEnd: start + prefix.length + content.length,
      };
    });
  }

  /** Applies or replaces [size=sm|lg|xl]...[/size] around selection. */
  function applyFontSize(size: 'sm' | 'lg' | 'xl') {
    const sizeLabels: Record<'sm' | 'lg' | 'xl', string> = {
      sm: 'Small text',
      lg: 'Large text',
      xl: 'Extra large text',
    };
    applySelectionEdit((selected, full, start, end) => {
      const before = full.slice(0, start);
      const after = full.slice(end);
      const existingMatch = selected.match(/^\[size=(sm|lg|xl)\]([\s\S]*)\[\/size\]$/);
      if (existingMatch) {
        const inner = existingMatch[2] ?? '';
        const replacement = existingMatch[1] === size ? inner : `[size=${size}]${inner}[/size]`;
        return {
          nextValue: before + replacement + after,
          selStart: start,
          selEnd: start + replacement.length,
        };
      }
      const content = selected || sizeLabels[size];
      const prefix = `[size=${size}]`;
      const suffix = '[/size]';
      return {
        nextValue: before + prefix + content + suffix + after,
        selStart: start + prefix.length,
        selEnd: start + prefix.length + content.length,
      };
    });
  }

  /** Prefixes selected lines with a heading or bullet marker (toggling if already present). */
  function prefixSelectedLines(prefix: string, fallbackLine: string) {
    applySelectionEdit((selected, full, start, end) => {
      const lineStart = full.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const rawEndIdx = full.indexOf('\n', end);
      const lineEnd = rawEndIdx === -1 ? full.length : rawEndIdx;

      const block = full.slice(lineStart, lineEnd);
      const lines = block ? block.split('\n') : [fallbackLine];

      const isHeading = /^#{1,4}\s+$/.test(prefix);
      const allAlreadyHave = lines.every((l) => l.startsWith(prefix));

      const nextLines = lines.map((line) => {
        if (allAlreadyHave) return line.slice(prefix.length);
        const stripped = isHeading ? line.replace(/^#{1,4}\s+/, '') : line;
        return `${prefix}${stripped || fallbackLine}`;
      });

      const replacement = nextLines.join('\n');
      const nextValue = full.slice(0, lineStart) + replacement + full.slice(lineEnd);
      return {
        nextValue,
        selStart: lineStart,
        selEnd: lineStart + replacement.length,
      };
    });
  }

  /** Inserts a callout block or line/paragraph break at cursor. */
  function insertSnippet(snippet: string, selectInner?: string) {
    applySelectionEdit((selected, full, start, end) => {
      const before = full.slice(0, start);
      const after = full.slice(end);
      const content = selected ? snippet.replace(selectInner ?? '', selected) : snippet;
      const nextValue = before + content + after;
      if (!selected && selectInner) {
        const rel = content.indexOf(selectInner);
        if (rel >= 0) {
          return {
            nextValue,
            selStart: start + rel,
            selEnd: start + rel + selectInner.length,
          };
        }
      }
      const pos = start + content.length;
      return { nextValue, selStart: pos, selEnd: pos };
    });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        wrapSelection('**', '**', 'Bold text');
      } else if (key === 'i') {
        e.preventDefault();
        wrapSelection('*', '*', 'Italic text');
      }
    }
    textareaProps?.onKeyDown?.(e);
  }

  const { className: extraTextareaClass, style: extraTextareaStyle, ...restTextareaProps } = textareaProps ?? {};

  return (
    <div className="rte-shell">
      <div className="rte-toolbar" role="toolbar" aria-label="Text formatting toolbar">
        <div className="rte-group" aria-label="Headings">
          <button
            type="button"
            className="rte-btn"
            onClick={() => prefixSelectedLines('# ', 'Main Title')}
            title="Page Title / عنوان كبير (#)"
          >
            <Heading1 size={14} />
          </button>
          <button
            type="button"
            className="rte-btn"
            onClick={() => prefixSelectedLines('## ', 'Main Heading')}
            title="Main Heading / عنوان رئيسي (##)"
          >
            <Heading2 size={14} />
          </button>
          <button
            type="button"
            className="rte-btn"
            onClick={() => prefixSelectedLines('### ', 'Subheading')}
            title="Subheading / عنوان جانبي (###)"
          >
            <Heading3 size={14} />
          </button>
          <button
            type="button"
            className="rte-btn"
            onClick={() => prefixSelectedLines('#### ', 'Section Label')}
            title="Section Pill / عنوان فرعي مميز (####)"
          >
            <Heading4 size={14} />
          </button>
        </div>

        <span className="rte-sep" aria-hidden="true" />

        <div className="rte-group" aria-label="Font size">
          <button
            type="button"
            className="rte-btn rte-btn-text"
            onClick={() => applyFontSize('sm')}
            title="Smaller text / تصغير الخط"
          >
            A-
          </button>
          <button
            type="button"
            className="rte-btn rte-btn-text"
            onClick={() => applyFontSize('lg')}
            title="Larger text / تكبير الخط"
          >
            A+
          </button>
          <button
            type="button"
            className="rte-btn rte-btn-text"
            onClick={() => applyFontSize('xl')}
            title="Extra large text / تكبير جداً"
          >
            A++
          </button>
        </div>

        <span className="rte-sep" aria-hidden="true" />

        <div className="rte-group" aria-label="Inline and structure">
          <button
            type="button"
            className="rte-btn"
            onClick={() => wrapSelection('**', '**', 'Bold text')}
            title="Bold / خط عريض (Ctrl+B)"
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            className="rte-btn"
            onClick={() => wrapSelection('*', '*', 'Italic text')}
            title="Italic / مائل (Ctrl+I)"
          >
            <Italic size={14} />
          </button>
          <button
            type="button"
            className="rte-btn"
            onClick={() => prefixSelectedLines('- ', 'List item')}
            title="Bullet List / قائمة نقطية"
          >
            <List size={14} />
          </button>
          <button
            type="button"
            className="rte-btn"
            onClick={() =>
              insertSnippet(
                '\n> [!TIP]\n> **Clinical Pearl:**\n> Write key clinical pearl here.\n',
                'Write key clinical pearl here.',
              )
            }
            title="Clinical Pearl Callout / صندوق ملاحظة مهمة"
          >
            <Lightbulb size={14} />
          </button>
        </div>

        <span className="rte-sep" aria-hidden="true" />

        <div className="rte-group" aria-label="Line breaks">
          <button
            type="button"
            className="rte-btn rte-btn-labeled"
            onClick={() => insertSnippet(preserveLineBreaks ? '\n' : '[br]\n')}
            title="Break to next line / النزول للسطر التالي مباشرة"
          >
            <CornerDownLeft size={13} />
            <span>سطر جديد</span>
          </button>
          <button
            type="button"
            className="rte-btn rte-btn-labeled"
            onClick={() => insertSnippet('\n\n')}
            title="New paragraph / فقرة جديدة بمسافة"
          >
            <Pilcrow size={13} />
            <span>فقرة</span>
          </button>
        </div>

        <div className="rte-mode-toggle" role="tablist" aria-label="Editor view mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'edit'}
            className={`rte-mode-btn ${mode === 'edit' ? 'is-active' : ''}`}
            onClick={() => setMode('edit')}
          >
            <PencilLine size={13} /> تحرير
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'preview'}
            className={`rte-mode-btn ${mode === 'preview' ? 'is-active' : ''}`}
            onClick={() => setMode('preview')}
          >
            <Eye size={13} /> معاينة
          </button>
        </div>
      </div>

      {mode === 'edit' ? (
        <textarea
          ref={textareaRef}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={`rte-textarea ${extraTextareaClass ?? ''}`.trim()}
          style={{
            ...(minHeight ? { minHeight: `${minHeight}px` } : {}),
            ...(monospace
              ? {
                  fontFamily:
                    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
                }
              : {}),
            ...extraTextareaStyle,
          }}
          {...restTextareaProps}
        />
      ) : (
        <div
          className="rte-preview"
          style={minHeight ? { minHeight: `${minHeight}px` } : undefined}
        >
          {value.trim() ? (
            <Prose text={value} preserveLineBreaks={preserveLineBreaks} compact={compactPreview} />
          ) : (
            <p className="rte-preview-empty">لا يوجد نص للمعاينة بعد — اكتب نصاً في تبويب التحرير.</p>
          )}
        </div>
      )}
    </div>
  );
}
