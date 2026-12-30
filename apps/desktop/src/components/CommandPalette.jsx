import React, { useEffect, useMemo, useRef, useState } from 'react';
import { thinkingLabel } from '../process-display.mjs';
import { useI18n } from '../i18n-context.jsx';

export function CommandPalette({
  open,
  onClose,
  processOpen,
  sidebarCollapsed = false,
  canRename = false,
  canAutoRename = false,
  commands,
  models,
  levels,
  sessions,
  recentWorkspaces = [],
  cwd = '',
  current,
  paletteTheme,
  busy,
  working,
  status,
  onRunAction,
}) {
  const { lang, tr } = useI18n();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);

  useEffect(() => {
    if (open) {
      returnFocusRef.current = document.activeElement;
      setQuery('');
      setSelectedIndex(0);
      return () => {
        const target = returnFocusRef.current;
        if (target instanceof HTMLElement && target.isConnected) target.focus();
      };
    }
    return undefined;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const el = document.getElementById(`palette-opt-${selectedIndex}`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [open, selectedIndex]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const actions = useMemo(() => {
    const themeLabel =
      paletteTheme === 'light'
        ? tr('settings.themeLight')
        : paletteTheme === 'dark'
          ? tr('settings.themeDark')
          : tr('settings.themeSystem');
    const langName = lang === 'en' ? 'English' : '中文';

    const base = [
      { id: 'new', group: tr('palette.groupAction'), label: tr('sidebar.newChat'), hint: tr('palette.newChatHint'), shortcut: 'Ctrl N' },
      {
        id: 'toggle-sidebar',
        group: tr('palette.groupView'),
        label: sidebarCollapsed ? tr('sidebar.expand') : tr('sidebar.collapse'),
        hint: tr('palette.toggleSidebarHint'),
        shortcut: 'Ctrl B',
      },
      { id: 'search', group: tr('palette.groupAction'), label: tr('thread.searchLabel'), hint: tr('palette.searchHint'), shortcut: 'Ctrl F' },
      {
        id: 'rename',
        group: tr('palette.groupSession'),
        label: tr('palette.rename'),
        hint: tr('palette.renameHint'),
        disabled: busy || working || !canRename,
      },
      {
        id: 'auto-rename',
        group: tr('palette.groupSession'),
        label: tr('palette.autoRename'),
        hint: tr('palette.autoRenameHint'),
        disabled: busy || working || !canAutoRename,
      },
      { id: 'focus', group: tr('palette.groupAction'), label: tr('palette.focus'), hint: tr('palette.focusHint') },
      { id: 'process', group: tr('palette.groupAction'), label: processOpen ? tr('header.collapseAll') : tr('header.expandAll'), hint: tr('palette.processHint') },
      {
        id: 'compact',
        group: tr('palette.groupAction'),
        label: tr('palette.compact'),
        hint: tr('palette.compactHint'),
        disabled: busy || working || status !== 'connected',
      },
      {
        id: 'clone',
        group: tr('palette.groupSession'),
        label: tr('palette.clone'),
        hint: tr('palette.cloneHint'),
        disabled: busy || working || status !== 'connected',
      },
      {
        id: 'tree',
        group: tr('palette.groupSession'),
        label: tr('palette.tree'),
        hint: tr('palette.treeHint'),
        disabled: status !== 'connected',
      },
      { id: 'settings', group: tr('palette.groupAction'), label: tr('palette.settings'), hint: tr('palette.settingsHint'), shortcut: 'Ctrl ,' },
      { id: 'commands', group: tr('palette.groupAction'), label: tr('palette.commands'), hint: tr('palette.commandsHint', { count: commands.length }) },
      {
        id: 'theme',
        group: tr('palette.groupAppearance'),
        label: tr('palette.themeLabel', { theme: themeLabel }),
        hint: tr('palette.themeHint'),
      },
      {
        id: 'lang',
        group: tr('palette.groupAppearance'),
        label: tr('palette.langLabel', { lang: langName }),
        hint: tr('palette.langHint'),
      },
      { id: 'workspace', group: tr('palette.groupWorkspace'), label: tr('palette.workspace'), hint: tr('palette.workspaceHint'), disabled: busy || working },
      { id: 'export', group: tr('palette.groupSession'), label: tr('palette.export'), hint: tr('palette.exportHint'), disabled: status !== 'connected' },
      { id: 'handoff', group: tr('palette.groupSession'), label: tr('palette.handoff'), hint: tr('palette.handoffHint'), disabled: busy || working },
    ];

    const workspaceActions = (recentWorkspaces || [])
      .filter((dir) => dir && dir.toLowerCase() !== String(cwd || '').toLowerCase())
      .map((dir) => ({
        id: `ws:${dir}`,
        group: tr('palette.groupRecent'),
        label: dir.split(/[\\/]/).filter(Boolean).pop() || dir,
        hint: dir,
        payload: { cwd: dir },
        disabled: busy || working,
      }));

    const modelActions = (models || []).map((model) => {
      const active = current?.model?.provider === model.provider && current?.model?.id === model.id;
      return {
        id: `model:${model.provider}/${model.id}`,
        group: tr('palette.groupModel'),
        label: `${model.name || model.id}${active ? ' ✓' : ''}`,
        hint: model.provider,
        payload: { provider: model.provider, modelId: model.id },
        disabled: busy || working,
      };
    });

    const levelActions = (levels || []).map((level) => {
      const active = current?.thinkingLevel === level;
      return {
        id: `thinking:${level}`,
        group: tr('palette.groupThinking'),
        label: `${tr('composer.thinkingPrefix', { label: thinkingLabel(level, lang) })} (${level})${active ? ' ✓' : ''}`,
        hint: tr('settings.thinking'),
        payload: { level },
        disabled: busy || working,
      };
    });

    const commandActions = (commands || []).map((cmd) => ({
      id: `slash:${cmd.name}`,
      group: tr('palette.groupCommand'),
      label: `/${cmd.name}`,
      hint: cmd.description || cmd.source || tr('palette.groupCommand'),
      payload: { name: cmd.name },
    }));

    const sessionActions = (sessions || [])
      .filter((s) => !(s.effectiveArchived ?? s.archived))
      .slice(0, 12)
      .map((s) => ({
        id: `session:${s.path}`,
        group: tr('palette.groupSwitchSession'),
        label: s.name || s.firstMessage || tr('sidebar.newTitle'),
        hint: tr('sidebar.msgCount', { count: s.messageCount ?? 0 }),
        payload: { session: s },
      }));

    const q = query.trim().toLowerCase();
    const all = [...base, ...workspaceActions, ...modelActions, ...levelActions, ...commandActions, ...sessionActions].filter((item) => !item.disabled);
    if (!q) return base.filter((item) => !item.disabled).concat(workspaceActions.slice(0, 3), sessionActions.slice(0, 4));
    return all.filter((item) => `${item.group} ${item.label} ${item.hint}`.toLowerCase().includes(q)).slice(0, 20);
  }, [busy, canAutoRename, canRename, commands, current, cwd, lang, levels, models, paletteTheme, processOpen, query, recentWorkspaces, sessions, sidebarCollapsed, status, tr, working]);

  if (!open) return null;

  return (
    <div
      className="palette-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label={tr('palette.label')}
        onKeyDown={(e) => {
          if (e.key === 'Tab') {
            const focusable = dialogRef.current?.querySelectorAll('input:not(:disabled), button:not(:disabled)');
            if (!focusable?.length) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }
        }}
      >
        <div className="palette-search">
          <span>⌕</span>
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-options"
            aria-activedescendant={actions[selectedIndex] ? `palette-opt-${selectedIndex}` : undefined}
            aria-label={tr('palette.label')}
            placeholder={tr('palette.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => Math.min(i + 1, Math.max(0, actions.length - 1)));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) => Math.max(i - 1, 0));
              }
              if (e.key === 'Enter' && !e.nativeEvent?.isComposing && e.keyCode !== 229 && actions[selectedIndex]) {
                e.preventDefault();
                onRunAction(actions[selectedIndex]);
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <kbd>ESC</kbd>
        </div>
        <div id="palette-options" role="listbox" aria-label={tr('palette.label')}>
          {actions.map((item, index) => (
            <button
              key={item.id}
              id={`palette-opt-${index}`}
              type="button"
              role="option"
              aria-selected={index === selectedIndex}
              className={index === selectedIndex ? 'selected' : ''}
              onMouseEnter={() => setSelectedIndex(index)}
              onClick={() => onRunAction(item)}
            >
              <div className="palette-option-main">
                <span className="palette-group">{item.group}</span>
                <span>{item.label}</span>
              </div>
              <div className="palette-option-meta">
                <small>{item.hint}</small>
                {item.shortcut && <kbd>{item.shortcut}</kbd>}
              </div>
            </button>
          ))}
          {!actions.length && <p>{tr('palette.empty')}</p>}
        </div>
        <footer>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {tr('palette.select')}
          </span>
          <span>
            <kbd>↵</kbd> {tr('palette.run')}
          </span>
          <span>
            <kbd>Ctrl K</kbd> {tr('palette.open')}
          </span>
        </footer>
      </section>
    </div>
  );
}
