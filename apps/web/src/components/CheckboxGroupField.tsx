import React from 'react';

export interface CheckboxGroupOption {
  value: string;
  label: string;
}

export interface CheckboxGroupFieldProps {
  inputKey: string;
  label: string;
  required: boolean;
  options: readonly CheckboxGroupOption[];
  selectedValues: string[];
  disabled: boolean;
  error?: string;
  exclusiveValue?: string;
  otherValue?: string;
  otherText?: string;
  otherPlaceholder?: string;
  onSelectionChange: (nextSelected: string[], nextOtherText: string) => void;
  onBlur?: () => void;
}

export const CheckboxGroupField: React.FC<CheckboxGroupFieldProps> = ({
  inputKey,
  label,
  required,
  options,
  selectedValues,
  disabled,
  error,
  exclusiveValue,
  otherValue,
  otherText = '',
  otherPlaceholder,
  onSelectionChange,
  onBlur,
}) => {
  const errorId = `error-${inputKey}`;
  const isOtherChecked = Boolean(otherValue && selectedValues.includes(otherValue));
  const [otherDraft, setOtherDraft] = React.useState(otherText);
  const lastCommittedOtherRef = React.useRef(otherText);

  React.useEffect(() => {
    if (!isOtherChecked) {
      setOtherDraft('');
      lastCommittedOtherRef.current = '';
      return;
    }
    if (otherText !== lastCommittedOtherRef.current) {
      setOtherDraft(otherText);
      lastCommittedOtherRef.current = otherText;
    }
  }, [otherText, isOtherChecked]);

  const handleFieldsetBlur = (event: React.FocusEvent<HTMLFieldSetElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      onBlur?.();
    }
  };

  const handleToggleOption = (optionValue: string, checked: boolean) => {
    if (exclusiveValue && optionValue === exclusiveValue) {
      onSelectionChange(checked ? [exclusiveValue] : [], '');
      return;
    }

    let nextSelected = exclusiveValue
      ? selectedValues.filter((item) => item !== exclusiveValue)
      : [...selectedValues];

    if (checked) {
      if (!nextSelected.includes(optionValue)) {
        nextSelected = [...nextSelected, optionValue];
      }
    } else {
      nextSelected = nextSelected.filter((item) => item !== optionValue);
    }

    const keepsOther = Boolean(otherValue && nextSelected.includes(otherValue));
    const nextOther = keepsOther ? otherDraft : '';
    if (!keepsOther) {
      setOtherDraft('');
      lastCommittedOtherRef.current = '';
    }
    onSelectionChange(nextSelected, nextOther);
  };

  const handleOtherChange = (nextDraft: string) => {
    setOtherDraft(nextDraft);
    lastCommittedOtherRef.current = nextDraft.trim();
    onSelectionChange(selectedValues, nextDraft);
  };

  const handleOtherBlur = () => {
    const normalized = otherDraft.trim();
    if (normalized !== otherDraft) {
      setOtherDraft(normalized);
      lastCommittedOtherRef.current = normalized;
      onSelectionChange(selectedValues, normalized);
    }
  };

  return (
    <fieldset
      className="checkbox-group-fieldset"
      aria-describedby={error ? errorId : undefined}
      onBlur={handleFieldsetBlur}
    >
      <legend className="field-label">
        {label} {required && <span className="field-required">*</span>}
      </legend>
      <div className="checkbox-group-grid">
        {options.map((option, index) => {
          const checkboxId = index === 0 ? `input-${inputKey}` : `input-${inputKey}-${index}`;
          const checked = selectedValues.includes(option.value);
          return (
            <label key={option.value} htmlFor={checkboxId} className="checkbox-option">
              <input
                id={checkboxId}
                name={inputKey}
                type="checkbox"
                value={option.value}
                checked={checked}
                disabled={disabled}
                aria-invalid={error ? true : undefined}
                onChange={(event) => handleToggleOption(option.value, event.target.checked)}
              />
              <span>{option.label}</span>
            </label>
          );
        })}
      </div>
      {otherValue && isOtherChecked && (
        <div className="checkbox-other-field">
          <label htmlFor={`input-${inputKey}-otra`} className="field-label">
            ¿Cuál? <span className="field-required">*</span>
          </label>
          <input
            id={`input-${inputKey}-otra`}
            name={`${inputKey}Otra`}
            type="text"
            value={otherDraft}
            disabled={disabled}
            placeholder={otherPlaceholder}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => handleOtherChange(event.target.value)}
            onBlur={handleOtherBlur}
          />
        </div>
      )}
    </fieldset>
  );
};
