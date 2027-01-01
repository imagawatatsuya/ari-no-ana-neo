import {EditionPage} from './components/Editions';
import {editionRoute} from './router';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './app.css';
import {WritingDisplay} from './components/ManuscriptEditor';
function displayPreferences(value?:string) {
  const key='ari-space-display-v1';
  if(value===undefined) return window.localStorage.getItem(key);
  window.localStorage.setItem(key,value);
  return null;
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    {editionRoute?<EditionPage/>:<WritingDisplay preferences={displayPreferences}><App /></WritingDisplay>}
  </React.StrictMode>
);
