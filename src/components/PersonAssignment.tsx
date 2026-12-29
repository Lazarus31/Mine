import { useId, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import type { PersonGroup } from "../models.ts";
import { formatBirr } from "../data/finance.ts";
import { useTranslate } from "../i18n.ts";

export default function PersonAssignment({ group, mergeTargets = [], onAssign }: {
  group: PersonGroup;
  mergeTargets?: PersonGroup[];
  onAssign: (ids: string[], name: string, separate?: boolean, merge?: boolean, preserveManualGroup?: boolean) => void;
}) {
  const t = useTranslate();
  const id = useId();
  const [mode, setMode] = useState<"rename" | "merge">("rename");
  const [name, setName] = useState(group.name);
  const [mergeKey, setMergeKey] = useState("");
  const [mergeSearch, setMergeSearch] = useState("");
  const [selected, setSelected] = useState(() => new Set(group.items.map(item => item.id)));
  const [reviewOpen, setReviewOpen] = useState(false);
  const targets = useMemo(() => {
    const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
    return mergeTargets.filter(item => item.key !== group.key).sort((a, b) => collator.compare(a.name, b.name));
  }, [group.key, mergeTargets]);
  const target = targets.find(item => item.key === mergeKey);
  const query = mergeSearch.trim().toLocaleLowerCase();
  const suggestions = useMemo(() => {
    if (!query) return targets.slice(0, 3);
    return targets.filter(item => [item.name, item.phone || "", ...(item.identifiers || [])]
      .join(" ").toLocaleLowerCase().includes(query)).slice(0, 6);
  }, [query, targets]);
  const preserveManualGroup = group.key.startsWith("manual:") && group.items.every(item => selected.has(item.id));

  const changeMode = (nextMode: "rename" | "merge") => {
    setMode(nextMode);
    if (nextMode === "merge") {
      setMergeKey("");
      setMergeSearch("");
    }
  };
  const changeMergeSearch = (value: string) => {
    setMergeSearch(value);
    if (mergeKey) {
      setMergeKey("");
      setName(group.name);
    }
  };
  const chooseTarget = (nextTarget: PersonGroup) => {
    setMergeKey(nextTarget.key);
    setMergeSearch(nextTarget.name);
  };
  const clearTarget = () => {
    setMergeKey("");
    setMergeSearch("");
    setName(group.name);
  };
  const toggle = (transactionId: string) => setSelected(current => {
    const next = new Set(current);
    if (next.has(transactionId)) next.delete(transactionId);
    else next.add(transactionId);
    return next;
  });
  const selectAll = () => setSelected(new Set(group.items.map(item => item.id)));
  const clearSelection = () => setSelected(new Set());
  const merge = () => {
    if (!target) return;
    onAssign([...group.items, ...target.items].map(item => item.id), target.name, false, true);
  };

  return <details className="person-assignment">
    <summary>{t("Manage person")}</summary>
    <p className="person-assignment-intro">{t("Rename transactions or merge this history with another person.")}</p>
    <div className="person-assignment-modes" role="group" aria-label={t("Person actions")}>
      <button type="button" aria-pressed={mode === "rename"} onClick={() => changeMode("rename")}>{t("Rename")}</button>
      {targets.length > 0 && <button type="button" aria-pressed={mode === "merge"} onClick={() => changeMode("merge")}>{t("Merge")}</button>}
    </div>

    {mode === "rename" ? <>
      <label className="person-assignment-name" htmlFor={`${id}-name`}>{t("Person name")}
        <input id={`${id}-name`} value={name} maxLength={100} onChange={event => setName(event.target.value)} />
      </label>
      <div className="person-assignment-selection-summary">
        <span>{t("Transactions to update")}</span>
        <strong>{selected.size} / {group.items.length}</strong>
      </div>
      <details className="person-assignment-review" open={reviewOpen} onToggle={event => setReviewOpen(event.currentTarget.open)}>
        <summary><span>{t("Review transactions")}</span><small>{selected.size} {t("selected")}</small></summary>
        <div className="person-assignment-selection-actions">
          <button type="button" onClick={selectAll}>{t("Select all")}</button>
          <button type="button" onClick={clearSelection}>{t("Clear selection")}</button>
        </div>
        <div className="person-assignment-list">{group.items.map(item => {
          const itemName = item.personOverride || item.person || item.sender || item.receiver || t("Not identified");
          return <label className="person-assignment-transaction" key={item.id}>
            <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
            <span className="person-assignment-transaction-copy"><strong>{itemName}</strong><small>{t(item.provider)} · {item.date || t("Not provided")}</small></span>
            <strong className={`person-assignment-amount ${item.type === "in" ? "positive-text" : "negative-text"}`}>{item.type === "in" ? "+" : "−"}{formatBirr(item.amount)}</strong>
          </label>;
        })}</div>
      </details>
      <button type="button" className="button button-primary person-assignment-save" disabled={!selected.size || !name.trim()}
        onClick={() => onAssign([...selected], name.trim(), false, false, preserveManualGroup)}>{t("Save name")}</button>
      <details className="person-assignment-more">
        <summary>{t("More options")}</summary>
        <div className="person-assignment-more-actions">
          <button type="button" className="button button-secondary" disabled={!selected.size || !name.trim()}
            onClick={() => onAssign([...selected], name.trim(), true)}>{t("Keep selected separate")}</button>
          <button type="button" className="button button-secondary" disabled={!selected.size}
            onClick={() => onAssign([...selected], "", false, false, preserveManualGroup)}>{t("Restore original names")}</button>
        </div>
      </details>
    </> : <>
      <label className="person-merge-label" htmlFor={`${id}-merge`}>{t("Merge with existing person")}</label>
      <div className="person-merge-searchbox">
        <Search size={18} aria-hidden="true" />
        <input id={`${id}-merge`} type="search" autoComplete="off" value={mergeSearch}
          placeholder={t("Search a person to merge...")} onChange={event => changeMergeSearch(event.target.value)} />
        {mergeSearch && <button type="button" className="person-merge-clear" aria-label={t("Clear person search")}
          onClick={clearTarget}><X size={17} /></button>}
      </div>
      {target ? <>
        <div className="person-merge-preview" role="status">
          <span>{group.name}</span><span className="person-merge-plus">+</span><strong>{target.name}</strong>
          <small>{group.items.length + target.items.length} {t("transactions")} · {t("Combined history")}</small>
        </div>
        <button type="button" className="button button-primary person-assignment-save" onClick={merge}>{t("Merge people")}</button>
      </> : <div className="person-merge-suggestions" aria-label={t(query ? "Matching people" : "Suggested people")}>
        <span className="person-merge-suggestions-title">{t(query ? "Matching people" : "Suggested people")}</span>
        {suggestions.length ? suggestions.map(item => <button type="button" className="person-merge-option" key={item.key} onClick={() => chooseTarget(item)}>
          <span className="person-merge-option-avatar">{item.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toLocaleUpperCase()}</span>
          <span className="person-merge-option-copy"><strong>{item.name}</strong><small>{item.items.length} {t("transactions")}</small></span>
        </button>) : <p className="person-merge-empty">{t("No matching people")}</p>}
      </div>}
    </>}
  </details>;
}
