import React, { useEffect, useMemo, useState } from 'react';
import { thinkingLabel } from '../process-display.mjs';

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
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const actions = useMemo(() => {
    const base = [
      { id: 'new', group: '操作', label: '新建对话', hint: '创建一个新的 Pi 并行会话', shortcut: 'Ctrl N' },
      {
        id: 'toggle-sidebar',
        group: '视图',
        label: sidebarCollapsed ? '展开侧边栏' : '收起侧边栏',
        hint: '切换左侧会话导航栏显示状态',
        shortcut: 'Ctrl B',
      },
      { id: 'search', group: '操作', label: '对话内搜索', hint: '在当前对话消息中快速定位内容', shortcut: 'Ctrl F' },
      {
        id: 'rename',
        group: '会话',
        label: '重命名当前对话',
        hint: '手动编辑当前对话标题',
        disabled: busy || working || !canRename,
      },
      {
        id: 'auto-rename',
        group: '会话',
        label: '一键重命名当前对话',
        hint: '根据首轮对话内容自动生成标题',
        disabled: busy || working || !canAutoRename,
      },
      { id: 'focus', group: '操作', label: '聚焦消息输入', hint: '直接开始输入下一条消息' },
      { id: 'process', group: '操作', label: processOpen ? '收起执行过程' : '展开执行过程', hint: '切换思考与工具调用详情' },
      {
        id: 'compact',
        group: '操作',
        label: '压缩上下文 (Compact)',
        hint: '总结早期对话以释放上下文窗口',
        disabled: busy || working || status !== 'connected',
      },
      {
        id: 'clone',
        group: '会话',
        label: '克隆当前会话 (Clone)',
        hint: '从当前上下文复制出独立分支会话',
        disabled: busy || working || status !== 'connected',
      },
      {
        id: 'tree',
        group: '会话',
        label: '查看分支树',
        hint: '查看并在当前会话的历史分支节点间跳转',
        disabled: status !== 'connected',
      },
      { id: 'settings', group: '操作', label: '打开设置', hint: '模型、工作区与 Pi 配置', shortcut: 'Ctrl ,' },
      { id: 'commands', group: '操作', label: '浏览 PI 命令', hint: `${commands.length} 条可用命令` },
      {
        id: 'theme',
        group: '外观',
        label: `切换外观（当前：${{ system: '跟随系统', light: '浅色', dark: '深色' }[paletteTheme]}）`,
        hint: '在浅色、深色与跟随系统间循环',
      },
      { id: 'workspace', group: '工作区', label: '切换工作目录…', hint: '选择与 PI 共用的本地目录', disabled: busy || working },
      { id: 'export', group: '会话', label: '导出当前会话', hint: '保存为完整 HTML 记录', disabled: status !== 'connected' },
      { id: 'handoff', group: '会话', label: '交接当前会话到 CLI', hint: '释放桌面锁并在终端继续', disabled: busy || working },
    ];

    const workspaceActions = (recentWorkspaces || [])
      .filter((dir) => dir && dir.toLowerCase() !== String(cwd || '').toLowerCase())
      .map((dir) => ({
        id: `ws:${dir}`,
        group: '最近目录',
        label: dir.split(/[\\/]/).filter(Boolean).pop() || dir,
        hint: dir,
        payload: { cwd: dir },
        disabled: busy || working,
      }));

    const modelActions = (models || []).map((model) => {
      const active = current?.model?.provider === model.provider && current?.model?.id === model.id;
      return {
        id: `model:${model.provider}/${model.id}`,
        group: '切换模型',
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
        group: '思考深度',
        label: `思考 · ${thinkingLabel(level)} (${level})${active ? ' ✓' : ''}`,
        hint: '调整当前会话推理强度',
        payload: { level },
        disabled: busy || working,
      };
    });

    const commandActions = (commands || []).map((cmd) => ({
      id: `slash:${cmd.name}`,
      group: 'PI 命令',
      label: `/${cmd.name}`,
      hint: cmd.description || cmd.source || '插入到输入框',
      payload: { name: cmd.name },
    }));

    const sessionActions = (sessions || [])
      .filter((s) => !(s.effectiveArchived ?? s.archived))
      .slice(0, 12)
      .map((s) => ({
        id: `session:${s.path}`,
        group: '切换会话',
        label: s.name || s.firstMessage || '未命名会话',
        hint: `${s.messageCount ?? 0} 条消息`,
        payload: { session: s },
      }));

    const q = query.trim().toLowerCase();
    const all = [...base, ...workspaceActions, ...modelActions, ...levelActions, ...commandActions, ...sessionActions].filter((item) => !item.disabled);
    if (!q) return base.filter((item) => !item.disabled).concat(workspaceActions.slice(0, 3), sessionActions.slice(0, 4));
    return all.filter((item) => `${item.group} ${item.label} ${item.hint}`.toLowerCase().includes(q)).slice(0, 20);
  }, [busy, canAutoRename, canRename, commands, current, cwd, levels, models, paletteTheme, processOpen, query, recentWorkspaces, sessions, sidebarCollapsed, status, working]);

  if (!open) return null;

  return (
    <div
      className="palette-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="command-palette" role="dialog" aria-modal="true" aria-label="快速操作">
        <div className="palette-search">
          <span>⌕</span>
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-options"
            aria-label="搜索操作或命令"
            placeholder="搜索操作、模型、会话或 /命令…"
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
              if (e.key === 'Enter' && actions[selectedIndex]) {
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
        <div id="palette-options" role="listbox" aria-label="可用操作">
          {actions.map((item, index) => (
            <button
              key={item.id}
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
          {!actions.length && <p>没有匹配的操作</p>}
        </div>
        <footer>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> 选择
          </span>
          <span>
            <kbd>↵</kbd> 执行
          </span>
          <span>
            <kbd>Ctrl K</kbd> 打开
          </span>
        </footer>
      </section>
    </div>
  );
}
