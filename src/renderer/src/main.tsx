import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';

import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';

import { App } from './app.js';
import { isMac } from './platform.js';
import './styles/base.css';
import './styles/screens.css';
import './styles/workspace.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

// Requests go to the local process, never to a network, so "offline" must not pause them.
const queryClient = new QueryClient({
  defaultOptions: { queries: { networkMode: 'always', retry: false, refetchOnWindowFocus: false }, mutations: { networkMode: 'always' } },
});

document.documentElement.classList.toggle('mac', isMac);

await document.fonts.load('13px "JetBrains Mono Variable"');
createRoot(container).render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>);
