const COMMON_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'def', 'defer', 'del', 'delete', 'do', 'elif', 'else', 'enum', 'export', 'extends',
  'false', 'finally', 'fn', 'for', 'from', 'func', 'function', 'go', 'goto', 'if', 'impl',
  'import', 'in', 'instanceof', 'interface', 'is', 'lambda', 'let', 'loop', 'match', 'mod',
  'mut', 'namespace', 'new', 'nil', 'none', 'nonlocal', 'not', 'null', 'or', 'package', 'pass',
  'private', 'protected', 'pub', 'public', 'raise', 'readonly', 'ref', 'return', 'select',
  'self', 'static', 'struct', 'super', 'switch', 'this', 'throw', 'trait', 'true', 'try',
  'type', 'typeof', 'undefined', 'unsafe', 'use', 'var', 'void', 'where', 'while', 'with',
  'yield', 'None', 'True', 'False', 'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'UPDATE',
  'DELETE', 'CREATE', 'TABLE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ORDER', 'GROUP', 'BY',
  'LIMIT', 'AND', 'OR', 'NOT', 'NULL', 'AS', 'ON', 'SET', 'VALUES', 'DISTINCT',
]);

const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'powershell', 'ps1', 'pwsh']);
const HASH_COMMENT_LANGS = new Set(['py', 'python', 'yaml', 'yml', 'toml', 'rb', 'ruby', 'r', ...SHELL_LANGS]);
const SQL_LANGS = new Set(['sql', 'postgres', 'sqlite', 'mysql']);
const MARKUP_LANGS = new Set(['html', 'xml', 'svg', 'jsx', 'tsx']);

export function normalizeLanguage(raw) {
  const lang = String(raw || '').toLowerCase().trim().replace(/^language-/, '');
  if (!lang) return '';
  const aliases = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    py: 'python',
    rs: 'rust',
    sh: 'bash',
    shell: 'bash',
    pwsh: 'powershell',
    ps1: 'powershell',
    yml: 'yaml',
    md: 'markdown',
  };
  return aliases[lang] || lang;
}

/**
 * Lightweight zero-dependency syntax tokenizer for fast streaming & low memory.
 * Returns an array of `{ type, value }` tokens.
 */
export function tokenizeCode(code, language = '') {
  const source = String(code ?? '');
  if (!source) return [];
  if (source.length > 30000) return [{ type: 'plain', value: source }];
  const lang = normalizeLanguage(language);
  const tokens = [];
  const useHashComment = HASH_COMMENT_LANGS.has(lang);
  const useSqlComment = SQL_LANGS.has(lang);
  const isJson = lang === 'json';
  const isMarkup = MARKUP_LANGS.has(lang);

  let i = 0;
  const len = source.length;
  const push = (type, value) => {
    if (!value) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === type) prev.value += value;
    else tokens.push({ type, value });
  };

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // Block comment /* ... */
    if (!isJson && ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? len : end + 2;
      push('comment', source.slice(i, stop));
      i = stop;
      continue;
    }

    // HTML comment <!-- ... -->
    if (isMarkup && source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      const stop = end === -1 ? len : end + 3;
      push('comment', source.slice(i, stop));
      i = stop;
      continue;
    }

    // Line comments: //, #, --
    if (
      (!isJson && ch === '/' && next === '/') ||
      (useHashComment && ch === '#') ||
      (useSqlComment && ch === '-' && next === '-')
    ) {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? len : end;
      push('comment', source.slice(i, stop));
      i = stop;
      continue;
    }

    // Strings: "...", '...', `...`
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (source[j] === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (source[j] === quote) {
          j += 1;
          break;
        }
        if (quote !== '`' && source[j] === '\n') break;
        j += 1;
      }
      const raw = source.slice(i, j);
      if (isJson) {
        let k = j;
        while (k < len && (source[k] === ' ' || source[k] === '\t')) k += 1;
        push(source[k] === ':' ? 'prop' : 'string', raw);
      } else {
        push('string', raw);
      }
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(source[i - 1]))) {
      let j = i + 1;
      while (j < len && /[0-9a-fA-FxXoObB._eE+-]/.test(source[j])) {
        if ((source[j] === '+' || source[j] === '-') && !/[eE]/.test(source[j - 1])) break;
        j += 1;
      }
      push('number', source.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers / keywords / types / function calls
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$-]/.test(source[j])) {
        if (source[j] === '-' && lang !== 'css' && !SHELL_LANGS.has(lang)) break;
        j += 1;
      }
      const word = source.slice(i, j);
      if (COMMON_KEYWORDS.has(word)) {
        push('keyword', word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
        push('type', word);
      } else if (source[j] === '(') {
        push('fn', word);
      } else {
        push('plain', word);
      }
      i = j;
      continue;
    }

    push('plain', ch);
    i += 1;
  }

  return tokens;
}
