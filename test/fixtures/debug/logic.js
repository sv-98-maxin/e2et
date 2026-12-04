function renderRecord(selected, revision, currentRevision) {
  const name = selected.name;
  return { name, revision, currentRevision };
}

export async function loadRecord() {
  const payload = await (await fetch('/api/record')).json();
  const selected = payload.data.record;
  return renderRecord(selected);
}
