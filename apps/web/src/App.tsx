import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { AppCommands } from './commands/AppCommands';
import { openQuickInput } from './commands/quickInputStore';
import { QuickInput } from './commands/QuickInput';
import { ShortcutsPage } from './commands/ShortcutsPage';
import { TooltipLayer } from './commands/TooltipLayer';
import { useCommandTooltip } from './commands/useCommandTooltip';
import { readJson, writeJson } from './commands/storage';
import { UndoCommand } from './features/undo/useUndo';
import { NewNodeCommand, NodeListPane, Sidebar, SIDEBAR_SEARCH_ID } from './components/Sidebar';
import {
  GraphIcon,
  KeyboardIcon,
  LevelsIcon,
  ListIcon,
  SearchIcon,
  ServerIcon,
  SettingsIcon,
  SidebarIcon,
  StatsIcon,
  ReviewIcon,
  TagIcon,
} from './components/icons';
import { Toast } from './components/toast';
import { LocalFileCommands } from './features/local/LocalFileCommands';
import { UpdateNotice } from './features/local/UpdateNotice';
import { LevelUpCelebration } from './features/exp/LevelUpCelebration';
import { GraphPage } from './features/graph/GraphPage';
import { GraphSettingsPage } from './features/graph/GraphSettingsPanel';
import { NodePage } from './features/node/NodePage';
import { TagsPage } from './features/tags/TagsPage';
import { ReviewPage, useReviewCount } from './features/review/ReviewPage';
import { StatsPage } from './features/stats/StatsPage';
import { isNativeApp, useReadOnly } from './features/readOnly';
import { useI18n } from './i18n/context';
import { SettingsCommands } from './settings/SettingsTransfer';
import { PushButton, SyncHost, SyncIndicator, useCanSync } from './features/sync/SyncHost';
import { LanguagePicker } from './i18n/LanguagePicker';
import { useSyncPendingWikilinks, useSyncStatus } from './api/queries';
import { ServerPage } from './features/sync/ServerPage';
import { FieldLevels } from './features/exp/FieldLevels';
import { useNarrowScreen } from './hooks/narrowScreen';

const SIDEBAR_KEY = 'km.sidebarVisible';

/**
 * A tab's name beside its icon: shown only for the current tab of the
 * phone's bottom bar (styles.css). The link's aria-label already names it.
 */
function TabLabel({ text }: { text: string }) {
  return (
    <span className="activity-label" aria-hidden="true">
      {text}
    </span>
  );
}

/**
 * The phone app with no hub yet opens on its Server tab (once, at start-up:
 * it has nothing to show before its first pull).
 */
function useOpenServerFirst(): void {
  const native = isNativeApp();
  const status = useSyncStatus(native);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const decided = useRef(false);
  useEffect(() => {
    if (!native || decided.current || status.data === undefined) return;
    decided.current = true;
    if (!status.data.connected && pathname === '/') void navigate('/server', { replace: true });
  }, [native, status.data, pathname, navigate]);
}

export function App() {
  const { t } = useI18n();
  const readOnly = useReadOnly();
  // A phone-sized screen: one view per tab (graph, nodes, fields, ...), no sidebar.
  const narrow = useNarrowScreen();
  // Where a device connects to the hub: its own tab on a phone-sized screen
  // and in the phone app (whatever its width); the Sync dialog elsewhere.
  const serverTab = narrow || isNativeApp();
  const navigate = useNavigate();
  useOpenServerFirst();
  useSyncPendingWikilinks(!readOnly);
  const canSync = useCanSync();
  const graphTip = useCommandTooltip('km.go.graph', { always: true });
  const tagsTip = useCommandTooltip('km.go.tags', { always: true });
  const reviewTip = useCommandTooltip('km.go.review', { always: true });
  const statsTip = useCommandTooltip('km.go.stats', { always: true });
  const reviewCount = useReviewCount();
  const paletteTip = useCommandTooltip('workbench.action.showCommands', { always: true });
  // Icon-only: they need the tooltip even when unbound.
  const sidebarTip = useCommandTooltip('workbench.action.toggleSidebarVisibility', {
    always: true,
  });
  const keysTip = useCommandTooltip('workbench.action.openGlobalKeybindings', { always: true });
  const [sidebarVisible, setSidebarVisibleState] = useState(() => readJson(SIDEBAR_KEY) !== false);
  const setSidebarVisible = (visible: boolean) => {
    setSidebarVisibleState(visible);
    writeJson(SIDEBAR_KEY, visible);
  };

  return (
    <div
      className={`app${narrow ? ' narrow' : ''}${!narrow && !sidebarVisible ? ' sidebar-hidden' : ''}`}
    >
      <AppCommands
        onToggleSidebar={() => {
          setSidebarVisible(!sidebarVisible);
        }}
        onFocusSearch={() => {
          if (narrow) void navigate('/nodes');
          else setSidebarVisible(true);
          // After the sidebar is shown again (next frame).
          requestAnimationFrame(() => {
            document.getElementById(SIDEBAR_SEARCH_ID)?.focus();
          });
        }}
      />
      <header className="app-header">
        <span className="brand" aria-hidden="true">
          ◆
        </span>
        {/* VS Code's command center: the title bar's search box opens the palette. */}
        <button
          type="button"
          className="command-center"
          {...paletteTip}
          onClick={() => {
            openQuickInput('>');
          }}
        >
          <SearchIcon size={14} />
          <span className="command-center-text">{t('cmd.showCommands')}</span>
        </button>
        <div className="header-end">
          {canSync && <PushButton />}
          {canSync && <SyncIndicator />}
          <LanguagePicker />
        </div>
      </header>
      <nav className="activity-bar" aria-label={t('app.nav.label')}>
        <NavLink to="/" end aria-label={t('app.nav.graph')} {...graphTip}>
          <GraphIcon size={22} />
          <TabLabel text={t('app.nav.graph')} />
        </NavLink>
        {narrow && (
          <NavLink to="/nodes" aria-label={t('app.nav.nodes')}>
            <ListIcon size={22} />
            <TabLabel text={t('app.nav.nodes')} />
          </NavLink>
        )}
        {narrow && (
          <NavLink to="/fields" aria-label={t('app.nav.fields')}>
            <LevelsIcon size={22} />
            <TabLabel text={t('app.nav.fields')} />
          </NavLink>
        )}
        {/* The tags page is for editing the tree; read-only mode has none. */}
        {!readOnly && (
          <NavLink to="/tags" aria-label={t('app.nav.tags')} {...tagsTip}>
            <TagIcon size={22} />
            <TabLabel text={t('app.nav.tags')} />
          </NavLink>
        )}
        {/* Answering a card writes, so the phone app has no review. */}
        {!readOnly && (
          <NavLink to="/review" aria-label={t('app.nav.review')} {...reviewTip}>
            <ReviewIcon size={22} />
            <TabLabel text={t('app.nav.review')} />
            {reviewCount > 0 && (
              <span className="activity-badge" aria-hidden="true">
                {reviewCount}
              </span>
            )}
          </NavLink>
        )}
        {/* On a phone-sized screen the bar is full: the fields' tab leads there. */}
        {!readOnly && !narrow && (
          <NavLink to="/stats" aria-label={t('app.nav.stats')} {...statsTip}>
            <StatsIcon size={22} />
          </NavLink>
        )}
        {/* On a phone the graph's look is tuned on its own tab, not over the graph. */}
        {(readOnly || narrow) && (
          <NavLink to="/graph-settings" aria-label={t('graphSettings.title')}>
            <SettingsIcon size={22} />
            <TabLabel text={t('graphSettings.title')} />
          </NavLink>
        )}
        {serverTab && canSync && (
          <NavLink to="/server" aria-label={t('app.nav.server')}>
            <ServerIcon size={22} />
            <TabLabel text={t('app.nav.server')} />
          </NavLink>
        )}
        {/* No sidebar to hide and no hardware keyboard on a phone. */}
        {!narrow && <span className="activity-bar-spacer" />}
        {!narrow && (
          <button
            type="button"
            className={`activity-button${sidebarVisible ? ' active' : ''}`}
            aria-label={t('cmd.toggleSidebar')}
            aria-pressed={sidebarVisible}
            {...sidebarTip}
            onClick={() => {
              setSidebarVisible(!sidebarVisible);
            }}
          >
            <SidebarIcon size={22} />
          </button>
        )}
        {!narrow && (
          <NavLink to="/shortcuts" aria-label={t('cmd.openKeybindings')} {...keysTip}>
            <KeyboardIcon size={22} />
          </NavLink>
        )}
      </nav>
      {/* Hidden, not unmounted: its commands (e.g. New Node) keep working. */}
      {!narrow && <Sidebar hidden={!sidebarVisible} />}
      <main className="app-main">
        <Routes>
          <Route path="/" element={<GraphPage />} />
          <Route path="/nodes/:id" element={<NodePage />} />
          {/* Phone tabs; on a wide screen these live in the sidebar. */}
          <Route
            path="/nodes"
            element={
              narrow ? (
                <div className="phone-pane phone-nodes">
                  <NodeListPane />
                </div>
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route
            path="/fields"
            element={
              narrow ? (
                <div className="phone-pane phone-fields">
                  {!readOnly && (
                    <Link className="stats-link" to="/stats">
                      <StatsIcon size={18} />
                      {t('stats.title')}
                    </Link>
                  )}
                  <FieldLevels />
                </div>
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route path="/tags" element={readOnly ? <Navigate to="/" replace /> : <TagsPage />} />
          <Route path="/review" element={readOnly ? <Navigate to="/" replace /> : <ReviewPage />} />
          <Route path="/stats" element={readOnly ? <Navigate to="/" replace /> : <StatsPage />} />
          <Route path="/shortcuts" element={<ShortcutsPage />} />
          <Route
            path="/graph-settings"
            element={readOnly || narrow ? <GraphSettingsPage /> : <Navigate to="/" replace />}
          />
          <Route
            path="/server"
            element={serverTab && canSync ? <ServerPage /> : <Navigate to="/" replace />}
          />
          <Route path="/categories" element={<Navigate to="/tags" replace />} />
          <Route path="*" element={<p className="empty">{t('app.notFound')}</p>} />
        </Routes>
      </main>
      <NewNodeCommand />
      <UndoCommand />
      <QuickInput />
      <TooltipLayer />
      <Toast />
      <LocalFileCommands />
      <UpdateNotice />
      <SettingsCommands />
      <SyncHost />
      <LevelUpCelebration />
    </div>
  );
}
