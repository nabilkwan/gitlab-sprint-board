import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ask, startEditing, startPolling, sure, toast } from './store.ts';
import { startNotifications } from './notifications.tsx';
import './app.css';

// The hub and Cloudflare scripts (public/hub.js, public/cloud.js) use the board's own popups.
Object.assign(window, { ask, sure, toast, boardEditor: { open: startEditing } });

createRoot(document.getElementById('app')!).render(<App />);
startPolling();
startNotifications();
