import { useMemo, useState } from "react";
import type { PersonGroup } from "../models.ts";
import { formatBirr } from "../data/finance.ts";
import { useTranslate } from "../i18n.ts";

export default function PersonAssignment({ group, mergeTargets = [], onAssign }: {
  group: PersonGroup;
  mergeTargets?: PersonGroup[];
  onAssign: (ids: string[], name: string, separate?: boolean) => void;
}) {
  const t = useTranslate();
  const [name, setName] = useState(group.name);
  const [mergeKey, setMergeKey] = useState("");
  const [selected, setSelected] = useState(() => new Set(group.items.map(item => item.id)));
  const targets = useMemo(() => mergeTargets.filter(item => item.key !== group.key), [group.key, mergeTargets]);
  const target = targets.find(item => item.key === mergeKey);
  const selectableItems = target ? [...group.items, ...target.items] : group.items;
  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const chooseTarget = (key: string) => {
    setMergeKey(key);
    const nextTarget = targets.find(item => item.key === key);
    if (nextTarget) {
      setName(nextTarget.name);
      setSelected(new Set([...group.items, ...nextTarget.items].map(item => item.id)));
    } else {
      setName(group.name);
      setSelected(new Set(group.items.map(item => item.id)));
    }
  };
  return <details className="person-assignment">
    <summary>{t("Merge or manage this person")}</summary>
    <p>{t("Choose another person to combine both histories, or rename selected transactions.")}</p>
    {targets.length > 0 && <label>{t("Merge with existing person")}
      <select value={mergeKey} onChange={event => chooseTarget(event.target.value)}>
        <option value="">{t("Keep this person separate")}</option>
        {targets.map(item => <option key={item.key} value={item.key}>{item.name} · {item.items.length} {t("transactions")}</option>)}
      </select>
    </label>}
    <label>{t("Person name")}<input value={name} maxLength={100} disabled={Boolean(target)} onChange={event => setName(event.target.value)} /></label>
    {target && <p className="person-merge-summary" role="status">{t("Selected transactions will be grouped under")} <strong>{target.name}</strong> · {selected.size} {t("transactions")}</p>}
    <div className="person-assignment-actions"><button type="button" onClick={() => setSelected(new Set(selectableItems.map(item => item.id)))}>{t("Select all")}</button><button type="button" onClick={() => setSelected(new Set())}>{t("Clear selection")}</button></div>
    <div className="person-assignment-list">{selectableItems.map(item => <label key={item.id}>
      <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
      <span>{item.date || t("Not provided")} · {item.person || item.sender || item.receiver || t("Not identified")}</span>
      <strong>{formatBirr(item.amount)}</strong>
    </label>)}</div>
    <div className="person-assignment-actions">
      <button type="button" className="button button-primary" disabled={!selected.size || !name.trim()} onClick={() => onAssign([...selected], name.trim())}>{t(target ? "Merge selected histories" : "Apply name")}</button>
      {!target && <button type="button" className="button button-secondary" disabled={!selected.size || !name.trim()} onClick={() => onAssign([...selected], name.trim(), true)}>{t("Keep selected separate")}</button>}
      <button type="button" className="button button-secondary" disabled={!selected.size} onClick={() => onAssign([...selected], "")}>{t("Restore original names")}</button>
    </div>
  </details>;
}
