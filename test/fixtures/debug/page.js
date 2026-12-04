import { loadRecord } from './logic.js';
import { renderResult } from './view.js';

document.querySelector('#load').addEventListener('click', async event => {
  await fetch('/operation', { method: 'POST', body: JSON.stringify({ kind: 'load', trusted: event.isTrusted }) });
  const result = await loadRecord();
  renderResult(result);
});
