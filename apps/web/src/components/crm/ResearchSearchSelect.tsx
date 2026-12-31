import ComboboxAutocomplete, { type ComboboxOption } from '../ui/ComboboxAutocomplete';

export default function ResearchSearchSelect({ label, value, options, onChange, disabled, placeholder, required }: {
  label: string; value: string; options: ComboboxOption[]; onChange: (value: string) => void; disabled?: boolean; placeholder: string; required?: boolean;
}): JSX.Element {
  return <ComboboxAutocomplete label={label} value={value} options={options} onChange={onChange} disabled={disabled}
    placeholder={placeholder} required={required} />;
}
