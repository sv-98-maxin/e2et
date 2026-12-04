export function renderResult(result) {
  document.querySelector('#status').textContent = result.name ? `记录：${result.name}` : `记录数：${result.rows.length}`;
  if (!result.rows) return;
  const tbody = document.querySelector('#rows');
  tbody.replaceChildren(...result.rows.map(row => {
    const tr = document.createElement('tr');
    for (const value of [row.name, row.category]) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    return tr;
  }));
}
