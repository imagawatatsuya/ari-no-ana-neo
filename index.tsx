import {editionRoute,EditionPage} from './components/Editions';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './app.css';
import {WritingDisplay} from './components/ManuscriptEditor';
const preferences = () => window.localStorage;

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    {editionRoute?<EditionPage/>:<WritingDisplay preferences={preferences}><App /></WritingDisplay>}
  </React.StrictMode>
);