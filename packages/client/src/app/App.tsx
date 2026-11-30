import type { MouseEvent } from 'react';

import { ProjectProvider, useProject } from '../api/react.js';
import type { ProjectStore } from '../api/store.js';
import { ActionsGate } from '../ui/actions.js';
import { plural } from '../ui/format.js';
import { KeyMapProvider, useKeyBindings } from '../ui/KeyMap.js';
import { ErrorState, LoadingState } from '../ui/States.js';
import { ToastProvider } from '../ui/Toast.js';
import type { Screen } from './extension.js';
import { globalFeatures } from './features.js';
import { hrefFor, navigate, PARAM, useSearch } from './router.js';
import { screenFor, visibleScreens } from './screens.js';

export function App({ store }: { readonly store: ProjectStore }) {
  return (
    <ProjectProvider store={store}>
      <ToastProvider>
        <KeyMapProvider>
          <Shell />
        </KeyMapProvider>
      </ToastProvider>
    </ProjectProvider>
  );
}

function ConnectionBanner() {
  const { connection, snapshot } = useProject();
  const problems = snapshot?.problems ?? [];
  return (
    <>
      {connection === 'stopped' ? (
        <p className="banner" role="status">
          The server stopped. This is the last copy it sent; actions are off until <code>srs-studio serve</code> is running again.
        </p>
      ) : null}
      {connection === 'ended' ? (
        <p className="banner" role="status">
          This tab belongs to an earlier srs-studio run. Open the address the running server printed; actions are off here.
        </p>
      ) : null}
      {problems.length === 0 ? null : (
        <details className="banner">
          <summary>{plural(problems.length, 'file')} could not be read and are shown read-only</summary>
          <ul>
            {problems.map((problem) => (
              <li key={problem.path}>
                <span className="mono">{problem.path}</span>: {problem.conflicted ? 'has git conflict markers; resolve the merge first.' : problem.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function ScreenTabs({ screens, current }: { readonly screens: readonly Screen[]; readonly current: Screen }) {
  if (screens.length < 2) return null;
  const go = (event: MouseEvent<HTMLAnchorElement>, screen: Screen) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate({ [PARAM.view]: screen.id });
  };
  return (
    <nav className="tabs" aria-label="Screens">
      {screens.map((screen) => (
        <a
          key={screen.id}
          className="tab"
          href={hrefFor({ [PARAM.view]: screen.id })}
          aria-current={screen === current ? 'page' : undefined}
          onClick={(event) => {
            go(event, screen);
          }}
        >
          {screen.title}
        </a>
      ))}
    </nav>
  );
}

function Shell() {
  const project = useProject();
  const view = useSearch().get(PARAM.view);
  const snapshot = project.snapshot;
  const context = snapshot === null ? null : { snapshot, requestsRevision: project.requestsRevision, owner: project.owner };
  const screens = context === null ? [] : visibleScreens(context);
  const current = context === null ? null : screenFor(view, context);

  useKeyBindings([
    { keys: '?', label: 'Show these keys', group: 'General' },
    ...screens
      .filter((screen) => screen.key !== undefined)
      .map((screen) => ({
        keys: `g ${screen.key ?? ''}`,
        label: `Go to ${screen.title}`,
        group: 'Screens',
        run: () => {
          navigate({ [PARAM.view]: screen.id });
        },
      })),
  ]);

  if (snapshot === null || current === null) {
    if (project.status === 'error' && project.error !== null) {
      return (
        <main className="app-main">
          <ErrorState title="srs-studio could not load this project" error={project.error} />
        </main>
      );
    }
    return <LoadingState label="Loading the project…" />;
  }

  const Current = current.Component;
  return (
    <ActionsGate enabled={project.connection === 'live'}>
      <div className="app">
        <header className="app-head">
          <h1 className="app-title">
            srs-studio{snapshot.config.project.name === undefined ? null : <span className="app-project">{snapshot.config.project.name}</span>}
          </h1>
          <ScreenTabs screens={screens} current={current} />
          <span className="app-hint muted small">
            <kbd>?</kbd> keys
          </span>
        </header>
        <ConnectionBanner />
        <main className="app-main">
          <Current />
        </main>
        {globalFeatures.map((Feature, index) => (
          <Feature key={index} />
        ))}
      </div>
    </ActionsGate>
  );
}
