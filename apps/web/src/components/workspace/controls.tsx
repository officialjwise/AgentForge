"use client";

import { useId } from "react";
import { Button } from "@agentforge/ui/react";

/**
 * List controls shared by the preview and the live app: a search field, a filter select and the
 * empty result of a filtered list. Nothing here reads preview data.
 */

export function SearchBox({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="af-field" style={{ flex: "1 1 16rem", minWidth: 0 }}>
      <label htmlFor={id} className="af-label">
        {label}
      </label>
      <input
        id={id}
        type="search"
        className="af-input"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div className="af-field" style={{ flex: "0 1 12rem", minWidth: "9rem" }}>
      <label htmlFor={id} className="af-label">
        {label}
      </label>
      <select
        id={id}
        className="af-select"
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function NoResults({ onClear }: { onClear: () => void }) {
  return (
    <div className="no-results">
      <p>Nothing matches these filters.</p>
      <Button variant="secondary" size="sm" onClick={onClear}>
        Clear filters
      </Button>
    </div>
  );
}
