import React, { memo, useMemo, useState } from 'react';
import Markdown from 'react-markdown';
import { remarkGfmLite } from '../markdown-gfm.mjs';
import { normalizeLanguage, tokenizeCode } from '../code-highlight.mjs';

const REMARK_PLUGINS = [remarkGfmLite];

function extractCodeText(children) {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(extractCodeText).join('');
  if (children && typeof children === 'object' && children.props) return extractCodeText(children.props.children);
  return '';
}

function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(true);
  const normalized = normalizeLanguage(language);
  const tokens = useMemo(() => tokenizeCode(code, normalized), [code, normalized]);

  function handleCopy() {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  }

  return (
    <div className={`code-block ${wrapped ? 'wrapped' : 'nowrap'}`}>
      <div className="code-header">
        <span className="code-lang">{normalized || 'text'}</span>
        <div className="code-actions">
          <button
            type="button"
            className="code-action-btn"
            onClick={() => setWrapped((v) => !v)}
            title={wrapped ? '关闭自动换行' : '开启自动换行'}
          >
            {wrapped ? '不换行' : '换行'}
          </button>
          <button
            type="button"
            className={`code-action-btn ${copied ? 'copied' : ''}`}
            onClick={handleCopy}
            aria-label="复制代码"
          >
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      </div>
      <pre>
        <code className={normalized ? `language-${normalized}` : undefined}>
          {tokens.map((tok, index) =>
            tok.type === 'plain' ? (
              <React.Fragment key={index}>{tok.value}</React.Fragment>
            ) : (
              <span key={index} className={`tok-${tok.type}`}>
                {tok.value}
              </span>
            ),
          )}
        </code>
      </pre>
    </div>
  );
}

const MARKDOWN_COMPONENTS = {
  pre({ children }) {
    const child = Array.isArray(children) ? children[0] : children;
    if (child && typeof child === 'object' && child.props) {
      const className = child.props.className || '';
      const langMatch = /language-([^\s]+)/.exec(className);
      const raw = extractCodeText(child.props.children).replace(/\n$/, '');
      return <CodeBlock language={langMatch ? langMatch[1] : ''} code={raw} />;
    }
    return <pre>{children}</pre>;
  },
  a({ href, children, ...props }) {
    return (
      <a href={href} target="_blank" rel="noreferrer" {...props}>
        {children}
      </a>
    );
  },
  table({ children, ...props }) {
    return (
      <div className="table-scroll">
        <table {...props}>{children}</table>
      </div>
    );
  },
};

export const MarkdownContent = memo(function MarkdownContent({ text }) {
  return (
    <div className="prose">
      <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {text}
      </Markdown>
    </div>
  );
});
