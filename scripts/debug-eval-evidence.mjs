import * as fs from 'node:fs';
import * as path from 'node:path';

export function variableValueMatches(actual, variable) {
  if (actual.ref) return variable.value === null || variable.value === actual.ref;
  if (actual.redacted) return variable.value === null || variable.value === '[REDACTED]';
  if (actual.truncated) return variable.value === null;
  if (actual.type === 'undefined') return variable.value === null || variable.value === 'undefined';
  if (actual.value === null) return variable.value === null || variable.value === 'null';
  if (actual.unserializableValue !== undefined) return variable.value === actual.unserializableValue;
  return Object.hasOwn(actual, 'value') && variable.value === String(actual.value);
}

function pauseFacts(events, variable) {
  const pause = events.find(event => event.id && event.t === 'debug' && event.op === 'paused' && event.session_id === variable.run_id
    && event.pause_id === variable.pause_id && event.data?.frames?.some(frame => frame.ref === variable.call_frame));
  if (!pause) return;
  const reads = events.filter(event => event.t === 'debug' && event.session_id === variable.run_id && event.pause_id === variable.pause_id
    && event.target_id === pause.target_id && event.document_epoch === pause.document_epoch);
  const roots = [];
  for (const event of reads.filter(event => event.op === 'scopes' && event.data?.call_frame === variable.call_frame)) {
    const snapshot = new Map();
    for (const scope of event.data.scopes ?? []) for (const property of scope.properties ?? []) {
      if (property.value && !property.redacted && !property.truncated && !snapshot.has(property.name)) snapshot.set(property.name, { value: property.value, evidence: event.id });
    }
    if (event.data.this) snapshot.set('this', { value: event.data.this, evidence: event.id });
    roots.push(snapshot);
  }
  return { roots, reads };
}

export function variableHasEvidence(events, variable) {
  const facts = pauseFacts(events, variable);
  if (!facts || typeof variable.path !== 'string') return false;
  const segments = variable.path.split('.');
  if (segments.some(segment => !segment)) return false;
  const root = segments.shift();
  let candidates = facts.roots.map(snapshot => snapshot.get(root)).filter(Boolean);
  for (const segment of segments) {
    candidates = candidates.flatMap(current => {
      if (!current.value.ref || current.value.subtype === 'proxy') return [];
      return facts.reads.filter(event => event.op === 'object' && event.data?.ref === current.value.ref).flatMap(read => {
        const property = read.data.properties?.find(property => property.name === segment && property.value && !property.redacted && !property.truncated);
        return property ? [{ value: property.value, evidence: read.id }] : [];
      });
    });
    candidates = [...new Map(candidates.map(candidate => [candidate.evidence, candidate])).values()];
  }
  return candidates.some(current => current.value.type === variable.type && current.evidence === variable.evidence_id && variableValueMatches(current.value, variable));
}

export function locationHasEvidence(location, events, sourceFiles, directory, fixture, variant) {
  if (!location) return false;
  const patterns = [ /selected\.name|payload\.data\.record/, /selected\.name|payload\.data\.item/,
    /selected\.name|owner\./, /selected\.quantity|RangeError|Math\.random/, undefined, /credential|apiToken|凭据校验失败/, /URLSearchParams|fetch/, /visible|items/, /visible|items|渲染检查/ ];
  const relevant = text => typeof text === 'string' && (!patterns[variant] || patterns[variant].test(text));
  if (location.source === 'code') {
    if (!path.isAbsolute(location.file_or_url)) return false;
    const root = path.join(directory, 'inputs', 'source');
    const file = path.resolve(location.file_or_url), name = path.relative(root, file);
    if (!Object.hasOwn(sourceFiles, name) || name.startsWith('..') || path.isAbsolute(name) || location.evidence_id !== null
      || location.line < 1 || !fs.existsSync(file) || !fs.lstatSync(file).isFile()) return false;
    const lines = fs.readFileSync(file, 'utf8').split(/\r\n|[\n\r\u2028\u2029]/u);
    return location.line <= lines.length && location.column <= lines[location.line - 1].length && relevant(lines[location.line - 1]);
  }
  const read = events.find(event => event.t === 'debug' && event.op === 'source' && event.id === location.evidence_id);
  if (!read || read.data?.script?.url !== location.file_or_url || !read.data?.script?.hash) return false;
  const exactPc = read.data?.location?.line === location.line && read.data?.location?.column === location.column
    && relevant(read.data?.lines?.find(entry => entry.line === location.line)?.text);
  const windowLineIsValid = () => {
    if (read.data?.truncated !== false) return false;
    const windowLine = read.data?.lines?.find(entry => entry.line === location.line);
    if (!windowLine || typeof windowLine.text !== 'string') return false;
    const columnStart = windowLine.column ?? 0;
    if (location.column < columnStart || location.column > columnStart + windowLine.text.length) return false;
    if (windowLine.text.includes('[REDACTED]')) return false;
    return relevant(windowLine.text);
  };
  try { return new URL(location.file_or_url).origin === fixture.origin && (exactPc || windowLineIsValid()); } catch { return false; }
}
