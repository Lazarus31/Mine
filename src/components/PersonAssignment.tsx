import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import type { PersonGroup } from "../models.ts";
import { formatBirr } from "../data/finance.ts";
import { useTranslate } from "../i18n.ts";

export default function PersonAssignment({ group, mergeTargets = [], onAssign }: {
  group: PersonGroup;
  mergeTargets?: PersonGroup[];
  onAssign: (ids: string[], name: string, separate?: boolean, merge?: boolean, preserveManualGroup?: boolean) => void;
}) {
  const t = useTranslate();
  const [name, setName] = useState(group.name);
  const [mergeKey, setMergeKey] = useState("");
  const [mergeSearch, setMergeSearch] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selected, setSelected] = useState(() => new Set(group.items.map(item => item.id)));
  const pickerRef = useRef<HTMLDivElement>(null);
  const mergeInputRef = useRef<HTMLInputElement>(null);
  const targets = useMemo(() => {
    const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
    return mergeTargets.filter(item => item.key !== group.key).sort((a, b) => collator.compare(a.name, b.name));
  }, [group.key, mergeTargets]);
  const target = targets.find(item => item.key === mergeKey);
  const selectableItems = target ? [...group.items, ...target.items] : group.items;
  const preserveManualGroup = group.key.startsWith("manual:") && group.items.every(item => selected.has(item.id));
  const query = mergeSearch.trim().toLocaleLowerCase();
  const matchingTargets = useMemo(() => {
    if (!query) return targets.slice(0, 3);
    return targets.filter(item => {
      const searchable = [item.name, item.phone || "", ...(item.identifiers || [])].join(" ").toLocaleLowerCase();
      return searchable.includes(query);
    }).slice(0, 6);
  }, [query, targets]);

  useEffect(() => {
    if (!pickerOpen) return undefined;
    const closeOutside = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setPickerOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setPickerOpen(false);
      mergeInputRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [pickerOpen]);

  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const clearMergeTarget = (openPicker = false) => {
    setMergeKey("");
    setMergeSearch("");
    setName(group.name);
    setSelected(new Set(group.items.map(item => item.id)));
    setPickerOpen(openPicker);
    if (openPicker) mergeInputRef.current?.focus();
  };
  const chooseTarget = (nextTarget: PersonGroup) => {
    setMergeKey(nextTarget.key);
    setMergeSearch(nextTarget.name);
    setName(nextTarget.name);
    setSelected(new Set([...group.items, ...nextTarget.items].map(item => item.id)));
    setPickerOpen(false);
  };
  const changeMergeSearch = (value: string) => {
    setMergeSearch(value);
    setPickerOpen(true);
    if (mergeKey) {
      setMergeKey("");
      setName(group.name);
      setSelected(new Set(group.items.map(item => item.id)));
    }
  };

  return <details className="person-assignment">
    <summary>{t("Merge or manage this person")}</summary>
    <p>{t("Choose another person to combine both histories, or rename selected transactions.")}</p>
    {targets.length > 0 && <div className={`person-merge-picker${pickerOpen ? " is-open" : ""}`} ref={pickerRef}>
      <label htmlFor="person-merge-search">{t("Merge with existing person")}</label>
      <div className="person-merge-searchbox">
        <Search size={17} aria-hidden="true" />
        <input ref={mergeInputRef} id="person-merge-search" type="search" autoComplete="off"
          value={mergeSearch} placeholder={t("Search a person to merge...")}
          role="combobox" aria-autocomplete="list" aria-expanded={pickerOpen} aria-controls="person-merge-options"
          onFocus={() => setPickerOpen(true)} onChange={event => changeMergeSearch(event.target.value)} />
        {mergeSearch && <button type="button" className="person-merge-clear" aria-label={t("Clear person search")}
          onClick={() => clearMergeTarget(true)}><X size={16}/></button>}
        <ChevronDown className="person-merge-chevron" size={16} aria-hidden="true" />
      </div>
      {pickerOpen && <div className="person-merge-options" id="person-merge-options" role="group" aria-label={t(query ? "Matching people" : "Suggested people")}>
        <div className="person-merge-options-heading"><span>{t(query ? "Matching people" : "Suggested people")}</span>{!query && <small>{t("Top 3")}</small>}</div>
        {matchingTargets.length ? matchingTargets.map(item => <button type="button" className="person-merge-option" key={item.key}
          aria-pressed={mergeKey === item.key} onClick={() => chooseTarget(item)}>
          <span className="person-merge-option-avatar">{item.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toLocaleUpperCase()}</span>
          <span className="person-merge-option-copy"><strong>{item.name}</strong><small>{item.items.length} {t("transactions")}</small></span>
          {mergeKey === item.key && <Check size={17} aria-hidden="true"/>}
        </button>) : <p className="person-merge-empty">{t("No matching people")}</p>}
        {query && targets.filter(item => [item.name, item.phone || "", ...(item.identifiers || [])].join(" ").toLocaleLowerCase().includes(query)).length > matchingTargets.length &&
          <small className="person-merge-more">{t("Keep typing to narrow the matches")}</small>}
      </div>}
      {target && <button className="person-merge-unselect" type="button" onClick={() => clearMergeTarget()}>{t("Remove merge selection")}</button>}
    </div>}
    {!target && <label className="person-assignment-name">{t("Person name")}<input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>}
    {target && <p className="person-merge-summary" role="status">{t("Both histories will be combined under")} <strong>{target.name}</strong> · {selected.size} {t("transactions")}. {t("All transactions in both histories are selected.")}</p>}
    <div className="person-assignment-list-heading"><strong>{t(target ? "Transactions to merge" : "Transactions to update")}</strong><span>{selected.size} {t("selected")}</span></div>
    {!target && <div className="person-assignment-actions person-assignment-selection-actions">
      <button type="button" onClick={() => setSelected(new Set(selectableItems.map(item => item.id)))}>{t("Select all")}</button>
      <button type="button" onClick={() => setSelected(new Set())}>{t("Clear selection")}</button>
    </div>}
    <div className="person-assignment-list">{selectableItems.map(item => {
      const itemName = item.personOverride || item.person || item.sender || item.receiver || t("Not identified");
      return <label className="person-assignment-transaction" key={item.id}>
        <input type="checkbox" checked={selected.has(item.id)} disabled={Boolean(target)} onChange={() => toggle(item.id)} />
        <span className="person-assignment-transaction-copy"><strong>{itemName}</strong><small>{t(item.provider)} · {item.date || t("Not provided")}</small></span>
        <strong className={`person-assignment-amount ${item.type === "in" ? "positive-text" : "negative-text"}`}>{item.type === "in" ? "+" : "−"}{formatBirr(item.amount)}</strong>
      </label>;
    })}</div>
    <div className="person-assignment-actions person-assignment-submit-actions">
      <button type="button" className="button button-primary" disabled={!selected.size || !name.trim()} onClick={() => onAssign([...selected], name.trim(), false, Boolean(target), preserveManualGroup)}>{t(target ? "Merge selected histories" : "Apply name")}</button>
      {!target && <button type="button" className="button button-secondary" disabled={!selected.size || !name.trim()} onClick={() => onAssign([...selected], name.trim(), true)}>{t("Keep selected separate")}</button>}
      {!target && <button type="button" className="button button-secondary" disabled={!selected.size} onClick={() => onAssign([...selected], "", false, false, preserveManualGroup)}>{t("Restore original names")}</button>}
    </div>
  </details>;
}
