// The labelled fields of both "Advanced search" panels.

import type { ReactNode } from "react";

export const inputCls =
  "w-full rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900";

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

export function FilterField({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
        {label}
      </span>
      {children}
    </label>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  className,
}: FieldProps & { options: string[]; className?: string }) {
  return (
    <FilterField label={label} className={className}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
      >
        <option value="">Any</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </FilterField>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
}: FieldProps & { placeholder: string }) {
  return (
    <FilterField label={label}>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={inputCls}
      />
    </FilterField>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  max,
  placeholder,
}: FieldProps & { max: number; placeholder?: string }) {
  return (
    <FilterField label={label}>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={inputCls}
      />
    </FilterField>
  );
}
