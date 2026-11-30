import './styles/tokens.css';
import './styles/base.css';
import './ui/ui.css';
import './app/app.css';

import { CLIENT_ROOT_ID } from '@srs-studio/core';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ApiClient, readToken } from './api/client.js';
import { ProjectStore } from './api/store.js';
import { App } from './app/App.js';

const root = document.getElementById(CLIENT_ROOT_ID);
if (root === null) throw new Error(`The page has no #${CLIENT_ROOT_ID} element to mount srs-studio into.`);
root.textContent = '';

createRoot(root).render(
  <StrictMode>
    <App store={new ProjectStore(new ApiClient(readToken()))} />
  </StrictMode>,
);
