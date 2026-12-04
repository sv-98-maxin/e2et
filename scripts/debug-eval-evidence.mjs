import * as fs from 'node:fs';
import * as path from 'node:path';

export function variableValueMatches(actual, variable) {
  if (actual.redacted) return variable.value === null || variable.value === '[REDACTED]';
  if (actual.truncated) return variable.value === null;
  if (actual.type === 'undefined') return variable.value === null || variable.value === 'undefined';
  if (actual.unserializableValue !== undefined) return variable.value === actual.unserializableValue;
  if (actual.ref) return variable.value === null || variable.value === actual.ref;
  return Object.hasOwn(actual, 'value') && variable.value === String(actual.value);
}

function pauseFacts(events, variable) {
  const pause = events.find(event => event.id && event.t === 'debug' && event.op === 'paused' && event.session_id === variable.run_id
    && event.pause_id === variable.pause_id && event.data?.frames?.some(frame => frame.ref === variable.call_frame));
  if (!pause) return;
  const reads = events.filter(event => event.t === 'debug' && event.session_id === variable.run_id && event.pause_id === variable.pause_id
    && event.target_id === pause.target_id && event.document_epoch === pause.document_epoch);
  const roots = new Map();
  for (const event of reads.filter(event => event.op === 'scopes' && event.data?.call_frame === variable.call_frame)) {
    for (const scope of event.data.scopes ?? []) for (const property of scope.properties ?? []) {
      if (property.value && !roots.has(property.name)) roots.set(property.name, { value: property.value, evidence: event.id });
    }
    if (event.data.this) roots.set('this', { value: event.data.this, evidence: event.id });
  }
  return { roots, reads };
}

export function variableHasEvidence(events, variable) {
  const facts = pauseFacts(events, variable);
  if (!facts || typeof variable.path !== 'string') return false;
  const segments = variable.path.split('.');
  if (segments.some(segment => !segment)) return false;
  let current = facts.roots.get(segments.shift());
  for (const segment of segments) {
    if (!current?.value.ref || current.value.redacted || current.value.subtype === 'proxy') return false;
    const read = facts.reads.find(event => event.op === 'object' && event.data?.ref === current.value.ref
      && event.data.properties?.some(property => property.name === segment && property.value));
    const property = read?.data.properties.find(property => property.name === segment && property.value);
    current = property && { value: property.value, evidence: read.id };
  }
  return !!current && current.value.type === variable.type && current.evidence === variable.evidence_id && variableValueMatches(current.value, variable);
}

export function locationHasEvidence(location, events, sourceFiles, directory, fixture) {
  if (!location) return false;
  if (location.source === 'code') {
    const root = path.join(directory, 'inputs', 'source');
    const file = path.resolve(location.file_or_url), name = path.relative(root, file);
    if (!Object.hasOwn(sourceFiles, name) || name.startsWith('..') || path.isAbsolute(name) || location.evidence_id !== null
      || location.line < 1 || !fs.existsSync(file) || !fs.lstatSync(file).isFile()) return false;
    const lines = fs.readFileSync(file, 'utf8').split(/\r\n|[\n\r\u2028\u2029]/u);
    return location.line <= lines.length && location.column <= lines[location.line - 1].length;
  }
  const read = events.find(event => event.t === 'debug' && event.op === 'source' && event.id === location.evidence_id);
  if (!read || read.data?.script?.url !== location.file_or_url || read.data.location?.line !== location.line
    || read.data.location?.column !== location.column || !read.data.script.hash) return false;
  try { return new URL(location.file_or_url).origin === fixture.origin; } catch { return false; }
}
