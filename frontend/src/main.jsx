import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';

// Keep the application in light mode before React paints.
document.documentElement.classList.remove('dark');
document.documentElement.style.colorScheme = 'light';
window.localStorage.removeItem('aps-theme');

// React 18 createRoot API – renders App inside BrowserRouter for client-side routing
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
