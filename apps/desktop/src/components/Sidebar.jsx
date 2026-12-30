import React, { memo, useMemo, useState } from 'react';
import { groupSessionsByDate } from '../process-display.mjs';
import { useI18n } from '../i18n-context.jsx';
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
  SettingsIcon,
  SidebarIcon,
} from './Icons.jsx';

const RECENT_VISIBLE_LIMIT = 5;

function sessionConnectionState(session) {
  if (session.connection === 'reconnecting' || session.retryAt > Date.now()) return 'reconnecting';
  if (session.connection === 'connecting') return 'connecting';
  if (session.connection && session.connection !== 'connected') return 'offline';
  if (session.hasPendingInput) return 'needsInput';
  if (session.pendingResume) return 'pendingResume';
  if (session.busy) return 'running';
  return '';
}

const STATE_KEY = {
  reconnecting: 'sidebar.stateReconnecting',
  connecting: 'sidebar.stateConnecting',
  offline: 'sidebar.stateOffline',
  needsInput: 'sidebar.stateNeedsInput',
  pendingResume: 'sidebar.statePendingResume',
  running: 'sidebar.stateRunning',
};

export const Sidebar = memo(function Sidebar({
  snapshot,
  activeKey,
  current,
  working,
  busy,
  hasBackgroundBusy = false,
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
  onToggleSettings,
}) {
  const { lang, tr } = useI18n();
  const [showAllSessions, setShowAllSessions] = useState(false);
  const isSearching = Boolean(filter.trim());
  const hiddenCount = !isSearching && filtered.length > RECENT_VISIBLE_LIMIT ? filtered.length - RECENT_VISIBLE_LIMIT : 0;
  const visibleSessions = hiddenCount > 0 && !showAllSessions ? filtered.slice(0, RECENT_VISIBLE_LIMIT) : filtered;
  const grouped = useMemo(
    () => (sessionView === 'active' && !isSearching ? groupSessionsByDate(visibleSessions, new Date(), lang) : [{ key: 'flat', label: '', items: visibleSessions }]),
    [isSearching, lang, sessionView, visibleSessions],
  );
  const dateLocale = lang === 'en' ? 'en-US' : 'zh-CN';

  function renderSessionRow(s) {
    const isArchived = Boolean(s.effectiveArchived ?? s.archived);
    const sameFile = Boolean(s.path && current?.sessionFile && s.path.toLowerCase() === current.sessionFile.toLowerCase());
    const isCurrent = s.sessionKey === activeKey || sameFile;
    const stateCode = sessionConnectionState(s);
    const stateLabel = stateCode ? tr(STATE_KEY[stateCode]) : '';
    const showWorkspaceTag = sessionScope === 'all' && s.cwd;
    const workspaceLabel = showWorkspaceTag ? s.cwd.split(/[\\/]/).filter(Boolean).pop() || s.cwd : '';
    const canReleaseWorker =
      !isCurrent && s.connection === 'connected' && !s.busy && !s.hasPendingInput && typeof onCloseWorker === 'function';
    const fullTitle = s.name || s.firstMessage || tr('sidebar.newTitle');
    const msgSummary = tr('sidebar.msgCount', { count: s.messageCount ?? 0 });
    const tooltipParts = [fullTitle, msgSummary];
    if (s.error) tooltipParts.push(s.error);
    if (showWorkspaceTag && s.cwd) tooltipParts.push(s.cwd);
    const stateTone =
      stateCode === 'reconnecting' || stateCode === 'pendingResume'
        ? 'retry'
        : stateCode === 'offline'
          ? 'offline'
          : stateCode === 'needsInput'
            ? 'input'
            : stateCode === 'running'
              ? 'running'
              : '';
    return (
      <div key={s.path} className={`session-row ${isCurrent ? 'active' : ''}`}>
        <button
          title={tooltipParts.join('\n')}
          className="session-open"
          onClick={() => onSwitchSession(s)}
          onDoubleClick={() => onRenameSession?.(s)}
          aria-current={isCurrent ? 'page' : undefined}
        >
          <span className="session-title-line">{fullTitle}</span>
          <small className="session-meta-line">
            {stateLabel && (
              <span className={`session-state ${stateTone}`}>
                <span className="session-status-dot" aria-hidden="true" />
                {stateLabel}
              </span>
            )}
            {workspaceLabel && <span className="session-cwd-tag">{workspaceLabel}</span>}
            {s.modified && (
              <span>{new Date(s.modified).toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' })}</span>
            )}
          </small>
        </button>
        <div className="session-actions">
          {onRenameSession && (
            <button
              aria-label={tr('sidebar.rename')}
              title={tr('sidebar.rename')}
              onClick={() => onRenameSession(s)}
            >
              <EditIcon size={12} />
            </button>
          )}
          <button
            aria-label={s.pinned ? tr('sidebar.unpin') : tr('sidebar.pin')}
            title={s.pinned ? tr('sidebar.unpin') : tr('sidebar.pin')}
            onClick={() => onSetSessionFlag(s, 'pinned', !s.pinned)}
          >
            <PinIcon size={12} filled={Boolean(s.pinned)} />
          </button>
          <button
            aria-label={isArchived ? tr('sidebar.restore') : tr('sidebar.archive')}
            title={isArchived ? tr('sidebar.restore') : tr('sidebar.archive')}
            onClick={() => onSetSessionFlag(s, 'archived', !isArchived)}
          >
            {isArchived ? <RestoreIcon size={12} /> : <ArchiveIcon size={12} />}
          </button>
          {canReleaseWorker && (
            <button
              className="release-worker-btn"
              aria-label={tr('sidebar.releaseWorker')}
              title={tr('sidebar.releaseWorkerTitle')}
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
    <aside className={collapsed ? 'collapsed' : ''} aria-hidden={collapsed || undefined} inert={collapsed}>
      <div className="brand">
        <b>π</b>
        <span>
          PI
          <small>{tr('brand.subtitle')}</small>
        </span>
        <button className="palette-shortcut" onClick={onOpenPalette} title={tr('sidebar.paletteTitle')}>
          Ctrl K
        </button>
        {onToggleSidebar && (
          <button
            type="button"
            className="icon-btn sidebar-toggle-btn"
            onClick={onToggleSidebar}
            aria-label={tr('sidebar.collapse')}
            title={`${tr('sidebar.collapse')} · Ctrl+B`}
          >
            <SidebarIcon size={15} />
          </button>
        )}
      </div>
      <button className="new" onClick={onNewThread}>
        <PlusIcon size={14} />
        <span>{tr('sidebar.newChat')}</span>
      </button>
      <button
        className="workspace"
        disabled={working || busy || hasBackgroundBusy}
        onClick={onChooseWorkspace}
        title={hasBackgroundBusy ? tr('sidebar.workspaceBlocked') : snapshot?.cwd}
      >
        <span className="workspace-icon" aria-hidden="true">
          <FolderIcon size={14} />
        </span>
        <span>{snapshot?.cwd ? snapshot.cwd.split(/[\\/]/).filter(Boolean).pop() || snapshot.cwd : tr('sidebar.chooseWorkspace')}</span>
        <span className="workspace-chevron" aria-hidden="true">
          <ChevronDownIcon size={13} />
        </span>
      </button>
      <div className="history-label">
        <span>{sessionView === 'archived' ? tr('sidebar.archived') : sessionView === 'pinned' ? tr('sidebar.pinned') : tr('sidebar.conversations')}</span>
        {onChangeSessionScope && (
          <div className="scope-toggle" role="group" aria-label={tr('sidebar.conversations')}>
            <button
              type="button"
              className={sessionScope === 'workspace' ? 'selected' : ''}
              title={tr('sidebar.scopeWorkspaceTitle')}
              onClick={() => onChangeSessionScope('workspace')}
            >
              {tr('sidebar.scopeWorkspace')}
            </button>
            <button
              type="button"
              className={sessionScope === 'all' ? 'selected' : ''}
              title={tr('sidebar.scopeAllTitle')}
              onClick={() => onChangeSessionScope('all')}
            >
              {tr('sidebar.scopeAll')}
            </button>
          </div>
        )}
        <button onClick={onRefreshLists} aria-label={tr('sidebar.refreshLabel')} title={tr('common.refresh')}>
          <RefreshIcon size={13} />
        </button>
      </div>
      <div className="session-tabs" role="tablist" aria-label={tr('sidebar.conversations')}>
        <button
          role="tab"
          aria-selected={sessionView === 'active'}
          className={sessionView === 'active' ? 'selected' : ''}
          onClick={() => setSessionView('active')}
        >
          {tr('sidebar.tabAll')}
        </button>
        <button
          role="tab"
          aria-selected={sessionView === 'pinned'}
          className={sessionView === 'pinned' ? 'selected' : ''}
          onClick={() => setSessionView('pinned')}
        >
          {tr('sidebar.tabPinned')}
        </button>
        <button
          role="tab"
          aria-selected={sessionView === 'archived'}
          className={sessionView === 'archived' ? 'selected' : ''}
          onClick={() => setSessionView('archived')}
        >
          {tr('sidebar.tabArchived')}
        </button>
      </div>
      <input
        className="search"
        aria-label={tr('sidebar.searchLabel')}
        placeholder={tr('sidebar.searchPlaceholder')}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <nav aria-label={tr('sidebar.conversations')}>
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
            <span>{showAllSessions ? tr('sidebar.foldCollapse') : tr('sidebar.foldExpand', { count: hiddenCount })}</span>
            {showAllSessions ? <ChevronUpIcon size={12} /> : <ChevronDownIcon size={12} />}
          </button>
        )}
        {sessionsState === 'loading' && !sessionItems.length && <p className="empty-list">{tr('sidebar.loading')}</p>}
        {sessionsState === 'error' && !sessionItems.length && (
          <p className="empty-list error-list">
            {sessionsError}
            <button className="clear-filter" onClick={onReloadSessions}>
              {tr('common.retry')}
            </button>
          </p>
        )}
        {!filtered.length && sessionsState === 'loaded' && (
          <p className="empty-list">
            {filter
              ? tr('sidebar.emptySearch')
              : sessionView === 'pinned'
                ? tr('sidebar.emptyPinned')
                : sessionView === 'archived'
                  ? tr('sidebar.emptyArchived')
                  : tr('sidebar.emptyWorkspace')}
            {filter && (
              <button className="clear-filter" onClick={() => setFilter('')}>
                {tr('sidebar.clearSearch')}
              </button>
            )}
          </p>
        )}
        {sessionsState === 'error' && sessionItems.length > 0 && (
          <p className="empty-list error-list">
            {tr('sidebar.refreshFailed', { error: sessionsError })}
            <button className="clear-filter" onClick={onReloadSessions}>
              {tr('common.retry')}
            </button>
          </p>
        )}
      </nav>
      <footer>
        <span className="local-dot" />
        <span>PI CLI</span>
        {onToggleSettings && (
          <button
            type="button"
            className="sidebar-settings-btn"
            aria-label={tr('header.settingsLabel')}
            title={tr('header.settingsTitle')}
            onClick={onToggleSettings}
          >
            <SettingsIcon size={18} />
          </button>
        )}
      </footer>
    </aside>
  );
});
