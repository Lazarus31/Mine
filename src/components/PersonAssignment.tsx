import { useState } from "react";
import type { PersonGroup } from "../models.ts";
import { formatBirr } from "../data/finance.ts";
import { useTranslate } from "../i18n.ts";

export default function PersonAssignment({ group, onAssign }: {
  group: PersonGroup;
  onAssign: (ids: string[], name: string, separate?: boolean) => void;
}) {
  const t = useTranslate();
  const [name, setName] = useState(group.name);
  const [selected, setSelected] = useState(() => new Set(group.items.map(item => item.id)));
  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  return <details className="person-assignment">
    <summary>{t("Manage name grouping")}</summary>
    <p>{t("Select the transactions to move. Enter an existing name to merge them, or a different name to separate them.")}</p>
    <label>{t("Person name")}<input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
    <div className="person-assignment-actions"><button type="button" onClick={() => setSelected(new Set(group.items.map(item => item.id)))}>{t("Select all")}</button><button type="button" onClick={() => setSelected(new Set())}>{t("Clear selection")}</button></div>
    <div className="person-assignment-list">{group.items.map(item => <label key={item.id}>
      <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
      <span>{item.date || t("Not provided")} · {item.person || item.sender || item.receiver || t("Not identified")}</span>
      <strong>{formatBirr(item.amount)}</strong>
    </label>)}</div>
    <div className="person-assignment-actions">
      <button type="button" className="button button-primary" disabled={!selected.size || !name.trim()} onClick={() => onAssign([...selected], name.trim())}>{t("Apply name")}</button>
      <button type="button" className="button button-secondary" disabled={!selected.size || !name.trim()} onClick={() => onAssign([...selected], name.trim(), true)}>{t("Keep selected separate")}</button>
      <button type="button" className="button button-secondary" disabled={!selected.size} onClick={() => onAssign([...selected], "")}>{t("Restore original names")}</button>
    </div>
  </details>;
}
