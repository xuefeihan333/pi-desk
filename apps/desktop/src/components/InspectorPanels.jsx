import React from 'react';
import { classifyTool, thinkingLabel } from '../process-display.mjs';

export function InspectorPanels({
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
  onExport,
  onCompact,
  onCloneSession,
  onSelectTheme,
  onToggleSkills,
  onTogglePlugins,
  onPickCommand,
}) {
  if (!settings && !pluginsOpen && !skills && !treeOpen) return null;
  const recentWorkspaces = (snapshot?.recentWorkspaces || []).filter(Boolean);

  return (
    <>
      {settings && (
        <section className="settings inspector-panel" aria-label="设置">
          <div className="settings-title">
            <h2>PI 设置</h2>
            <button onClick={onCloseSettings} aria-label="关闭设置">
              ×
            </button>
          </div>

          <div className="settings-group">
            <div className="settings-group-title">模型与推理</div>
            <div className="config-row">
              <label>
                模型
                <select
                  aria-label="模型"
                  disabled={busy || working}
                  value={current?.model ? JSON.stringify([current.model.provider, current.model.id]) : ''}
                  onChange={(e) => {
                    const [provider, modelId] = JSON.parse(e.target.value);
                    onSelectModel(provider, modelId);
                  }}
                >
                  <option value="" disabled>
                    选择模型
                  </option>
                  {models.map((m) => (
                    <option key={`${m.provider}/${m.id}`} value={JSON.stringify([m.provider, m.id])}>
                      {m.name || m.id} · {m.provider}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                思考深度
                <select
                  aria-label="思考深度"
                  disabled={busy || working}
                  value={current?.thinkingLevel || 'off'}
                  onChange={(e) => onSelectThinkingLevel(e.target.value)}
                >
                  {levels.map((level) => (
                    <option key={level} value={level}>
                      {thinkingLabel(level)}（{level}）
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-group-title">工作区与环境</div>
            <dl>
              <dt>工作目录</dt>
              <dd>{snapshot?.cwd}</dd>
              <dt>配置目录</dt>
              <dd>{snapshot?.agentDir}</dd>
              <dt>CLI 版本</dt>
              <dd className="cli-version-row" title={snapshot?.compatibility?.message || undefined}>
                <span>{snapshot?.version}</span>
                {snapshot?.compatibility?.level === 'degraded' && (
                  <span className="compat-badge" title={snapshot.compatibility.message}>
                    部分受限
                  </span>
                )}
              </dd>
            </dl>
            {recentWorkspaces.length > 1 && (
              <div className="recent-workspaces">
                <div className="recent-workspaces-title">最近工作目录</div>
                <div className="recent-workspaces-list">
                  {recentWorkspaces.map((dir) => {
                    const isCurrent = dir.toLowerCase() === String(snapshot?.cwd || '').toLowerCase();
                    const shortName = dir.split(/[\\/]/).filter(Boolean).pop() || dir;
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
                选择 Pi 配置目录…
              </button>
              <button disabled={busy || working} onClick={onLoadProjectResources}>
                加载项目资源…
              </button>
              {onOpenLogsDir && (
                <button type="button" onClick={onOpenLogsDir}>
                  打开日志目录
                </button>
              )}
              {onCopyDiagnostics && (
                <button type="button" onClick={onCopyDiagnostics}>
                  复制诊断信息
                </button>
              )}
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-group-title">当前会话</div>
            <div className="settings-actions">
              <button disabled={busy || working || status !== 'connected'} onClick={onCompact}>
                压缩上下文
              </button>
              <button disabled={busy || working || status !== 'connected'} onClick={onCloneSession}>
                克隆会话
              </button>
              <button disabled={status !== 'connected'} onClick={onExport}>
                导出会话
              </button>
              <button onClick={() => onOpenCli(false)}>另开 CLI（独立会话）</button>
              <button disabled={busy || working} onClick={() => onOpenCli(true)}>
                交接会话到 CLI
              </button>
            </div>
          </div>

          <div className="settings-group">
            <div className="settings-group-title">外观主题</div>
            <div className="theme-segmented" role="radiogroup" aria-label="主题颜色">
              {[
                ['light', '浅色'],
                ['dark', '深色'],
                ['system', '跟随系统'],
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
          </div>

          <div className="settings-group">
            <div className="settings-group-title">界面与扩展</div>
            <div className="settings-actions">
              <button onClick={onToggleSkills}>
                {skills ? '收起' : '命令列表'} · {commands.length}
              </button>
              <button aria-expanded={pluginsOpen} onClick={onTogglePlugins}>
                扩展活动 · {pluginActivity[activeKey]?.length || 0}
              </button>
            </div>
          </div>
        </section>
      )}

      {pluginsOpen && (
        <section className="plugin-panel inspector-panel">
          <div className="plugin-panel-head">
            <div>
              <strong>扩展活动</strong>
              <span> · 当前 PI 会话</span>
            </div>
            <button onClick={onClosePlugins} aria-label="关闭扩展活动">
              ×
            </button>
          </div>
          {(pluginActivity[activeKey] || []).length ? (
            <div className="plugin-items">
              {[...(pluginActivity[activeKey] || [])].reverse().map((item) => (
                <article className="plugin-item" key={item.id}>
                  <div className="plugin-item-title">
                    <span className={`plugin-kind ${item.server ? 'mcp' : item.toolName ? 'extension' : 'event'}`}>
                      {item.server ? `MCP · ${item.server}` : item.toolName ? classifyTool(item.toolName).label : 'PI 扩展'}
                    </span>
                    <b>{item.toolName || item.method || item.type.replaceAll('_', ' ')}</b>
                    <span className="plugin-status">{item.status}</span>
                  </div>
                  {(item.message || item.detail) && <p>{item.message || item.detail}</p>}
                </article>
              ))}
            </div>
          ) : (
            <p className="plugin-empty">当前会话暂无扩展活动。</p>
          )}
        </section>
      )}

      {treeOpen && (
        <section className="branch-panel inspector-panel" aria-label="分支树">
          <div className="settings-title">
            <h2>分支树</h2>
            <div className="branch-header-actions">
              <button type="button" onClick={onRefreshTree} aria-label="刷新分支树" title="刷新">
                ↻
              </button>
              <button type="button" onClick={onCloseTree} aria-label="关闭分支树">
                ×
              </button>
            </div>
          </div>
          {treeLoading && !branchNodes.length ? (
            <p className="plugin-empty">正在读取分支…</p>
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
                    title={node.isCurrent ? '当前所在位置' : '点击跳转到此节点'}
                    onClick={() => onNavigateTree?.(node.id, false)}
                  >
                    <span className={`branch-dot ${node.isCurrent ? 'current' : node.isActive ? 'active' : ''}`} aria-hidden="true" />
                    <span className="branch-node-content">
                      <span className="branch-node-meta">
                        <span className={`branch-role role-${node.role}`}>
                          {node.role === 'user' ? '你' : node.role === 'compaction' ? '压缩' : 'PI'}
                        </span>
                        {node.label && <span className="branch-label">{node.label}</span>}
                        {node.isCurrent && <span className="branch-current-tag">当前</span>}
                        {node.timestamp && (
                          <span className="branch-time">
                            {new Date(node.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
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
                        title="总结当前分支后再跳转至此节点"
                        onClick={() => onNavigateTree?.(node.id, true)}
                      >
                        总结跳转
                      </button>
                      {node.role === 'user' && node.isActive && onForkNode && (
                        <button
                          type="button"
                          title="从此节点分叉为独立会话"
                          onClick={() => onForkNode(node.id)}
                        >
                          新会话
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="plugin-empty">当前会话还没有分支节点。</p>
          )}
        </section>
      )}

      {skills && (
        <section className="command-list inspector-panel">
          <div className="settings-title">
            <h2>PI 命令</h2>
            <button onClick={onCloseSkills} aria-label="关闭命令列表">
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
}
