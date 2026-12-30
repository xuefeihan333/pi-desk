import React, { memo } from 'react';
import { classifyTool, thinkingLabel } from '../process-display.mjs';
import { useI18n } from '../i18n-context.jsx';

function normPath(p) {
  return typeof p === 'string' ? p.replaceAll('\\', '/').toLowerCase() : '';
}

export const InspectorPanels = memo(function InspectorPanels({
  settings,
  skills,
  pluginsOpen,
  treeOpen = false,
  branchNodes = [],
  treeLoading = false,
  snapshot,
  current,
  models,
  levels,
  commands,
  pluginActivity,
  activeKey,
  busy,
  working,
  status,
  paletteTheme,
  onCloseSettings,
  onCloseSkills,
  onClosePlugins,
  onCloseTree,
  onRefreshTree,
  onNavigateTree,
  onForkNode,
  onSelectModel,
  onSelectThinkingLevel,
  onChooseAgentDir,
  onSwitchWorkspace,
  onLoadProjectResources,
  onOpenCli,
  onOpenLogsDir,
  onCopyDiagnostics,
  onCheckSetup,
  onExport,
  onCompact,
  onCloneSession,
  onSelectTheme,
  onToggleSkills,
  onTogglePlugins,
  onPickCommand,
}) {
  const { lang, setLang, tr } = useI18n();
  if (!settings && !pluginsOpen && !skills && !treeOpen) return null;
  const recentWorkspaces = (snapshot?.recentWorkspaces || []).filter(Boolean);
  const baseCounts = new Map();
  for (const dir of recentWorkspaces) {
    const base = (dir.split(/[\\/]/).filter(Boolean).pop() || dir).toLowerCase();
    baseCounts.set(base, (baseCounts.get(base) || 0) + 1);
  }
  const formatRecentLabel = (dir) => {
    const parts = dir.split(/[\\/]/).filter(Boolean);
    const base = parts[parts.length - 1] || dir;
    if ((baseCounts.get(base.toLowerCase()) || 0) > 1 && parts.length >= 2) {
      return `${parts[parts.length - 2]}/${base}`;
    }
    return base;
  };
  const timeLocale = lang === 'en' ? 'en-US' : 'zh-CN';

  return (
    <>
      {settings && (
        <section className="settings inspector-panel" aria-label={tr('settings.title')}>
          <div className="settings-title">
            <h2>{tr('settings.title')}</h2>
            <button onClick={onCloseSettings} aria-label={tr('settings.close')}>
              ×
            </button>
          </div>

          <div className="settings-group">
            <div className="settings-group-title">{tr('settings.groupAppearance')}</div>
            <div className="theme-segmented" role="radiogroup" aria-label={tr('settings.groupAppearance')}>
              {[
                ['light', tr('settings.themeLight')],
                ['dark', tr('settings.themeDark')],
                ['system', tr('settings.themeSystem')],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={paletteTheme === value}
                  className={paletteTheme === value ? 'active' : ''}
                  onClick={() => onSelectTheme(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="settings-sublabel">{tr('settings.language')}</div>
            <div className="theme-segmented lang-segmented" role="radiogroup" aria-label={tr('settings.language')}>
              {[
                ['zh', '中文'],
                ['en', 'English'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={lang === value}
                  className={lang === value ? 'active' : ''}
                  onClick={() => setLang(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-group-title">{tr('settings.groupModel')}</div>
            <div className="config-row">
              <label>
                {tr('settings.model')}
                <select
                  aria-label={tr('settings.model')}
                  disabled={working || status !== 'connected'}
                  value={current?.model ? JSON.stringify([current.model.provider, current.model.id]) : ''}
                  onChange={(e) => {
                    const [provider, modelId] = JSON.parse(e.target.value);
                    onSelectModel(provider, modelId);
                  }}
                >
                  <option value="" disabled>
                    {tr('composer.modelLabel')}
                  </option>
                  {models.map((m) => (
                    <option key={`${m.provider}/${m.id}`} value={JSON.stringify([m.provider, m.id])}>
                      {m.name || m.id} · {m.provider}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {tr('settings.thinking')}
                <select
                  aria-label={tr('settings.thinking')}
                  disabled={working || status !== 'connected'}
                  value={current?.thinkingLevel || 'off'}
                  onChange={(e) => onSelectThinkingLevel(e.target.value)}
                >
                  {levels.map((level) => (
                    <option key={level} value={level}>
                      {thinkingLabel(level, lang)} ({level})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <details className="settings-group settings-env-details">
            <summary className="settings-group-title">{tr('settings.groupEnv')}</summary>
            <dl>
              <dt>{tr('settings.cwd')}</dt>
              <dd>{snapshot?.cwd}</dd>
              <dt>{tr('settings.agentDir')}</dt>
              <dd>{snapshot?.agentDir}</dd>
              <dt>{tr('settings.cliVersion')}</dt>
              <dd className="cli-version-row" title={snapshot?.compatibility?.message || undefined}>
                <span>{snapshot?.version}</span>
                {snapshot?.compatibility?.level === 'degraded' && (
                  <span className="compat-badge" title={snapshot.compatibility.message}>
                    {tr('settings.degradedBadge')}
                  </span>
                )}
              </dd>
            </dl>
            {recentWorkspaces.length > 1 && (
              <div className="recent-workspaces">
                <div className="recent-workspaces-title">{tr('settings.recentWorkspaces')}</div>
                <div className="recent-workspaces-list">
                  {recentWorkspaces.map((dir) => {
                    const isCurrent = normPath(dir) === normPath(snapshot?.cwd);
                    const shortName = formatRecentLabel(dir);
                    return (
                      <button
                        key={dir}
                        type="button"
                        className={isCurrent ? 'active' : ''}
                        title={dir}
                        disabled={busy || working || isCurrent}
                        onClick={() => onSwitchWorkspace(dir)}
                      >
                        {shortName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="settings-actions">
              <button disabled={busy || working} onClick={onChooseAgentDir}>
                {tr('settings.chooseAgentDir')}
              </button>
              <button disabled={busy || working} onClick={onLoadProjectResources}>
                {tr('settings.loadResources')}
              </button>
              {onOpenLogsDir && (
                <button type="button" onClick={onOpenLogsDir}>
                  {tr('settings.openLogs')}
                </button>
              )}
              {onCopyDiagnostics && (
                <button type="button" onClick={onCopyDiagnostics}>
                  {tr('settings.copyDiagnostics')}
                </button>
              )}
              {onCheckSetup && (
                <button type="button" onClick={onCheckSetup}>
                  {tr('settings.checkSetup')}
                </button>
              )}
            </div>
          </details>

          <div className="settings-group">
            <div className="settings-group-title">{tr('settings.groupSession')}</div>
            {(busy || working) && (
              <div className="settings-busy-note" role="status">{tr('settings.busyNotice')}</div>
            )}
            <div className="settings-actions">
              <button disabled={busy || working || status !== 'connected'} onClick={onCompact}>
                {tr('settings.compact')}
              </button>
              <button disabled={busy || working || status !== 'connected'} onClick={onCloneSession}>
                {tr('settings.clone')}
              </button>
              <button disabled={status !== 'connected'} onClick={onExport}>
                {tr('settings.export')}
              </button>
              <button onClick={() => onOpenCli(false)}>{tr('settings.openCli')}</button>
              <button disabled={busy || working} onClick={() => onOpenCli(true)}>
                {tr('settings.handoffCli')}
              </button>
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-group-title">{tr('settings.groupExt')}</div>
            <div className="settings-actions">
              <button onClick={onToggleSkills}>
                {skills ? tr('settings.collapseCommands') : tr('settings.commands')} · {commands.length}
              </button>
              <button aria-expanded={pluginsOpen} onClick={onTogglePlugins}>
                {tr('settings.extActivity')} · {pluginActivity[activeKey]?.length || 0}
              </button>
            </div>
          </div>
        </section>
      )}

      {pluginsOpen && (
        <section className="plugin-panel inspector-panel">
          <div className="plugin-panel-head">
            <div>
              <strong>{tr('plugins.title')}</strong>
              <span>{tr('plugins.subtitle')}</span>
            </div>
            <button onClick={onClosePlugins} aria-label={tr('plugins.close')}>
              ×
            </button>
          </div>
          {(pluginActivity[activeKey] || []).length ? (
            <div className="plugin-items">
              {[...(pluginActivity[activeKey] || [])].reverse().map((item) => (
                <article className="plugin-item" key={item.id}>
                  <div className="plugin-item-title">
                    <span className={`plugin-kind ${item.server ? 'mcp' : item.toolName ? 'extension' : 'event'}`}>
                      {item.server ? `MCP · ${item.server}` : item.toolName ? classifyTool(item.toolName, lang).label : 'PI'}
                    </span>
                    <b>{item.toolName || item.method || item.type.replaceAll('_', ' ')}</b>
                    <span className="plugin-status">{item.status}</span>
                  </div>
                  {(item.message || item.detail) && <p>{item.message || item.detail}</p>}
                </article>
              ))}
            </div>
          ) : (
            <p className="plugin-empty">{tr('plugins.empty')}</p>
          )}
        </section>
      )}

      {treeOpen && (
        <section className="branch-panel inspector-panel" aria-label={tr('tree.title')}>
          <div className="settings-title">
            <h2>{tr('tree.title')}</h2>
            <div className="branch-header-actions">
              <button type="button" onClick={onRefreshTree} aria-label={tr('common.refresh')} title={tr('common.refresh')}>
                ↻
              </button>
              <button type="button" onClick={onCloseTree} aria-label={tr('tree.close')}>
                ×
              </button>
            </div>
          </div>
          {treeLoading && !branchNodes.length ? (
            <p className="plugin-empty">{tr('tree.loading')}</p>
          ) : branchNodes.length ? (
            <div className="branch-list" role="list">
              {branchNodes.map((node) => (
                <div
                  key={node.id}
                  role="listitem"
                  className={`branch-node ${node.isActive ? 'active-path' : ''} ${node.isCurrent ? 'current' : ''} ${node.isForkPoint ? 'fork-point' : ''}`}
                  style={{ '--branch-depth': node.depth }}
                >
                  <button
                    type="button"
                    className="branch-node-main"
                    disabled={busy || working || node.isCurrent || status !== 'connected'}
                    title={node.isCurrent ? tr('tree.currentTitle') : tr('tree.jumpTitle')}
                    onClick={() => onNavigateTree?.(node.id, false)}
                  >
                    <span className={`branch-dot ${node.isCurrent ? 'current' : node.isActive ? 'active' : ''}`} aria-hidden="true" />
                    <span className="branch-node-content">
                      <span className="branch-node-meta">
                        <span className={`branch-role role-${node.role}`}>
                          {node.role === 'user' ? tr('tree.you') : node.role === 'compaction' ? tr('tree.compact') : 'PI'}
                        </span>
                        {node.label && <span className="branch-label">{node.label}</span>}
                        {node.isCurrent && <span className="branch-current-tag">{tr('tree.current')}</span>}
                        {node.timestamp && (
                          <span className="branch-time">
                            {new Date(node.timestamp).toLocaleTimeString(timeLocale, { hour: '2-digit', minute: '2-digit', hour12: false })}
                          </span>
                        )}
                      </span>
                      <span className="branch-node-text">{node.text}</span>
                    </span>
                  </button>
                  {!node.isCurrent && !busy && !working && status === 'connected' && (
                    <div className="branch-node-actions">
                      <button
                        type="button"
                        title={tr('tree.summarizeJumpTitle')}
                        onClick={() => onNavigateTree?.(node.id, true)}
                      >
                        {tr('tree.summarizeJump')}
                      </button>
                      {node.role === 'user' && node.isActive && onForkNode && (
                        <button
                          type="button"
                          title={tr('tree.forkNewTitle')}
                          onClick={() => onForkNode(node.id)}
                        >
                          {tr('tree.forkNew')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="plugin-empty">{tr('tree.empty')}</p>
          )}
        </section>
      )}

      {skills && (
        <section className="command-list inspector-panel">
          <div className="settings-title">
            <h2>{tr('commands.title')}</h2>
            <button onClick={onCloseSkills} aria-label={tr('commands.close')}>
              ×
            </button>
          </div>
          {commands.map((c) => (
            <button
              key={`${c.source}:${c.name}`}
              title={c.description}
              onClick={() => onPickCommand(c.name)}
            >
              <b>/{c.name}</b>
              <span>{c.description || c.source}</span>
            </button>
          ))}
        </section>
      )}
    </>
  );
});
