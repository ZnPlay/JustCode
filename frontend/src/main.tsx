import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Strict Mode checks for missing cleanup by running effects again in development.
ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>
);
