import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/app.css';

// Commit the first screen before the shell reports its first paint.
const root = createRoot(document.getElementById('root')!);
flushSync(() => root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
));
