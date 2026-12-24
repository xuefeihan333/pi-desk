import React, { useMemo, useState } from 'react';
import { groupSessionsByDate } from '../process-display.mjs';
import {
  ArchiveIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  EditIcon,
  FolderIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
  RestoreIcon,
  SidebarIcon,
} from './Icons.jsx';

const RECENT_VISIBLE_LIMIT = 5;

function sessionConnectionLabel(session) {
  if (session.connection === 'reconnecting' || session.retryAt > Date.now()) return '重连中';
  if (session.connection === 'connecting') return '连接中';
  if (session.connection && session.connection !== 'connected') return '未连接';
  if (session.hasPendingInput) return '需要输入';
  if (session.pendingResume) return '待继续';
  if (session.busy) return '运行中';
  return '';
}

export function Sidebar({
  snapshot,
  activeKey,
  current,
  working,
  busy,
  sessionView,
  setSessionView,
  sessionScope = 'all',
  onChangeSessionScope,
  filter,
  setFilter,
  filtered,
  sessionItems,
  sessionsState,
  sessionsError,
  collapsed = false,
  onToggleSidebar,
  onOpenPalette,
  onNewThread,
  onChooseWorkspace,
  onRefreshLists,
  onReloadSessions,
  onSwitchSession,
  onRenameSession,
  onSetSessionFlag,
  onCloseWorker,
}) {
  const [showAllSessions, setShowAllSessions] = useState(false);
  const isSearching = Boolean(filter.trim());
  const hiddenCount = !isSearching && filtered.length > RECENT_VISIBLE_LIMIT ? filtered.length - RECENT_VISIBLE_LIMIT : 0;
  const visibleSessions = hiddenCount > 0 && !showAllSessions ? filtered.slice(0, RECENT_VISIBLE_LIMIT) : filtered;
  const grouped = useMemo(
    () => (sessionView === 'active' && !isSearching ? groupSessionsByDate(visibleSessions) : [{ key: 'flat', label: '', items: visibleSessions }]),
    [isSearching, sessionView, visibleSessions],
  );

  function renderSessionRow(s) {
    const isArchived = Boolean(s.effectiveArchived ?? s.archived);
    const isCurrent = s.sessionKey === activeKey || s.path === current?.sessionFile;
    const stateLabel = sessionConnectionLabel(s);
    const showWorkspaceTag = sessionScope === 'all' && s.cwd;
    const workspaceLabel = showWorkspaceTag ? s.cwd.split(/[\\/]/).filter(Boolean).pop() || s.cwd : '';
    const canReleaseWorker =
      !isCurrent && s.connection === 'connected' && !s.busy && !s.hasPendingInput && typeof onCloseWorker === 'function';
    return (
      <div key={s.path} className={`session-row ${isCurrent ? 'active' : ''}`}>
        <button
          title={s.error || (showWorkspaceTag ? s.cwd : undefined)}
          className="session-open"
          onClick={() => onSwitchSession(s)}
          onDoubleClick={() => onRenameSession?.(s)}
          aria-current={s.path === current?.sessionFile ? 'page' : undefined}
        >
          <span>{s.name || s.firstMessage || '新对话'}</span>
          <small>
            {stateLabel && (
              <span
                className={`session-state ${
                  stateLabel === '重连中' || stateLabel === '待继续'
                    ? 'retry'
                    : stateLabel === '未连接'
                      ? 'offline'
                      : stateLabel === '需要输入'
                        ? 'input'
                        : ''
                }`}
              >
                {stateLabel} ·{' '}
              </span>
            )}
            {workspaceLabel && <span className="session-cwd-tag">{workspaceLabel}</span>}
            {workspaceLabel && ' · '}
            {s.modified ? new Date(s.modified).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' }) + ' · ' : ''}
            {s.messageCount ?? 0} 条消息
          </small>
        </button>
        <div className="session-actions">
          {onRenameSession && (
            <button
              aria-label="重命名会话"
              title="重命名会话"
              onClick={() => onRenameSession(s)}
            >
              <EditIcon size={12} />
            </button>
          )}
          <button
            aria-label={s.pinned ? '取消置顶' : '置顶会话'}
            title={s.pinned ? '取消置顶' : '置顶会话'}
            onClick={() => onSetSessionFlag(s, 'pinned', !s.pinned)}
          >
            <PinIcon size={12} filled={Boolean(s.pinned)} />
          </button>
          <button
            aria-label={isArchived ? '恢复会话' : '归档会话'}
            title={isArchived ? '恢复会话' : '归档会话'}
            onClick={() => onSetSessionFlag(s, 'archived', !isArchived)}
          >
            {isArchived ? <RestoreIcon size={12} /> : <ArchiveIcon size={12} />}
          </button>
          {canReleaseWorker && (
            <button
              className="release-worker-btn"
              aria-label="释放后台进程"
              title="释放后台进程（保留对话）"
              onClick={() => onCloseWorker(s.sessionKey)}
            >
              <CloseIcon size={12} />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <aside className={collapsed ? 'collapsed' : ''} aria-hidden={collapsed || undefined}>
      <div className="brand">
        <b>π</b>
        <span>
          PI
          <small>本地工作台</small>
        </span>
        <button className="palette-shortcut" onClick={onOpenPalette} title="快速操作 · Ctrl+K">
          Ctrl K
        </button>
        {onToggleSidebar && (
          <button
            type="button"
            className="icon-btn sidebar-toggle-btn"
            onClick={onToggleSidebar}
            aria-label="收起侧边栏"
            title="收起侧边栏 · Ctrl+B"
          >
            <SidebarIcon size={15} />
          </button>
        )}
      </div>
      <button className="new" onClick={onNewThread}>
        <PlusIcon size={14} />
        <span>新建对话</span>
      </button>
      <button className="workspace" disabled={working || busy} onClick={onChooseWorkspace} title={snapshot?.cwd}>
        <span className="workspace-icon" aria-hidden="true">
          <FolderIcon size={14} />
        </span>
        <span>{snapshot?.cwd ? snapshot.cwd.split(/[\\/]/).filter(Boolean).pop() || snapshot.cwd : '选择工作目录'}</span>
        <span className="workspace-chevron" aria-hidden="true">
          <ChevronDownIcon size={13} />
        </span>
      </button>
      <div className="history-label">
        <span>{sessionView === 'archived' ? '归档' : sessionView === 'pinned' ? '置顶' : '对话'}</span>
        {onChangeSessionScope && (
          <div className="scope-toggle" role="group" aria-label="会话目录范围">
            <button
              type="button"
              className={sessionScope === 'workspace' ? 'selected' : ''}
              title="仅显示当前工作目录的会话"
              onClick={() => onChangeSessionScope('workspace')}
            >
              当前
            </button>
            <button
              type="button"
              className={sessionScope === 'all' ? 'selected' : ''}
              title="显示所有工作目录的 Pi 会话"
              onClick={() => onChangeSessionScope('all')}
            >
              全部
            </button>
          </div>
        )}
        <button onClick={onRefreshLists} aria-label="刷新会话" title="刷新">
          <RefreshIcon size={13} />
        </button>
      </div>
      <div className="session-tabs" role="tablist" aria-label="会话分类">
        <button
          role="tab"
          aria-selected={sessionView === 'active'}
          className={sessionView === 'active' ? 'selected' : ''}
          onClick={() => setSessionView('active')}
        >
          全部
        </button>
        <button
          role="tab"
          aria-selected={sessionView === 'pinned'}
          className={sessionView === 'pinned' ? 'selected' : ''}
          onClick={() => setSessionView('pinned')}
        >
          置顶
        </button>
        <button
          role="tab"
          aria-selected={sessionView === 'archived'}
          className={sessionView === 'archived' ? 'selected' : ''}
          onClick={() => setSessionView('archived')}
        >
          归档
        </button>
      </div>
      <input
        className="search"
        aria-label="搜索会话"
        placeholder="搜索对话"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <nav aria-label="会话列表">
        {grouped.map((group) => (
          <div key={group.key} className="session-date-group">
            {group.label && <div className="session-date-label">{group.label}</div>}
            {group.items.map(renderSessionRow)}
          </div>
        ))}
        {hiddenCount > 0 && (
          <button
            type="button"
            className="sessions-fold-toggle"
            aria-expanded={showAllSessions}
            onClick={() => setShowAllSessions((v) => !v)}
          >
            <span>{showAllSessions ? '收起历史对话' : `展开其余 ${hiddenCount} 个对话`}</span>
            {showAllSessions ? <ChevronUpIcon size={12} /> : <ChevronDownIcon size={12} />}
          </button>
        )}
        {sessionsState === 'loading' && !sessionItems.length && <p className="empty-list">正在读取会话…</p>}
        {sessionsState === 'error' && !sessionItems.length && (
          <p className="empty-list error-list">
            {sessionsError}
            <button className="clear-filter" onClick={onReloadSessions}>
              重试
            </button>
          </p>
        )}
        {!filtered.length && sessionsState === 'loaded' && (
          <p className="empty-list">
            {filter
              ? '没有匹配的对话'
              : sessionView === 'pinned'
                ? '暂无置顶会话'
                : sessionView === 'archived'
                  ? '暂无归档会话'
                  : '此目录暂无会话。'}
            {filter && (
              <button className="clear-filter" onClick={() => setFilter('')}>
                清除搜索
              </button>
            )}
          </p>
        )}
        {sessionsState === 'error' && sessionItems.length > 0 && (
          <p className="empty-list error-list">
            会话列表刷新失败：{sessionsError}
            <button className="clear-filter" onClick={onReloadSessions}>
              重试
            </button>
          </p>
        )}
      </nav>
      <footer>
        <span className="local-dot" />
        <span>PI CLI</span>
      </footer>
    </aside>
  );
}
